// apps/yongyeon/src/renderers/web-play/i18n.js
// Lightweight zero-dependency KO/EN internationalization module for Yongyeon Web UI & 2D Office.

const STORAGE_KEY = 'yongyeon_lang';

const MESSAGES = {
  ko: {
    'app.title': '용연(龍淵) — 수묵 신사 · Aria 동행 공간',
    'app.subtitle': '수묵 신사 · Aria 동행 공간',
    'tab.feed': '동행 피드',
    'tab.sanctuary': '용연 공간 · 협업',
    'tab.live': '🎙️ 아리아 라이브',
    'tab.make': '만들기 · 예측',
    'tab.mods': '🧩 모드',
    'hud.connecting': '연결 중',
    'hud.soundTitle': '성역 사운드 켜기/끄기 (기본 꺼짐)',
    'hud.syncTitle': 'Brain 상태 동기화',
    'hud.themeTitle': '월백/밤빛 수묵 전환',
    'hud.langTitle': '언어 전환 (한국어 / English)',
    'feed.eyebrow': '신사 브리핑',
    'feed.welcome': '용연에 오신 것을 환영합니다',
    'feed.loading': '상태를 불러오는 중...',
    'feed.sectionTitle': '활동 · 승인 · 대화 피드',
    'feed.refresh': '브리핑 갱신',
    'feed.jumpAria': '용연에서 Aria 만나기 →',
    'onboard.title': '빠른 시작 체크리스트',
    'onboard.dismiss': '숨기기',
    'onboard.stepBrain': 'Brain 연결 상태',
    'onboard.stepCrew': '오피스 팀원 크루',
    'onboard.stepStudio': '아바타 · 음성 스튜디오',
    'onboard.syncBtn': '상태 동기화',
    'onboard.seedBtn': '팀원 배치',
    'onboard.officeBtn': '오피스 뷰 열기',
    'onboard.liveBtn': '아리아 라이브',
    'composer.chat': '대화',
    'composer.action': '행동',
    'composer.sim': '예측',
    'composer.placeholder': 'Aria에게 말을 걸거나 성역 행동을 부탁해 보세요...',
    'composer.send': '전송',
    'cam.walk': '1인칭 산책',
    'cam.overview': '전경',
    'cam.follow': '아리아',
    'cam.pond': '연못',
    'cam.courtyard': '객청',
    'stage.viewSanctuary': '신사 뷰',
    'stage.viewOffice': '오피스 뷰',
    'stage.chatPlaceholderSanctuary': 'Aria에게 바로 말을 걸어보세요...',
    'stage.chatPlaceholderOffice': '오피스에서 Aria에게 말을 걸어보세요...',
    'stage.hintWalk': 'WASD 천천히 걷기 · 드래그 시선 · E 상호작용 · 정자 클릭',
    'stage.hintOrbit': '드래그 회전 · 휠 확대 · 정자 클릭 Aria 이동',
    'stage.hintOffice': '방 클릭 Aria 이동 · 팀원 클릭 협업 대화',
    'office.connectAgent': '🤝 에이전트 연결',
    'office.assignTask': '📨 작업 할당',
    'office.standup': '📣 스탠드업',
    'office.loading': '용연 오피스를 불러오는 중…',
    'office.clickMove': '클릭하여 Aria 이동 →',
    'office.tickerEmpty': '방 클릭 Aria 이동 · 팀원 클릭 1:1 대화 · 상단 툴바로 외부 에이전트 연결',
    'office.metricTeam': '팀원',
    'office.metricWorking': '작업',
    'office.metricCollab': '협업',
    'office.metricPending': '승인',
    'office.room.nest': '휴게 라운지',
    'office.room.archive': '리서치·문서 서고',
    'office.room.pond': '중앙 스탠드업 광장',
    'office.room.craft': '개발·제작 스튜디오',
    'office.room.observatory': '전략·관제 데스크',
    'office.room.courtyard': '외부 게스트 객청',
    'emote.wave': '👋 인사',
    'emote.focus': '✨ 집중',
    'emote.tea': '🍵 차',
    'emote.rest': '🌙 휴식',
    'emote.celebrate': '🎉 축하',
    'dock.openSpace': '🔍 공간 열기',
    'dock.notePlaceholder': '유물 이름 · 방명록 · 메모 (선택)',
    'dock.tick': '1틱 진행',
    'dock.orbHunt': '✨ 여의주 찾기',
    'dock.spawnSpirit': '정령 소환',
    'dock.inviteVisitor': '객청 초대 (승인)',
    'rail.avatarTitle': '아바타 설정 (VRM / GLB)',
    'rail.avatarDefault': '기본 아리아',
    'rail.avatarHint': 'VRM·GLB 파일을 끌어다 놓거나, 기본 아리아 아바타로 바로 전환할 수 있습니다.',
    'rail.avatarPreset': '🐉 아리아 VRM 적용',
    'rail.avatarReset': '✨ 기본 아바타 복원',
    'rail.avatarUpload': '📁 파일 업로드',
    'rail.motionPlaceholder': '🎞️ 모션 선택...',
    'rail.motionPlay': '▶ 재생',
    'rail.walkToAria': 'Aria 곁으로 다가가기',
    'rail.presentTitle': '이 성역에 함께 있는 존재',
    'rail.hideoutTitle': '아지트 팀 · Hideout',
    'rail.btnSeed': '🏢 봇 소환',
    'rail.btnHuddle': '🤝 광장 모임',
    'rail.btnTea': '🍵 차 나누기',
    'rail.btnCollab': '💬 봇 협업',
    'rail.btnRooms': '🏛️ 협업실',
    'collab.openTitle': '실시간 협업 허브 (회의실 · 태스크 DAG · 공유 보드)',
    'live.tabTitle': '🎙️ 아리아 라이브 스튜디오',
    'live.tabSub': '실시간 음성·대화 전용 공간 (독립 세션)',
    'live.openWindow': '↗ 새 창으로 열기 (/live)',
    'make.setupEyebrow': '연결된 하네스',
    'make.setupTitle': '이미 알고 있는 내 환경',
    'make.routinesEyebrow': '성역 루틴 · 자동화',
    'make.routinesTitle': '용연 루틴',
    'make.memoryEyebrow': 'Brain dolls.db 미러 (읽기 전용)',
    'make.memoryTitle': 'Aria 신념 & 최근 저널',
    'make.heartbeat': '하트비트 / 동기화',
    'radial.wave': '인사',
    'radial.focus': '집중',
    'radial.tea': '차',
    'radial.celebrate': '축하',
    'radial.rest': '휴식',
    'radial.mirror': '거울',
    'radial.photo': '포토부스',
    'radial.live': '라이브',
    'mirror.active': '🪞 거울 모드 · 아리아와 마주 보는 중',
    'mirror.faceToggle': '🎭 표정 미러',
    'mirror.exit': '닫기',
    'photo.filterClean': '원본',
    'photo.filterInk': '수묵',
    'photo.filterDreamy': '몽환',
    'photo.filterFilm': '필름',
    'photo.filterNeon': '네온',
    'photo.filterAurora': '✨ 오로라',
    'photo.shutter': '📸 촬영',
    'photo.exit': '닫기 (Esc)',
    'cowork.ready': '⏱️ 공동작업 집중',
    'cowork.running': '🔥 아리아와 함께 집중 중',
    'cowork.paused': '⏸️ 잠시 멈춤',
    'cowork.start': '시작',
    'cowork.pause': '일시정지',
    'rewards.title': '💎 청옥 보상 · 버튜버 리액션',
    'rewards.cheers': '응원 · 소품 던지기',
    'rewards.shop': '청옥 해금 컬렉션',
    'rewards.unlocked': '사용',
    'rewards.unlock': '해금',
    'rewards.sessions': '집중 완료',
    'rewards.streak': '연속',
    'board.title': '📋 인월드 공간 화이트보드',
    'board.tasks': '실시간 월드 · 협업 현황',
    'board.notes': '고정 메모 (스티키 노트)',
    'board.addPlaceholder': '화이트보드에 메모 남기기...',
    'board.addBtn': '붙이기',
    'board.empty': '아직 고정된 메모가 없어요.',
    'agent.customize': '🎨 아키타입',
    'agent.uploadVrm': '📦 VRM',
    'agent.presetVrm': '✨ VRM 생성',
    'agent.resetVrm': '↺ 기본',
    'booth.title': '방송 부스 · 아리아 클로즈업',
    'booth.mic': '🎙️ 말하기',
    'booth.micListening': '🔴 듣는 중…',
    'booth.obs': '↗ OBS',
    'booth.exit': '부스 닫기',
    'settings.title': '⚙️ 게임 그래픽 · 아바타 설정',
    'settings.graphics': '그래픽 품질 프리셋',
    'settings.low': '저사양',
    'settings.balanced': '균형',
    'settings.high': '고화질',
    'settings.ultra': '울트라',
    'settings.shadows': '실시간 그림자',
    'settings.particles': '반딧불 · 날씨 입자',
    'settings.fps': 'FPS · 드로우콜 HUD',
    'settings.avatarPolicy': '3D 아바타 표시 정책 (원본 퀄리티 유지)',
    'settings.policyAllVrm': '전원 풀 VRM',
    'settings.policyAriaOnly': '아리아 VRM · 동료 치비',
    'settings.policyChibi': '전원 3D 치비',
    'settings.wardrobe': '동료 아키타입 옷장 (원클릭 교체)',
  },
  en: {
    'app.title': 'Yongyeon (龍淵) — Ink-Wash Sanctuary & Aria Workspace',
    'app.subtitle': 'Ink-Wash Sanctuary · Aria Companion Space',
    'tab.feed': 'Companion Feed',
    'tab.sanctuary': 'Yongyeon · Workspace',
    'tab.live': '🎙️ Aria Live',
    'tab.make': 'Build · Forecast',
    'tab.mods': '🧩 Mods',
    'hud.connecting': 'Connecting',
    'hud.soundTitle': 'Toggle sanctuary ambience & SFX (off by default)',
    'hud.syncTitle': 'Sync Brain state',
    'hud.themeTitle': 'Switch Moonlit / Night Ink theme',
    'hud.langTitle': 'Switch language (한국어 / English)',
    'feed.eyebrow': 'SANCTUARY BRIEF',
    'feed.welcome': 'Welcome to Yongyeon',
    'feed.loading': 'Loading sanctuary state...',
    'feed.sectionTitle': 'Activity · Approvals · Conversation',
    'feed.refresh': 'Refresh Brief',
    'feed.jumpAria': 'Meet Aria in Yongyeon →',
    'onboard.title': 'Quick Start Checklist',
    'onboard.dismiss': 'Dismiss',
    'onboard.stepBrain': 'Brain Connection',
    'onboard.stepCrew': 'Office Crew',
    'onboard.stepStudio': 'Avatar & Voice Studio',
    'onboard.syncBtn': 'Sync Now',
    'onboard.seedBtn': 'Summon Crew',
    'onboard.officeBtn': 'Open Office View',
    'onboard.liveBtn': 'Aria Live',
    'composer.chat': 'Chat',
    'composer.action': 'Action',
    'composer.sim': 'Forecast',
    'composer.placeholder': 'Talk to Aria or ask for a sanctuary action...',
    'composer.send': 'Send',
    'cam.walk': 'First-Person',
    'cam.overview': 'Overview',
    'cam.follow': 'Follow Aria',
    'cam.pond': 'Pond',
    'cam.courtyard': 'Courtyard',
    'stage.viewSanctuary': 'Sanctuary View',
    'stage.viewOffice': 'Office View',
    'stage.chatPlaceholderSanctuary': 'Say something to Aria...',
    'stage.chatPlaceholderOffice': 'Message Aria from the Office...',
    'stage.hintWalk': 'WASD Walk · Drag Look · E Interact · Click Pavilion',
    'stage.hintOrbit': 'Drag Orbit · Scroll Zoom · Click Pavilion to Move Aria',
    'stage.hintOffice': 'Click Room to Move Aria · Click Teammate to Chat',
    'office.connectAgent': '🤝 Connect Agent',
    'office.assignTask': '📨 Assign Task',
    'office.standup': '📣 Standup',
    'office.loading': 'Loading Yongyeon Office…',
    'office.clickMove': 'Click to move Aria →',
    'office.tickerEmpty': 'Click a room to move Aria · Click any teammate to chat · Use top bar to connect external agents',
    'office.metricTeam': 'Team',
    'office.metricWorking': 'Working',
    'office.metricCollab': 'Collab',
    'office.metricPending': 'Pending',
    'office.room.nest': 'Rest Lounge',
    'office.room.archive': 'Research Archive',
    'office.room.pond': 'Standup Atrium',
    'office.room.craft': 'Dev Studio',
    'office.room.observatory': 'Ops & Strategy',
    'office.room.courtyard': 'Guest Reception',
    'emote.wave': '👋 Wave',
    'emote.focus': '✨ Focus',
    'emote.tea': '🍵 Tea',
    'emote.rest': '🌙 Rest',
    'emote.celebrate': '🎉 Celebrate',
    'dock.openSpace': '🔍 Open Room',
    'dock.notePlaceholder': 'Relic name · Guestbook · Note (optional)',
    'dock.tick': 'Step Tick',
    'dock.orbHunt': '✨ Orb Hunt',
    'dock.spawnSpirit': 'Summon Spirit',
    'dock.inviteVisitor': 'Invite Guest (HITL)',
    'rail.avatarTitle': 'Avatar (VRM / GLB)',
    'rail.avatarDefault': 'Default Aria',
    'rail.avatarHint': 'Drag & drop a VRM/GLB file, or switch back to the built-in Aria avatar in one click.',
    'rail.avatarPreset': '🐉 Apply Aria VRM',
    'rail.avatarReset': '✨ Restore Default',
    'rail.avatarUpload': '📁 Upload File',
    'rail.motionPlaceholder': '🎞️ Motion clip...',
    'rail.motionPlay': '▶ Play',
    'rail.walkToAria': 'Walk to Aria',
    'rail.presentTitle': 'Present in Sanctuary',
    'rail.hideoutTitle': 'Hideout Crew',
    'rail.btnSeed': '🏢 Summon Crew',
    'rail.btnHuddle': '🤝 Standup',
    'rail.btnTea': '🍵 Share Tea',
    'rail.btnCollab': '💬 Collaborate',
    'rail.btnRooms': '🏛️ Collab Hub',
    'collab.openTitle': 'Real-Time Collaboration Hub (Rooms · Task DAG · Artifact Board)',
    'live.tabTitle': '🎙️ Aria Live Studio',
    'live.tabSub': 'Dedicated voice & interactive talk space (isolated session)',
    'live.openWindow': '↗ Open in New Tab (/live)',
    'make.setupEyebrow': 'CONNECTED HARNESS',
    'make.setupTitle': 'Detected Environment',
    'make.routinesEyebrow': 'SANCTUARY ROUTINES',
    'make.routinesTitle': 'Yongyeon Routines',
    'make.memoryEyebrow': 'Brain dolls.db Mirror (Read-Only)',
    'make.memoryTitle': 'Aria Beliefs & Recent Journal',
    'make.heartbeat': 'Heartbeat / Sync',
    'radial.wave': 'Wave',
    'radial.focus': 'Focus',
    'radial.tea': 'Tea',
    'radial.celebrate': 'Celebrate',
    'radial.rest': 'Rest',
    'radial.mirror': 'Mirror',
    'radial.photo': 'Photo Booth',
    'radial.live': 'Live',
    'mirror.active': '🪞 Mirror Mode · Face-to-Face with Aria',
    'mirror.faceToggle': '🎭 Face Mirror',
    'mirror.exit': 'Exit',
    'photo.filterClean': 'Clean',
    'photo.filterInk': 'Ink Wash',
    'photo.filterDreamy': 'Dreamy',
    'photo.filterFilm': 'Warm Film',
    'photo.filterNeon': 'Night Neon',
    'photo.filterAurora': '✨ Aurora',
    'photo.shutter': '📸 Snap',
    'photo.exit': 'Close (Esc)',
    'cowork.ready': '⏱️ Co-Work Focus',
    'cowork.running': '🔥 Focusing with Aria',
    'cowork.paused': '⏸️ Paused',
    'cowork.start': 'Start',
    'cowork.pause': 'Pause',
    'rewards.title': '💎 Jade Rewards & Stream Cheers',
    'rewards.cheers': 'Throw Cheers & Props',
    'rewards.shop': 'Jade Unlock Collection',
    'rewards.unlocked': 'Use',
    'rewards.unlock': 'Unlock',
    'rewards.sessions': 'Focus Done',
    'rewards.streak': 'Streak',
    'board.title': '📋 In-World Spatial Whiteboard',
    'board.tasks': 'Live World & Collab Feed',
    'board.notes': 'Pinned Sticky Notes',
    'board.addPlaceholder': 'Pin a note to the whiteboard...',
    'board.addBtn': 'Pin',
    'board.empty': 'No pinned notes yet.',
    'agent.customize': '🎨 Archetype',
    'agent.uploadVrm': '📦 VRM',
    'agent.presetVrm': '✨ Forge VRM',
    'agent.resetVrm': '↺ Reset',
    'booth.title': 'Broadcast Booth · Aria Close-Up',
    'booth.mic': '🎙️ Talk',
    'booth.micListening': '🔴 Listening…',
    'booth.obs': '↗ OBS',
    'booth.exit': 'Exit Booth',
    'settings.title': '⚙️ Game Graphics & Avatar Settings',
    'settings.graphics': 'Graphics Quality Preset',
    'settings.low': 'Low',
    'settings.balanced': 'Balanced',
    'settings.high': 'High',
    'settings.ultra': 'Ultra',
    'settings.shadows': 'Real-Time Shadows',
    'settings.particles': 'Fireflies & Weather Particles',
    'settings.fps': 'FPS & Draw-Call HUD',
    'settings.avatarPolicy': '3D Avatar Display Policy (Original Quality Preserved)',
    'settings.policyAllVrm': 'All Full VRM',
    'settings.policyAriaOnly': 'Aria VRM · Crew Chibi',
    'settings.policyChibi': 'All 3D Chibi',
    'settings.wardrobe': 'Crew Archetype Wardrobe (1-Click)',
  },
};

function detectInitialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ko' || saved === 'en') return saved;
  } catch {}
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language.toLowerCase().startsWith('ko') ? 'ko' : 'en';
  }
  return 'ko';
}

let currentLang = detectInitialLang();

export function getLang() {
  return currentLang;
}

export function t(key, vars = null) {
  const dict = MESSAGES[currentLang] || MESSAGES.ko;
  let text = dict[key] ?? MESSAGES.ko[key] ?? key;
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function applyI18n(root = document) {
  if (!root) return;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLang;
    document.title = t('app.title');
  }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (!key) return;
    // Preserve child badge spans (e.g. #badge-pending, #orb-hunt-score)
    const badge = el.querySelector('.nav-badge, #orb-hunt-score');
    if (badge) {
      el.childNodes.forEach((n) => {
        if (n.nodeType === Node.TEXT_NODE) n.remove();
      });
      el.insertBefore(document.createTextNode(`${t(key)} `), badge);
    } else {
      el.textContent = t(key);
    }
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });
  const langBtn = document.getElementById('btn-lang');
  if (langBtn) {
    langBtn.textContent = currentLang === 'ko' ? 'EN' : '한';
    langBtn.title = t('hud.langTitle');
  }
}

export function setLang(next) {
  const normalized = next === 'en' ? 'en' : 'ko';
  currentLang = normalized;
  try {
    localStorage.setItem(STORAGE_KEY, normalized);
  } catch {}
  applyI18n(document);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yongyeon:langchange', { detail: { lang: normalized } }));
  }
  return normalized;
}

export function toggleLang() {
  return setLang(currentLang === 'ko' ? 'en' : 'ko');
}
