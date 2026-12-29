// apps/yongyeon/src/kernel/rules/entities-cards-actions.js
// Transition handlers for ephemeral spirits, courtyard visitors, feed cards, and approval gates.

import {
  clamp,
  round2,
  getZone,
  getEntity,
  getObject,
  computeZonePos,
  sanitizePublicText,
} from './helpers.js';

export const ENTITIES_CARDS_ACTION_HANDLERS = {
  spawn_spirit({ next, action, nowIso, nextSeq, emit }) {
    const id = String(action.spiritId || `spirit_${nextSeq}`);
    const targetZone = getZone(next, action.zoneId || 'pond') || getZone(next, 'pond');
    const existing = getEntity(next, id);
    const spiritName = sanitizePublicText(action.name || id, 48);
    const role = sanitizePublicText(action.role || 'task', 24);
    if (existing) {
      existing.name = spiritName;
      existing.zoneId = targetZone.id;
      existing.state = { ...existing.state, role, summary: sanitizePublicText(action.summary || '', 120), active: true };
    } else {
      next.entities.push({
        id,
        kind: 'spirit',
        name: spiritName,
        zoneId: targetZone.id,
        pos: computeZonePos(next, targetZone, id, nextSeq),
        ephemeral: true,
        sourceRef: sanitizePublicText(action.sourceRef || `spirit:${id}`, 80),
        state: {
          role,
          expression: 'working',
          summary: sanitizePublicText(action.summary || '', 120),
          spawnedAt: nowIso,
          active: true,
        },
      });
    }
    next.atmosphere.rippleIntensity = round2(clamp(next.atmosphere.rippleIntensity + 0.08, 0, 1));
    emit('spawn_spirit', `정령 '${spiritName}' [${role}] → ${targetZone.name}`, { spiritId: id, zoneId: targetZone.id, role });
  },

  despawn_spirit({ next, action, nowIso, nextSeq, violations, emit }) {
    const id = String(action.spiritId || '');
    const spirit = getEntity(next, id);
    if (!spirit || spirit.kind !== 'spirit') {
      violations.push(`Spirit '${id}' not found`);
      return;
    }
    next.entities = next.entities.filter((e) => e.id !== id);
    if (action.createRelic) {
      const relicTitle = sanitizePublicText(action.relicTitle || `${spirit.name}의 흔적`, 60);
      next.objects.push({
        id: `relic_${nextSeq}`,
        zoneId: spirit.zoneId === 'courtyard' ? 'pond' : spirit.zoneId,
        kind: 'relic',
        title: relicTitle,
        affordances: ['inspect'],
        state: { summary: sanitizePublicText(action.summary || '정령 작업 완료 기념 유물', 140), sourceRef: spirit.sourceRef },
        provenance: { origin: spirit.sourceRef, createdAt: nowIso },
      });
    }
    emit('despawn_spirit', `정령 '${spirit.name}' 귀환 완료`, { spiritId: id, createRelic: Boolean(action.createRelic) });
  },

  spawn_visitor({ next, action, nextSeq, emit }) {
    const id = String(action.visitorId || `visitor_${nextSeq}`);
    const courtyard = getZone(next, 'courtyard');
    const existing = getEntity(next, id);
    const name = sanitizePublicText(action.name || id, 48);
    if (!existing) {
      next.entities.push({
        id,
        kind: 'visitor',
        name,
        zoneId: 'courtyard',
        pos: computeZonePos(next, courtyard, id, nextSeq),
        ephemeral: true,
        sourceRef: sanitizePublicText(action.sourceRef || `visitor:${id}`, 80),
        state: {
          expression: 'idle',
          mood: action.pendingApproval ? '입장 대기 중' : '방문 중',
          pendingApproval: Boolean(action.pendingApproval),
          publicBio: sanitizePublicText(action.publicBio || '', 120),
        },
      });
    }
    emit('spawn_visitor', `방문 DOLL '${name}' 객청 도착${action.pendingApproval ? ' (승인 대기)' : ''}`, { visitorId: id, pendingApproval: Boolean(action.pendingApproval) });
  },

  despawn_visitor({ next, action, violations, emit }) {
    const id = String(action.visitorId || '');
    const visitor = getEntity(next, id);
    if (!visitor || visitor.kind !== 'visitor') {
      violations.push(`Visitor '${id}' not found`);
      return;
    }
    next.entities = next.entities.filter((e) => e.id !== id);
    emit('despawn_visitor', `방문 DOLL '${visitor.name}' 객청 배웅${action.reason ? ` (${sanitizePublicText(action.reason, 60)})` : ''}`, { visitorId: id });
  },

  record_card({ next, action, nowIso, nextSeq, emit }) {
    next.feedCards = Array.isArray(next.feedCards) ? [...next.feedCards] : [];
    const meta = action.meta && typeof action.meta === 'object' ? action.meta : {};
    const sourceId = typeof meta.sourceId === 'string' && meta.sourceId.trim() ? meta.sourceId.trim() : null;
    const existingBySource = sourceId ? next.feedCards.find((c) => c.meta?.sourceId === sourceId) : null;
    const card = {
      id: String(action.cardId || existingBySource?.id || `card_${nextSeq}`),
      kind: sanitizePublicText(action.kind || 'update', 32),
      status: ['working', 'needs_input', 'ready', 'rejected'].includes(action.status) ? action.status : 'ready',
      title: sanitizePublicText(action.title || '성역 알림', 80),
      body: sanitizePublicText(action.body || '', 360),
      meta,
      at: existingBySource && existingBySource.status === action.status && existingBySource.body === sanitizePublicText(action.body || '', 360)
        ? existingBySource.at
        : nowIso,
      seq: existingBySource && existingBySource.status === action.status && existingBySource.title === sanitizePublicText(action.title || '성역 알림', 80) && existingBySource.body === sanitizePublicText(action.body || '', 360)
        ? existingBySource.seq
        : nextSeq,
    };
    next.feedCards = [
      card,
      ...next.feedCards.filter((c) => c.id !== card.id && !(sourceId && c.meta?.sourceId === sourceId)),
    ].slice(0, 40);
    if (!existingBySource || existingBySource.status !== card.status || existingBySource.body !== card.body) {
      emit('record_card', `카드 [${card.status}] ${card.title}`, { cardId: card.id, status: card.status });
    }
  },

  create_approval({ next, action, nowIso, nextSeq, emit }) {
    next.pendingApprovals = Array.isArray(next.pendingApprovals) ? [...next.pendingApprovals] : [];
    next.feedCards = Array.isArray(next.feedCards) ? [...next.feedCards] : [];
    const gateId = String(action.gateId || `gate_${nextSeq}`);
    const gate = {
      id: gateId,
      kind: sanitizePublicText(action.kind || 'visitor_entry', 32),
      title: sanitizePublicText(action.title || '확인이 필요합니다', 90),
      detail: sanitizePublicText(action.detail || '', 260),
      status: 'needs_input',
      payload: action.payload && typeof action.payload === 'object' ? action.payload : {},
      createdAt: nowIso,
      resolvedAt: null,
    };
    next.pendingApprovals = [gate, ...next.pendingApprovals.filter((g) => g.id !== gateId)].slice(0, 12);
    const card = {
      id: `card_${gateId}`,
      kind: 'approval',
      status: 'needs_input',
      title: gate.title,
      body: gate.detail,
      meta: { gateId, gateKind: gate.kind },
      at: nowIso,
      seq: nextSeq,
    };
    next.feedCards = [card, ...next.feedCards.filter((c) => c.id !== card.id)].slice(0, 40);
    const aria = getEntity(next, 'aria');
    if (aria) aria.state.expression = 'awaiting';
    emit('create_approval', `승인 요청: ${gate.title}`, { gateId, kind: gate.kind });
  },

  resolve_approval({ next, action, nowIso, violations, emit }) {
    next.pendingApprovals = Array.isArray(next.pendingApprovals) ? [...next.pendingApprovals] : [];
    next.feedCards = Array.isArray(next.feedCards) ? [...next.feedCards] : [];
    const gateId = String(action.gateId || '');
    const gate = next.pendingApprovals.find((g) => g.id === gateId);
    if (!gate) {
      violations.push(`Approval gate '${gateId}' not found`);
      return;
    }
    if (gate.status !== 'needs_input') {
      violations.push(`Approval gate '${gateId}' already resolved (${gate.status})`);
      return;
    }
    const approved = action.decision === 'approve';
    gate.status = approved ? 'ready' : 'rejected';
    gate.resolvedAt = nowIso;
    gate.note = action.note ? sanitizePublicText(action.note, 140) : null;

    // Update paired feed card
    const card = next.feedCards.find((c) => c.meta?.gateId === gateId || c.id === `card_${gateId}`);
    if (card) {
      card.status = approved ? 'ready' : 'rejected';
      card.body = `${gate.detail}${approved ? ' — 승인됨' : ' — 거절됨'}${gate.note ? ` (${gate.note})` : ''}`;
      card.at = nowIso;
    }

    if (gate.kind === 'visitor_entry' && gate.payload?.visitorId) {
      const visitor = getEntity(next, gate.payload.visitorId);
      if (approved && visitor) {
        visitor.state.pendingApproval = false;
        visitor.state.mood = '차 마시는 중';
        const gb = getObject(next, 'courtyard_guestbook');
        if (gb) {
          const entries = Array.isArray(gb.state.entries) ? [...gb.state.entries] : [];
          entries.push({ author: visitor.name, text: gate.note || '승인해 주셔서 고마워요! 용연 객청의 물빛이 참 맑네요.', at: nowIso });
          gb.state.entries = entries.slice(-20);
        }
        const table = getObject(next, 'courtyard_tea_table');
        if (table) {
          table.state.teaServings = (table.state.teaServings || 0) + 1;
        }
      } else if (!approved && visitor) {
        next.entities = next.entities.filter((e) => e.id !== gate.payload.visitorId);
      }
    }

    const aria = getEntity(next, 'aria');
    if (aria) aria.state.expression = approved ? 'success' : 'idle';
    emit('resolve_approval', `승인 ${approved ? '완료' : '거절'}: ${gate.title}`, { gateId, decision: action.decision });
  },
};
