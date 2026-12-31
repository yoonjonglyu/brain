import path from 'path';
import type Database from 'better-sqlite3';
import { createSqliteDatabase, resolveBackendDataDir, safeCloseDatabase } from '../infra/storage.js';
import type { AgentJob, JobStatus } from '../types.js';
import type { JobResumeOptions } from './job-executor.js';

export const isTerminalJobStatus = (status: JobStatus): boolean =>
  status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'uncertain';

export type ApprovalIntent = JobResumeOptions & {
  decidedAt: string;
  phase: 'recorded' | 'claimed' | 'settled';
  generation?: number;
  outcome?: string;
};

const RESERVED_KEY = /^(claim|lease|approvalIntent|pendingResume|lastConsumedResume|cancel|executionOutcome|recovery|rejectSync|revision)/;
export function sanitizeJobMetadata(metadata?: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(metadata || {}).filter(([key]) => !RESERVED_KEY.test(key)));
}

export class JobStore {
  private static instance: JobStore | null = null;
  public static getInstance(dbDir?: string): JobStore {
    if (!JobStore.instance) JobStore.instance = new JobStore(dbDir);
    return JobStore.instance;
  }

  private _dbDir: string;
  private _db: Database.Database | null = null;
  constructor(dbDir?: string) { this._dbDir = resolveBackendDataDir(dbDir); }

  public get db(): Database.Database {
    if (!this._db) this._initDb();
    return this._db!;
  }

