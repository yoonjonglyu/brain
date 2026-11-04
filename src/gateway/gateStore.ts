/**
 * GateStore - SQLite WAL backed storage with file fallback for deployment gates.
 */

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import config from '../infra/config';

export interface GateStoreOptions {
  dataDir?: string;
}

export interface GateRecord {
  gateId: string;
  status: string;
  pipelineName?: string;
  stageName?: string;
  [key: string]: any;
}

/**
 * GateStore class for persisting gate records in SQLite with WAL concurrency.
 */
export class GateStore {
  public dataDir: string;
  public gatesDir: string;
  public approvalsDir: string;
  private _db: Database.Database | null = null;

  constructor(options: GateStoreOptions = {}) {
    this.dataDir =
      options.dataDir || path.join(config.get('paths.data', './data'), 'gateway');
    this.gatesDir = path.join(this.dataDir, 'gates');
    this.approvalsDir = path.join(this.dataDir, 'approvals');
    this._ensureDirectories();
    this._initDb();
  }

  private _ensureDirectories(): void {
    for (const dir of [this.dataDir, this.gatesDir, this.approvalsDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  }

  private _initDb(): void {
    const dbPath = path.join(this.dataDir, 'gateway.db');
    this._db = new Database(dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.pragma('busy_timeout = 5000');
    this._db.pragma('synchronous = NORMAL');

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS gates (
        gate_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        pipeline_name TEXT,
        stage_name TEXT,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gates_status ON gates(status);

      CREATE TABLE IF NOT EXISTS gate_audits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        gate_id TEXT NOT NULL,
        data TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gate_audits_id ON gate_audits(gate_id);
    `);

    this._migrateLegacyFiles();
  }

  private _migrateLegacyFiles(): void {
    if (!this._db || !fs.existsSync(this.gatesDir)) return;
    try {
      const files = fs.readdirSync(this.gatesDir).filter((f) => f.endsWith('.json'));
      for (const f of files) {
        const gid = f.replace('.json', '');
        const existing = this._db.prepare('SELECT gate_id FROM gates WHERE gate_id = ?').get(gid);
        if (!existing) {
          const raw = fs.readFileSync(path.join(this.gatesDir, f), 'utf-8');
          const gate: GateRecord = JSON.parse(raw);
          this.write(gate);
        }
      }
    } catch (_) {}
  }

  close(): void {
    if (this._db) {
      try { this._db.close(); } catch (_) {}
      this._db = null;
    }
  }

  read(gateId: string): GateRecord {
    if (this._db) {
      try {
        const row = this._db.prepare('SELECT data FROM gates WHERE gate_id = ?').get(gateId) as { data: string } | undefined;
        if (row && row.data) {
          return JSON.parse(row.data);
        }
      } catch (_) {}
    }

    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Gate ${gateId} not found`);
    }
    const gate = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (this._db) {
      try { this.write(gate); } catch (_) {}
    }
    return gate;
  }

  write(gate: GateRecord): void {
    const now = new Date().toISOString();
    if (this._db) {
      try {
        this._db.prepare(`
          INSERT INTO gates (gate_id, status, pipeline_name, stage_name, data, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(gate_id) DO UPDATE SET
            status = excluded.status,
            pipeline_name = excluded.pipeline_name,
            stage_name = excluded.stage_name,
            data = excluded.data,
            updated_at = excluded.updated_at
        `).run(
          gate.gateId,
          gate.status || 'pending',
          gate.pipelineName || null,
          gate.stageName || null,
          JSON.stringify(gate),
          now
        );
        return;
      } catch (_) {}
    }

    // Fallback to file only if SQLite is unavailable
    try {
      const filePath = path.join(this.gatesDir, `${gate.gateId}.json`);
      fs.writeFileSync(filePath, JSON.stringify(gate, null, 2));
    } catch (_) {}
  }

  delete(gateId: string): boolean {
    let deleted = false;
    if (this._db) {
      try {
        const info = this._db.prepare('DELETE FROM gates WHERE gate_id = ?').run(gateId);
        if (info.changes > 0) deleted = true;
      } catch (_) {}
    }

    const filePath = path.join(this.gatesDir, `${gateId}.json`);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        deleted = true;
      } catch (_) {}
    }
    return deleted;
  }

  list(status?: string): GateRecord[] {
    if (this._db) {
      try {
        let query = 'SELECT data FROM gates';
        const params: any[] = [];
        if (status) {
          query += ' WHERE status = ?';
          params.push(status);
        }
        query += ' ORDER BY updated_at DESC';
        const rows = this._db.prepare(query).all(...params) as { data: string }[];
        return rows.map((r) => JSON.parse(r.data));
      } catch (_) {}
    }

    const files = fs
      .readdirSync(this.gatesDir)
      .filter((f) => f.endsWith('.json'));
    const gates: GateRecord[] = files.map((f) =>
      JSON.parse(fs.readFileSync(path.join(this.gatesDir, f), 'utf-8')),
    );
    return status ? gates.filter((g) => g.status === status) : gates;
  }

  appendAudit(record: any): void {
    const now = new Date().toISOString();
    if (this._db) {
      try {
        this._db.prepare(`
          INSERT INTO gate_audits (gate_id, data, timestamp)
          VALUES (?, ?, ?)
        `).run(record.gateId || 'unknown', JSON.stringify(record), now);
        return;
      } catch (_) {}
    }

    const fileName = `${record.gateId}_${Date.now()}.json`;
    try {
      fs.writeFileSync(
        path.join(this.approvalsDir, fileName),
        JSON.stringify(record, null, 2),
      );
    } catch (_) {}
  }
}

export default GateStore;
module.exports = GateStore;

