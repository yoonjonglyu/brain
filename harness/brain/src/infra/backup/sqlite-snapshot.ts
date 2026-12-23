// src/infra/backup/sqlite-snapshot.ts
// WAL-safe online SQLite snapshot helper using better-sqlite3 backup()

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

export async function snapshotSqliteFile(srcDbPath: string, destDbPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(destDbPath), { recursive: true });
  const srcDb = new Database(srcDbPath, { readonly: true, fileMustExist: true });
  try {
    await srcDb.backup(destDbPath);
  } finally {
    try {
      srcDb.close();
    } catch {}
  }
}

export function verifySqliteIntegrity(dbPath: string): boolean {
  if (!fs.existsSync(dbPath)) return false;
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const row = db.prepare('PRAGMA integrity_check').get() as any;
    return row?.integrity_check === 'ok';
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}
