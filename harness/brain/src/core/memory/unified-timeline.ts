// src/core/memory/unified-timeline.ts
// Cross-Channel Unified User Timeline & Channel Projection (Phase A Companion Continuity)
// Shares profiles.db SQLite WAL storage to preserve cross-channel continuity (Web <-> Telegram <-> CLI <-> Proactive)
// without breaking per-channel session isolation or HITL interrupt locks.

import crypto from 'crypto';
import profileMemory from './profile-memory.js';
import { renderCrossChannelLinesXml, type CrossChannelEventDto } from '../../protocol/renderers.js';

export type TimelineChannel = 'cli' | 'web' | 'telegram' | 'slack' | 'discord' | 'proactive' | string;
export type TimelineRole = 'user' | 'assistant' | 'proactive';

export interface TimelineEvent {
  id: string;
  scopeId: string;
  channel: TimelineChannel;
  sessionId: string;
  role: TimelineRole;
  content: string;
  createdAt: string;
}

export interface RecordTimelineInput {
  scopeId: string;
  channel: TimelineChannel;
  sessionId: string;
  role: TimelineRole;
  content: string;
  createdAt?: string;
  maxRetained?: number;
}

export interface ListTimelineOptions {
  limit?: number;
  maxAgeHours?: number;
  excludeSessionId?: string;
  includeProactive?: boolean;
  nowMs?: number;
}

export function inferSessionChannel(session?: any): TimelineChannel {
  const explicit = session?.context?.channel || session?.context?.gateway?.platform;
  if (typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim().toLowerCase();
  }
  const sid = String(session?.sessionId || session?.id || '').toLowerCase();
  if (sid.startsWith('telegram-')) return 'telegram';
  if (sid.startsWith('slack-')) return 'slack';
  if (sid.startsWith('discord-')) return 'discord';
  if (sid.startsWith('assistant-')) return 'proactive';
  if (sid === 'default-session' || sid.startsWith('web-')) return 'web';
  return 'cli';
}

function sanitizeTimelineContent(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

function formatRelativeAgo(createdAt: string, nowMs: number): string {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return 'now';
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d`;
}

export class UnifiedTimelineStore {
  private static instance: UnifiedTimelineStore | null = null;

  public static getInstance(): UnifiedTimelineStore {
    if (!UnifiedTimelineStore.instance) {
      UnifiedTimelineStore.instance = new UnifiedTimelineStore();
    }
    return UnifiedTimelineStore.instance;
  }

  public recordEvent(input: RecordTimelineInput): TimelineEvent | null {
    const scopeId = (input.scopeId || '').trim();
    const content = sanitizeTimelineContent(input.content);
    if (!scopeId || !content) return null;

    const db = profileMemory.getDatabase();
    const id = `tl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const channel = (input.channel || 'cli').trim().toLowerCase();
    const sessionId = (input.sessionId || 'default').trim();
    const role: TimelineRole = input.role;
    const createdAt = input.createdAt || new Date().toISOString();

    db.prepare(`
      INSERT INTO timeline_events (id, scope_id, channel, session_id, role, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, scopeId, channel, sessionId, role, content, createdAt);

    const maxRetained = Math.max(20, input.maxRetained ?? 200);
    try {
      db.prepare(`
        DELETE FROM timeline_events
        WHERE scope_id = ?
          AND id NOT IN (
            SELECT id FROM timeline_events
            WHERE scope_id = ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
          )
      `).run(scopeId, scopeId, maxRetained);
    } catch (_) {}

    return { id, scopeId, channel, sessionId, role, content, createdAt };
  }

  public listRecent(scopeIdOrScopes: string | string[], opts: ListTimelineOptions = {}): TimelineEvent[] {
    const scopes = Array.from(
      new Set(
        (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
          .map((s) => (s || '').trim())
          .filter(Boolean)
      )
    );
    if (scopes.length === 0) return [];

    const db = profileMemory.getDatabase();
    const limit = Math.max(1, Math.min(50, opts.limit ?? 6));
    const maxAgeHours = Math.max(1, opts.maxAgeHours ?? 48);
    const nowMs = opts.nowMs ?? Date.now();
    const cutoffIso = new Date(nowMs - maxAgeHours * 3600000).toISOString();
    const placeholders = scopes.map(() => '?').join(',');
    const fetchLimit = Math.min(100, limit * 8);

    const rows = db.prepare(`
      SELECT id, scope_id, channel, session_id, role, content, created_at
      FROM timeline_events
      WHERE scope_id IN (${placeholders}) AND created_at >= ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    `).all(...scopes, cutoffIso, fetchLimit) as any[];

    const excludeSid = opts.excludeSessionId ? String(opts.excludeSessionId).trim() : '';
    const includeProactive = opts.includeProactive !== false;

    const filtered = rows
      .filter((r) => {
        const isProactive = r.role === 'proactive' || r.channel === 'proactive';
        if (isProactive) return includeProactive;
        if (!excludeSid) return true;
        return r.session_id !== excludeSid;
      })
      .slice(0, limit)
      .reverse(); // Chronological order for natural LLM reading

    return filtered.map((r) => ({
      id: r.id,
      scopeId: r.scope_id,
      channel: r.channel,
      sessionId: r.session_id,
      role: r.role as TimelineRole,
      content: r.content,
      createdAt: r.created_at,
    }));
  }

  public getContinuityEventDtos(
    events: TimelineEvent[],
    opts: { nowMs?: number } = {}
  ): CrossChannelEventDto[] {
    if (!Array.isArray(events) || events.length === 0) return [];
    const nowMs = opts.nowMs ?? Date.now();
    return events.map((ev) => ({
      channel: ev.channel,
      ago: formatRelativeAgo(ev.createdAt, nowMs),
      role: ev.role,
      content: ev.content,
    }));
  }

  /**
   * @deprecated Prefer `getContinuityEventDtos()` + wire-boundary `renderCrossChannelLinesXml()`.
   */
  public formatContinuityLines(
    events: TimelineEvent[],
    opts: { maxChars?: number; nowMs?: number } = {}
  ): string[] {
    return renderCrossChannelLinesXml(this.getContinuityEventDtos(events, opts), opts.maxChars ?? 420);
  }

  public clearScope(scopeId: string): number {
    const clean = (scopeId || '').trim();
    if (!clean) return 0;
    const db = profileMemory.getDatabase();
    const res = db.prepare('DELETE FROM timeline_events WHERE scope_id = ?').run(clean);
    return Number(res.changes || 0);
  }
}

export const unifiedTimeline = UnifiedTimelineStore.getInstance();
export default unifiedTimeline;
