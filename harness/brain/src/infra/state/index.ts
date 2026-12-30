// state/index.ts
// Enterprise SQLite WAL Session & State Storage Engine
// Multi-process concurrency, O(1) indexed interrupt lookups, and ACID transactions.

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../sqlite.js';
import config from '../config/index.js';
import PATHS from '../paths.js';
import logger from '../log/index.js';
import { ensureDir, readJson, cloneDeep } from '../fs-utils.js';
import { TtlLruCache } from '../cache/lru-cache.js';
import type { Session } from 'types';

export interface SessionSummary {
  sessionId: string;
  channel: string;
  tenantId: string | null;
  profileId: string;
  activeModel: string;
  turnCount: number;
  totalTokensUsed: number;
  totalApiCalls: number;
  updatedAt: string | null;
  hasInterrupt: boolean;
  lastInput: string;
}

import {
  backfillSessionMetadata,
  extractSessionMeta,
  inferSessionChannel,
  initSessionsSchema,
  migrateLegacySessionFiles,
  normalizeSessionSchema,
  preparePersistableSession,
} from './session-schema.js';

export class StateManager {
  private static instance: StateManager | null = null;

  public static getInstance(stateDir?: string): StateManager {
    if (!StateManager.instance) {
      StateManager.instance = new StateManager(stateDir);
    } else if (stateDir && StateManager.instance._stateDir !== stateDir) {
      StateManager.instance.setStateDir(stateDir);
    }
    return StateManager.instance;
  }

  private _stateDir?: string;
  private _db: Database.Database | null = null;

  get stateDir(): string {
    return this._stateDir || PATHS.sessions;
  }
  set stateDir(dir: string) {
    safeCloseDatabase(this._db, 'StateManager');
    this._db = null;
    this._stateDir = dir;
  }

  private static readonly MAX_PROFILE_HISTORY_TURNS = 60;
  private static readonly TRIMMED_PROFILE_HISTORY_TURNS = 40;
  private static readonly WAL_CHECKPOINT_WRITE_INTERVAL = 25;

  public pendingFlushes: Map<string, Session>;
  private _flushTimers: Map<string, NodeJS.Timeout>;
  private _sessionCache: TtlLruCache<string, Session>;
  private _writesSinceCheckpoint = 0;
  public flushTimeout: number;

  constructor(stateDir?: string) {
    if (stateDir) {
      this._stateDir = stateDir;
    }
    this.pendingFlushes = new Map(); // Debounce flush queue
    this._flushTimers = new Map();
    this._sessionCache = new TtlLruCache<string, Session>({
      maxEntries: 64,
      defaultTtlMs: 60_000,
      cloneOnRead: true,
      cloneOnWrite: true,
    });
    this.flushTimeout = 100; // 100ms
    this.ensureDirExists();
    this._setupProcessHooks();
  }

  private get db(): Database.Database {
    if (!this._db || (this._db as any).open === false) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    const dbPath = path.join(this.stateDir, 'sessions.db');
    this._db = createSqliteDatabase(dbPath);
    initSessionsSchema(this._db);
    backfillSessionMetadata(this._db);
    migrateLegacySessionFiles(this._db, this.stateDir);
  }

  ensureDirExists(): void {
    ensureDir(this.stateDir);
  }

  close(): void {
    for (const timer of this._flushTimers.values()) {
      clearTimeout(timer);
    }
    this._flushTimers.clear();
    safeCloseDatabase(this._db, 'StateManager');
    this._db = null;
  }

  public flushPendingDetailed(): {
    attempted: number;
    flushed: number;
    failed: Array<{ sessionId: string; error: string }>;
  } {
    for (const timer of this._flushTimers.values()) {
      clearTimeout(timer);
    }
    this._flushTimers.clear();
    const entries = Array.from(this.pendingFlushes.entries());
    this.pendingFlushes.clear();
    let flushed = 0;
    const failed: Array<{ sessionId: string; error: string }> = [];
    for (const [sid, session] of entries) {
      try {
        this.saveSessionSync(session, true);
        flushed++;
      } catch (err: any) {
        const msg = err?.message || String(err);
        failed.push({ sessionId: sid, error: msg });
        logger.error(`[StateManager] Pending flush failed for session ${sid}: ${msg}`);
      }
    }
    return { attempted: entries.length, flushed, failed };
  }

  public flushPending(): number {
    return this.flushPendingDetailed().flushed;
  }

  public getHotCacheStats() {
    return this._sessionCache.getStats();
  }

