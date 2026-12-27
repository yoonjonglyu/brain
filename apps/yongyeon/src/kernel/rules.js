// apps/yongyeon/src/kernel/rules.js
// Pure deterministic transition function, secret sanitizer, and world invariants.

import { computeLightingFromIso } from './seed.js';

export const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{16,}/g,
  /AQ\.[0-9A-Za-z._-]{12,}/g,
  /sk-[0-9A-Za-z_-]{12,}/g,
  /nvapi-[0-9A-Za-z_-]{12,}/g,
  /gh[po]_[0-9A-Za-z]{16,}/g,
  /github_pat_[0-9A-Za-z_]{16,}/g,
  /xox[baprs]-[0-9A-Za-z-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /hf_[0-9A-Za-z]{16,}/g,
  /\d{8,12}:[A-Za-z0-9_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /Bearer\s+[0-9A-Za-z._-]{16,}/gi,
];

export function sanitizePublicText(text, maxLen = 240) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (const re of SECRET_PATTERNS) {
    s = s.replace(re, '[REDACTED]');
  }
  s = s.replace(/[A-Za-z]:\\[^\s]*\.env\b/gi, '[ENV_PATH]');
  s = s.replace(/\/[^\s]*\.env\b/gi, '[ENV_PATH]');
  if (s.length > maxLen) {
    s = `${s.slice(0, maxLen - 1)}…`;
  }
  return s;
}

export function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function round2(val) {
  return Math.round(val * 100) / 100;
}

export function getZone(state, zoneId) {
  return state.zones.find((z) => z.id === zoneId) || null;
}

export function getEntity(state, entityId) {
  return state.entities.find((e) => e.id === entityId) || null;
}

export function getObject(state, objectId) {
  return state.objects.find((o) => o.id === objectId) || null;
}

function seededOffset(seed, seq, index, spread = 28) {
  const h = Math.sin((seed + seq * 131 + index * 977) * 0.137) * 10000;
  const frac = h - Math.floor(h);
  return Math.round((frac * 2 - 1) * spread);
}

function computeZonePos(state, zone, entityId, seq) {
  const idx = state.entities.findIndex((e) => e.id === entityId);
  const dx = entityId === 'aria' ? 0 : seededOffset(state.seed, seq, idx + 1, Math.min(62, zone.layout.radius - 18));
  const dy = entityId === 'aria' ? -6 : seededOffset(state.seed + 7, seq, idx + 3, Math.min(44, zone.layout.radius - 20));
  return { x: zone.layout.x + dx, y: zone.layout.y + dy, z: 0 };
}

export function validateInvariants(state) {
  const violations = [];
  const zoneIds = new Set(state.zones.map((z) => z.id));

  if (state.atmosphere.pondClarity < 0 || state.atmosphere.pondClarity > 1) {
    violations.push('pondClarity out of [0,1]');
  }
  if (state.atmosphere.rippleIntensity < 0 || state.atmosphere.rippleIntensity > 1) {
    violations.push('rippleIntensity out of [0,1]');
  }

  for (const e of state.entities) {
    if (!zoneIds.has(e.zoneId)) {
      violations.push(`entity '${e.id}' references missing zone '${e.zoneId}'`);
    }
    if (e.kind === 'visitor' && e.zoneId !== 'courtyard') {
      violations.push(`visitor '${e.id}' violated courtyard boundary (zone='${e.zoneId}')`);
    }
    const en = e.state?.energy;
    if (typeof en === 'number' && (en < 0 || en > 100)) {
      violations.push(`entity '${e.id}' energy out of [0,100] (${en})`);
    }
  }

  for (const o of state.objects) {
    if (!zoneIds.has(o.zoneId)) {
      violations.push(`object '${o.id}' references missing zone '${o.zoneId}'`);
    }
  }

  return violations;
}

const VISITOR_ALLOWED_VERBS = new Set(['inspect', 'sign', 'offer']);
const VALID_WEATHERS = new Set(['clear', 'mist', 'rain', 'starlight', 'storm']);
const VALID_EXPRESSIONS = new Set(['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting']);
export const VALID_COLLAB_KINDS = new Set([
  'message',
  'help_requested',
  'task_proposed',
  'task_assigned',
  'artifact_shared',
  'result_reported',
  'acknowledge',
]);
export const VALID_BOT_PROVENANCES = new Set(['brain-session', 'brain-profile', 'external-peer', 'world-local']);
export const VALID_QUEST_STATUSES = new Set(['open', 'in_progress', 'review', 'done']);
export const VALID_QUEST_PRIORITIES = new Set(['low', 'normal', 'high']);
export const VALID_NOTE_COLORS = new Set(['jade', 'amber', 'ink', 'rose']);

