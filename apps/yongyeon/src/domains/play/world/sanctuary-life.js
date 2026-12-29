// apps/yongyeon/src/domains/play/world/sanctuary-life.js
// Zone interactive gimmicks (with cooldowns & codex rewards) and deterministic autonomous NPC schedule.
// Architectural invariant: MUST NOT import domains/work, peers, company, or kernel/rules.js.

export const ZONE_GIMMICKS = Object.freeze([
  Object.freeze({
    id: 'pond_chime',
    zoneId: 'pond',
    title: Object.freeze({ ko: '청옥 풍경 울리기', en: 'Jade Wind Chime' }),
    jadeReward: 4,
    message: Object.freeze({ ko: '맑은 풍경 소리가 연못 위 안개를 잔잔히 흔들었어요.', en: 'A clear chime rippled softly across the pond mist.' }),
  }),
  Object.freeze({
    id: 'nest_tea',
    zoneId: 'nest',
    title: Object.freeze({ ko: '따뜻한 다도 명상', en: 'Warm Tea Meditation' }),
    jadeReward: 4,
    message: Object.freeze({ ko: '향긋한 차를 한 모금 마시며 마음을 가다듬었어요.', en: 'Sipped fragrant tea and calmed the mind.' }),
  }),
  Object.freeze({
    id: 'archive_fortune',
    zoneId: 'archive',
    title: Object.freeze({ ko: '서고 죽간 점괘', en: 'Scroll Fortune' }),
    jadeReward: 4,
    message: Object.freeze({ ko: '오늘의 죽간: 작은 한 걸음이 고요한 연못을 채웁니다.', en: 'Today’s scroll: quiet steady steps fill the deepest pond.' }),
  }),
  Object.freeze({
    id: 'craft_resonance',
    zoneId: 'craft',
    title: Object.freeze({ ko: '공방 모루 공명', en: 'Forge Bell Resonance' }),
    jadeReward: 4,
    message: Object.freeze({ ko: '청옥 모루를 두드리자 맑은 울림이 공방에 퍼졌어요.', en: 'Struck the jade anvil and a bright resonance filled the forge.' }),
  }),
  Object.freeze({
    id: 'observatory_stars',
    zoneId: 'observatory',
    title: Object.freeze({ ko: '별빛 천문 관측', en: 'Starlight Observation' }),
    jadeReward: 5,
    message: Object.freeze({ ko: '관측대에서 청룡자리와 잔잔한 은하수를 바라보았어요.', en: 'Observed the Azure Dragon constellation from the deck.' }),
  }),
  Object.freeze({
    id: 'courtyard_lantern',
    zoneId: 'courtyard',
    title: Object.freeze({ ko: '객청 환영 등롱 점화', en: 'Courtyard Lantern Lighting' }),
    jadeReward: 3,
    message: Object.freeze({ ko: '객청의 환영 등롱이 따뜻하게 불을 밝혔어요.', en: 'Warmly lit the welcoming lantern in the courtyard.' }),
  }),
]);

const GIMMICK_BY_ZONE = new Map(ZONE_GIMMICKS.map((g) => [g.zoneId, g]));

const ARCHIVE_PROVERBS = Object.freeze([
  Object.freeze({ ko: '오늘의 죽간: 작은 한 걸음이 고요한 연못을 채웁니다.', en: 'Today’s scroll: quiet steady steps fill the deepest pond.' }),
  Object.freeze({ ko: '오늘의 죽간: 서두르지 않는 손길이 가장 오래 남습니다.', en: 'Today’s scroll: patient craft endures longest.' }),
  Object.freeze({ ko: '오늘의 죽간: 비운 찻잔에 새 달빛이 머뭅니다.', en: 'Today’s scroll: new moonlight rests in an empty teacup.' }),
  Object.freeze({ ko: '오늘의 죽간: 함께 걷는 길은 멀어도 가볍습니다.', en: 'Today’s scroll: a shared path feels light however far.' }),
]);

const ARIA_LIGHTING_SCHEDULE = Object.freeze({
  dawn: { zoneId: 'pond', activity: { ko: '새벽 물안개 산책', en: 'Dawn mist stroll' }, emote: 'wave' },
  day: { zoneId: 'craft', activity: { ko: '청옥 공방 손질', en: 'Tending the jade craft bench' }, emote: 'focus' },
  dusk: { zoneId: 'archive', activity: { ko: '노을 서고 정리', en: 'Organizing dusk scrolls' }, emote: 'tea' },
  night: { zoneId: 'observatory', activity: { ko: '달빛 별자리 관측', en: 'Moonlit stargazing' }, emote: 'sparkle' },
});