  public clearHotCache(): void {
    this._sessionCache.clear();
  }

  public checkpointWal(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): boolean {
    if (!this._db || (this._db as any).open === false) return false;
    try {
      const rows = this._db.pragma(`wal_checkpoint(${mode})`) as
        | Array<{ busy?: number; log?: number; checkpointed?: number }>
        | undefined;
      const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : undefined;
      const busy = Number(row?.busy ?? 0);
      const log = Number(row?.log ?? 0);
      const checkpointed = Number(row?.checkpointed ?? 0);
      const completed = busy === 0 && (log <= 0 || checkpointed >= log);
      (this as any)._lastWalCheckpoint = { mode, busy, log, checkpointed, completed, at: new Date().toISOString() };
      if (completed) {
        this._writesSinceCheckpoint = 0;
      }
      return completed;
    } catch (err: any) {
      logger.debug(`[StateManager] WAL checkpoint(${mode}) skipped: ${err?.message || err}`);
      return false;
    }
  }

  public flushAndClose(): {
    attempted: number;
    flushed: number;
    failed: Array<{ sessionId: string; error: string }>;
    walCompleted: boolean;
  } {
    const flushReport = this.flushPendingDetailed();
    const walCompleted = this.checkpointWal('TRUNCATE');
    this._sessionCache.clear();
    this.close();
    return { ...flushReport, walCompleted };
  }

  /**
   * Safely flush remaining buffers on process exit
   */
  _setupProcessHooks(): void {
    process.once('beforeExit', () => this.flushAndClose());
  }

  /**
   * Initialize a session
   */
  initSession(sessionId: string, profileId: string = 'developer'): Session {
    const session: Session = {
      schemaVersion: '2.0.0',
      sessionId,
      status: 'active',
      profile: {
        profileId,
        name: profileId,
        role: profileId,
        defaultTemplate: config.get('default.template', 'code-edit'),
      },
      context: {
        role: profileId,
        currentRole: profileId,
        template: config.get('default.template', 'code-edit'),
        currentTemplate: config.get('default.template', 'code-edit'),
        activeTask: false,
        model: config.get('default.model', 'gemma-4-26b'),
        activeModel: config.get('default.model', 'gemma-4-26b'),
        layer: {
          user_answer: '',
          chat_summary: '',
          working_memory: { item: [] },
          active_plan: { step: [] },
        },
        cache: {
          taskGoal: '',
          discoveredAssets: [],
          processedAssets: [],
          findings: {},
        },
      },
      history: [],
      interrupted: null,
      metadata: {
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        totalApiCalls: 0,
        totalTokensUsed: 0,
      },
      lastUpdated: new Date().toISOString(),
    };

    this.saveSessionSync(session);
    return session;
  }

  /**
   * Load session state (includes v1.0 -> v2.0 normalization)
   */
  loadSession(sessionId: string): Session {
    // Return cloned snapshot from debounced pending buffer to guarantee read-your-writes & caller isolation
    if (this.pendingFlushes.has(sessionId)) {
      return this._normalizeSession(cloneDeep(this.pendingFlushes.get(sessionId)!));
    }

    const hotCached = this._sessionCache.get(sessionId);
    if (hotCached) {
      return this._normalizeSession(hotCached);
    }

    // 1. Query SQLite first
    try {
      const row = this.db.prepare('SELECT data FROM sessions WHERE session_id = ?').get(sessionId) as { data: string } | undefined;
      if (row && row.data) {
        const parsed = JSON.parse(row.data);
        const normalized = this._normalizeSession(parsed);
        this._sessionCache.set(sessionId, normalized);
        return this._normalizeSession(cloneDeep(normalized));
      }
    } catch (err: any) {
      logger.debug(`[StateManager] SQLite load failed for session ${sessionId}, checking JSON fallback: ${err?.message || err}`);
    }

    // 2. Filesystem fallback (migration)
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    const session = readJson<Session>(filePath);
    if (session) {
      const normalized = this._normalizeSession(session);
      this.saveSessionSync(normalized);
      return this._normalizeSession(cloneDeep(normalized));
    }

    return this.initSession(sessionId);
  }

  /**
   * Normalize session schema cleanly without regenerating deleted legacy aliases
   */
  _normalizeSession(session: any): Session {
    return normalizeSessionSchema(session);
  }

