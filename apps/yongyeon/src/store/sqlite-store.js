// apps/yongyeon/src/store/sqlite-store.js
// Zero-dependency SQLite Event Store facade powered by Node 22 built-in node:sqlite (DatabaseSync).
// Delegates schema migrations and queries to focused domain repositories (zero kernel imports).

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveBrainDataDir, resolveDefaultYongyeonDbPath } from './paths.js';
import { migrateYongyeonSchema } from './schema.js';
import { prepareCoreWorldStatements, createCoreWorldRepo } from './repos/core-world-repo.js';
import { preparePeersCollabStatements, createPeersCollabRepo } from './repos/peers-collab-repo.js';
import { prepareCompanyStatements, createCompanyRepo } from './repos/company-repo.js';

export { resolveBrainDataDir, resolveDefaultYongyeonDbPath };

export class SqliteWorldStore {
  constructor(dbPath = resolveDefaultYongyeonDbPath(), { createInitialState = null, applyTransition = null } = {}) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      try { fs.chmodSync(dbPath, 0o600); } catch {}
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec('PRAGMA foreign_keys = ON;');

    migrateYongyeonSchema(this.db);

    const coreStmts = prepareCoreWorldStatements(this.db);
    const peersStmts = preparePeersCollabStatements(this.db);
    const companyStmts = prepareCompanyStatements(this.db);
    this._stmts = { ...coreStmts, ...peersStmts, ...companyStmts };

    Object.assign(
      this,
      createCoreWorldRepo(this.db, coreStmts, { createInitialState, applyTransition }),
      createPeersCollabRepo(peersStmts),
      createCompanyRepo(companyStmts)
    );
  }

  close() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    try {
      this.db.close();
    } catch {}
  }
}
