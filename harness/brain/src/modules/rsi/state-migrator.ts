// src/modules/rsi/state-migrator.ts
// RSI-3 Safe Online State & SQLite Migration Engine
// Features: Strict DB-path scoping, SQL safety filter, WAL online backup snapshot,
// dry-run simulation on cloned snapshot, and automatic backup restore on verification failure.

import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import PATHS from '../../infra/paths.js';

export interface StateMigrationInput {
  dbName: string;
  statements: string[];
  dryRun?: boolean;
  verifyQuery?: string;
  expectedMinRows?: number;
  allowedRoot?: string;
  backupDir?: string;
}

export interface StateMigrationResult {
  success: boolean;
  code?: string;
  message: string;
  dbPath?: string;
  dryRun: boolean;
  affectedRows: number;
  integrityOk: boolean;
  verifyPassed?: boolean;
  rolledBack?: boolean;
  backupPath?: string;
}

const DB_ALIASES: Record<string, string> = {
  tasks: 'tasks/tasks.db',
  'tasks.db': 'tasks/tasks.db',
  rsi: 'rsi/proposals.db',
  'proposals.db': 'rsi/proposals.db',
  gateway: 'gateway/gateway.db',
  'gateway.db': 'gateway/gateway.db',
  budget: 'budget/budget.db',
  'budget.db': 'budget/budget.db',
  webhooks: 'webhooks/webhooks.db',
  'webhooks.db': 'webhooks/webhooks.db',
};

const FORBIDDEN_SQL_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bDROP\s+(?:TABLE|INDEX|TRIGGER|VIEW|DATABASE)\b/i, reason: 'DROP statements are prohibited in RSI state migrations.' },
  { pattern: /\bALTER\s+TABLE\b[^;]*\bDROP\b/i, reason: 'Destructive ALTER TABLE DROP is prohibited.' },
  { pattern: /\b(?:ATTACH|DETACH)\s+(?:DATABASE\s+)?/i, reason: 'ATTACH/DETACH DATABASE is prohibited.' },
  { pattern: /\bVACUUM\s+INTO\b/i, reason: 'VACUUM INTO external files is prohibited.' },
  { pattern: /\bPRAGMA\s+writable_schema\b/i, reason: 'PRAGMA writable_schema is prohibited.' },
  { pattern: /^\s*DELETE\s+FROM\s+[`"\[]?[a-zA-Z0-9_]+[`"\]]?\s*;?\s*$/i, reason: 'Unguarded DELETE FROM without WHERE clause is prohibited.' },
];

function validateSqlStatement(sql: string): { safe: boolean; cleanSql?: string; reason?: string } {
  const clean = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!clean) {
    return { safe: false, reason: 'Empty SQL statement is not allowed.' };
  }
  if (clean.includes(';')) {
    return { safe: false, reason: 'Each entry in statements[] must contain exactly one SQL statement (no embedded semicolons).' };
  }
  for (const rule of FORBIDDEN_SQL_PATTERNS) {
    if (rule.pattern.test(clean)) {
      return { safe: false, reason: rule.reason };
    }
  }
  return { safe: true, cleanSql: clean };
}

function resolveScopedDbPath(
  dbName: string,
  allowedRoot?: string
): { valid: boolean; dbPath?: string; reason?: string } {
  const root = path.resolve(allowedRoot || PATHS.data);
  const raw = String(dbName || '').trim();
  if (!raw) {
    return { valid: false, reason: 'dbName must not be empty.' };
  }

  const mapped = DB_ALIASES[raw.toLowerCase()] || raw;
  const candidate = path.isAbsolute(mapped) ? path.resolve(mapped) : path.resolve(root, mapped);
  const rel = path.relative(root, candidate).replace(/\\/g, '/');

  if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
    return { valid: false, reason: `Database path '${raw}' escapes allowed data root '${root}'.` };
  }
  if (!/\.(db|sqlite)$/i.test(candidate)) {
    return { valid: false, reason: `Target '${raw}' must be a .db or .sqlite SQLite database file.` };
  }
  if (!fs.existsSync(candidate)) {
    return { valid: false, reason: `Target database does not exist: ${candidate}` };
  }
  return { valid: true, dbPath: candidate };
}

