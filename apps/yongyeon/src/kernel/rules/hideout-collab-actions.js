// apps/yongyeon/src/kernel/rules/hideout-collab-actions.js
// Transition handlers for hideout agent bots, collaboration events, huddles, tea rounds, and whiteboard notes.

import {
  VALID_COLLAB_KINDS,
  VALID_BOT_PROVENANCES,
  VALID_EXPRESSIONS,
  VALID_NOTE_COLORS,
  clamp,
  round2,
  getZone,
  getEntity,
  getObject,
  computeZonePos,
  sanitizePublicText,
} from './helpers.js';

export const HIDEOUT_COLLAB_ACTION_HANDLERS = {
  register_bot({ next, action, nextSeq, violations, emit }) {
    const id = String(action.botId || action.id || '').trim();
    if (!id || !/^[a-zA-Z0-9_-]{2,48}$/.test(id)) {
      violations.push('Valid botId is required');
      return;
    }
    const targetZone = getZone(next, action.zoneId || 'pond');
    if (!targetZone) {
      violations.push(`Unknown zone '${action.zoneId}'`);
      return;
    }
    const provenance = VALID_BOT_PROVENANCES.has(action.provenance) ? action.provenance : 'world-local';
    const existing = getEntity(next, id);
    if (!existing && next.entities.filter((e) => e.kind === 'agent_bot').length >= 8) {
      violations.push('Maximum 8 agent_bot entities reached');
      return;
    }
    const botName = sanitizePublicText(action.name || id, 40);
    const role = sanitizePublicText(action.role || 'member', 24);
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(String(action.accentColor || '')) ? String(action.accentColor) : '#7dd3fc';
    const bio = sanitizePublicText(action.bio || '', 120);
    const currentTask = action.currentTask ? sanitizePublicText(action.currentTask, 90) : null;
    const toNonNegInt = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    };
    const audienceKind = action.audienceKind !== undefined
      ? (action.audienceKind ? sanitizePublicText(action.audienceKind, 24) : null)
      : (existing?.state?.audienceKind ?? null);
    const allowedToolsCount = action.allowedToolsCount !== undefined
      ? toNonNegInt(action.allowedToolsCount)
      : (existing?.state?.allowedToolsCount ?? null);
    const budgetUsed = action.budgetUsed !== undefined
      ? toNonNegInt(action.budgetUsed)
      : (existing?.state?.budgetUsed ?? null);
    const budgetLimit = action.budgetLimit !== undefined
      ? toNonNegInt(action.budgetLimit)
      : (existing?.state?.budgetLimit ?? null);
    const connectionHealthy = action.connectionHealthy !== undefined
      ? (typeof action.connectionHealthy === 'boolean' ? action.connectionHealthy : null)
      : (existing?.state?.connectionHealthy ?? null);
    const botState = {
      role,
      accentColor,
      bio,
      status: sanitizePublicText(action.status || 'idle', 24),
      expression: VALID_EXPRESSIONS.has(action.expression) ? action.expression : 'idle',
      mood: sanitizePublicText(action.mood || '집중', 24),
      currentTask,
      audienceKind,
      allowedToolsCount,
      budgetUsed,
      budgetLimit,
      connectionHealthy,
      lastEmote: existing?.state?.lastEmote || null,
      lastEmoteAt: existing?.state?.lastEmoteAt || null,
      lastSpeech: existing?.state?.lastSpeech || null,
      lastCollabAt: existing?.state?.lastCollabAt || null,
    };
    if (existing) {
      existing.name = botName;
      existing.zoneId = targetZone.id;
      existing.provenance = provenance;
      existing.state = { ...existing.state, ...botState };
      existing.pos = computeZonePos(next, targetZone, id, nextSeq);
    } else {
      next.entities.push({
        id,
        kind: 'agent_bot',
        name: botName,
        zoneId: targetZone.id,
        pos: computeZonePos(next, targetZone, id, nextSeq),
        ephemeral: true,
        provenance,
        sourceRef: sanitizePublicText(action.sourceRef || `hideout:${provenance}:${id}`, 80),
        state: botState,
      });
    }
    emit('register_bot', `아지트 봇 '${botName}' [${role} · ${provenance}] → ${targetZone.name}`, { botId: id, zoneId: targetZone.id, provenance });
  },

  remove_bot({ next, action, violations, emit }) {
    const id = String(action.botId || '');
    const bot = getEntity(next, id);
    if (!bot || bot.kind !== 'agent_bot') {
      violations.push(`Agent bot '${id}' not found`);
      return;
    }
    next.entities = next.entities.filter((e) => e.id !== id);
    emit('remove_bot', `아지트 봇 '${bot.name}' 퇴장`, { botId: id });
  },

  collab_event({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    const kind = String(action.kind || 'message');
    if (!VALID_COLLAB_KINDS.has(kind)) {
      violations.push(`Unsupported collaboration kind '${kind}'`);
      return;
    }
    const fromId = String(action.fromId || actorId || 'aria');
    const toId = String(action.toId || 'all');
    const fromEnt = fromId === 'user' ? null : getEntity(next, fromId);
    const toEnt = toId === 'user' || toId === 'all' ? null : getEntity(next, toId);
    if (fromId !== 'user' && !fromEnt) {
      violations.push(`Unknown collaboration sender '${fromId}'`);
      return;
    }
    if (toId !== 'user' && toId !== 'all' && !toEnt) {
      violations.push(`Unknown collaboration recipient '${toId}'`);
      return;
    }
    next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
    const envelopeId = String(action.envelopeId || `env_${nextSeq}`).slice(0, 96);
    // Idempotent duplicate suppression
    if (next.collabLog.some((e) => e.id === envelopeId)) {
      emit('collab_event', `중복 협업 이벤트 무시 (${envelopeId})`, { envelopeId, deduplicated: true });
      return;
    }
    const summary = sanitizePublicText(action.summary || '', 200);
    if (!summary) {
      violations.push('Collaboration summary must not be empty');
      return;
    }
    // Optionally gather an agent_bot sender to recipient's zone (never moves visitor out of courtyard)
    if (action.gather && fromEnt && fromEnt.kind === 'agent_bot' && toEnt) {
      const tz = getZone(next, toEnt.zoneId);
      if (tz) {
        fromEnt.zoneId = tz.id;
        fromEnt.pos = computeZonePos(next, tz, fromEnt.id, nextSeq);
      }
    }
    const zoneId = toEnt?.zoneId || fromEnt?.zoneId || 'pond';
    const worldLocal = action.worldLocal !== false;
    const envelope = {
      id: envelopeId,
      kind,
      fromId,
      toId,
      zoneId,
      summary,
      taskRef: action.taskRef ? sanitizePublicText(action.taskRef, 80) : null,
      correlationId: action.correlationId ? sanitizePublicText(action.correlationId, 80) : null,
      worldLocal,
      at: nowIso,
    };
    next.collabLog = [envelope, ...next.collabLog].slice(0, 40);
    if (fromEnt) {
      fromEnt.state.status = 'collaborating';
      fromEnt.state.lastSpeech = summary;
      fromEnt.state.lastSpeechAt = nowIso;
      fromEnt.state.lastCollabAt = nowIso;
    }
    if (toEnt) {
      toEnt.state.status = 'collaborating';
      toEnt.state.lastCollabAt = nowIso;
    }
    const fromName = fromEnt?.name || (fromId === 'user' ? '주인님' : fromId);
    const toName = toEnt?.name || (toId === 'all' ? '전체' : toId === 'user' ? '주인님' : toId);
    emit('collab_event', `${fromName} → ${toName} [${kind}]: ${summary.slice(0, 80)}`, { envelopeId, kind, fromId, toId });
  },

  huddle({ next, action, actorId, nowIso, nextSeq, emit }) {
    const targetZone = getZone(next, action.zoneId || 'pond') || getZone(next, 'pond');
    const topic = sanitizePublicText(action.topic || '용연 광장 스탠드업 모임', 140);
    for (const ent of next.entities) {
      if (ent.kind === 'doll' || ent.kind === 'agent_bot') {
        ent.zoneId = targetZone.id;
        ent.pos = computeZonePos(next, targetZone, ent.id, nextSeq);
        ent.state.status = 'collaborating';
        ent.state.lastEmote = 'wave';
        ent.state.lastEmoteAt = nowIso;
        ent.state.mood = '반가움';
      }
    }
    next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
    const envelopeId = String(action.envelopeId || `huddle_${nextSeq}`).slice(0, 96);
    next.collabLog = [
      {
        id: envelopeId,
        kind: 'task_proposed',
        fromId: actorId === 'user' ? 'user' : 'aria',
        toId: 'all',
        zoneId: targetZone.id,
        summary: topic,
        taskRef: null,
        correlationId: null,
        worldLocal: true,
        at: nowIso,
      },
      ...next.collabLog,
    ].slice(0, 40);
    emit('huddle', `'${targetZone.name}'에 아지트 전원 모임: ${topic}`, { zoneId: targetZone.id, topic });
  },

  tea_round({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    const targetZone = getZone(next, action.zoneId || 'pond') || getZone(next, 'pond');
    if (!targetZone) {
      violations.push('Target zone not found for tea_round');
      return;
    }
    const topic = sanitizePublicText(action.topic || '용연 청옥 차 나누기', 120);
    let participants = 0;
    for (const ent of next.entities) {
      if (ent.id === 'aria' || ent.kind === 'agent_bot') {
        ent.zoneId = targetZone.id;
        ent.pos = computeZonePos(next, targetZone, ent.id, nextSeq);
        ent.state.lastEmote = 'tea';
        ent.state.lastEmoteAt = nowIso;
        ent.state.mood = '따뜻함';
        if (ent.id === 'aria') {
          ent.state.energy = round2(clamp((ent.state.energy ?? 70) + 8, 0, 100));
          ent.state.expression = 'success';
        }
        participants++;
      }
    }
    const teaTable = getObject(next, 'courtyard_tea_table');
    if (teaTable) {
      teaTable.state.teaServings = (teaTable.state.teaServings || 0) + 1;
    }
    next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
    const envelopeId = String(action.envelopeId || `tea_${nextSeq}`).slice(0, 96);
    next.collabLog = [
      {
        id: envelopeId,
        kind: 'message',
        fromId: actorId === 'user' ? 'user' : 'aria',
        toId: 'all',
        zoneId: targetZone.id,
        summary: `${topic} (${participants}명 참여 · 에너지 +8)`,
        taskRef: null,
        correlationId: null,
        worldLocal: true,
        at: nowIso,
      },
      ...next.collabLog,
    ].slice(0, 40);
    emit('tea_round', `'${targetZone.name}'에서 ${topic} (${participants}명)`, {
      zoneId: targetZone.id,
      participants,
      topic,
    });
  },

  pin_note({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    next.whiteboard = Array.isArray(next.whiteboard) ? [...next.whiteboard] : [];
    const text = sanitizePublicText(action.text || '', 200);
    if (!text) {
      violations.push('Whiteboard note text is required');
      return;
    }
    const noteId = sanitizePublicText(action.noteId || `note_${nextSeq}`, 48).replace(/[^a-zA-Z0-9_-]/g, '_');
    const zoneId = getZone(next, action.zoneId) ? action.zoneId : 'archive';
    const color = VALID_NOTE_COLORS.has(action.color) ? action.color : 'jade';
    const author = getEntity(next, actorId);
    const authorName = sanitizePublicText(action.authorName || author?.name || actorId || '주인님', 40);
    const note = {
      id: noteId,
      authorId: actorId,
      authorName,
      zoneId,
      color,
      text,
      at: nowIso,
    };
    next.whiteboard = [note, ...next.whiteboard.filter((n) => n.id !== noteId)].slice(0, 20);
    emit('pin_note', `${authorName}이(가) 화이트보드에 메모를 남김`, { noteId, zoneId, color });
  },

  unpin_note({ next, action, violations, emit }) {
    next.whiteboard = Array.isArray(next.whiteboard) ? [...next.whiteboard] : [];
    const noteId = String(action.noteId || '');
    const before = next.whiteboard.length;
    next.whiteboard = next.whiteboard.filter((n) => n.id !== noteId);
    if (next.whiteboard.length === before) {
      violations.push(`Whiteboard note '${noteId}' not found`);
      return;
    }
    emit('unpin_note', `화이트보드 메모(${noteId}) 제거`, { noteId });
  },
};