  /**
   * Atomic synchronous save (SQLite WAL) with optimistic revision & executing-interrupt protection (R01).
   */
  saveSessionSync(session: Session, strict = false): void {
    const existingTimer = this._flushTimers.get(session.sessionId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this._flushTimers.delete(session.sessionId);
    }
    this.pendingFlushes.delete(session.sessionId);

    this.ensureDirExists();
    session.lastUpdated = new Date().toISOString();
    if (!session.metadata) {
      session.metadata = { createdAt: session.lastUpdated, lastActiveAt: session.lastUpdated } as any;
    }
    session.metadata.lastActiveAt = session.lastUpdated;

    // Prevent unbounded history growth: keep only the most recent 60 turns in a sliding window once turns exceed 100
    if (Array.isArray(session.history) && session.history.length > 100) {
      session.history = session.history.slice(-60);
    }
    // Cap inactive per-profile histories so serialized session JSON and WAL size remain bounded
    if (session.profileHistories && typeof session.profileHistories === 'object') {
      for (const pid of Object.keys(session.profileHistories)) {
        const hist = session.profileHistories[pid];
        if (Array.isArray(hist) && hist.length > StateManager.MAX_PROFILE_HISTORY_TURNS) {
          session.profileHistories[pid] = hist.slice(-StateManager.TRIMMED_PROFILE_HISTORY_TURNS);
        }
      }
    }

    const incomingRevision =
      typeof (session.metadata as any)?.revision === 'number' ? (session.metadata as any).revision : null;
    const interruptId = session.interrupted?.interruptId || null;
    const profileId = session.profile?.profileId || null;
    const createdAt = session.metadata?.createdAt || session.lastUpdated;

    let persistSession: Session = preparePersistableSession(session);

    try {
      const writeResult = this.db.transaction(() => {
        const existingRow = this.db
          .prepare('SELECT data FROM sessions WHERE session_id = ?')
          .get(session.sessionId) as { data: string } | undefined;

        let persistedRevision = 0;
        if (existingRow?.data) {
          try {
            const persisted = JSON.parse(existingRow.data);
            persistedRevision =
              typeof persisted?.metadata?.revision === 'number' ? persisted.metadata.revision : 0;

            const persistedInt = persisted?.interrupted;
            const incomingInt = session.interrupted;
            const persistedExecuting = persistedInt?.executionPhase === 'executing';
            const sameExecutingClaim =
              persistedExecuting &&
              incomingInt?.interruptId === persistedInt.interruptId &&
              incomingInt?.executionPhase === 'executing';

            if (!strict && persistedExecuting && !sameExecutingClaim) {
              return { conflict: 'executing_interrupt' as const, persistedRevision };
            }
            if (!strict && incomingRevision !== null && incomingRevision < persistedRevision) {
              return { conflict: 'stale_revision' as const, persistedRevision };
            }
          } catch {
            // Corrupt legacy JSON — allow overwrite with fresh valid snapshot
          }
        }

        const nextRevision = Math.max(persistedRevision, incomingRevision ?? 0) + 1;
        (session.metadata as any).revision = nextRevision;
        persistSession = preparePersistableSession(session);
        const meta = extractSessionMeta(persistSession);

        this.db.prepare(`
          INSERT INTO sessions (
            session_id, data, interrupt_id, profile_id, channel, tenant_id,
            active_model, turn_count, total_tokens, total_api_calls, last_input, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(session_id) DO UPDATE SET
            data = excluded.data,
            interrupt_id = excluded.interrupt_id,
            profile_id = excluded.profile_id,
            channel = excluded.channel,
            tenant_id = excluded.tenant_id,
            active_model = excluded.active_model,
            turn_count = excluded.turn_count,
            total_tokens = excluded.total_tokens,
            total_api_calls = excluded.total_api_calls,
            last_input = excluded.last_input,
            updated_at = excluded.updated_at
        `).run(
          session.sessionId,
          JSON.stringify(persistSession),
          interruptId,
          profileId,
          meta.channel,
          meta.tenantId,
          meta.activeModel,
          meta.turnCount,
          meta.totalTokens,
          meta.totalApiCalls,
          meta.lastInput,
          createdAt,
          session.lastUpdated
        );
        return { conflict: null, persistedRevision: nextRevision };
      }).immediate();

      if (writeResult.conflict) {
        (this as any)._saveConflictCount = ((this as any)._saveConflictCount || 0) + 1;
        this._sessionCache.delete(session.sessionId);
        logger.warn(
          `[StateManager] Skipped stale save for session ${session.sessionId} (${writeResult.conflict}, incomingRev=${incomingRevision}, persistedRev=${writeResult.persistedRevision}).`
        );
        return;
      }

      this._sessionCache.set(session.sessionId, persistSession);
      this._writesSinceCheckpoint++;
      if (this._writesSinceCheckpoint >= StateManager.WAL_CHECKPOINT_WRITE_INTERVAL) {
        this.checkpointWal('PASSIVE');
      }
    } catch (err: any) {
      logger.error(`[StateManager] SQLite save failed for session ${session.sessionId}: ${err.message}`);
      if (strict) {
        this._sessionCache.delete(session.sessionId);
        throw err;
      }
      return;
    }
  }