export function transition(state, action, ctx = {}) {
  const next = structuredClone(state);
  const nowIso = ctx.nowIso || action?.nowIso || new Date().toISOString();
  const nextSeq = (next.clock?.tickSeq || 0) + 1;
  next.clock = {
    ...next.clock,
    tickSeq: nextSeq,
    nowIso,
  };
  next.atmosphere.lighting = next.atmosphere.lightingOverride && next.atmosphere.lightingOverride !== 'auto'
    ? next.atmosphere.lightingOverride
    : computeLightingFromIso(nowIso);

  const events = [];
  const effects = [];
  const violations = [];
  const actorId = action?.actorId || 'aria';
  const emit = (type, summary, payload = {}) => {
    events.push({
      seq: nextSeq,
      ts: nowIso,
      actorId,
      actionType: type,
      summary: sanitizePublicText(summary, 200),
      payload,
    });
    effects.push(sanitizePublicText(summary, 160));
  };

  switch (action?.type) {
    case 'move': {
      const entity = getEntity(next, actorId);
      const targetZone = getZone(next, action.toZoneId);
      if (!entity) {
        violations.push(`Unknown entity '${actorId}'`);
        break;
      }
      if (!targetZone) {
        violations.push(`Unknown zone '${action.toZoneId}'`);
        break;
      }
      if (entity.kind === 'visitor' && targetZone.id !== 'courtyard') {
        violations.push('Visitor entities are restricted to courtyard');
        break;
      }
      const fromZone = getZone(next, entity.zoneId);
      if (
        !action.direct &&
        fromZone &&
        fromZone.id !== targetZone.id &&
        !fromZone.adjacent.includes(targetZone.id)
      ) {
        violations.push(`Zone '${fromZone.id}' is not adjacent to '${targetZone.id}'`);
        break;
      }
      const prevZoneId = entity.zoneId;
      entity.zoneId = targetZone.id;
      entity.pos = computeZonePos(next, targetZone, entity.id, nextSeq);
      if (typeof entity.state.energy === 'number' && prevZoneId !== targetZone.id) {
        entity.state.energy = round2(clamp(entity.state.energy - 2, 0, 100));
      }
      if (entity.kind === 'doll' && prevZoneId !== targetZone.id) {
        entity.state.activity = targetZone.id === 'nest' ? 'resting' : targetZone.id === 'craft' ? 'crafting' : 'observing';
        entity.state.expression = targetZone.id === 'nest' ? 'resting' : 'observing';
      }
      emit('move', `${entity.name}: ${prevZoneId} → ${targetZone.name}`, {
        entityId: entity.id,
        fromZoneId: prevZoneId,
        toZoneId: targetZone.id,
      });
      break;
    }

    case 'interact': {
      const entity = getEntity(next, actorId);
      const obj = getObject(next, action.objectId);
      const verb = String(action.verb || 'inspect').toLowerCase();
      if (!entity) {
        violations.push(`Unknown entity '${actorId}'`);
        break;
      }
      if (!obj) {
        violations.push(`Unknown object '${action.objectId}'`);
        break;
      }
      if (entity.kind === 'visitor') {
        if (obj.zoneId !== 'courtyard') {
          violations.push('Visitor entities can only interact inside courtyard');
          break;
        }
        if (!VISITOR_ALLOWED_VERBS.has(verb)) {
          violations.push(`Visitor verb '${verb}' is forbidden in courtyard sandbox`);
          break;
        }
      }
      if (!obj.affordances.includes(verb)) {
        violations.push(`Object '${obj.id}' does not support affordance '${verb}'`);
        break;
      }
      if (entity.zoneId !== obj.zoneId) {
        if (action.autoMove && entity.kind !== 'visitor') {
          const z = getZone(next, obj.zoneId);
          if (z) {
            entity.zoneId = z.id;
            entity.pos = computeZonePos(next, z, entity.id, nextSeq);
          }
        } else {
          violations.push(`Actor '${entity.id}' is in '${entity.zoneId}' but object '${obj.id}' is in '${obj.zoneId}'`);
          break;
        }
      }

      const note = action.note ? sanitizePublicText(action.note, 140) : '';
      if (verb === 'rest') {
        entity.state.energy = round2(clamp((entity.state.energy ?? 50) + 18, 0, 100));
        entity.state.expression = 'resting';
        entity.state.activity = 'resting';
        entity.state.mood = '충전 중';
        obj.state.restCount = (obj.state.restCount || 0) + 1;
        emit('interact', `${entity.name}이(가) ${obj.title}에서 휴식 (에너지 +18)`, { objectId: obj.id, verb });
      } else if (verb === 'tidy') {
        next.atmosphere.pondClarity = round2(clamp(next.atmosphere.pondClarity + 0.06, 0, 1));
        next.atmosphere.rippleIntensity = round2(clamp(next.atmosphere.rippleIntensity - 0.03, 0, 1));
        entity.state.energy = round2(clamp((entity.state.energy ?? 50) - 3, 0, 100));
        entity.state.expression = 'working';
        entity.state.activity = 'crafting';
        obj.state.tidyCount = (obj.state.tidyCount || 0) + 1;
        emit('interact', `${entity.name}이(가) ${obj.title} 정리 완료 (연못 맑기 +0.06)`, { objectId: obj.id, verb });
      } else if (verb === 'tend') {
        next.atmosphere.pondClarity = round2(clamp(next.atmosphere.pondClarity + 0.08, 0, 1));
        next.atmosphere.rippleIntensity = round2(clamp(next.atmosphere.rippleIntensity - 0.05, 0, 1));
        entity.state.energy = round2(clamp((entity.state.energy ?? 50) - 2, 0, 100));
        entity.state.expression = 'observing';
        entity.state.mood = '차분함';
        obj.state.tendCount = (obj.state.tendCount || 0) + 1;
        if (typeof obj.state.bloom === 'number') {
          obj.state.bloom = round2(clamp(obj.state.bloom + 0.05, 0, 1));
        }
        emit('interact', `${entity.name}이(가) ${obj.title} 돌봄 (연못 맑기 +0.08)`, { objectId: obj.id, verb });
      } else if (verb === 'craft') {
        const relicTitle = sanitizePublicText(action.title || note || `청룡 공방 유물 #${nextSeq}`, 60);
        const relicId = `relic_${nextSeq}`;
        next.objects.push({
          id: relicId,
          zoneId: 'craft',
          kind: 'relic',
          title: relicTitle,
          affordances: ['inspect'],
          state: { summary: note || '용연 공방에서 빚어낸 기념 유물', craftedSeq: nextSeq },
          provenance: { origin: actorId, createdAt: nowIso },
        });
        // Cap relics list gently so UI stays crisp
        const relics = next.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));
        if (relics.length > 18) {
          const dropId = relics[0].id;
          next.objects = next.objects.filter((o) => o.id !== dropId);
        }
        entity.state.energy = round2(clamp((entity.state.energy ?? 50) - 6, 0, 100));
        entity.state.expression = 'success';
        entity.state.activity = 'crafting';
        entity.state.relicCount = (entity.state.relicCount || 0) + 1;
        entity.state.mood = '뿌듯함';
        obj.state.relicsCrafted = (obj.state.relicsCrafted || 0) + 1;
        emit('interact', `${entity.name}이(가) 유물 '${relicTitle}' 제작`, { objectId: obj.id, verb, relicId });
      } else if (verb === 'ring') {
        next.atmosphere.rippleIntensity = round2(clamp(next.atmosphere.rippleIntensity + 0.15, 0, 1));
        entity.state.expression = 'observing';
        obj.state.ringCount = (obj.state.ringCount || 0) + 1;
        obj.state.lastRungAt = nowIso;
        emit('interact', `${obj.title} 종소리 울림 — 연못에 파동 확산`, { objectId: obj.id, verb });
      } else if (verb === 'sign') {
        const entries = Array.isArray(obj.state.entries) ? [...obj.state.entries] : [];
        entries.push({
          author: entity.name,
          text: note || '용연의 고요한 물빛을 기억하며 다녀갑니다.',
          at: nowIso,
        });
        obj.state.entries = entries.slice(-20);
        entity.state.expression = 'success';
        emit('interact', `${entity.name}이(가) 방명록에 글을 남김`, { objectId: obj.id, verb });
      } else if (verb === 'offer') {
        const cards = Array.isArray(obj.state.offeredCards) ? [...obj.state.offeredCards] : [];
        cards.push({
          from: entity.name,
          card: note || '작은 청옥 찻잔 카드',
          at: nowIso,
        });
        obj.state.offeredCards = cards.slice(-20);
        obj.state.teaServings = (obj.state.teaServings || 0) + 1;
        emit('interact', `${entity.name}이(가) 객청 찻상에 기념 카드를 올림`, { objectId: obj.id, verb });
      } else {
        entity.state.expression = 'observing';
        if (typeof obj.state.reflections === 'number') obj.state.reflections += 1;
        emit('interact', `${entity.name}이(가) ${obj.title}을(를) 살펴봄`, { objectId: obj.id, verb });
      }
      break;
    }

    case 'speak': {
      const text = sanitizePublicText(action.text || '', 260);
      if (!text) {
        violations.push('Speech text must not be empty');
        break;
      }
      const speaker = getEntity(next, actorId);
      const speakerName = speaker ? speaker.name : actorId === 'user' ? '주인님' : actorId;
      if (speaker) {
        speaker.state.lastSpeech = text;
        speaker.state.lastSpeechAt = nowIso;
        if (action.expression && VALID_EXPRESSIONS.has(action.expression)) {
          speaker.state.expression = action.expression;
        }
      }
      const prevSpeakMsgs = Array.isArray(next.recentMessages) ? next.recentMessages : [];
      const lastSpeakMsg = prevSpeakMsgs[prevSpeakMsgs.length - 1];
      if (!lastSpeakMsg || lastSpeakMsg.actorId !== actorId || lastSpeakMsg.text !== text) {
        next.recentMessages = [
          ...prevSpeakMsgs,
          { seq: nextSeq, actorId, name: speakerName, text, at: nowIso },
        ].slice(-24);
      }
      emit('speak', `${speakerName}: "${text.slice(0, 90)}"`, { actorId, text });
      break;
    }

    case 'spawn_spirit': {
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
      break;
    }

    case 'despawn_spirit': {
      const id = String(action.spiritId || '');
      const spirit = getEntity(next, id);
      if (!spirit || spirit.kind !== 'spirit') {
        violations.push(`Spirit '${id}' not found`);
        break;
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
      break;
    }

    case 'spawn_visitor': {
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
      break;
    }

    case 'despawn_visitor': {
      const id = String(action.visitorId || '');
      const visitor = getEntity(next, id);
      if (!visitor || visitor.kind !== 'visitor') {
        violations.push(`Visitor '${id}' not found`);
        break;
      }
      next.entities = next.entities.filter((e) => e.id !== id);
      emit('despawn_visitor', `방문 DOLL '${visitor.name}' 객청 배웅${action.reason ? ` (${sanitizePublicText(action.reason, 60)})` : ''}`, { visitorId: id });
      break;
    }

    case 'record_card': {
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
      break;
    }

    case 'emote': {
      const EMOTE_MAP = {
        wave: { expression: 'idle', mood: '반가움', label: '손 흔들며 인사' },
        focus: { expression: 'working', mood: '깊은 집중', label: '청옥빛 집중' },
        rest: { expression: 'resting', mood: '평온한 휴식', label: '고요히 숨 고름' },
        sparkle: { expression: 'success', mood: '기쁨', label: '별빛 반짝임' },
        tea: { expression: 'idle', mood: '다정함', label: '따뜻한 차 권함' },
        observe: { expression: 'observing', mood: '사려 깊음', label: '수면 관찰' },
        celebrate: { expression: 'success', mood: '뿌듯함', label: '축하 인사' },
      };
      const rawEmote = String(action.emote || 'wave').toLowerCase();
      const spec = EMOTE_MAP[rawEmote] || EMOTE_MAP.wave;
      const aria = getEntity(next, actorId) || getEntity(next, 'aria');
      if (aria) {
        aria.state.expression = spec.expression;
        aria.state.mood = spec.mood;
        aria.state.lastEmote = EMOTE_MAP[rawEmote] ? rawEmote : 'wave';
        aria.state.lastEmoteAt = nowIso;
      }
      if (rawEmote === 'tea') {
        const table = getObject(next, 'courtyard_tea_table');
        if (table) table.state.teaServings = (table.state.teaServings || 0) + 1;
      }
      if (action.text) {
        const text = sanitizePublicText(action.text, 220);
        if (text) {
          const prevEmoteMsgs = Array.isArray(next.recentMessages) ? next.recentMessages : [];
          const lastEmoteMsg = prevEmoteMsgs[prevEmoteMsgs.length - 1];
          const emoteActorId = aria?.id || 'aria';
          if (!lastEmoteMsg || lastEmoteMsg.actorId !== emoteActorId || lastEmoteMsg.text !== text) {
            next.recentMessages = [
              ...prevEmoteMsgs,
              { seq: nextSeq, actorId: emoteActorId, name: aria?.name || 'Aria', text, at: nowIso },
            ].slice(-24);
          }
          if (aria) {
            aria.state.lastSpeech = text;
            aria.state.lastSpeechAt = nowIso;
          }
        }
      }
      emit('emote', `${aria?.name || 'Aria'} — ${spec.label}`, { emote: EMOTE_MAP[rawEmote] ? rawEmote : 'wave' });
      // VRChat synchronized emote circle: nearby agent_bots echo the emote!
      const echoedEmote = EMOTE_MAP[rawEmote] ? rawEmote : 'wave';
      const activeZoneId = aria?.zoneId || 'pond';
      for (const ent of next.entities) {
        if (ent.kind === 'agent_bot' && ent.zoneId === activeZoneId) {
          ent.state.lastEmote = echoedEmote;
          ent.state.lastEmoteAt = nowIso;
          ent.state.mood = '호응';
        }
      }
      break;
    }

    case 'register_bot': {
      const id = String(action.botId || action.id || '').trim();
      if (!id || !/^[a-zA-Z0-9_-]{2,48}$/.test(id)) {
        violations.push('Valid botId is required');
        break;
      }
      const targetZone = getZone(next, action.zoneId || 'pond');
      if (!targetZone) {
        violations.push(`Unknown zone '${action.zoneId}'`);
        break;
      }
      const provenance = VALID_BOT_PROVENANCES.has(action.provenance) ? action.provenance : 'world-local';
      const existing = getEntity(next, id);
      if (!existing && next.entities.filter((e) => e.kind === 'agent_bot').length >= 8) {
        violations.push('Maximum 8 agent_bot entities reached');
        break;
      }
      const botName = sanitizePublicText(action.name || id, 40);
      const role = sanitizePublicText(action.role || 'member', 24);
      const accentColor = /^#[0-9a-fA-F]{6}$/.test(String(action.accentColor || '')) ? String(action.accentColor) : '#7dd3fc';
      const bio = sanitizePublicText(action.bio || '', 120);
      const currentTask = action.currentTask ? sanitizePublicText(action.currentTask, 90) : null;
      const botState = {
        role,
        accentColor,
        bio,
        status: sanitizePublicText(action.status || 'idle', 24),
        expression: VALID_EXPRESSIONS.has(action.expression) ? action.expression : 'idle',
        mood: sanitizePublicText(action.mood || '집중', 24),
        currentTask,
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
      break;
    }

    case 'remove_bot': {
      const id = String(action.botId || '');
      const bot = getEntity(next, id);
      if (!bot || bot.kind !== 'agent_bot') {
        violations.push(`Agent bot '${id}' not found`);
        break;
      }
      next.entities = next.entities.filter((e) => e.id !== id);
      emit('remove_bot', `아지트 봇 '${bot.name}' 퇴장`, { botId: id });
      break;
    }

    case 'collab_event': {
      const kind = String(action.kind || 'message');
      if (!VALID_COLLAB_KINDS.has(kind)) {
        violations.push(`Unsupported collaboration kind '${kind}'`);
        break;
      }
      const fromId = String(action.fromId || actorId || 'aria');
      const toId = String(action.toId || 'all');
      const fromEnt = fromId === 'user' ? null : getEntity(next, fromId);
      const toEnt = toId === 'user' || toId === 'all' ? null : getEntity(next, toId);
      if (fromId !== 'user' && !fromEnt) {
        violations.push(`Unknown collaboration sender '${fromId}'`);
        break;
      }
      if (toId !== 'user' && toId !== 'all' && !toEnt) {
        violations.push(`Unknown collaboration recipient '${toId}'`);
        break;
      }
      next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
      const envelopeId = String(action.envelopeId || `env_${nextSeq}`).slice(0, 96);
      // Idempotent duplicate suppression
      if (next.collabLog.some((e) => e.id === envelopeId)) {
        emit('collab_event', `중복 협업 이벤트 무시 (${envelopeId})`, { envelopeId, deduplicated: true });
        break;
      }
      const summary = sanitizePublicText(action.summary || '', 200);
      if (!summary) {
        violations.push('Collaboration summary must not be empty');
        break;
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
      break;
    }

    case 'huddle': {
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
      break;
    }

    case 'tea_round': {
      const targetZone = getZone(next, action.zoneId || 'pond') || getZone(next, 'pond');
      if (!targetZone) {
        violations.push('Target zone not found for tea_round');
        break;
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
      break;
    }

    case 'create_approval': {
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
      break;
    }

    case 'resolve_approval': {
      next.pendingApprovals = Array.isArray(next.pendingApprovals) ? [...next.pendingApprovals] : [];
      next.feedCards = Array.isArray(next.feedCards) ? [...next.feedCards] : [];
      const gateId = String(action.gateId || '');
      const gate = next.pendingApprovals.find((g) => g.id === gateId);
      if (!gate) {
        violations.push(`Approval gate '${gateId}' not found`);
        break;
      }
      if (gate.status !== 'needs_input') {
        violations.push(`Approval gate '${gateId}' already resolved (${gate.status})`);
        break;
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
      break;
    }

    case 'sync_doll': {
      const aria = getEntity(next, 'aria');
      if (aria) {
        if (action.expression && VALID_EXPRESSIONS.has(action.expression)) {
          aria.state.expression = action.expression;
        }
        if (action.activity) aria.state.activity = sanitizePublicText(action.activity, 32);
        if (typeof action.energy === 'number') aria.state.energy = round2(clamp(action.energy, 0, 100));
        if (action.mood) aria.state.mood = sanitizePublicText(action.mood, 40);
        if (action.currentFocus !== undefined) {
          aria.state.currentFocus = action.currentFocus ? sanitizePublicText(action.currentFocus, 140) : null;
        }
        if (action.targetZoneId && getZone(next, action.targetZoneId)) {
          const tz = getZone(next, action.targetZoneId);
          aria.zoneId = tz.id;
          aria.pos = computeZonePos(next, tz, 'aria', nextSeq);
        }
      }
      if (action.dollProfile && typeof action.dollProfile === 'object') {
        next.dollProfile = structuredClone(action.dollProfile);
        if (aria && Array.isArray(action.dollProfile.drives) && action.dollProfile.drives.length > 0) {
          aria.state.drives = Object.fromEntries(
            action.dollProfile.drives.map((d) => [d.id, d.weight])
          );
        }
        const beliefs = Array.isArray(action.dollProfile.beliefs) ? action.dollProfile.beliefs : [];
        if (beliefs.length > 0) {
          const scrolls = getObject(next, 'archive_scrolls');
          if (scrolls) {
            scrolls.state.count = beliefs.length;
            scrolls.state.beliefsPreview = beliefs.slice(0, 4).map((b) => sanitizePublicText(b.statement, 100));
          }
        }
      }
      if (action.weatherHint && VALID_WEATHERS.has(action.weatherHint)) {
        next.atmosphere.weather = action.weatherHint;
        if (action.weatherHint === 'storm') {
          next.atmosphere.rippleIntensity = round2(clamp(Math.max(next.atmosphere.rippleIntensity, 0.78), 0, 1));
          next.atmosphere.pondClarity = round2(clamp(Math.min(next.atmosphere.pondClarity, 0.48), 0, 1));
        } else if (action.weatherHint === 'mist') {
          next.atmosphere.rippleIntensity = round2(clamp(Math.max(next.atmosphere.rippleIntensity, 0.45), 0, 1));
          next.atmosphere.pondClarity = round2(clamp(Math.min(next.atmosphere.pondClarity, 0.68), 0, 1));
        } else if (action.weatherHint === 'clear' || action.weatherHint === 'starlight') {
          next.atmosphere.pondClarity = round2(clamp(Math.max(next.atmosphere.pondClarity, 0.85), 0, 1));
        }
      }
      emit('sync_doll', `Aria 상태 동기화 (${aria?.zoneId || 'pond'}, ${next.atmosphere.weather})`, {
        expression: aria?.state?.expression,
        zoneId: aria?.zoneId,
        weather: next.atmosphere.weather,
      });
      break;
    }

    case 'tick': {
      const aria = getEntity(next, 'aria');
      if (aria && typeof aria.state.energy === 'number') {
        if (aria.zoneId === 'nest') {
          aria.state.energy = round2(clamp(aria.state.energy + 4, 0, 100));
        } else if (aria.zoneId === 'craft') {
          aria.state.energy = round2(clamp(aria.state.energy - 1, 0, 100));
        }
      }
      // Gently relax water ripples & clarity toward calm baseline
      next.atmosphere.rippleIntensity = round2(clamp(next.atmosphere.rippleIntensity + (0.2 - next.atmosphere.rippleIntensity) * 0.25, 0, 1));
      next.atmosphere.pondClarity = round2(clamp(next.atmosphere.pondClarity + (0.9 - next.atmosphere.pondClarity) * 0.15, 0, 1));
      // Gently patrol spirits within their assigned zone
      for (const e of next.entities) {
        if (e.kind === 'spirit') {
          const z = getZone(next, e.zoneId);
          if (z) e.pos = computeZonePos(next, z, e.id, nextSeq);
        }
      }
      emit('tick', `시간 흐름 (tick #${nextSeq}, ${next.atmosphere.lighting}/${next.atmosphere.weather})`, {
        lighting: next.atmosphere.lighting,
      });
      break;
    }

    case 'create_quest': {
      next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
      const title = sanitizePublicText(action.title || '', 90);
      if (!title) {
        violations.push('Quest title is required');
        break;
      }
      const zoneId = getZone(next, action.zoneId) ? action.zoneId : 'craft';
      const priority = VALID_QUEST_PRIORITIES.has(action.priority) ? action.priority : 'normal';
      const questId = sanitizePublicText(action.questId || `q_${nextSeq}`, 48).replace(/[^a-zA-Z0-9_-]/g, '_');
      if (next.quests.some((q) => q.id === questId)) {
        violations.push(`Quest '${questId}' already exists`);
        break;
      }
      const assigneeId = action.assigneeId && getEntity(next, action.assigneeId) ? action.assigneeId : null;
      const quest = {
        id: questId,
        title,
        description: sanitizePublicText(action.description || '', 220),
        zoneId,
        assigneeId,
        priority,
        status: assigneeId ? 'in_progress' : 'open',
        progress: 0,
        rewardRelic: action.rewardRelic ? sanitizePublicText(action.rewardRelic, 60) : null,
        note: null,
        worldLocal: action.worldLocal !== false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      next.quests = [quest, ...next.quests].slice(0, 30);
      emit('create_quest', `새 퀘스트: ${title} (${zoneId})`, { questId, zoneId, priority });
      break;
    }

    case 'claim_quest': {
      next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
      const q = next.quests.find((item) => item.id === String(action.questId || ''));
      if (!q) {
        violations.push(`Quest '${action.questId}' not found`);
        break;
      }
      const assigneeId = String(action.assigneeId || actorId);
      const assignee = getEntity(next, assigneeId);
      if (!assignee || assignee.kind === 'visitor') {
        violations.push(`Invalid quest assignee '${assigneeId}'`);
        break;
      }
      q.assigneeId = assignee.id;
      q.status = q.status === 'done' ? 'done' : 'in_progress';
      q.updatedAt = nowIso;
      const z = getZone(next, q.zoneId);
      if (z) {
        assignee.zoneId = z.id;
        assignee.pos = computeZonePos(next, z, assignee.id, nextSeq);
        assignee.state.currentTask = q.title;
        assignee.state.status = 'working';
      }
      emit('claim_quest', `${assignee.name}이(가) 퀘스트 '${q.title}' 수락`, { questId: q.id, assigneeId: assignee.id });
      break;
    }

    case 'update_quest': {
      next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
      const q = next.quests.find((item) => item.id === String(action.questId || ''));
      if (!q) {
        violations.push(`Quest '${action.questId}' not found`);
        break;
      }
      if (typeof action.progress === 'number') {
        q.progress = Math.round(clamp(action.progress, 0, 100));
      }
      if (action.status && VALID_QUEST_STATUSES.has(action.status)) {
        q.status = action.status;
        if (q.status === 'done') q.progress = 100;
      }
      if (action.note !== undefined) {
        q.note = action.note ? sanitizePublicText(action.note, 160) : null;
      }
      if (action.assigneeId && getEntity(next, action.assigneeId)) {
        q.assigneeId = action.assigneeId;
      }
      q.updatedAt = nowIso;
      emit('update_quest', `퀘스트 '${q.title}' 갱신 (${q.status}, ${q.progress}%)`, {
        questId: q.id,
        status: q.status,
        progress: q.progress,
      });
      break;
    }

    case 'complete_quest': {
      next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
      const q = next.quests.find((item) => item.id === String(action.questId || ''));
      if (!q) {
        violations.push(`Quest '${action.questId}' not found`);
        break;
      }
      q.status = 'done';
      q.progress = 100;
      if (action.note) q.note = sanitizePublicText(action.note, 160);
      q.updatedAt = nowIso;

      const finisher = (q.assigneeId && getEntity(next, q.assigneeId)) || getEntity(next, 'aria');
      if (finisher) {
        finisher.state.mood = '뿌듯함';
        finisher.state.expression = 'success';
        finisher.state.lastEmote = 'celebrate';
        finisher.state.lastEmoteAt = nowIso;
        if (finisher.kind === 'agent_bot') finisher.state.status = 'idle';
      }
      const aria = getEntity(next, 'aria');
      if (aria && aria !== finisher) {
        aria.state.expression = 'success';
        aria.state.mood = '뿌듯함';
      }

      if (q.rewardRelic) {
        const relicId = `relic_${nextSeq}`;
        next.objects.push({
          id: relicId,
          zoneId: 'craft',
          kind: 'relic',
          title: sanitizePublicText(q.rewardRelic, 60),
          affordances: ['inspect'],
          state: { summary: `퀘스트 '${q.title}' 완료 보상`, craftedSeq: nextSeq },
          provenance: { origin: finisher?.id || actorId, createdAt: nowIso },
        });
        const relics = next.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));
        if (relics.length > 18) {
          next.objects = next.objects.filter((o) => o.id !== relics[0].id);
        }
      }

      next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
      next.collabLog = [
        {
          id: `quest_done_${q.id}_${nextSeq}`,
          kind: 'result_reported',
          fromId: finisher?.id || actorId,
          toId: 'aria',
          zoneId: q.zoneId,
          summary: `퀘스트 완료: ${q.title}${q.rewardRelic ? ` (보상: ${q.rewardRelic})` : ''}`,
          taskRef: q.id,
          correlationId: null,
          worldLocal: q.worldLocal !== false,
          at: nowIso,
        },
        ...next.collabLog,
      ].slice(0, 40);

      emit('complete_quest', `퀘스트 '${q.title}' 완료!`, { questId: q.id, rewardRelic: q.rewardRelic });
      break;
    }

    case 'start_orb_hunt': {
      const orbZones = ['pond', 'nest', 'archive', 'craft', 'observatory'];
      const orbs = orbZones.map((zoneId, idx) => ({
        id: `orb_${idx + 1}`,
        zoneId,
        label: `여의주 조각 #${idx + 1}`,
        collected: false,
      }));
      next.miniGame = {
        kind: 'orb_hunt',
        active: true,
        startedAt: nowIso,
        completedAt: null,
        score: 0,
        total: orbs.length,
        orbs,
      };
      emit('start_orb_hunt', '여의주 빛 모으기 미니게임 시작! (5개 구역 탐색)', { total: orbs.length });
      break;
    }

    case 'collect_orb': {
      if (!next.miniGame || next.miniGame.kind !== 'orb_hunt' || !next.miniGame.active) {
        violations.push('No active orb_hunt mini-game');
        break;
      }
      const orbId = String(action.orbId || '');
      const orb = next.miniGame.orbs.find((o) => o.id === orbId);
      if (!orb) {
        violations.push(`Orb '${orbId}' not found`);
        break;
      }
      if (orb.collected) {
        violations.push(`Orb '${orbId}' already collected`);
        break;
      }
      orb.collected = true;
      next.miniGame.score = next.miniGame.orbs.filter((o) => o.collected).length;

      const aria = getEntity(next, 'aria');
      if (next.miniGame.score >= next.miniGame.total) {
        next.miniGame.active = false;
        next.miniGame.completedAt = nowIso;
        if (aria) {
          aria.state.energy = round2(clamp((aria.state.energy ?? 70) + 10, 0, 100));
          aria.state.expression = 'success';
          aria.state.mood = '찬란함';
          aria.state.lastEmote = 'sparkle';
          aria.state.lastEmoteAt = nowIso;
        }
        next.objects.push({
          id: `relic_${nextSeq}`,
          zoneId: 'craft',
          kind: 'relic',
          title: '여의주 빛의 결정',
          affordances: ['inspect'],
          state: { summary: '여의주 빛 모으기(5/5) 완주 기념 유물', craftedSeq: nextSeq },
          provenance: { origin: actorId, createdAt: nowIso },
        });
        const relics = next.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));
        if (relics.length > 18) next.objects = next.objects.filter((o) => o.id !== relics[0].id);
        next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
        next.collabLog = [
          {
            id: `orb_hunt_win_${nextSeq}`,
            kind: 'result_reported',
            fromId: actorId,
            toId: 'all',
            zoneId: orb.zoneId,
            summary: '여의주 빛 모으기 5/5 완주! 에너지 +10 & 결정 유물 제작',
            taskRef: null,
            correlationId: null,
            worldLocal: true,
            at: nowIso,
          },
          ...next.collabLog,
        ].slice(0, 40);
        emit('collect_orb', '여의주 빛 5/5 모두 모았어요! 결정 유물 획득', { orbId, score: next.miniGame.score, completed: true });
      } else {
        if (aria) {
          aria.state.expression = 'success';
          aria.state.lastEmote = 'sparkle';
          aria.state.lastEmoteAt = nowIso;
        }
        emit('collect_orb', `${orb.label} 획득 (${next.miniGame.score}/${next.miniGame.total})`, { orbId, score: next.miniGame.score, completed: false });
      }
      break;
    }

    case 'set_atmosphere': {
      const VALID_LIGHTINGS = new Set(['auto', 'dawn', 'day', 'dusk', 'night']);
      if (action.weather !== undefined) {
        const w = String(action.weather).toLowerCase();
        if (!VALID_WEATHERS.has(w)) {
          violations.push(`Unsupported weather '${w}'`);
          break;
        }
        next.atmosphere.weather = w;
        if (w === 'rain' || w === 'storm') {
          next.atmosphere.rippleIntensity = round2(clamp(Math.max(next.atmosphere.rippleIntensity, 0.62), 0, 1));
        } else if (w === 'clear' || w === 'starlight') {
          next.atmosphere.rippleIntensity = 0.18;
          next.atmosphere.pondClarity = round2(clamp(Math.max(next.atmosphere.pondClarity, 0.88), 0, 1));
        }
      }
      if (action.lightingOverride !== undefined) {
        const lo = String(action.lightingOverride).toLowerCase();
        if (!VALID_LIGHTINGS.has(lo)) {
          violations.push(`Unsupported lightingOverride '${lo}'`);
          break;
        }
        next.atmosphere.lightingOverride = lo;
        next.atmosphere.lighting = lo === 'auto' ? computeLightingFromIso(nowIso) : lo;
      }
      emit('set_atmosphere', `분위기 전환: ${next.atmosphere.lighting} / ${next.atmosphere.weather}`, {
        weather: next.atmosphere.weather,
        lighting: next.atmosphere.lighting,
        lightingOverride: next.atmosphere.lightingOverride || 'auto',
      });
      break;
    }

    case 'pin_note': {
      next.whiteboard = Array.isArray(next.whiteboard) ? [...next.whiteboard] : [];
      const text = sanitizePublicText(action.text || '', 200);
      if (!text) {
        violations.push('Whiteboard note text is required');
        break;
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
      break;
    }

    case 'unpin_note': {
      next.whiteboard = Array.isArray(next.whiteboard) ? [...next.whiteboard] : [];
      const noteId = String(action.noteId || '');
      const before = next.whiteboard.length;
      next.whiteboard = next.whiteboard.filter((n) => n.id !== noteId);
      if (next.whiteboard.length === before) {
        violations.push(`Whiteboard note '${noteId}' not found`);
        break;
      }
      emit('unpin_note', `화이트보드 메모(${noteId}) 제거`, { noteId });
      break;
    }

    default: {
      violations.push(`Unsupported action type '${String(action?.type || '')}'`);
      break;
    }
  }

  const invViolations = validateInvariants(next);
  violations.push(...invViolations);

  if (violations.length > 0) {
    return {
      ok: false,
      nextState: state,
      events: [],
      delta: { changed: false, effects: [] },
      violations,
    };
  }

  const delta = {
    changed: true,
    tickSeq: nextSeq,
    lighting: next.atmosphere.lighting,
    weather: next.atmosphere.weather,
    pondClarity: next.atmosphere.pondClarity,
    rippleIntensity: next.atmosphere.rippleIntensity,
    effects,
  };

  return { ok: true, nextState: next, events, delta, violations: [] };
}
