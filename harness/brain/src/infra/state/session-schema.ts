// src/infra/state/session-schema.ts
// Zone B (Atomic Functional): SQLite sessions DDL/migration, metadata extraction,
// schema normalization, and ephemeral turn-field stripping for persistence.

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import logger from '../log/index.js';
import { readJson, cloneDeep } from '../fs-utils.js';
import type { Session } from 'types';

export function inferSessionChannel(sessionId: string, session?: any): string {
  const explicit = typeof session?.context?.channel === 'string' ? session.context.channel.trim() : '';
  if (explicit) return explicit;
  if (sessionId.startsWith('telegram-')) return 'telegram';
  if (sessionId.startsWith('slack-')) return 'slack';
  if (sessionId.startsWith('discord-')) return 'discord';
  if (sessionId.startsWith('assistant-')) return 'cron';
  if (sessionId.startsWith('api-')) return 'api';
  return 'web';
}

export function extractSessionMeta(session: any) {
  const sid = String(session?.sessionId || '');
  const hist = Array.isArray(session?.history) ? session.history : [];
  const lastItem = hist.length > 0 ? hist[hist.length - 1] : null;
  const rawTenant = session?.context?.tenantId;
  const tenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
  const activeModel = String(session?.context?.model || session?.context?.activeModel || '');
  const lastInput = lastItem?.input ? String(lastItem.input).slice(0, 80) : '';
  return {
    channel: inferSessionChannel(sid, session),
    tenantId,
    activeModel,
    turnCount: hist.length,
    totalTokens: Number(session?.metadata?.totalTokensUsed || 0),
    totalApiCalls: Number(session?.metadata?.totalApiCalls || 0),
    lastInput,
  };
}

export function initSessionsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      interrupt_id TEXT,
      profile_id TEXT,
      channel TEXT,
      tenant_id TEXT,
      active_model TEXT,
      turn_count INTEGER DEFAULT 0,
      total_tokens INTEGER DEFAULT 0,
      total_api_calls INTEGER DEFAULT 0,
      last_input TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Idempotent column migration for pre-existing sessions.db files
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const migrations: Array<[string, string]> = [
    ['channel', 'TEXT'],
    ['tenant_id', 'TEXT'],
    ['active_model', 'TEXT'],
    ['turn_count', 'INTEGER DEFAULT 0'],
    ['total_tokens', 'INTEGER DEFAULT 0'],
    ['total_api_calls', 'INTEGER DEFAULT 0'],
    ['last_input', 'TEXT'],
  ];
  for (const [col, colType] of migrations) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${colType}`);
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_interrupt
      ON sessions (interrupt_id)
      WHERE interrupt_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sessions_updated
      ON sessions (updated_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_tenant
      ON sessions (tenant_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_channel
      ON sessions (channel, updated_at);
  `);
}

export function backfillSessionMetadata(db: Database.Database): void {
  try {
    const rows = db
      .prepare('SELECT session_id, data FROM sessions WHERE channel IS NULL LIMIT 200')
      .all() as Array<{ session_id: string; data: string }>;
    if (rows.length === 0) return;

    const updateStmt = db.prepare(`
      UPDATE sessions
      SET channel = ?, tenant_id = ?, active_model = ?, turn_count = ?, total_tokens = ?, total_api_calls = ?, last_input = ?
      WHERE session_id = ?
    `);
    const tx = db.transaction((batch: Array<{ session_id: string; data: string }>) => {
      for (const r of batch) {
        try {
          const parsed = JSON.parse(r.data);
          if (!parsed.sessionId) parsed.sessionId = r.session_id;
          const meta = extractSessionMeta(parsed);
          updateStmt.run(
            meta.channel,
            meta.tenantId,
            meta.activeModel,
            meta.turnCount,
            meta.totalTokens,
            meta.totalApiCalls,
            meta.lastInput,
            r.session_id
          );
        } catch {}
      }
    });
    tx(rows);
  } catch (err: any) {
    logger.debug(`[StateManager] Session metadata backfill skipped: ${err?.message || err}`);
  }
}