  private _initDb(): void {
    this._db = createSqliteDatabase(path.join(this._dbDir, 'agent_jobs.db'));
    const db = this._db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_jobs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, session_id TEXT NOT NULL,
        profile_id TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL,
        progress TEXT NOT NULL, result TEXT, interrupt TEXT, created_at TEXT NOT NULL,
        started_at TEXT, finished_at TEXT, metadata TEXT, revision INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON agent_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_jobs_tenant ON agent_jobs(tenant_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_session ON agent_jobs(session_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON agent_jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_session_state ON agent_jobs(tenant_id,session_id,status);
    `);
    // Two processes may open an existing DB at the same time.
    db.transaction(() => {
      const cols = db.prepare('PRAGMA table_info(agent_jobs)').all() as Array<{name:string}>;
      if (!cols.some(col => col.name === 'revision')) {
        db.exec('ALTER TABLE agent_jobs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
      }
    }).immediate();
  }

  /** Insert only: an existing or deleted identity is never resurrected by a stale update. */
  public saveJob(job: AgentJob): AgentJob {
    this.db.prepare(`
      INSERT INTO agent_jobs (
        id, tenant_id, session_id, profile_id, prompt, status, progress, result, interrupt,
        created_at, started_at, finished_at, metadata, revision
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      job.id, job.tenantId, job.sessionId, job.profileId, job.prompt, job.status,
      JSON.stringify(job.progress), job.result ? JSON.stringify(job.result) : null,
      job.interrupt ? JSON.stringify(job.interrupt) : null, job.createdAt, job.startedAt,
      job.finishedAt, JSON.stringify(job.metadata || {})
    );
    return { ...job, revision: 0 };
  }

  public getJob(id: string): AgentJob | null {
    const row = this.db.prepare('SELECT * FROM agent_jobs WHERE id = ?').get(id);
    return row ? this._mapRowToJob(row) : null;
  }

  public listJobs(filter?: { tenantId?: string; sessionId?: string; status?: JobStatus; limit?: number }): AgentJob[] {
    let sql = 'SELECT * FROM agent_jobs WHERE 1=1';
    const params: any[] = [];
    if (filter?.tenantId) { sql += ' AND tenant_id = ?'; params.push(filter.tenantId); }
    if (filter?.sessionId) { sql += ' AND session_id = ?'; params.push(filter.sessionId); }
    if (filter?.status) { sql += ' AND status = ?'; params.push(filter.status); }
    sql += ' ORDER BY created_at DESC';
    if (filter?.limit) { sql += ' LIMIT ?'; params.push(filter.limit); }
    return this.db.prepare(sql).all(...params).map(row => this._mapRowToJob(row));
  }

  public deleteJob(id: string): boolean {
    return this.db.prepare('DELETE FROM agent_jobs WHERE id = ?').run(id).changes > 0;
  }

  private writeJob(current: AgentJob, next: AgentJob): AgentJob | null {
    const rev = current.revision ?? 0;
    const info = this.db.prepare(`
      UPDATE agent_jobs SET status=?, progress=?, result=?, interrupt=?, started_at=?,
      finished_at=?, metadata=?, revision=revision+1
      WHERE id=? AND revision=?
    `).run(next.status, JSON.stringify(next.progress), next.result ? JSON.stringify(next.result) : null,
      next.interrupt ? JSON.stringify(next.interrupt) : null, next.startedAt, next.finishedAt,
      JSON.stringify(next.metadata || {}), current.id, rev);
    return info.changes === 1 ? { ...next, revision: rev + 1 } : null;
  }

  /**
   * All mutations read/validate/write under an IMMEDIATE transaction. A callback returning
   * null loses the transition. Never perform external side effects inside the transaction.
   */
  private mutate(id: string, fn: (job: AgentJob) => AgentJob | null): AgentJob | null {
    return this.db.transaction(() => {
      const current = this.getJob(id);
      if (!current || isTerminalJobStatus(current.status)) return null;
      const next = fn({ ...current, metadata: { ...current.metadata } });
      return next ? this.writeJob(current, next) : null;
    }).immediate();
  }

  /** Compatibility path for detached snapshots; must present the revision read from the DB. */
  public updateJob(job: AgentJob): AgentJob | null {
    return this.mutate(job.id, current =>
      job.revision === current.revision ? {
        ...current, status: job.status, progress: job.progress, result: job.result,
        interrupt: job.interrupt, startedAt: job.startedAt, finishedAt: job.finishedAt,
        metadata: job.metadata,
      } : null);
  }

  /** Fence every worker update by owner, generation, active state, and unexpired lease. */
  public mutateClaim(
    claim: AgentJob,
    fn: (latest: AgentJob) => AgentJob | null,
    nowMs?: number
  ): AgentJob | null {
    return this.mutate(claim.id, current => {
      // BEGIN IMMEDIATE may have waited longer than the remaining lease.
      const now = nowMs ?? Date.now();
      if (current.status !== 'running' || current.metadata?.claimedBy !== claim.metadata?.claimedBy ||
          !current.metadata?.claimedBy || current.metadata?.claimGeneration !== claim.metadata?.claimGeneration ||
          !current.metadata?.claimGeneration ||
          !(Date.parse(current.metadata?.leaseExpiresAt || '') > now)) return null;
      return fn(current);
    });
  }

  public renewClaim(claim: AgentJob, leaseMs: number, nowMs?: number): boolean {
    return Boolean(this.mutateClaim(claim, current => ({
      ...current, metadata: { ...current.metadata, leaseExpiresAt: new Date((nowMs ?? Date.now()) + leaseMs).toISOString() },
    }), nowMs));
  }

  /** Lease claim; same-session jobs cannot run while a prior turn is active, awaiting approval, or uncertain. */
  public claimNextQueuedJob(workerId: string, leaseMs = 60_000, clockMs?: number): AgentJob | null {
    return this.db.transaction(() => {
      const candidate = this.db.prepare(`
        SELECT j.* FROM agent_jobs j
        WHERE j.status = 'queued'
          AND NOT EXISTS (
            SELECT 1 FROM agent_jobs b WHERE b.id != j.id
              AND b.tenant_id = j.tenant_id AND b.session_id = j.session_id
              AND b.status IN ('running','streaming','awaiting_approval','uncertain')
          )
          AND (
            json_extract(j.metadata, '$.approvalIntent.phase') = 'recorded'
            OR NOT EXISTS (
              SELECT 1 FROM agent_jobs p WHERE p.id != j.id
                AND p.tenant_id = j.tenant_id AND p.session_id = j.session_id
                AND p.status = 'queued' AND json_extract(p.metadata, '$.approvalIntent.phase') = 'recorded'
            )
          )
        ORDER BY CASE WHEN json_extract(j.metadata, '$.approvalIntent.phase') = 'recorded' THEN 0 ELSE 1 END,
          j.created_at ASC, j.id ASC LIMIT 1
      `).get();
      if (!candidate) return null;
      const current = this._mapRowToJob(candidate);
      const nowMs = clockMs ?? Date.now();
      const now = new Date(nowMs).toISOString();
      const meta = { ...current.metadata };
      const generation = (Number(meta.claimGeneration) || 0) + 1;
      const intent = meta.approvalIntent as ApprovalIntent | undefined;
      if (intent?.phase === 'recorded') {
        if (!current.interrupt || intent.interruptId !== current.interrupt.interruptId || typeof intent.approved !== 'boolean') {
          this.writeJob(current, this.makeUncertain(current, 'Invalid durable approval intent', now));
          return null;
        }
        meta.approvalIntent = { ...intent, phase: 'claimed', generation };
      } else if (current.startedAt || meta.pendingResume || meta.lastConsumedResumeInterruptId || intent) {
        // Legacy requeued rows lack a verifiable resume decision; do not replay the original prompt.
        this.writeJob(current, this.makeUncertain(current, 'Legacy or inconsistent replay state; manual reconciliation required', now));
        return null;
      }
      const next: AgentJob = {
        ...current, status: 'running', startedAt: now, finishedAt: null,
        progress: { iteration: 0, phase: 'starting', lastUpdate: now },
        metadata: { ...meta, claimGeneration: generation, claimedBy: workerId, claimedAt: now,
          leaseExpiresAt: new Date(nowMs + leaseMs).toISOString() },
      };
      return this.writeJob(current, next);
    }).immediate();
  }

  /** Approval and rejection are durable intent transitions before the executor is contacted. */
  public decideApproval(id: string, interruptId: string, decision: Omit<JobResumeOptions, 'interruptId'>): AgentJob | null {
    if (typeof decision.approved !== 'boolean' ||
        (decision.scope !== undefined && !['once', 'session'].includes(decision.scope))) return null;
    return this.mutate(id, current => {
      if (current.status !== 'awaiting_approval' || !current.interrupt ||
          interruptId !== current.interrupt.interruptId) return null;
      const intent: ApprovalIntent = {
        ...decision, interruptId: current.interrupt.interruptId,
        decidedAt: new Date().toISOString(), phase: 'recorded',
      };
      return { ...current, status: 'queued', metadata: { ...current.metadata, approvalIntent: intent },
        progress: { ...current.progress, phase: 'decision_recorded', lastUpdate: intent.decidedAt } };
    });
  }

  private makeUncertain(job: AgentJob, reason: string, now: string): AgentJob {
    return {
      ...job, status: 'uncertain', finishedAt: now,
      result: { output: reason, error: reason },
      metadata: { ...job.metadata, executionOutcome: 'uncertain', recoveryReason: reason },
      progress: { ...job.progress, phase: 'uncertain', lastUpdate: now },
    };
  }

  /** Reconcile a dead owner into uncertainty; an effectful turn is never automatically replayed. */
  public recoverStaleJobs(nowMs = Date.now()): AgentJob[] {
    return this.db.transaction(() => {
      const rows = this.db.prepare(`
        SELECT * FROM agent_jobs WHERE status IN ('running','streaming')
        OR (status='queued' AND (
          started_at IS NOT NULL OR json_extract(metadata, '$.approvalIntent') IS NOT NULL
          OR json_extract(metadata, '$.pendingResume') IS NOT NULL
          OR json_extract(metadata, '$.lastConsumedResumeInterruptId') IS NOT NULL
        ))
      `).all();
      const result: AgentJob[] = [];
      for (const row of rows) {
        const job = this._mapRowToJob(row);
        let reason: string;
        if (job.status === 'queued') {
          const intent = job.metadata?.approvalIntent as ApprovalIntent | undefined;
          if (intent?.phase === 'recorded') {
            if (job.interrupt && intent.interruptId === job.interrupt.interruptId && typeof intent.approved === 'boolean') continue;
            reason = 'Invalid durable approval intent; manual reconciliation required.';
          } else {
            if (!job.startedAt && !job.metadata?.pendingResume && !job.metadata?.lastConsumedResumeInterruptId && !intent) continue;
            reason = 'Legacy or inconsistent replay state; manual reconciliation required.';
          }
        } else {
          const expiry = Date.parse(job.metadata?.leaseExpiresAt || '');
          if (Number.isFinite(expiry) && expiry > nowMs) continue;
          reason = 'Worker lease missing or expired; prior execution may have had effects. Verify external state before retry.';
        }
        const next = this.writeJob(job, this.makeUncertain(job, reason, new Date(nowMs).toISOString()));
        if (next) result.push(next);
      }
      return result;
    }).immediate();
  }

  public abandonClaim(claim: AgentJob, reason: string): AgentJob | null {
    return this.mutateClaim(claim, latest => this.makeUncertain(latest, reason, new Date().toISOString()));
  }

  public cancelJob(id: string, reason: string): AgentJob | null {
    return this.mutate(id, current => {
      const now = new Date().toISOString();
      const uncertain = current.status !== 'queued' || Boolean(current.interrupt || current.startedAt || current.metadata?.approvalIntent || current.metadata?.pendingResume || current.metadata?.lastConsumedResumeInterruptId);
      const next: AgentJob = uncertain
        ? this.makeUncertain(current, 'Cancellation requested; prior execution or interruption state is unconfirmed.', now)
        : { ...current, status: 'cancelled', finishedAt: now, result: { output: `Job cancelled: ${reason}`, error: reason },
            progress: { ...current.progress, phase: 'cancelled', lastUpdate: now } };
      return { ...next, metadata: { ...next.metadata, cancelRequestedAt: now, cancelReason: reason,
        cancelAcknowledged: !uncertain } };
    });
  }

  private _mapRowToJob(row: any): AgentJob {
    return {
      id: row.id, tenantId: row.tenant_id, sessionId: row.session_id, profileId: row.profile_id,
      prompt: row.prompt, status: row.status as JobStatus, progress: JSON.parse(row.progress),
      result: row.result ? JSON.parse(row.result) : null,
      interrupt: row.interrupt ? JSON.parse(row.interrupt) : null,
      createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
      metadata: row.metadata ? JSON.parse(row.metadata) : {}, revision: row.revision,
    };
  }

  public close(): void { safeCloseDatabase(this._db); this._db = null; }
}

export default JobStore;