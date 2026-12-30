// src/modules/tasks/task-store.ts
// Enterprise-Grade SQLite Storage Engine for 24/7 Autonomous Tasks & Briefings
// Multi-process concurrency via WAL mode, ACID transactions, and zero-data-loss persistence.

import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { ensureDir } from '../../infra/fs-utils.js';
import type { AssistantTask, BriefingItem, TaskPriority, TaskStatus } from './types.js';

export class TaskStore {
  private db: Database.Database | null = null;
  private dbPath: string;

  constructor(customDbPathOrDir?: string) {
    if (customDbPathOrDir) {
      if (customDbPathOrDir.endsWith('.db') || customDbPathOrDir.endsWith('.sqlite')) {
        this.dbPath = customDbPathOrDir;
      } else {
        this.dbPath = path.join(customDbPathOrDir, 'tasks.db');
      }
    } else {
      this.dbPath = path.join(PATHS.tasks, 'tasks.db');
    }
    this._init();
  }

  private _init(): void {
    this.db = createSqliteDatabase(this.dbPath);
    this._createTables();
    this._migrateFromJsonIfEmpty();
  }

  private _createTables(): void {
    if (!this.db) return;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        priority TEXT NOT NULL,
        status TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        cron TEXT,
        deliver TEXT,
        no_agent INTEGER DEFAULT 0,
        script TEXT,
        failure_streak INTEGER DEFAULT 0,
        paused_at TEXT,
        paused_reason TEXT,
        catch_up_policy TEXT DEFAULT 'run_once',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        result TEXT,
        error TEXT,
        logs TEXT,
        metadata TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_unique_cron
        ON tasks (title)
        WHERE cron IS NOT NULL AND status != 'cancelled';

      CREATE INDEX IF NOT EXISTS idx_tasks_status_scheduled
        ON tasks (status, scheduled_at);

      CREATE TABLE IF NOT EXISTS briefings (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        tokens INTEGER DEFAULT 0,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_briefings_timestamp
        ON briefings (timestamp DESC);

      CREATE TABLE IF NOT EXISTS sensor_cooldowns (
        hash_key TEXT PRIMARY KEY,
        expires_at TEXT NOT NULL
      );
    `);
  }

  /**
   * One-time zero-downtime migration of legacy tasks.json and briefings.json data
   */
  private _migrateFromJsonIfEmpty(): void {
    if (!this.db) return;
    try {
      const count = this.db.prepare('SELECT COUNT(*) as count FROM tasks').get() as { count: number };
      if (count.count > 0) return;

      const jsonPath = path.join(path.dirname(this.dbPath), 'tasks.json');
      if (fs.existsSync(jsonPath)) {
        const rawJson = fs.readFileSync(jsonPath, 'utf-8').trim();
        if (rawJson) {
          const tasks: AssistantTask[] = JSON.parse(rawJson);
          if (Array.isArray(tasks) && tasks.length > 0) {
            logger.info(`[TaskStore] Migrating ${tasks.length} tasks from JSON to SQLite...`);
            for (const t of tasks) {
              if (t.title !== 'Guardrail Test Cron' && t.metadata?.cronName !== 'Guardrail Test Cron') {
                this.saveTask(t);
              }
            }
          }
        }
      }

      const brfJsonPath = path.join(path.dirname(this.dbPath), 'briefings.json');
      if (fs.existsSync(brfJsonPath)) {
        const rawBrf = fs.readFileSync(brfJsonPath, 'utf-8').trim();
        if (rawBrf) {
          const briefings: BriefingItem[] = JSON.parse(rawBrf);
          if (Array.isArray(briefings) && briefings.length > 0) {
            for (const b of briefings) {
              this.saveBriefing(b);
            }
          }
        }
      }

      const cooldownJsonPath = path.join(path.dirname(this.dbPath), 'sensor_cooldown.json');
      if (fs.existsSync(cooldownJsonPath)) {
        const rawCd = fs.readFileSync(cooldownJsonPath, 'utf-8').trim();
        if (rawCd) {
          const cooldowns = JSON.parse(rawCd) as Record<string, string>;
          for (const [k, exp] of Object.entries(cooldowns)) {
            if (typeof exp === 'string') {
              this.db.prepare('INSERT OR REPLACE INTO sensor_cooldowns (hash_key, expires_at) VALUES (?, ?)').run(k, exp);
            }
          }
        }
      }
    } catch (err: any) {
      logger.warn(`[TaskStore] Initial migration from JSON skipped: ${err.message}`);
    }
  }

  private _safeJsonParse<T>(val: any, fallback: T): T {
    if (val === null || val === undefined) return fallback;
    if (typeof val !== 'string') return val;
    try {
      return JSON.parse(val);
    } catch (_) {
      return fallback;
    }
  }

  private _rowToTask(row: any): AssistantTask {
    let result = row.result || null;
    if (typeof row.result === 'string' && (row.result.startsWith('{') || row.result.startsWith('['))) {
      try {
        result = JSON.parse(row.result);
      } catch (_) {
        result = row.result;
      }
    }

    return {
      id: row.id,
      title: row.title,
      prompt: row.prompt,
      profileId: row.profile_id,
      priority: row.priority as TaskPriority,
      status: row.status as TaskStatus,
      scheduledAt: row.scheduled_at,
      cron: row.cron || null,
      deliver: row.deliver || null,
      noAgent: Boolean(row.no_agent),
      script: row.script || null,
      failureStreak: row.failure_streak || 0,
      pausedAt: row.paused_at || null,
      pausedReason: row.paused_reason || null,
      catchUpPolicy: (row.catch_up_policy as 'skip' | 'run_once') || 'run_once',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      startedAt: row.started_at || null,
      finishedAt: row.finished_at || null,
      result,
      error: row.error || null,
      logs: this._safeJsonParse(row.logs, []),
      metadata: this._safeJsonParse(row.metadata, {}),
    };
  }

  public saveTask(task: AssistantTask): void {
    if (!this.db) return;
    const stmt = this.db.prepare(`
      INSERT INTO tasks (
        id, title, prompt, profile_id, priority, status, scheduled_at,
        cron, deliver, no_agent, script, failure_streak, paused_at, paused_reason,
        catch_up_policy, created_at, updated_at, started_at, finished_at,
        result, error, logs, metadata
      ) VALUES (
        @id, @title, @prompt, @profile_id, @priority, @status, @scheduled_at,
        @cron, @deliver, @no_agent, @script, @failure_streak, @paused_at, @paused_reason,
        @catch_up_policy, @created_at, @updated_at, @started_at, @finished_at,
        @result, @error, @logs, @metadata
      )
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        prompt = excluded.prompt,
        profile_id = excluded.profile_id,
        priority = excluded.priority,
        status = excluded.status,
        scheduled_at = excluded.scheduled_at,
        cron = excluded.cron,
        deliver = excluded.deliver,
        no_agent = excluded.no_agent,
        script = excluded.script,
        failure_streak = excluded.failure_streak,
        paused_at = excluded.paused_at,
        paused_reason = excluded.paused_reason,
        catch_up_policy = excluded.catch_up_policy,
        updated_at = excluded.updated_at,
        started_at = excluded.started_at,
        finished_at = excluded.finished_at,
        result = excluded.result,
        error = excluded.error,
        logs = excluded.logs,
        metadata = excluded.metadata
    `);

    stmt.run({
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      profile_id: task.profileId,
      priority: task.priority,
      status: task.status,
      scheduled_at: task.scheduledAt,
      cron: task.cron || null,
      deliver: task.deliver || null,
      no_agent: task.noAgent ? 1 : 0,
      script: task.script || null,
      failure_streak: task.failureStreak || 0,
      paused_at: task.pausedAt || null,
      paused_reason: task.pausedReason || null,
      catch_up_policy: task.catchUpPolicy || 'run_once',
      created_at: task.createdAt,
      updated_at: task.updatedAt || new Date().toISOString(),
      started_at: task.startedAt || null,
      finished_at: task.finishedAt || null,
      result: typeof task.result === 'object' ? JSON.stringify(task.result) : task.result || null,
      error: task.error || null,
      logs: JSON.stringify(task.logs || []),
      metadata: JSON.stringify(task.metadata || {}),
    });
  }

  /**
   * Conditionally saves a running task's terminal/next state only if it still exists in 'running' status
   * and matches the expected claimGeneration (if provided). Prevents cancelled or deleted tasks from being resurrected (R03/R04).
   */
  public saveTaskIfRunning(task: AssistantTask, expectedGeneration?: number): boolean {
    if (!this.db) return false;
    const db = this.db;
    const tx = db.transaction((): boolean => {
      const existing = db.prepare('SELECT status, metadata FROM tasks WHERE id = ?').get(task.id) as
        | { status: string; metadata: string }
        | undefined;
      if (!existing || existing.status !== 'running') {
        return false;
      }
      if (typeof expectedGeneration === 'number') {
        let existingGen = 0;
        try {
          const parsed = existing.metadata ? JSON.parse(existing.metadata) : {};
          existingGen = Number(parsed?.claimGeneration ?? 0);
        } catch {
          existingGen = 0;
        }
        if (existingGen !== expectedGeneration) {
          return false;
        }
      }

      const info = db.prepare(`
        UPDATE tasks SET
          title = @title,
          prompt = @prompt,
          profile_id = @profile_id,
          priority = @priority,
          status = @status,
          scheduled_at = @scheduled_at,
          cron = @cron,
          deliver = @deliver,
          no_agent = @no_agent,
          script = @script,
          failure_streak = @failure_streak,
          paused_at = @paused_at,
          paused_reason = @paused_reason,
          catch_up_policy = @catch_up_policy,
          updated_at = @updated_at,
          started_at = @started_at,
          finished_at = @finished_at,
          result = @result,
          error = @error,
          logs = @logs,
          metadata = @metadata
        WHERE id = @id AND status = 'running'
      `).run({
        id: task.id,
        title: task.title,
        prompt: task.prompt,
        profile_id: task.profileId,
        priority: task.priority,
        status: task.status,
        scheduled_at: task.scheduledAt,
        cron: task.cron || null,
        deliver: task.deliver || null,
        no_agent: task.noAgent ? 1 : 0,
        script: task.script || null,
        failure_streak: task.failureStreak || 0,
        paused_at: task.pausedAt || null,
        paused_reason: task.pausedReason || null,
        catch_up_policy: task.catchUpPolicy || 'run_once',
        updated_at: task.updatedAt || new Date().toISOString(),
        started_at: task.startedAt || null,
        finished_at: task.finishedAt || null,
        result: typeof task.result === 'object' ? JSON.stringify(task.result) : task.result || null,
        error: task.error || null,
        logs: JSON.stringify(task.logs || []),
        metadata: JSON.stringify(task.metadata || {}),
      });
      return info.changes === 1;
    });
    return tx();
  }

  /**
   * Narrowly merges metadata fields into an existing task row without altering status or recreating deleted rows (R03/R11).
   */
  public patchTaskMetadata(id: string, patch: Record<string, any>): boolean {
    if (!this.db) return false;
    const db = this.db;
    const tx = db.transaction((): boolean => {
      const existing = db.prepare('SELECT metadata FROM tasks WHERE id = ?').get(id) as
        | { metadata: string }
        | undefined;
      if (!existing) return false;
      let currentMeta: Record<string, any> = {};
      try {
        currentMeta = existing.metadata ? JSON.parse(existing.metadata) : {};
      } catch {
        currentMeta = {};
      }
      const merged = { ...currentMeta, ...patch };
      const info = db
        .prepare('UPDATE tasks SET metadata = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(merged), new Date().toISOString(), id);
      return info.changes === 1;
    });
    return tx();
  }

  public getTask(id: string): AssistantTask | null {
    if (!this.db) return null;
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    return row ? this._rowToTask(row) : null;
  }

  public findActiveCronByName(name: string): AssistantTask | null {
    if (!this.db) return null;
    const row = this.db.prepare(`
      SELECT * FROM tasks
      WHERE (title = ? OR json_extract(metadata, '$.cronName') = ?)
        AND cron IS NOT NULL
        AND status != 'cancelled'
      LIMIT 1
    `).get(name, name);
    return row ? this._rowToTask(row) : null;
  }

  public findPendingOneOffTask(title: string, prompt: string): AssistantTask | null {
    if (!this.db) return null;
    const row = this.db.prepare(`
      SELECT * FROM tasks
      WHERE title = ? AND prompt = ? AND cron IS NULL AND (status = 'pending' OR status = 'running')
      LIMIT 1
    `).get(title, prompt);
    return row ? this._rowToTask(row) : null;
  }

  public listTasks(filter: { status?: TaskStatus; profileId?: string } = {}): AssistantTask[] {
    if (!this.db) return [];
    let query = 'SELECT * FROM tasks WHERE 1=1';
    const params: any[] = [];

    if (filter.status) {
      query += ' AND status = ?';
      params.push(filter.status);
    }
    if (filter.profileId) {
      query += ' AND profile_id = ?';
      params.push(filter.profileId);
    }

    query += ` ORDER BY
      CASE priority
        WHEN 'critical' THEN 4
        WHEN 'high' THEN 3
        WHEN 'normal' THEN 2
        WHEN 'low' THEN 1
        ELSE 2
      END DESC,
      scheduled_at ASC
    `;

    const rows = this.db.prepare(query).all(...params);
    return rows.map((r) => this._rowToTask(r));
  }

  /**
   * Atomically claims 1 highest-priority executable task inside a SQLite transaction to prevent duplicate execution across multi-process workers.
   */
  public claimNextDueTask(nowIso: string, workerPid: number, manualTaskId: string | null = null): AssistantTask | null {
    if (!this.db) return null;
    const db = this.db;
    const claimTx = db.transaction((): AssistantTask | null => {
      const candidates = db.prepare(`
        SELECT * FROM tasks
        WHERE status = 'pending'
          AND (scheduled_at <= ? OR id = ?)
          AND (? IS NULL OR id = ?)
          AND COALESCE(json_extract(metadata, '$.interrupted'), 0) = 0
        ORDER BY
          CASE priority
            WHEN 'critical' THEN 4
            WHEN 'high' THEN 3
            WHEN 'normal' THEN 2
            WHEN 'low' THEN 1
            ELSE 2
          END DESC,
          scheduled_at ASC
        LIMIT 50
      `).all(nowIso, manualTaskId, manualTaskId, manualTaskId) as any[];

      if (!candidates || candidates.length === 0) return null;

      let candidate: any = null;
      let meta: Record<string, any> = {};
      const depCheckStmt = db.prepare('SELECT status FROM tasks WHERE id = ?');

      for (const row of candidates) {
        let parsedMeta: Record<string, any> = {};
        try {
          parsedMeta = row.metadata ? JSON.parse(row.metadata) : {};
        } catch {
          parsedMeta = {};
        }
        const deps: string[] = Array.isArray(parsedMeta.dependsOn)
          ? parsedMeta.dependsOn.filter((d: any) => typeof d === 'string' && d.trim())
          : [];
        if (deps.length > 0) {
          let blocked = false;
          for (const depId of deps) {
            const depRow = depCheckStmt.get(depId) as { status: string } | undefined;
            if (!depRow || depRow.status !== 'completed') {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;
        }
        candidate = row;
        meta = parsedMeta;
        break;
      }

      if (!candidate) return null;
      meta.workerPid = workerPid;
      meta.heartbeatAt = nowIso;
      meta.claimGeneration = (Number(meta.claimGeneration) || 0) + 1;
      meta.ownerId = crypto.randomUUID();
      const leaseMs = Math.max(60_000, Number(meta.leaseDurationMs) || 15 * 60 * 1000);
      meta.leaseExpiresAt = new Date(Date.parse(nowIso) + leaseMs).toISOString();
      meta.occurrenceKey = `${candidate.id}@${candidate.scheduled_at}`;

      const info = db.prepare(`
        UPDATE tasks
        SET status = 'running',
            started_at = ?,
            updated_at = ?,
            metadata = ?
        WHERE id = ? AND status = 'pending'
      `).run(nowIso, nowIso, JSON.stringify(meta), candidate.id);

      if (info.changes !== 1) return null;

      const updatedRow = db.prepare('SELECT * FROM tasks WHERE id = ?').get(candidate.id);
      return updatedRow ? this._rowToTask(updatedRow) : null;
    });

    return claimTx();
  }

  /**
   * Renews leaseExpiresAt and heartbeatAt for an actively running task matching expected claimGeneration (R04).
   */
  public renewTaskLease(id: string, claimGeneration: number, leaseMs = 15 * 60 * 1000): boolean {
    if (!this.db) return false;
    const db = this.db;
    const tx = db.transaction((): boolean => {
      const existing = db.prepare('SELECT status, metadata FROM tasks WHERE id = ?').get(id) as
        | { status: string; metadata: string }
        | undefined;
      if (!existing || existing.status !== 'running') return false;
      let meta: Record<string, any> = {};
      try {
        meta = existing.metadata ? JSON.parse(existing.metadata) : {};
      } catch {
        meta = {};
      }
      if (Number(meta.claimGeneration ?? 0) !== claimGeneration) return false;
      const now = Date.now();
      meta.heartbeatAt = new Date(now).toISOString();
      meta.leaseExpiresAt = new Date(now + Math.max(60_000, leaseMs)).toISOString();
      const info = db
        .prepare(`UPDATE tasks SET metadata = ?, updated_at = ? WHERE id = ? AND status = 'running'`)
        .run(JSON.stringify(meta), meta.heartbeatAt, id);
      return info.changes === 1;
    });
    return tx();
  }

  public listCronJobs(): AssistantTask[] {
    if (!this.db) return [];
    const rows = this.db.prepare(`
      SELECT * FROM tasks
      WHERE cron IS NOT NULL AND status != 'cancelled'
      ORDER BY scheduled_at ASC
    `).all();
    return rows.map((r) => this._rowToTask(r));
  }

  public deleteTask(id: string): AssistantTask | null {
    if (!this.db) return null;
    const task = this.getTask(id);
    if (!task) return null;
    this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    return task;
  }

  public clearTasks(statuses: TaskStatus[] = ['completed', 'cancelled', 'failed']): number {
    if (!this.db || statuses.length === 0) return 0;
    const placeholders = statuses.map(() => '?').join(',');
    const info = this.db.prepare(`DELETE FROM tasks WHERE status IN (${placeholders})`).run(...statuses);
    return info.changes;
  }

  public archiveOldTasks(retentionDays: number = 30): number {
    if (!this.db) return 0;
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const info = this.db.prepare(`
      DELETE FROM tasks
      WHERE cron IS NULL
        AND status IN ('completed', 'cancelled', 'failed')
        AND (finished_at < ? OR (finished_at IS NULL AND updated_at < ?))
    `).run(cutoff, cutoff);
    return info.changes;
  }

  public saveBriefing(briefing: BriefingItem): void {
    if (!this.db) return;
    this.db.prepare(`
      INSERT OR REPLACE INTO briefings (id, task_id, title, status, summary, tokens, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      briefing.id,
      briefing.taskId,
      briefing.title,
      briefing.status,
      briefing.summary,
      briefing.tokens || 0,
      briefing.timestamp || new Date().toISOString()
    );
  }

  public getBriefings(limit: number = 20): BriefingItem[] {
    if (!this.db) return [];
    const rows = this.db.prepare(`
      SELECT * FROM briefings
      ORDER BY timestamp DESC
      LIMIT ?
    `).all(limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      taskId: r.task_id,
      title: r.title,
      status: r.status as TaskStatus,
      summary: r.summary,
      tokens: r.tokens || 0,
      timestamp: r.timestamp,
    }));
  }

  public isCoolingDown(hashKey: string): boolean {
    if (!this.db) return false;
    const row = this.db.prepare('SELECT expires_at FROM sensor_cooldowns WHERE hash_key = ?').get(hashKey) as { expires_at: string } | undefined;
    if (!row) return false;
    if (new Date(row.expires_at).getTime() > Date.now()) {
      return true;
    }
    this.db.prepare('DELETE FROM sensor_cooldowns WHERE hash_key = ?').run(hashKey);
    return false;
  }

  public markCooldown(hashKey: string, durationMs: number): void {
    if (!this.db) return;
    const expiresAt = new Date(Date.now() + durationMs).toISOString();
    this.db.prepare('INSERT OR REPLACE INTO sensor_cooldowns (hash_key, expires_at) VALUES (?, ?)').run(hashKey, expiresAt);
  }

  public close(): void {
    safeCloseDatabase(this.db, 'TaskStore');
    this.db = null;
  }
}

export default TaskStore;
