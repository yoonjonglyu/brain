import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const FORBIDDEN_SQL_RE = /\b(?:insert|update|delete|drop|alter|create|replace|attach|detach|vacuum|reindex|load_extension|pragma\s+\w+\s*=)\b/i;
const SENSITIVE_DB_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|\.git|yongyeon\.db|login data|cookies|web data|history|places\.sqlite|key[34]\.db|windows|system32|program files)(?:[\\/]|$)/i;

function assertSafeDbPath(absPath) {
  const norm = absPath.replace(/\\/g, '/').toLowerCase();
  if (SENSITIVE_DB_RE.test(norm) || /^\/(?:etc|proc|sys|dev|boot|root)(?:\/|$)/.test(norm)) {
    throw new Error(`Security Violation: Refusing to open sensitive/browser/system database '${absPath}'.`);
  }
}

async function openReadOnlyDb(dbPath) {
  const absPath = path.resolve(String(dbPath || ''));
  assertSafeDbPath(absPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`SQLite database file not found: ${absPath}`);
  }
  try {
    const mod = await import('node:sqlite');
    if (mod?.DatabaseSync) {
      const db = new mod.DatabaseSync(absPath, { readOnly: true });
      return {
        all: (sql, params = []) => db.prepare(sql).all(...params),
        close: () => db.close(),
        engine: 'node:sqlite',
      };
    }
  } catch {}

  try {
    const req = createRequire(import.meta.url);
    const BetterSqlite3 = req('better-sqlite3');
    const db = new BetterSqlite3(absPath, { readonly: true, fileMustExist: true });
    return {
      all: (sql, params = []) => db.prepare(sql).all(...params),
      close: () => db.close(),
      engine: 'better-sqlite3',
    };
  } catch {
    throw new Error('No SQLite runtime available (requires Node >= 22.5 node:sqlite or better-sqlite3).');
  }
}

export function assertReadOnlySql(sql) {
  const cleaned = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!cleaned) throw new Error('SQL query must not be empty.');
  if (cleaned.includes(';')) throw new Error('Multiple SQL statements are not allowed.');
  if (FORBIDDEN_SQL_RE.test(cleaned)) {
    throw new Error('Only read-only SELECT / WITH / EXPLAIN / PRAGMA read queries are permitted.');
  }
  if (!/^(?:select|with|explain|pragma)\b/i.test(cleaned)) {
    throw new Error('Query must start with SELECT, WITH, EXPLAIN, or PRAGMA.');
  }
  if (/\bwith\s+recursive\b/i.test(cleaned) && !/\blimit\s+\d+\b/i.test(cleaned)) {
    throw new Error('Recursive CTE queries must include an explicit LIMIT clause.');
  }
  return cleaned;
}

export default definePlugin({
  name: 'sqlite-explorer',
  version: '0.1.0',
  description: 'Read-only SQLite database schema, WAL size diagnostics, and safe SELECT query runner.',
  tools: [
    {
      name: 'sqlite_explorer',
      description: 'Inspect local SQLite databases safely in read-only mode.',
      version: '0.1.0',
      category: 'data',
      invocationMode: 'object',
      functions: [
        {
          name: 'inspectSchemaAsync',
          description: 'List tables, indexes, row counts, and DB/WAL file sizes for a SQLite file.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              dbPath: { type: 'string', description: 'Path to the .db / .sqlite file.' },
            },
            required: ['dbPath'],
          },
        },
        {
          name: 'queryReadOnlyAsync',
          description: 'Execute a single read-only SELECT/WITH/EXPLAIN query with row cap.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              dbPath: { type: 'string', description: 'Path to the .db / .sqlite file.' },
              sql: { type: 'string', description: 'Read-only SELECT query.' },
              limit: { type: 'number', description: 'Max rows to return (default 50, max 200).' },
            },
            required: ['dbPath', 'sql'],
          },
        },
      ],
      execute: {
        async inspectSchemaAsync({ dbPath } = {}) {
          const absPath = path.resolve(String(dbPath || ''));
          const db = await openReadOnlyDb(absPath);
          try {
            const dbBytes = fs.statSync(absPath).size;
            const walPath = `${absPath}-wal`;
            const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

            const objects = db.all(
              "SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
            );
            const tables = [];
            for (const obj of objects) {
              if (obj.type !== 'table') continue;
              const safeName = String(obj.name).replace(/"/g, '""');
              let rowCount = null;
              try {
                const countRows = db.all(`SELECT COUNT(*) AS cnt FROM "${safeName}"`);
                rowCount = Number(countRows[0]?.cnt ?? 0);
              } catch {}
              tables.push({ name: obj.name, rowCount, sql: obj.sql });
            }
            const indexes = objects.filter((o) => o.type === 'index').map((o) => ({ name: o.name, tableName: o.tableName }));

            return {
              dbPath: absPath,
              engine: db.engine,
              dbBytes,
              walBytes,
              walToDbRatio: dbBytes > 0 ? Math.round((walBytes / dbBytes) * 100) / 100 : 0,
              tables,
              indexes,
            };
          } finally {
            db.close();
          }
        },
        async queryReadOnlyAsync({ dbPath, sql, limit = 50 } = {}) {
          const safeSql = assertReadOnlySql(sql);
          const maxRows = Math.max(1, Math.min(200, Number(limit) || 50));
          const wrappedSql = /^select\b/i.test(safeSql)
            ? `SELECT * FROM (${safeSql}) AS _q LIMIT ${maxRows + 1}`
            : safeSql;
          const db = await openReadOnlyDb(dbPath);
          try {
            const rows = db.all(wrappedSql);
            return {
              engine: db.engine,
              totalMatched: rows.length,
              truncated: rows.length > maxRows,
              rows: rows.slice(0, maxRows),
            };
          } finally {
            db.close();
          }
        },
      },
    },
  ],
});
