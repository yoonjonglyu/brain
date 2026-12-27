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

/**
 * Runs a WAL checkpoint across all active writable databases to prevent -wal growth.
 */
export function checkpointAllSqliteDatabases(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): number {
  let checkpointed = 0;
  for (const db of openWritableDatabases) {
    if (!db || (db as any).open === false) {
      openWritableDatabases.delete(db);
      continue;
    }
    try {
      db.pragma(`wal_checkpoint(${mode})`);
      checkpointed++;
    } catch {}
  }
  return checkpointed;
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