  /**
   * Durably claim a pending approval before executing its side effect.
   * Read the SQLite row directly under a write transaction, not a stale session cache.
   */
  claimInterruptForExecution(session: Session, interruptId: string): void {
    const previous = session.interrupted;
    try {
      this.db.transaction(() => {
        const row = this.db.prepare('SELECT data FROM sessions WHERE session_id = ? AND interrupt_id = ?')
          .get(session.sessionId, interruptId) as { data: string } | undefined;
        const persisted = row ? JSON.parse(row.data).interrupted : null;
        if (!persisted || persisted.interruptId !== interruptId || persisted.executionPhase === 'executing') {
          throw new Error('This approval is no longer pending; do not retry the tool without checking its outcome.');
        }
        session.interrupted = { ...persisted, executionPhase: 'executing', executionStartedAt: new Date().toISOString() };
        this.saveSessionSync(session, true);
      }).immediate();
    } catch (error) {
      session.interrupted = previous;
      this._sessionCache.delete(session.sessionId);
      throw error;
    }
  }

  /**
   * Clear only the specific interrupt and phase observed by the caller.
   * A stale rejection or new turn cannot erase another process's execution claim.
   */
  clearInterruptIfCurrent(session: Session, interruptId: string): void {
    const previous = session.interrupted;
    const expectedExecuting = previous?.executionPhase === 'executing';
    let latest = previous;
    try {
      this.db.transaction(() => {
        const row = this.db.prepare('SELECT data FROM sessions WHERE session_id = ?')
          .get(session.sessionId) as { data: string } | undefined;
        latest = row ? JSON.parse(row.data).interrupted || null : null;
        if (!latest || latest.interruptId !== interruptId ||
            (latest.executionPhase === 'executing') !== expectedExecuting) {
          throw new Error('The persisted approval changed; reload the session before continuing.');
        }
        session.interrupted = null;
        this.saveSessionSync(session, true);
      }).immediate();
    } catch (error) {
      session.interrupted = latest;
      this._sessionCache.delete(session.sessionId);
      throw error;
    }
  }

