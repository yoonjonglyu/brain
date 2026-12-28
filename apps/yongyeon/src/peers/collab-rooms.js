// apps/yongyeon/src/peers/collab-rooms.js
// Turn-limited multi-agent Collaboration Rooms & Moderator Orchestrator for Yongyeon.
// Persists shared room threads in SQLite, routes @mentions to the next speaker, enforces
// maxTurns budgets (preventing infinite bot-to-bot ping-pong), supports pause/resume/close
// Kill Switch controls, and deduplicates retried turns via clientMessageId.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';

const VALID_ZONES = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);
const MENTION_RE = /@([a-zA-Z0-9_-]{2,48})/g;

export function extractMentions(text, allowedIds = null) {
  const found = [];
  const seen = new Set();
  const s = String(text || '');
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(s)) !== null) {
    const id = m[1];
    if (seen.has(id)) continue;
    if (allowedIds && !allowedIds.has(id)) continue;
    seen.add(id);
    found.push(id);
  }
  return found;
}

export function createCollabRoomService({ store } = {}) {
  if (!store?.saveRoom) {
    throw new Error('createCollabRoomService requires a store with room persistence');
  }

  function createRoom({
    id = null,
    topic = '협업 회의',
    zoneId = 'pond',
    participants = [],
    maxTurns = 8,
    questId = null,
  } = {}) {
    const cleanZone = VALID_ZONES.has(zoneId) ? zoneId : 'pond';
    const cleanParticipants = Array.from(
      new Set((Array.isArray(participants) ? participants : []).map((s) => String(s || '').trim()).filter(Boolean))
    ).slice(0, 12);
    const boundedMax = Math.max(1, Math.min(24, Math.floor(Number(maxTurns) || 8)));
    const nowIso = new Date().toISOString();
    const room = {
      id: id ? String(id).trim().slice(0, 64) : `room_${crypto.randomUUID().slice(0, 8)}`,
      topic: sanitizePublicText(topic || '협업 회의', 140),
      zoneId: cleanZone,
      participants: cleanParticipants,
      status: 'open',
      maxTurns: boundedMax,
      turnCount: 0,
      currentSpeakerId: cleanParticipants[0] || null,
      summary: null,
      questId: questId ? sanitizePublicText(String(questId), 80) : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      closedAt: null,
    };
    store.saveRoom(room);
    return room;
  }

  function getRoom(roomId, { includeMessages = true, messageLimit = 80 } = {}) {
    const room = store.getRoom(String(roomId || '').trim());
    if (!room) return null;
    if (!includeMessages) return room;
    return { ...room, messages: store.listRoomMessages(room.id, messageLimit) };
  }

  function listRooms(limit = 30) {
    return store.listRooms(limit);
  }

  function postMessage(
    roomId,
    { fromId = 'user', fromName = null, body = '', nextSpeakerId = null, clientMessageId = null } = {}
  ) {
    const room = store.getRoom(String(roomId || '').trim());
    if (!room) {
      const err = new Error(`Room '${roomId}' not found`);
      err.statusCode = 404;
      throw err;
    }
    const cleanClientId = clientMessageId ? sanitizePublicText(String(clientMessageId), 80) : null;
    if (cleanClientId) {
      const existing = store.getRoomMessageByClientId(room.id, cleanClientId);
      if (existing) {
        return { ok: true, duplicate: true, room, message: existing, autoClosed: false };
      }
    }
    if (room.status !== 'open') {
      const err = new Error(`Room '${room.id}' is ${room.status} and cannot accept new turns`);
      err.statusCode = 409;
      throw err;
    }
    const cleanBody = sanitizePublicText(body || '', 300);
    if (!cleanBody) {
      const err = new Error('body is required');
      err.statusCode = 400;
      throw err;
    }

    const allowedSet = new Set(room.participants);
    const mentions = extractMentions(cleanBody, allowedSet).filter((id) => id !== fromId);
    const explicitNext =
      nextSpeakerId && allowedSet.has(nextSpeakerId) && nextSpeakerId !== fromId ? String(nextSpeakerId) : null;
    const resolvedNext =
      explicitNext ||
      mentions[0] ||
      room.participants.find((id) => id !== fromId) ||
      null;

    const nowIso = new Date().toISOString();
    const nextTurnIndex = room.turnCount + 1;
    const msg = {
      id: `rmsg_${crypto.randomUUID()}`,
      roomId: room.id,
      turnIndex: nextTurnIndex,
      fromId: sanitizePublicText(fromId, 48),
      fromName: sanitizePublicText(fromName || fromId, 48),
      body: cleanBody,
      mentions,
      nextSpeakerId: resolvedNext,
      clientMessageId: cleanClientId,
      createdAt: nowIso,
    };
    store.saveRoomMessage(msg);

    room.turnCount = nextTurnIndex;
    room.currentSpeakerId = resolvedNext;
    room.updatedAt = nowIso;
    let autoClosed = false;
    if (room.turnCount >= room.maxTurns) {
      room.status = 'closed';
      room.closedAt = nowIso;
      room.currentSpeakerId = null;
      room.summary = sanitizePublicText(`턴 예산(${room.maxTurns}턴) 완료: ${cleanBody}`, 180);
      autoClosed = true;
    }
    store.saveRoom(room);
    return { ok: true, duplicate: false, room, message: msg, autoClosed };
  }

  function controlRoom(roomId, action, { summary = null } = {}) {
    const room = store.getRoom(String(roomId || '').trim());
    if (!room) {
      const err = new Error(`Room '${roomId}' not found`);
      err.statusCode = 404;
      throw err;
    }
    const op = String(action || '').toLowerCase();
    const nowIso = new Date().toISOString();
    if (op === 'pause') {
      if (room.status === 'closed') {
        const err = new Error('Closed room cannot be paused');
        err.statusCode = 409;
        throw err;
      }
      room.status = 'paused';
    } else if (op === 'resume') {
      if (room.status === 'closed') {
        const err = new Error('Closed room cannot be resumed');
        err.statusCode = 409;
        throw err;
      }
      room.status = 'open';
    } else if (op === 'close') {
      room.status = 'closed';
      room.closedAt = nowIso;
      room.currentSpeakerId = null;
      if (summary) room.summary = sanitizePublicText(summary, 200);
    } else {
      const err = new Error(`Unsupported room control action '${op}'`);
      err.statusCode = 400;
      throw err;
    }
    room.updatedAt = nowIso;
    store.saveRoom(room);
    return room;
  }

  return {
    createRoom,
    getRoom,
    listRooms,
    postMessage,
    controlRoom,
  };
}
