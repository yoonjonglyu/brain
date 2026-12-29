// apps/yongyeon/src/domains/work/focus/focus-whiteboard-service.js
// DB-persisted Work Whiteboard sticky notes (with 1-time legacy migration) and Focus Session Report service.
// Architectural invariant: MUST NOT import domains/play, mods, games, or kernel/rules.js.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../../../kernel/rules/helpers.js';

const ALLOWED_NOTE_COLORS = new Set(['amber', 'teal', 'rose', 'indigo', 'mint']);
const ALLOWED_FOCUS_STATUSES = new Set(['completed', 'cancelled', 'paused']);
const MIGRATION_META_KEY = 'work_whiteboard_migrated_v1';

function formatNote(row) {
  if (!row) return null;
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    zoneId: row.zone_id,
    color: row.color,
    text: row.text,
    pinned: Boolean(row.pinned),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    actorId: row.actor_id,
    title: row.title,
    plannedMinutes: Number(row.planned_minutes) || 0,
    completedMinutes: Number(row.completed_minutes) || 0,
    status: row.status,
    notes: row.notes ?? null,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function toUtcDateKey(isoOrDate) {
  const ms = typeof isoOrDate === 'number' ? isoOrDate : Date.parse(String(isoOrDate || ''));
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function createWorkFocusWhiteboardService({ db, eventBus, now = () => new Date() } = {}) {
  if (!db) throw new Error('createWorkFocusWhiteboardService requires a SQLite db handle');

  const nowIso = () => now().toISOString();

  function listNotes({ zoneId = null, limit = 50 } = {}) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    const safeZone = zoneId ? String(zoneId).trim().slice(0, 48) : null;
    const rows = safeZone
      ? db.prepare(`
          SELECT * FROM work_whiteboard_notes
          WHERE zone_id = ?
          ORDER BY pinned DESC, created_at DESC
          LIMIT ?
        `).all(safeZone, safeLimit)
      : db.prepare(`
          SELECT * FROM work_whiteboard_notes
          ORDER BY pinned DESC, created_at DESC
          LIMIT ?
        `).all(safeLimit);
    return rows.map(formatNote);
  }

  function addNote({
    authorId = 'user',
    authorName = 'User',
    zoneId = 'craft',
    color = 'amber',
    text = '',
    pinned = true,
  } = {}) {
    const safeText = sanitizePublicText(String(text || '').trim(), 200);
    if (!safeText) {
      return { ok: false, statusCode: 400, code: 'EMPTY_NOTE', error: 'Note text is required' };
    }
    const safeAuthorId = sanitizePublicText(String(authorId || 'user').trim(), 48) || 'user';
    const safeAuthorName = sanitizePublicText(String(authorName || safeAuthorId).trim(), 64) || safeAuthorId;
    const safeZoneId = sanitizePublicText(String(zoneId || 'craft').trim(), 48) || 'craft';
    const rawColor = String(color || 'amber').trim().toLowerCase();
    const safeColor = ALLOWED_NOTE_COLORS.has(rawColor) ? rawColor : 'amber';
    const ts = nowIso();
    const id = `wb_${crypto.randomUUID().slice(0, 12)}`;
    const pinnedInt = pinned === false ? 0 : 1;

    db.prepare(`
      INSERT INTO work_whiteboard_notes (id, author_id, author_name, zone_id, color, text, pinned, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, safeAuthorId, safeAuthorName, safeZoneId, safeColor, safeText, pinnedInt, ts, ts);

    const row = db.prepare('SELECT * FROM work_whiteboard_notes WHERE id = ?').get(id);
    const note = formatNote(row);
    eventBus?.publish('work.whiteboard.updated', { action: 'added', noteId: id, zoneId: safeZoneId });
    return { ok: true, note };
  }

  function deleteNote(id) {
    const safeId = String(id || '').trim();
    if (!safeId) {
      return { ok: false, statusCode: 400, code: 'INVALID_NOTE_ID', error: 'Note id is required' };
    }
    const res = db.prepare('DELETE FROM work_whiteboard_notes WHERE id = ?').run(safeId);
    if (!res.changes) {
      return { ok: false, statusCode: 404, code: 'NOTE_NOT_FOUND', error: `Note '${safeId}' not found` };
    }
    eventBus?.publish('work.whiteboard.updated', { action: 'deleted', noteId: safeId });
    return { ok: true, deletedId: safeId };
  }

  function migrateLegacyNotes(legacyNotes = []) {
    const existing = db.prepare('SELECT value FROM world_meta WHERE key = ?').get(MIGRATION_META_KEY);
    if (existing) {
      return {
        ok: true,
        alreadyMigrated: true,
        importedCount: 0,
        notes: listNotes(),
      };
    }

    const candidates = Array.isArray(legacyNotes) ? legacyNotes.slice(0, 20) : [];
    let importedCount = 0;
    const baseMs = now().getTime();

    candidates.forEach((entry, idx) => {
      const isObj = entry && typeof entry === 'object';
      const rawText = isObj ? entry.text : entry;
      const safeText = sanitizePublicText(String(rawText || '').trim(), 200);
      if (!safeText) return;
      const safeZoneId = sanitizePublicText(String((isObj && entry.zoneId) || 'craft').trim(), 48) || 'craft';
      const safeAuthorName = sanitizePublicText(String((isObj && entry.authorName) || 'User').trim(), 64) || 'User';
      const safeAuthorId = sanitizePublicText(String((isObj && entry.authorId) || 'user').trim(), 48) || 'user';
      const rawColor = isObj && entry.color ? String(entry.color).trim().toLowerCase() : 'amber';
      const safeColor = ALLOWED_NOTE_COLORS.has(rawColor) ? rawColor : 'amber';
      const ts = new Date(baseMs - idx * 1000).toISOString();
      const id = `wb_${crypto.randomUUID().slice(0, 12)}`;

      db.prepare(`
        INSERT INTO work_whiteboard_notes (id, author_id, author_name, zone_id, color, text, pinned, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(id, safeAuthorId, safeAuthorName, safeZoneId, safeColor, safeText, ts, ts);
      importedCount += 1;
    });

    db.prepare(`
      INSERT INTO world_meta (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(MIGRATION_META_KEY, nowIso());

    if (importedCount > 0) {
      eventBus?.publish('work.whiteboard.updated', { action: 'migrated', importedCount });
    }

    return {
      ok: true,
      alreadyMigrated: false,
      importedCount,
      notes: listNotes(),
    };
  }

  function getFocusReport({ days = 14, limit = 20, actorId = null } = {}) {
    const safeDays = Math.min(365, Math.max(1, Number(days) || 14));
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const safeActor = actorId ? String(actorId).trim().slice(0, 48) : null;

    const allRows = safeActor
      ? db.prepare(`
          SELECT * FROM work_focus_sessions
          WHERE actor_id = ?
          ORDER BY completed_at DESC
        `).all(safeActor)
      : db.prepare(`
          SELECT * FROM work_focus_sessions
          ORDER BY completed_at DESC
        `).all();

    let totalSessions = 0;
    let completedSessions = 0;
    let cancelledSessions = 0;
    let totalMinutes = 0;

    const currentMs = now().getTime();
    const cutoffDate = new Date(currentMs - (safeDays - 1) * 86_400_000).toISOString().slice(0, 10);
    const dayMap = new Map();
    const completedDaySet = new Set();

    for (const row of allRows) {
      totalSessions += 1;
      const mins = Math.max(0, Number(row.completed_minutes) || 0);
      const dayKey = toUtcDateKey(row.completed_at);

      if (row.status === 'completed') {
        completedSessions += 1;
        totalMinutes += mins;
        if (dayKey) {
          completedDaySet.add(dayKey);
          if (dayKey >= cutoffDate) {
            const prev = dayMap.get(dayKey) || { date: dayKey, sessions: 0, minutes: 0 };
            prev.sessions += 1;
            prev.minutes += mins;
            dayMap.set(dayKey, prev);
          }
        }
      } else if (row.status === 'cancelled') {
        cancelledSessions += 1;
      }
    }

    const todayKey = toUtcDateKey(currentMs);
    const yesterdayKey = toUtcDateKey(currentMs - 86_400_000);
    let streakDays = 0;
    let cursorMs = null;
    if (completedDaySet.has(todayKey)) cursorMs = currentMs;
    else if (completedDaySet.has(yesterdayKey)) cursorMs = currentMs - 86_400_000;

    while (cursorMs !== null) {
      const k = toUtcDateKey(cursorMs);
      if (k && completedDaySet.has(k)) {
        streakDays += 1;
        cursorMs -= 86_400_000;
      } else {
        break;
      }
    }

    const byDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const recentSessions = allRows.slice(0, safeLimit).map(formatSession);
    const avgMinutes = completedSessions > 0 ? Math.round(totalMinutes / completedSessions) : 0;

    return {
      totalSessions,
      completedSessions,
      cancelledSessions,
      totalMinutes,
      avgMinutes,
      streakDays,
      days: safeDays,
      byDay,
      recentSessions,
    };
  }

  function recordFocusSession({
    actorId = 'user',
    title = 'Co-Work Focus',
    plannedMinutes = 25,
    completedMinutes = null,
    status = 'completed',
    notes = null,
    startedAt = null,
    completedAt = null,
  } = {}) {
    const safeActorId = sanitizePublicText(String(actorId || 'user').trim(), 48) || 'user';
    const safeTitle = sanitizePublicText(String(title || 'Co-Work Focus').trim(), 120) || 'Co-Work Focus';
    const safeStatus = ALLOWED_FOCUS_STATUSES.has(String(status || 'completed'))
      ? String(status || 'completed')
      : 'completed';
    const planned = Math.max(1, Math.min(240, Math.round(Number(plannedMinutes) || 25)));
    const completed = completedMinutes === null || completedMinutes === undefined
      ? (safeStatus === 'completed' ? planned : 0)
      : Math.max(0, Math.min(240, Math.round(Number(completedMinutes) || 0)));
    const safeNotes = notes !== null && notes !== undefined
      ? sanitizePublicText(String(notes).trim(), 240) || null
      : null;

    const completedMs = completedAt && Number.isFinite(Date.parse(completedAt))
      ? Date.parse(completedAt)
      : now().getTime();
    const completedIso = new Date(completedMs).toISOString();
    const startedIso = startedAt && Number.isFinite(Date.parse(startedAt))
      ? new Date(Date.parse(startedAt)).toISOString()
      : new Date(completedMs - Math.max(1, completed) * 60_000).toISOString();

    const id = `foc_${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(`
      INSERT INTO work_focus_sessions (id, actor_id, title, planned_minutes, completed_minutes, status, notes, started_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, safeActorId, safeTitle, planned, completed, safeStatus, safeNotes, startedIso, completedIso);

    const row = db.prepare('SELECT * FROM work_focus_sessions WHERE id = ?').get(id);
    const session = formatSession(row);
    eventBus?.publish('work.focus.completed', {
      sessionId: id,
      actorId: safeActorId,
      completedMinutes: completed,
      status: safeStatus,
    });

    return { ok: true, session, report: getFocusReport() };
  }

  return {
    listNotes,
    addNote,
    deleteNote,
    migrateLegacyNotes,
    recordFocusSession,
    getFocusReport,
  };
}