function removeWalSidecars(dbPath: string): void {
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${dbPath}${suffix}`;
    try {
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    } catch {}
  }
}

function evaluateVerifyQuery(
  db: Database.Database,
  verifyQuery: string,
  expectedMinRows: number = 1
): boolean {
  const clean = verifyQuery.trim().replace(/;+\s*$/, '');
  if (!/^(SELECT|WITH)\b/i.test(clean)) {
    throw new Error('verifyQuery must start with SELECT or WITH.');
  }
  const rows = db.prepare(clean).all() as Record<string, any>[];
  if (rows.length === 0) return false;
  if (rows.length === 1 && rows[0] && typeof rows[0] === 'object') {
    const keys = Object.keys(rows[0]);
    if (keys.length === 1 && typeof rows[0][keys[0]] === 'number') {
      return Number(rows[0][keys[0]]) >= expectedMinRows;
    }
  }
  return rows.length >= expectedMinRows;
}

export class RsiStateMigrator {
  public async migrateState(input: StateMigrationInput): Promise<StateMigrationResult> {
    const dryRun = input.dryRun !== false;
    const scoped = resolveScopedDbPath(input.dbName, input.allowedRoot);
    if (!scoped.valid || !scoped.dbPath) {
      return {
        success: false,
        code: 'ERR_RSI_INVALID_DB_PATH',
        message: scoped.reason || 'Invalid database path.',
        dryRun,
        affectedRows: 0,
        integrityOk: false,
      };
    }

    if (!Array.isArray(input.statements) || input.statements.length === 0) {
      return {
        success: false,
        code: 'ERR_RSI_EMPTY_MIGRATION',
        message: 'At least one SQL statement is required.',
        dbPath: scoped.dbPath,
        dryRun,
        affectedRows: 0,
        integrityOk: false,
      };
    }

    const cleanStatements: string[] = [];
    for (const stmt of input.statements) {
      const check = validateSqlStatement(stmt);
      if (!check.safe || !check.cleanSql) {
        return {
          success: false,
          code: 'ERR_RSI_UNSAFE_SQL',
          message: check.reason || 'Unsafe SQL statement rejected.',
          dbPath: scoped.dbPath,
          dryRun,
          affectedRows: 0,
          integrityOk: false,
        };
      }
      cleanStatements.push(check.cleanSql);
    }

    const dbPath = scoped.dbPath;

    if (dryRun) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-mig-dry-'));
      const tmpCopy = path.join(tmpDir, path.basename(dbPath));
      let srcDb: Database.Database | null = null;
      let testDb: Database.Database | null = null;
      try {
        srcDb = new Database(dbPath, { readonly: true, fileMustExist: true });
        await srcDb.backup(tmpCopy);
        safeCloseDatabase(srcDb, 'RsiStateMigratorDrySrc');
        srcDb = null;

        testDb = createSqliteDatabase(tmpCopy);
        let affectedRows = 0;
        const execTx = testDb.transaction(() => {
          for (const sql of cleanStatements) {
            const info = testDb!.prepare(sql).run();
            affectedRows += Number(info.changes || 0);
          }
        });
        execTx();

        const intRow = testDb.prepare('PRAGMA integrity_check').get() as Record<string, any> | undefined;
        const integrityOk = Object.values(intRow || {})[0] === 'ok';
        const verifyPassed = input.verifyQuery
          ? evaluateVerifyQuery(testDb, input.verifyQuery, input.expectedMinRows ?? 1)
          : true;

        return {
          success: integrityOk && verifyPassed,
          code: !integrityOk ? 'ERR_RSI_INTEGRITY_FAILED' : !verifyPassed ? 'ERR_RSI_VERIFY_FAILED' : undefined,
          message:
            integrityOk && verifyPassed
              ? `Dry-run succeeded (${affectedRows} row(s) would change).`
              : 'Dry-run verification or integrity check failed.',
          dbPath,
          dryRun: true,
          affectedRows,
          integrityOk,
          verifyPassed,
        };
      } catch (err: any) {
        return {
          success: false,
          code: 'ERR_RSI_MIGRATION_FAILED',
          message: `Dry-run failed: ${err?.message || String(err)}`,
          dbPath,
          dryRun: true,
          affectedRows: 0,
          integrityOk: false,
        };
      } finally {
        if (srcDb) safeCloseDatabase(srcDb, 'RsiStateMigratorDrySrc');
        if (testDb) safeCloseDatabase(testDb, 'RsiStateMigratorDryTarget');
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
      }
    }

    // Live migration with online WAL backup snapshot and auto-restore on any failure
    const backupDir = path.resolve(input.backupDir || path.join(PATHS.brain, 'backups'));
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(
      backupDir,
      `rsi-mig-${Date.now()}-${path.basename(dbPath)}`
    );

    let db: Database.Database | null = null;
    try {
      db = createSqliteDatabase(dbPath);
      await db.backup(backupPath);

      let affectedRows = 0;
      const execTx = db.transaction(() => {
        for (const sql of cleanStatements) {
          const info = db!.prepare(sql).run();
          affectedRows += Number(info.changes || 0);
        }
      });
      execTx();

      const intRow = db.prepare('PRAGMA integrity_check').get() as Record<string, any> | undefined;
      const integrityOk = Object.values(intRow || {})[0] === 'ok';
      if (!integrityOk) {
        throw new Error('SQLite PRAGMA integrity_check failed after migration.');
      }

      if (input.verifyQuery) {
        const verified = evaluateVerifyQuery(db, input.verifyQuery, input.expectedMinRows ?? 1);
        if (!verified) {
          throw new Error(`Post-migration verifyQuery failed: ${input.verifyQuery}`);
        }
      }

      safeCloseDatabase(db, 'RsiStateMigratorLive');
      db = null;

      return {
        success: true,
        message: `Live migration applied cleanly (${affectedRows} row(s) changed). Backup: ${backupPath}`,
        dbPath,
        dryRun: false,
        affectedRows,
        integrityOk: true,
        verifyPassed: true,
        rolledBack: false,
        backupPath,
      };
    } catch (err: any) {
      if (db) {
        safeCloseDatabase(db, 'RsiStateMigratorLive');
        db = null;
      }
      let rolledBack = false;
      try {
        if (fs.existsSync(backupPath)) {
          removeWalSidecars(dbPath);
          fs.copyFileSync(backupPath, dbPath);
          rolledBack = true;
        }
      } catch {}

      return {
        success: false,
        code: 'ERR_RSI_MIGRATION_ROLLED_BACK',
        message: `Live migration failed and restored backup: ${err?.message || String(err)}`,
        dbPath,
        dryRun: false,
        affectedRows: 0,
        integrityOk: false,
        verifyPassed: false,
        rolledBack,
        backupPath,
      };
    }
  }
}

export const rsiStateMigrator = new RsiStateMigrator();
export default rsiStateMigrator;
