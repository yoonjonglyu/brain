// apps/yongyeon/src/kernel/seed.js
// Canonical 6-zone Yongyeon topology, Aria doll entity, and interactive world objects.

export const ZONES_SEED = [
  {
    id: 'nest',
    name: '청룡의 둥지',
    enName: "Dragon's Nest",
    trustTier: 'private',
    drive: 'care',
    description: '휴식과 에너지 회복, Anchor와 진화 흔적을 품은 아늑한 둥지.',
    adjacent: ['pond', 'craft'],
    layout: { x: 185, y: 185, radius: 74, color: '#2b6cb0', accent: '#7ec8e3' },
    pos3d: { x: -11, y: 1.4, z: -9 },
  },
  {
    id: 'archive',
    name: '기억의 서고',
    enName: 'Archive Pavilion',
    trustTier: 'private',
    drive: 'curiosity',
    description: '신념(Beliefs)·저널·기억 등불과 두루마리가 모이는 고요한 정자.',
    adjacent: ['pond', 'observatory'],
    layout: { x: 815, y: 185, radius: 74, color: '#553c9a', accent: '#c4b5fd' },
    pos3d: { x: 11, y: 1.6, z: -9 },
  },
  {
    id: 'craft',
    name: '장인의 공방',
    enName: 'Craft Workshop',
    trustTier: 'private',
    drive: 'craft',
    description: '의도(Intention)를 빚고 유물(Relic)을 남기는 청룡의 작업실.',
    adjacent: ['pond', 'nest'],
    layout: { x: 185, y: 465, radius: 74, color: '#b7791f', accent: '#fbd38d' },
    pos3d: { x: -12, y: 0.9, z: 7 },
  },
  {
    id: 'observatory',
    name: '별빛 관측대',
    enName: 'Observatory Terrace',
    trustTier: 'private',
    drive: 'order',
    description: 'What-if 롤아웃 궤적과 크론 종탑이 자리한 밤하늘 전망대.',
    adjacent: ['pond', 'archive'],
    layout: { x: 815, y: 465, radius: 74, color: '#2c7a7b', accent: '#81e6d9' },
    pos3d: { x: 12, y: 2.6, z: 7 },
  },
  {
    id: 'pond',
    name: '용연 연못',
    enName: 'The Dragon Pond',
    trustTier: 'commons',
    drive: 'care',
    description: '수면 파동과 날씨로 성역의 건강도를 비추는 연못 중심. 정령들이 머문다.',
    adjacent: ['nest', 'archive', 'craft', 'observatory', 'courtyard'],
    layout: { x: 500, y: 315, radius: 118, color: '#0f4c5c', accent: '#56cfe1' },
    pos3d: { x: 0, y: 0, z: 0 },
  },
  {
    id: 'courtyard',
    name: '연못가 객청',
    enName: 'Courtyard Pier',
    trustTier: 'public',
    drive: 'care',
    description: '초대된 외부 DOLL만 머무를 수 있는 격리 교류 공간과 방명록 정자.',
    adjacent: ['pond'],
    layout: { x: 500, y: 545, radius: 66, color: '#2f855a', accent: '#9ae6b4' },
    pos3d: { x: 0, y: 0.5, z: 14 },
  },
];

export const ZONE_MAP = Object.freeze(
  Object.fromEntries(ZONES_SEED.map((z) => [z.id, z]))
);

