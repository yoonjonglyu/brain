// apps/agent-backend/src/queue/job-store.ts
// SQLite WAL Persistent Store for Agent Asynchronous Jobs

import path from 'path';
import type Database from 'better-sqlite3';
import { createSqliteDatabase, resolveBackendDataDir, safeCloseDatabase } from '../infra/storage.js';
import type { AgentJob, JobStatus } from '../types.js';

export class JobStore {
  private static instance: JobStore | null = null;

  public static getInstance(dbDir?: string): JobStore {
    if (!JobStore.instance) {
      JobStore.instance = new JobStore(dbDir);
    }
    return JobStore.instance;
  }

  private _dbDir: string;
  private _db: Database.Database | null = null;

  constructor(dbDir?: string) {
    this._dbDir = resolveBackendDataDir(dbDir);
  }

  public get db(): Database.Database {
    if (!this._db) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    const dbPath = path.join(this._dbDir, 'agent_jobs.db');
    this._db = createSqliteDatabase(dbPath);

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS agent_jobs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        progress TEXT NOT NULL,
        result TEXT,
        interrupt TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        metadata TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_status ON agent_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_jobs_tenant ON agent_jobs(tenant_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_session ON agent_jobs(session_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON agent_jobs(created_at DESC);
    `);
  }

  public saveJob(job: AgentJob): AgentJob {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO agent_jobs (
        id, tenant_id, session_id, profile_id, prompt, status, progress, result, interrupt, created_at, started_at, finished_at, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      job.id,
      job.tenantId,
      job.sessionId,
      job.profileId,
      job.prompt,
      job.status,
      JSON.stringify(job.progress),
      job.result ? JSON.stringify(job.result) : null,
      job.interrupt ? JSON.stringify(job.interrupt) : null,
      job.createdAt,
      job.startedAt,
      job.finishedAt,
      job.metadata ? JSON.stringify(job.metadata) : null
    );

    return job;
  }

  public getJob(id: string): AgentJob | null {
    const row = this.db.prepare('SELECT * FROM agent_jobs WHERE id = ?').get(id) as any;
    if (!row) return null;
    return this._mapRowToJob(row);
  }

  public listJobs(filter?: {
    tenantId?: string;
    sessionId?: string;
    status?: JobStatus;
    limit?: number;
  }): AgentJob[] {
    let sql = 'SELECT * FROM agent_jobs WHERE 1=1';
    const params: any[] = [];

    if (filter?.tenantId) {
      sql += ' AND tenant_id = ?';
      params.push(filter.tenantId);
    }
    if (filter?.sessionId) {
      sql += ' AND session_id = ?';
      params.push(filter.sessionId);
    }
    if (filter?.status) {
      sql += ' AND status = ?';
      params.push(filter.status);
    }

    sql += ' ORDER BY created_at DESC';
    if (filter?.limit) {
      sql += ' LIMIT ?';
      params.push(filter.limit);
    }

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this._mapRowToJob(r));
  }

  public deleteJob(id: string): boolean {
    const res = this.db.prepare('DELETE FROM agent_jobs WHERE id = ?').run(id);
    return res.changes > 0;
  }

  /**
   * Atomically claims the oldest queued job in an IMMEDIATE SQLite transaction (R06).
   * Guarantees at most one worker pool/process can claim a given queued job.
   */
  public claimNextQueuedJob(workerId: string): AgentJob | null {
    const db = this.db;
    const tx = db.transaction((): AgentJob | null => {
      const candidate = db
        .prepare(`SELECT * FROM agent_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`)
        .get() as any;
      if (!candidate) return null;

      const now = new Date().toISOString();
      let meta: Record<string, any> = {};
      try {
        meta = candidate.metadata ? JSON.parse(candidate.metadata) : {};
      } catch {
        meta = {};
      }
      meta.claimGeneration = (Number(meta.claimGeneration) || 0) + 1;
      meta.claimedBy = workerId;
      meta.claimedAt = now;

      const progress = {
        iteration: 0,
        phase: 'starting',
        lastUpdate: now,
      };

      const info = db
        .prepare(
          `UPDATE agent_jobs
           SET status = 'running',
               started_at = ?,
               progress = ?,
               metadata = ?
           WHERE id = ? AND status = 'queued'`
        )
        .run(now, JSON.stringify(progress), JSON.stringify(meta), candidate.id);

      if (info.changes !== 1) return null;

      const claimedRow = db.prepare('SELECT * FROM agent_jobs WHERE id = ?').get(candidate.id) as any;
      return claimedRow ? this._mapRowToJob(claimedRow) : null;
    });

    return tx.immediate();
  }

  private _mapRowToJob(row: any): AgentJob {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      sessionId: row.session_id,
      profileId: row.profile_id,
      prompt: row.prompt,
      status: row.status as JobStatus,
      progress: JSON.parse(row.progress),
      result: row.result ? JSON.parse(row.result) : null,
      interrupt: row.interrupt ? JSON.parse(row.interrupt) : null,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      metadata: row.metadata ? JSON.parse(row.metadata) : {},
    };
  }

  public close(): void {
    safeCloseDatabase(this._db);
    this._db = null;
  }
}

export default JobStore;