export function migrateLegacySessionFiles(db: Database.Database, stateDir: string): void {
  if (!fs.existsSync(stateDir)) return;
  try {
    const files = fs.readdirSync(stateDir);
    for (const f of files) {
      if (f.endsWith('.json') && !f.includes('.tmp.')) {
        const sid = f.replace('.json', '');
        const existing = db.prepare('SELECT session_id FROM sessions WHERE session_id = ?').get(sid);
        if (!existing) {
          const raw = readJson<Session>(path.join(stateDir, f));
          if (raw) {
            const interruptId = raw.interrupted?.interruptId || null;
            const profileId = raw.profile?.profileId || null;
            const meta = extractSessionMeta(raw);
            const now = new Date().toISOString();
            db.prepare(`
              INSERT OR REPLACE INTO sessions (
                session_id, data, interrupt_id, profile_id, channel, tenant_id,
                active_model, turn_count, total_tokens, total_api_calls, last_input, created_at, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              raw.sessionId || sid,
              JSON.stringify(raw),
              interruptId,
              profileId,
              meta.channel,
              meta.tenantId,
              meta.activeModel,
              meta.turnCount,
              meta.totalTokens,
              meta.totalApiCalls,
              meta.lastInput,
              raw.metadata?.createdAt || now,
              raw.lastUpdated || now
            );
          }
        }
      }
    }
  } catch (err: any) {
    logger.debug(`[StateManager] Legacy JSON session migration skipped: ${err?.message || err}`);
  }
}

export function normalizeSessionSchema(session: any): Session {
  if (!session.schemaVersion || session.schemaVersion !== '2.0.0') {
    session.schemaVersion = '2.0.0';
  }
  if (!session.context) session.context = {};

  if (!session.context.layer) {
    const legacyLayer = session.context.context_layer;
    session.context.layer =
      legacyLayer && typeof legacyLayer === 'object'
        ? {
            user_answer: legacyLayer.user_answer || '',
            chat_summary: legacyLayer.chat_summary || '',
            working_memory: Array.isArray(legacyLayer.working_memory)
              ? { item: legacyLayer.working_memory }
              : legacyLayer.working_memory || { item: [] },
            active_plan: Array.isArray(legacyLayer.active_plan)
              ? { step: legacyLayer.active_plan }
              : legacyLayer.active_plan || { step: [] },
          }
        : {
            user_answer: '',
            chat_summary: '',
            working_memory: { item: [] },
            active_plan: { step: [] },
          };
  }
  delete session.context.context_layer;

  if (!session.context.cache) {
    const legacyCache = session.context.taskContext;
    session.context.cache =
      legacyCache && typeof legacyCache === 'object'
        ? {
            taskGoal: typeof legacyCache.taskGoal === 'string' ? legacyCache.taskGoal : '',
            discoveredAssets: Array.isArray(legacyCache.discoveredAssets) ? legacyCache.discoveredAssets : [],
            processedAssets: Array.isArray(legacyCache.processedAssets) ? legacyCache.processedAssets : [],
            findings: legacyCache.findings && typeof legacyCache.findings === 'object' ? legacyCache.findings : {},
          }
        : {
            taskGoal: '',
            discoveredAssets: [],
            processedAssets: [],
            findings: {},
          };
  }
  delete session.context.taskContext;

  if (session.interrupted && !session.interrupted.interruptId) {
    session.interrupted = null;
  }

  if (!session.profileHistories) session.profileHistories = {};
  if (!session.profile) {
    session.profile = { profileId: 'developer', name: 'Fullstack Developer Agent' };
  }
  const targetProfileId = session.profile.profileId || session.context?.role || 'developer';
  session.profile.profileId = targetProfileId;
  delete session.profile.roleId;

  session.context.role = targetProfileId;
  session.context.currentRole = targetProfileId;

  const isCharOrChat =
    targetProfileId === 'chat' ||
    session.profile?.isConversational ||
    session.profile?.category === 'persona' ||
    (typeof targetProfileId === 'string' && targetProfileId.startsWith('character-')) ||
    Boolean(session.profile?.character);
  if (!isCharOrChat && Array.isArray(session.context.skills) && session.context.skills.length >= 4) {
    const hermesCoreTools = ['memory', 'task', 'cron', 'skill'];
    const cleaned = session.context.skills.filter((s: string) => s !== 'blender');
    const merged = Array.from(new Set([...cleaned, ...hermesCoreTools]));
    session.context.skills = merged;
    session.context.tools = merged;
    if (session.profile) {
      session.profile.skills = merged;
      session.profile.tools = merged;
    }
  }

  if (Array.isArray(session.context.guards)) {
    session.context.guards = session.context.guards
      .map((g: string) => (g === 'safety' ? 'agent' : g))
      .filter((v: string, i: number, a: string[]) => a.indexOf(v) === i);
    if (!session.context.guards.includes('agent')) {
      session.context.guards.unshift('agent');
    }
  }

  if (!session.metadata) {
    session.metadata = {
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };
  }
  return session as Session;
}

export function preparePersistableSession(session: Session): Session {
  const rawContext = session.context ? cloneDeep(session.context) : undefined;
  if (rawContext) {
    delete (rawContext as any)._pendingVisionImages;
    delete (rawContext as any)._turnOutboundAttachments;
    delete (rawContext as any)._turnMemoryRecall;
    delete (rawContext as any)._turnCrossChannelLines;
    delete (rawContext as any)._desktopActive;
    delete (rawContext as any)._lastApprovedToolSig;
    delete (rawContext as any)._activeAbortSignal;
    delete (rawContext as any)._turnSystem;
    delete (rawContext as any).context_layer;
    delete (rawContext as any).taskContext;
  }
  return rawContext ? { ...session, context: rawContext } : cloneDeep(session);
}