  /**
   * Debounced asynchronous save with cloned snapshot isolation
   */
  saveSession(session: Session): void {
    const snapshot = cloneDeep(session);
    this.pendingFlushes.set(session.sessionId, snapshot);
    this._sessionCache.set(session.sessionId, snapshot);
    const existingTimer = this._flushTimers.get(session.sessionId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      this._flushTimers.delete(session.sessionId);
      const pending = this.pendingFlushes.get(session.sessionId);
      if (pending) {
        this.pendingFlushes.delete(session.sessionId);
        try {
          this.saveSessionSync(pending);
        } catch (err: any) {
          logger.debug(`[StateManager] Debounced flush failed for session ${session.sessionId}: ${err?.message || err}`);
        }
      }
    }, this.flushTimeout);
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    this._flushTimers.set(session.sessionId, timer);
  }

  /**
   * Query lightweight indexed session summaries directly from SQLite metadata columns without parsing full history JSON.
   */
  listSessionSummaries(opts: {
    limit?: number;
    tenantId?: string;
    channel?: string;
    fallbackModelId?: string;
  } = {}): SessionSummary[] {
    this.ensureDirExists();
    const limit = Math.max(1, Math.min(200, opts.limit ?? 30));
    const fallbackModel = opts.fallbackModelId || '';
    const byId = new Map<string, SessionSummary>();

    const matchesFilter = (s: SessionSummary) => {
      if (opts.tenantId && s.tenantId !== opts.tenantId) return false;
      if (opts.channel && s.channel !== opts.channel) return false;
      return true;
    };

    for (const [, pending] of this.pendingFlushes.entries()) {
      const meta = extractSessionMeta(pending);
      const item: SessionSummary = {
        sessionId: pending.sessionId,
        channel: meta.channel,
        tenantId: meta.tenantId,
        profileId: pending.profile?.profileId || 'developer',
        activeModel: meta.activeModel || fallbackModel,
        turnCount: meta.turnCount,
        totalTokensUsed: meta.totalTokens,
        totalApiCalls: meta.totalApiCalls,
        updatedAt: pending.lastUpdated || null,
        hasInterrupt: Boolean(pending.interrupted?.interruptId),
        lastInput: meta.lastInput,
      };
      if (matchesFilter(item)) {
        byId.set(item.sessionId, item);
      }
    }

    try {
      const where: string[] = [];
      const params: any[] = [];
      if (opts.tenantId) {
        where.push('tenant_id = ?');
        params.push(opts.tenantId);
      }
      if (opts.channel) {
        where.push('channel = ?');
        params.push(opts.channel);
      }
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = this.db
        .prepare(
          `SELECT session_id, interrupt_id, profile_id, channel, tenant_id, active_model, turn_count, total_tokens, total_api_calls, last_input, updated_at
           FROM sessions ${whereSql}
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(...params, limit) as Array<{
        session_id: string;
        interrupt_id: string | null;
        profile_id: string | null;
        channel: string | null;
        tenant_id: string | null;
        active_model: string | null;
        turn_count: number | null;
        total_tokens: number | null;
        total_api_calls: number | null;
        last_input: string | null;
        updated_at: string | null;
      }>;

      for (const r of rows) {
        if (byId.has(r.session_id)) continue;
        const item: SessionSummary = {
          sessionId: r.session_id,
          channel: r.channel || inferSessionChannel(r.session_id),
          tenantId: r.tenant_id || null,
          profileId: r.profile_id || 'developer',
          activeModel: r.active_model || fallbackModel,
          turnCount: Number(r.turn_count || 0),
          totalTokensUsed: Number(r.total_tokens || 0),
          totalApiCalls: Number(r.total_api_calls || 0),
          updatedAt: r.updated_at || null,
          hasInterrupt: Boolean(r.interrupt_id),
          lastInput: r.last_input || '',
        };
        byId.set(item.sessionId, item);
      }
    } catch (err: any) {
      logger.debug(`[StateManager] listSessionSummaries query failed: ${err?.message || err}`);
    }

    return Array.from(byId.values())
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, limit);
  }

  viewSessions(): string[] {
    this.ensureDirExists();
    try {
      const rows = this.db.prepare('SELECT session_id FROM sessions ORDER BY updated_at DESC').all() as { session_id: string }[];
      const set = new Set(rows.map((r) => r.session_id));
      if (fs.existsSync(this.stateDir)) {
        const files = fs.readdirSync(this.stateDir);
        for (const file of files) {
          if (file.endsWith('.json') && !file.includes('.tmp.')) {
            set.add(file.replace('.json', ''));
          }
        }
      }
      return Array.from(set);
    } catch (err: any) {
      logger.debug(`[StateManager] viewSessions query failed: ${err?.message || err}`);
      return [];
    }
  }

  /**
   * Cross-session keyword/query search across all session conversation histories (Hermes session_search compatible)
   */
  searchSessions(
    query: string,
    limit: number = 10
  ): Array<{
    sessionId: string;
    profileId: string;
    updatedAt: string;
    turn: number;
    input: string;
    output: string;
  }> {
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches: Array<{
      sessionId: string;
      profileId: string;
      updatedAt: string;
      turn: number;
      input: string;
      output: string;
    }> = [];

    const seenSessions = new Set<string>();
    const inspectSession = (sess: any, updatedAtFallback?: string) => {
      if (!sess || !sess.sessionId) return;
      const sid = String(sess.sessionId);
      if (seenSessions.has(sid)) return;
      if (!q.includes('test') && (sid.startsWith('test-') || sid.includes('test_'))) return;
      seenSessions.add(sid);

      const history = Array.isArray(sess.history) ? sess.history : [];
      for (let i = history.length - 1; i >= 0; i--) {
        const h = history[i];
        const inp = typeof h?.input === 'string' ? h.input : '';
        const out = typeof h?.output === 'string' ? h.output : '';
        if (inp.startsWith('[SYSTEM:') || inp.startsWith('<tool_call')) continue;
        const combined = `${inp}\n${out}`.toLowerCase();
        const isHit = combined.includes(q) || (tokens.length > 1 && tokens.every((tk) => combined.includes(tk)));
        if (isHit) {
          const cleanOut = out
            .replace(/<agent_response>[\s\S]*?<final_response>([\s\S]*?)<\/final_response>[\s\S]*?<\/agent_response>/gi, '$1')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          matches.push({
            sessionId: sid,
            profileId: sess.profile?.profileId || sess.context?.role || 'developer',
            updatedAt: sess.lastUpdated || updatedAtFallback || '',
            turn: h.turn || i + 1,
            input: inp.slice(0, 300),
            output: cleanOut.slice(0, 400),
          });
          if (matches.length >= limit) return;
        }
      }
    };

    for (const [, pending] of this.pendingFlushes.entries()) {
      inspectSession(pending);
      if (matches.length >= limit) return matches;
    }

    try {
      const rows = this.db
        .prepare('SELECT session_id, data, updated_at FROM sessions ORDER BY updated_at DESC LIMIT 100')
        .all() as Array<{ session_id: string; data: string; updated_at: string }>;
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.data);
          inspectSession(parsed, row.updated_at);
          if (matches.length >= limit) break;
        } catch (err: any) {
          logger.debug(`[StateManager] Skipping malformed session row ${row.session_id} during search: ${err?.message || err}`);
        }
      }
    } catch (err: any) {
      logger.debug(`[StateManager] searchSessions query failed: ${err?.message || err}`);
    }

    return matches;
  }

  /**
   * Instantly locate the session holding an active interrupt ID via O(1) index
   */
  findSessionByInterruptId(interruptId: string): Session | null {
    if (!interruptId) return null;

    // Check debounced pending sessions first
    for (const [, pending] of this.pendingFlushes.entries()) {
      if (pending.interrupted?.interruptId === interruptId) {
        return this._normalizeSession(pending);
      }
    }

    try {
      const row = this.db.prepare('SELECT data FROM sessions WHERE interrupt_id = ? LIMIT 1').get(interruptId) as { data: string } | undefined;
      if (row && row.data) {
        return this._normalizeSession(JSON.parse(row.data));
      }
    } catch (err: any) {
      logger.debug(`[StateManager] findSessionByInterruptId lookup failed (${interruptId}): ${err?.message || err}`);
    }

    return null;
  }

  deleteSession(sessionId: string): boolean {
    const existingTimer = this._flushTimers.get(sessionId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this._flushTimers.delete(sessionId);
    }
    this.pendingFlushes.delete(sessionId);
    this._sessionCache.delete(sessionId);
    let deleted = false;
    try {
      const info = this.db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId);
      if (info.changes > 0) deleted = true;
    } catch (err: any) {
      logger.debug(`[StateManager] SQLite deleteSession failed for ${sessionId}: ${err?.message || err}`);
    }

    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        deleted = true;
      } catch (err: any) {
        logger.debug(`[StateManager] File deleteSession failed for ${sessionId}: ${err?.message || err}`);
      }
    }
    return deleted;
  }

  /**
   * Batch cleanup of sessions exceeding retention period (days) from SQLite and directory
   */
  cleanOldSessions(maxDays: number = 14): { deletedFiles: number; freedBytes: number; freedFormatted: string } {
    let deletedFiles = 0;
    this._sessionCache.clear();
    const cutoff = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000).toISOString();
    try {
      const info = this.db.prepare('DELETE FROM sessions WHERE updated_at < ?').run(cutoff);
      deletedFiles += info.changes;
    } catch (err: any) {
      logger.debug(`[StateManager] SQLite cleanOldSessions failed: ${err?.message || err}`);
    }

    // Clean up legacy files
    if (fs.existsSync(this.stateDir)) {
      try {
        const files = fs.readdirSync(this.stateDir);
        const cutoffDate = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000);
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          const fullPath = path.join(this.stateDir, f);
          try {
            const stat = fs.statSync(fullPath);
            if (stat.mtime < cutoffDate) {
              fs.unlinkSync(fullPath);
              deletedFiles++;
            }
          } catch (err: any) {
            logger.debug(`[StateManager] Legacy file cleanup failed for ${f}: ${err?.message || err}`);
          }
        }
      } catch (err: any) {
        logger.debug(`[StateManager] Legacy state dir scan failed: ${err?.message || err}`);
      }
    }

    const freedBytes = deletedFiles * 2048;
    return {
      deletedFiles,
      freedBytes,
      freedFormatted: `${Math.round(freedBytes / 1024)} KB`,
    };
  }

  setStateDir(newDir: string): void {
    this.stateDir = newDir;
    this.ensureDirExists();
  }
}

const defaultStateManager = StateManager.getInstance();
export default defaultStateManager;
