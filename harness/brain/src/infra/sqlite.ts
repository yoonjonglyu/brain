// src/infra/sqlite.ts
// Centralized SQLite connection factory and lifecycle manager with WAL multi-process concurrency

import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import logger from './log/index.js';

export interface SqliteOptions {
  wal?: boolean; // default: true
  busyTimeout?: number; // default: 5000
  synchronous?: 'NORMAL' | 'FULL' | 'OFF'; // default: 'NORMAL'
  foreignKeys?: boolean; // default: false
  readonly?: boolean;
}

export type SqliteDatabase = Database.Database;

const openWritableDatabases = new Set<Database.Database>();
const trackedDatabasePaths = new Set<string>();

/**
 * Returns canonical resolved paths of writable WAL SQLite databases opened in this process.
 */
export function getTrackedSqliteDatabasePaths(): string[] {
  return Array.from(trackedDatabasePaths);
}

/**
 * Creates and configures an enterprise-grade SQLite connection with WAL multi-process concurrency
 */
export function createSqliteDatabase(
  dbPath: string,
  options: SqliteOptions = {}
): Database.Database {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath, {
    readonly: options.readonly || false,
  });

  if (!options.readonly) {
    if (options.wal !== false) {
      db.pragma('journal_mode = WAL');
      db.pragma('wal_autocheckpoint = 200');
      openWritableDatabases.add(db);
      if (dbPath && dbPath !== ':memory:') {
        trackedDatabasePaths.add(path.resolve(dbPath));
      }
    }
    db.pragma(`busy_timeout = ${options.busyTimeout || 5000}`);
    db.pragma(`synchronous = ${options.synchronous || 'NORMAL'}`);
    if (options.foreignKeys) {
      db.pragma('foreign_keys = ON');
    }
  } else {
    try {
      db.pragma(`busy_timeout = ${options.busyTimeout || 5000}`);
    } catch {}
  }

  return db;
}

export interface WalCheckpointDbResult {
  busy: number;
  log: number;
  checkpointed: number;
  completed: boolean;
}

export interface WalCheckpointSummary {
  mode: 'PASSIVE' | 'TRUNCATE';
  attempted: number;
  completed: number;
  busyCount: number;
  totalLogFrames: number;
  totalCheckpointedFrames: number;
  remainingFrames: number;
  results: WalCheckpointDbResult[];
}

/**
 * Runs a WAL checkpoint across all active writable databases and inspects pragma return rows
 * to separate attempts from actual completion / busy / remaining frames (R08).
 */
export function checkpointAllSqliteDatabasesDetailed(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): WalCheckpointSummary {
  const summary: WalCheckpointSummary = {
    mode,
    attempted: 0,
    completed: 0,
    busyCount: 0,
    totalLogFrames: 0,
    totalCheckpointedFrames: 0,
    remainingFrames: 0,
    results: [],
  };
  for (const db of openWritableDatabases) {
    if (!db || (db as any).open === false) {
      openWritableDatabases.delete(db);
      continue;
    }
    summary.attempted++;
    try {
      const rows = db.pragma(`wal_checkpoint(${mode})`) as Array<{ busy?: number; log?: number; checkpointed?: number }> | undefined;
      const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : undefined;
      const busy = Number(row?.busy ?? 0);
      const log = Number(row?.log ?? 0);
      const checkpointed = Number(row?.checkpointed ?? 0);
      const completed = busy === 0 && (log <= 0 || checkpointed >= log);
      const remaining = log > 0 ? Math.max(0, log - checkpointed) : 0;

      summary.totalLogFrames += Math.max(0, log);
      summary.totalCheckpointedFrames += Math.max(0, checkpointed);
      summary.remainingFrames += remaining;
      if (busy > 0) summary.busyCount++;
      if (completed) summary.completed++;
      summary.results.push({ busy, log, checkpointed, completed });
    } catch {
      summary.busyCount++;
      summary.results.push({ busy: 1, log: -1, checkpointed: -1, completed: false });
    }
  }
  return summary;
}

/**
 * Runs a WAL checkpoint across all active writable databases to prevent -wal growth.
 * Preserves legacy numeric return semantics (attempted count); use checkpointAllSqliteDatabasesDetailed for full status.
 */
export function checkpointAllSqliteDatabases(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): number {
  return checkpointAllSqliteDatabasesDetailed(mode).attempted;
}

/**
 * Closes all tracked writable SQLite databases cleanly (with WAL TRUNCATE checkpoint).
 */
export function closeAllSqliteDatabases(): number {
  let closed = 0;
  for (const db of Array.from(openWritableDatabases)) {
    safeCloseDatabase(db, 'SQLiteLifecycle');
    closed++;
  }
  return closed;
}

/**
 * Safely closes an open SQLite database connection
 */
export function safeCloseDatabase(
  db: Database.Database | null | undefined,
  storeName?: string
): void {
  if (db) openWritableDatabases.delete(db);
  if (db && (db as any).open !== false) {
    try {
      if (!(db as any).readonly) {
        try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
      }
      db.close();
    } catch (err: any) {
      if (storeName) {
        logger.debug(`[${storeName}] SQLite close notice: ${err.message}`);
      }
    }
  }
}
