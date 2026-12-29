// apps/agent-backend/src/infra/storage.ts
// Self-contained SQLite WAL storage helper for @ryuis-brain/agent-backend

import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

const openDatabases = new Set<Database.Database>();

export function resolveBackendDataDir(overrideDir?: string): string {
  if (overrideDir && overrideDir.trim()) {
    return path.resolve(overrideDir);
  }
  if (process.env.BRAIN_AGENT_BACKEND_DATA_DIR && process.env.BRAIN_AGENT_BACKEND_DATA_DIR.trim()) {
    return path.resolve(process.env.BRAIN_AGENT_BACKEND_DATA_DIR);
  }
  if (process.env.BRAIN_DATA_DIR && process.env.BRAIN_DATA_DIR.trim()) {
    return path.join(path.resolve(process.env.BRAIN_DATA_DIR), 'backend');
  }
  return path.join(os.homedir(), '.brain', 'data', 'backend');
}

export function createSqliteDatabase(
  dbPath: string,
  options: { foreignKeys?: boolean } = {}
): Database.Database {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  if (options.foreignKeys) {
    db.pragma('foreign_keys = ON');
  }
  openDatabases.add(db);
  return db;
}

export function safeCloseDatabase(db: Database.Database | null): void {
  if (!db) return;
  try {
    openDatabases.delete(db);
    if (db.open) {
      db.close();
    }
  } catch {
    // Ignore close errors during shutdown
  }
}

export function closeAllBackendDatabases(): void {
  for (const db of Array.from(openDatabases)) {
    safeCloseDatabase(db);
  }
  openDatabases.clear();
}