export const DEFAULT_OBJECTS_SEED = [
  {
    id: 'nest_cushion',
    zoneId: 'nest',
    kind: 'flora',
    title: '구름 둥지 방석',
    affordances: ['rest', 'inspect'],
    state: { warmth: 0.9, restCount: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'archive_lantern',
    zoneId: 'archive',
    kind: 'lantern',
    title: '청옥 기억 등불',
    affordances: ['inspect', 'tidy'],
    state: { lit: true, tidyCount: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'archive_scrolls',
    zoneId: 'archive',
    kind: 'scroll',
    title: '서고 두루마리 서가',
    affordances: ['inspect', 'tidy'],
    state: { count: 3, tidyCount: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'craft_workbench',
    zoneId: 'craft',
    kind: 'workbench',
    title: '청룡의 공방 작업대',
    affordances: ['craft', 'tidy', 'inspect'],
    state: { relicsCrafted: 0, tidyCount: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'obs_star_clock',
    zoneId: 'observatory',
    kind: 'lantern',
    title: '별자리 혼천의',
    affordances: ['inspect'],
    state: { aligned: true },
    provenance: { origin: 'seed' },
  },
  {
    id: 'obs_cron_bell',
    zoneId: 'observatory',
    kind: 'bell',
    title: '크론 알림 종탑',
    affordances: ['ring', 'inspect'],
    state: { ringCount: 0, lastRungAt: null },
    provenance: { origin: 'seed' },
  },
  {
    id: 'pond_lotus',
    zoneId: 'pond',
    kind: 'flora',
    title: '비취 연꽃 군락',
    affordances: ['tend', 'inspect'],
    state: { bloom: 0.72, tendCount: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'pond_mirror',
    zoneId: 'pond',
    kind: 'relic',
    title: '수면 거울 돌',
    affordances: ['inspect', 'tend'],
    state: { reflections: 0 },
    provenance: { origin: 'seed' },
  },
  {
    id: 'courtyard_tea_table',
    zoneId: 'courtyard',
    kind: 'tea_table',
    title: '연못가 찻상',
    affordances: ['inspect', 'offer'],
    state: { teaServings: 0, offeredCards: [] },
    provenance: { origin: 'seed' },
  },
  {
    id: 'courtyard_guestbook',
    zoneId: 'courtyard',
    kind: 'guestbook',
    title: '용연 방명록',
    affordances: ['inspect', 'sign'],
    state: { entries: [] },
    provenance: { origin: 'seed' },
  },
];

export const DEFAULT_HIDEOUT_CREW = Object.freeze([
  {
    id: 'bot_architect',
    name: '설계자 노아',
    role: 'architect',
    zoneId: 'observatory',
    accentColor: '#7dd3fc',
    bio: '구조 설계·롤아웃 검증 담당',
  },
  {
    id: 'bot_builder',
    name: '장인 카이',
    role: 'builder',
    zoneId: 'craft',
    accentColor: '#fbbf24',
    bio: '공방 구현·유물 제작 담당',
  },
  {
    id: 'bot_researcher',
    name: '서기관 미라',
    role: 'researcher',
    zoneId: 'archive',
    accentColor: '#c4b5fd',
    bio: '서고 리서치·문서 정리 담당',
  },
]);

export function computeLightingFromIso(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'night';
  const kstHour = (date.getUTCHours() + 9) % 24;
  if (kstHour >= 5 && kstHour <= 7) return 'dawn';
  if (kstHour >= 8 && kstHour <= 16) return 'day';
  if (kstHour >= 17 && kstHour <= 19) return 'dusk';
  return 'night';
}

export function createInitialWorldState({
  worldId = 'yongyeon-primary',
  seed = 20261225,
  now = new Date().toISOString(),
} = {}) {
  const pond = ZONE_MAP.pond;
  return {
    schemaVersion: 1,
    worldId,
    seed,
    clock: {
      tickSeq: 0,
      nowIso: now,
      timezone: 'Asia/Seoul',
    },
    atmosphere: {
      lighting: computeLightingFromIso(now),
      weather: 'clear',
      pondClarity: 0.9,
      rippleIntensity: 0.2,
    },
    zones: ZONES_SEED.map((z) => ({
      ...z,
      adjacent: [...z.adjacent],
      layout: { ...z.layout },
      pos3d: { ...z.pos3d },
      ambient: { glow: 0.5, serenity: 0.85 },
    })),
    entities: [
      {
        id: 'aria',
        kind: 'doll',
        name: 'Aria (청룡)',
        zoneId: 'pond',
        pos: { x: pond.layout.x, y: pond.layout.y, z: 0 },
        ephemeral: false,
        sourceRef: 'brain:doll:aria',
        state: {
          expression: 'idle',
          activity: 'observing',
          energy: 82,
          mood: '평온함',
          currentFocus: '용연 연못을 바라보며 대기 중',
          drives: { care: 0.25, craft: 0.3, curiosity: 0.25, order: 0.2 },
          lastSpeech: null,
          lastSpeechAt: null,
          relicCount: 0,
        },
      },
    ],
    objects: DEFAULT_OBJECTS_SEED.map((o) => ({
      ...o,
      affordances: [...o.affordances],
      state: structuredClone(o.state),
      provenance: structuredClone(o.provenance),
    })),
    recentMessages: [],
    feedCards: [],
    pendingApprovals: [],
    collabLog: [],
    quests: [],
    whiteboard: [],
    miniGame: null,
    dollProfile: null,
  };
}