export function computeNpcSchedule({ worldState = null, modOverlay = null, nowIso = new Date().toISOString() } = {}) {
  const lighting = String(worldState?.atmosphere?.lighting || 'day').toLowerCase();
  const slot = ARIA_LIGHTING_SCHEDULE[lighting] || ARIA_LIGHTING_SCHEDULE.day;
  const entries = [
    {
      npcId: 'aria',
      name: { ko: '아리아', en: 'Aria' },
      zoneId: slot.zoneId,
      activity: slot.activity,
      emote: slot.emote,
      lighting,
      source: 'core',
    },
  ];

  const modNpcs = Array.isArray(modOverlay?.npcs) ? modOverlay.npcs : [];
  for (const npc of modNpcs) {
    entries.push({
      npcId: npc.id,
      name: npc.name || { ko: npc.id, en: npc.id },
      zoneId: npc.zoneId || 'pond',
      activity: lighting === 'night'
        ? { ko: '달빛 정원 순찰', en: 'Moonlit garden patrol' }
        : { ko: '방문객 맞이', en: 'Greeting travelers' },
      emote: lighting === 'night' ? 'observe' : 'wave',
      lighting,
      source: 'mod',
    });
  }

  return {
    at: nowIso,
    lighting,
    entries,
  };
}

export function createSanctuaryLifeService({
  kernel,
  progression = null,
  eventBus = null,
  modRuntime = null,
  cooldownMs = 30_000,
} = {}) {
  const lastTriggeredByZone = new Map();

  const listGimmicks = ({ nowMs = Date.now() } = {}) =>
    ZONE_GIMMICKS.map((g) => {
      const last = lastTriggeredByZone.get(g.zoneId) || 0;
      const elapsed = nowMs - last;
      const cooldownRemainingMs = last > 0 && elapsed < cooldownMs ? cooldownMs - elapsed : 0;
      return {
        ...g,
        cooldownRemainingMs,
      };
    });

  const triggerGimmick = ({ zoneId, actorId = 'user', nowMs = Date.now() } = {}) => {
    const zId = String(zoneId || '').trim().toLowerCase();
    const g = GIMMICK_BY_ZONE.get(zId);
    if (!g) {
      return { ok: false, statusCode: 400, code: 'UNKNOWN_GIMMICK_ZONE', error: `No sanctuary gimmick for zone '${zId}'` };
    }

    const last = lastTriggeredByZone.get(zId) || 0;
    const elapsed = nowMs - last;
    if (last > 0 && elapsed < cooldownMs) {
      const cooldownRemainingMs = cooldownMs - elapsed;
      return {
        ok: false,
        statusCode: 429,
        code: 'GIMMICK_COOLDOWN',
        error: `Gimmick '${g.id}' is cooling down (${Math.ceil(cooldownRemainingMs / 1000)}s left)`,
        cooldownRemainingMs,
      };
    }

    lastTriggeredByZone.set(zId, nowMs);
    const windowBucket = Math.floor(nowMs / Math.max(1, cooldownMs));
    let message = g.message;
    if (g.id === 'archive_fortune') {
      message = ARCHIVE_PROVERBS[windowBucket % ARCHIVE_PROVERBS.length];
    }

    let snap = null;
    if (progression?.creditReward) {
      const credited = progression.creditReward({
        sourceRef: `gimmick:${g.id}:${windowBucket}`,
        sourceKind: 'zone_gimmick',
        jadeDelta: g.jadeReward,
        codexEntry: {
          entryId: `gimmick:${g.id}`,
          category: 'gimmick',
          title: g.title,
          rarity: 'common',
        },
        detail: { zoneId: zId, actorId },
      });
      snap = credited.snapshot;
    }

    eventBus?.publish?.('play.gimmick.triggered', {
      gimmickId: g.id,
      zoneId: zId,
      jadeReward: g.jadeReward,
      actorId,
    });

    return {
      ok: true,
      gimmick: g,
      message,
      jadeReward: g.jadeReward,
      progression: snap,
    };
  };

  const getNpcSchedule = ({ nowIso = new Date().toISOString() } = {}) => {
    const worldState = kernel?.getState?.() || null;
    const modOverlay = modRuntime?.getGameplayProjection?.() || null;
    return computeNpcSchedule({ worldState, modOverlay, nowIso });
  };

  return {
    listGimmicks,
    triggerGimmick,
    getNpcSchedule,
  };
}
