// apps/yongyeon/src/kernel/rules/world-actions.js
// Core sanctuary transition handlers: move, interact, speak, emote, sync_doll, tick, set_atmosphere.

import { computeLightingFromIso } from '../seed.js';
import {
  VISITOR_ALLOWED_VERBS,
  VALID_WEATHERS,
  VALID_EXPRESSIONS,
  clamp,
  round2,
  getZone,
  getEntity,
  getObject,
  computeZonePos,
  sanitizePublicText,
} from './helpers.js';

export const WORLD_ACTION_HANDLERS = {
  move({ next, action, actorId, nextSeq, violations, emit }) {
    const entity = getEntity(next, actorId);
    const targetZone = getZone(next, action.toZoneId);
    if (!entity) {
      violations.push(`Unknown entity '${actorId}'`);
      return;
    }
    if (!targetZone) {
      violations.push(`Unknown zone '${action.toZoneId}'`);
      return;
    }
    if (entity.kind === 'visitor' && targetZone.id !== 'courtyard') {
      violations.push('Visitor entities are restricted to courtyard');
      return;
    }
    const fromZone = getZone(next, entity.zoneId);
    if (
      !action.direct &&
      fromZone &&
      fromZone.id !== targetZone.id &&
      !fromZone.adjacent.includes(targetZone.id)
    ) {
      violations.push(`Zone '${fromZone.id}' is not adjacent to '${targetZone.id}'`);
      return;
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
  },

  interact({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    const entity = getEntity(next, actorId);
    const obj = getObject(next, action.objectId);
    const verb = String(action.verb || 'inspect').toLowerCase();
    if (!entity) {
      violations.push(`Unknown entity '${actorId}'`);
      return;
    }
    if (!obj) {
      violations.push(`Unknown object '${action.objectId}'`);
      return;
    }
    if (entity.kind === 'visitor') {
      if (obj.zoneId !== 'courtyard') {
        violations.push('Visitor entities can only interact inside courtyard');
        return;
      }
      if (!VISITOR_ALLOWED_VERBS.has(verb)) {
        violations.push(`Visitor verb '${verb}' is forbidden in courtyard sandbox`);
        return;
      }
    }
    if (!obj.affordances.includes(verb)) {
      violations.push(`Object '${obj.id}' does not support affordance '${verb}'`);
      return;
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
        return;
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
  },

  speak({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    const text = sanitizePublicText(action.text || '', 260);
    if (!text) {
      violations.push('Speech text must not be empty');
      return;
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
  },

  emote({ next, action, actorId, nowIso, nextSeq, emit }) {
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
  },

  sync_doll({ next, action, nextSeq, emit }) {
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
    if (action.companion && typeof action.companion === 'object') {
      next.companion = {
        enabled: Boolean(action.companion.enabled),
        openingStyle: sanitizePublicText(action.companion.openingStyle || 'warm', 24),
        incognitoDefault: Boolean(action.companion.incognitoDefault),
      };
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
  },

  tick({ next, nextSeq, emit }) {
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
  },

  set_atmosphere({ next, action, nowIso, violations, emit }) {
    const VALID_LIGHTINGS = new Set(['auto', 'dawn', 'day', 'dusk', 'night']);
    if (action.weather !== undefined) {
      const w = String(action.weather).toLowerCase();
      if (!VALID_WEATHERS.has(w)) {
        violations.push(`Unsupported weather '${w}'`);
        return;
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
        return;
      }
      next.atmosphere.lightingOverride = lo;
      next.atmosphere.lighting = lo === 'auto' ? computeLightingFromIso(nowIso) : lo;
    }
    emit('set_atmosphere', `분위기 전환: ${next.atmosphere.lighting} / ${next.atmosphere.weather}`, {
      weather: next.atmosphere.weather,
      lighting: next.atmosphere.lighting,
      lightingOverride: next.atmosphere.lightingOverride || 'auto',
    });
  },
};
