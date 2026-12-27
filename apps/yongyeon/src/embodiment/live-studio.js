// apps/yongyeon/src/embodiment/live-studio.js
// Dedicated isolated "Aria Live Studio" (1인 방송 · 미연시) session & prompt/parser module.
// Strictly separated from the main `yongyeon-sanctuary` world session so broadcasts/VN chats
// never pollute sanctuary ticks, world events, or Telegram/CLI chats.

import fs from 'node:fs';
import path from 'node:path';

export const LIVE_SESSION_BASE_ID = 'aria-live-studio';

export const LIVE_MODES = ['broadcast', 'study_with_me'];
export const LIVE_BACKDROPS = ['sanctuary_night', 'studio_desk', 'moon_window', 'chroma_green'];
export const LIVE_EMOTIONS = ['happy', 'shy', 'surprised', 'thoughtful', 'teasing', 'resting', 'idle'];

function normalizeLiveVoice(raw) {
  const v = String(raw || '').trim();
  const allowed = new Set([
    'browser:local', 'windows-sapi', 'custom-url', 'custom-cmd',
    'gemini:Leda',
    'gemini:Aoede',
    'gemini:Zephyr',
    'gemini:Callirrhoe',
    'edge:ko-KR-SunHiNeural',
    'edge:ko-KR-SunHiNeural@calm',
    'edge:en-US-AriaNeural',
    'edge:en-US-JennyNeural',
  ]);
  if (allowed.has(v)) return v;
  return 'browser:local';
}
function normalizeLiveMode(rawMode) {
  if (rawMode === 'study_with_me') return 'study_with_me';
  // Legacy 'visual_novel' gracefully merges into primary interactive 'broadcast' mode
  return 'broadcast';
}

export const EMOTION_TO_EXPRESSION = {
  happy: 'success',
  shy: 'shy',
  surprised: 'awaiting',
  thoughtful: 'observing',
  teasing: 'teasing',
  resting: 'resting',
  idle: 'idle',
};

const VALID_MOTION_CLIPS = new Set([
  'idle_breathe_sway',
  'idle_sanctuary_look',
  'idle_pond_sit',
  'emote_greeting_bow',
  'emote_warm_wave',
  'emote_tea_ceremony',
  'emote_celebrate_twirl',
  'emote_whiteboard_sketch',
  'emote_keyboard_craft',
]);

const MODE_LABELS = {
  broadcast: '실시간 대화 · 라이브 토크',
  study_with_me: '함께 작업 · 잔잔한 동행',
};

export const LIVE_STUDIO_PROMPT_GUIDE = [
  '[Aria Live Studio 출력 규칙]',
  '- 자연스러운 한국어 구어체 1~3문장으로 상대와 차분히 눈을 맞추듯 이야기하세요.',
  '- 마크다운(*, #, 백틱)과 링크는 쓰지 마세요 (실시간 음성 TTS로 그대로 읽어집니다).',
  '- 응답의 마지막 줄에 반드시 아래 태그 3개를 붙이세요:',
  '  [emotion: happy|shy|surprised|thoughtful|teasing|resting|idle]',
  '  [motion: emote_warm_wave|emote_greeting_bow|emote_tea_ceremony|emote_celebrate_twirl|emote_whiteboard_sketch|emote_keyboard_craft|idle_pond_sit]',
  '  [choices: 선택지1 | 선택지2 | 선택지3]',
  '- 선택지는 대화를 자연스럽게 이어갈 짧은 한국어 답변 2~3개(각 18자 이내)로 작성하세요.',
].join('\n');

export function buildLiveStudioPrompt(message, studioState = {}, worldState = null) {
  const mode = normalizeLiveMode(studioState?.mode);
  const topic = String(studioState?.topic || '오늘의 용연 소소한 이야기').slice(0, 80);
  const affinity = Math.max(0, Math.min(100, Number(studioState?.affinity ?? 68)));
  const energy = worldState?.entities?.find?.((e) => e.id === 'aria')?.state?.energy ?? 85;
  const moodHint =
    mode === 'study_with_me'
      ? '차분하고 포근하게 함께 집중해 주는 동행 톤'
      : '다정하고 명료한 청룡 동행자 아리아의 실시간 대화 톤 (자연스러운 반응과 대화 선택지 포함)';

  return [
    `[모드: ${MODE_LABELS[mode]} / 주제: "${topic}" / 유대: ${affinity}% / 아리아 에너지: ${energy}%]`,
    `[톤: ${moodHint}]`,
    LIVE_STUDIO_PROMPT_GUIDE,
    '',
    `[상대 메시지]`,
    String(message || '').trim(),
  ].join('\n');
}

function defaultChoicesFor(mode, emotion, message = '') {
  const lower = String(message || '').toLowerCase();
  if (/차|tea|따뜻|휴식/.test(lower)) {
    return ['같이 한 잔 마실까요?', '오늘 주제 이어서 이야기해요', '요즘 컨디션은 어때요?'];
  }
  if (mode === 'study_with_me') {
    return ['25분 집중 시작할게요', '잠깐 스트레칭해요', '지금 하는 일 공유할게요'];
  }
  if (emotion === 'shy') {
    return ['편하게 이야기해요', '차 한 잔 어때요?', '오늘 일정 같이 볼까요?'];
  }
  if (emotion === 'teasing') {
    return ['역시 아리아답네요', '다음 이야기도 들려줘요', '차 한 잔 같이 마실까요?'];
  }
  return ['오늘 하이라이트가 뭔가요?', '지금 상태 정리해 줄래요?', '따뜻한 차 한 잔 어때요?'];
}

export function parseLiveStudioReply(rawText, { mode = 'broadcast', message = '' } = {}) {
  let clean = String(rawText || '').trim();
  let emotion = 'idle';
  let motionClip = null;
  let choices = [];

  const emotionMatch = clean.match(/\[emotion\s*:\s*([a-z_]+)\s*\]/i);
  if (emotionMatch) {
    const candidate = emotionMatch[1].toLowerCase();
    if (LIVE_EMOTIONS.includes(candidate)) emotion = candidate;
  }

  const motionMatch = clean.match(/\[motion\s*:\s*([a-z0-9_]+)\s*\]/i);
  if (motionMatch) {
    const candidate = motionMatch[1].toLowerCase();
    if (VALID_MOTION_CLIPS.has(candidate)) motionClip = candidate;
  }

  const choicesMatch = clean.match(/\[choices\s*:\s*([^\]]+)\]/i);
  if (choicesMatch) {
    choices = choicesMatch[1]
      .split('|')
      .map((s) => s.trim().slice(0, 28))
      .filter(Boolean)
      .slice(0, 3);
  }

  // Strip all studio/action stage tags so TTS never speaks markup aloud
  clean = clean
    .replace(/\[(?:emotion|motion|choices|action)\s*:[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (choices.length < 2) {
    choices = defaultChoicesFor(mode, emotion, message);
  }

  const expression = EMOTION_TO_EXPRESSION[emotion] || 'idle';
  return {
    cleanReply: clean || '응, 지금 잘 듣고 있어! 편하게 이야기해줘.',
    emotion,
    expression,
    motionClip,
    choices,
  };
}

export function buildLocalLiveReply(message, { studioState = {}, worldState = null, dollProfile = null } = {}) {
  const mode = LIVE_MODES.includes(studioState?.mode) ? studioState.mode : 'broadcast';
  const topic = String(studioState?.topic || '오늘의 용연 소소한 이야기').slice(0, 60);
  const text = String(message || '').trim();
  const lower = text.toLowerCase();
  const energy = worldState?.entities?.find?.((e) => e.id === 'aria')?.state?.energy ?? dollProfile?.state?.energy ?? 85;

  if (/시청자.*인사|인사해줘|반갑게\s*인사/.test(lower)) {
    return {
      source: 'live-local',
      reply: '여러분, 안녕~! 용연의 청룡 수호 정령 아리아예요! 오늘도 다들 찾아와줘서 진짜 너무 고마워요, 편하게 놀다 가요!',
      emotion: 'happy',
      expression: 'success',
      motionClip: 'emote_warm_wave',
      moodDelta: 2,
      choices: ['오늘도 너무 반가워!', '오늘 방송 주제 알려줘', '따뜻한 차 한 잔 마시자'],
    };
  }

  if (/하이라이트|주제\s*알려|오늘.*주제/.test(lower)) {
    return {
      source: 'live-local',
      reply: `오늘 주제는 바로 '${topic}'야! 사실 방금 전에도 연못가에서 어떤 얘길 들려줄까 설레면서 준비했거든. 네 얘기도 꼭 들려줘!`,
      emotion: 'happy',
      expression: 'success',
      motionClip: 'emote_whiteboard_sketch',
      moodDelta: 2,
      choices: ['내 하루 얘기해줄게', '아리아는 요즘 어때?', '같이 차 마시면서 얘기하자'],
    };
  }

  if (/빨개졌|부끄|가까이|칭찬\s*하나|너무\s*좋다|고마워/.test(lower)) {
    return {
      source: 'live-local',
      reply: '으아… 그렇게 직구로 말하면 진짜 뿔 끝까지 뜨거워진단 말이야! 그래도, 헤헤… 네가 웃어주면 나도 하루 종일 기분 좋아.',
      emotion: 'shy',
      expression: 'shy',
      motionClip: 'emote_greeting_bow',
      moodDelta: 3,
      choices: ['귀여워서 자꾸 놀리고 싶어', '나도 네 덕분에 힘나!', '앞으로도 자주 놀러 올게'],
    };
  }

  if (/살랑|비밀|숨겨둔|반격/.test(lower)) {
    return {
      source: 'live-local',
      reply: '흐흥, 꼬리 움직이는 거 다 들켰네! 사실 하나 더 비밀 말해주자면… 네가 여기 들어오는 소리 들리면, 나 몰래 기분이 확 좋아져.',
      emotion: 'teasing',
      expression: 'teasing',
      motionClip: 'idle_pond_sit',
      moodDelta: 3,
      choices: ['나도 아리아 보러 왔어!', '지금 꼬리 엄청 흔들리지?', '차 한 잔 하면서 더 얘기하자'],
    };
  }

  if (/안녕|반가|오픈|방송\s*시작|hi\b|hello\b/.test(lower)) {
    const reply =
      mode === 'visual_novel'
        ? '어, 와줬구나! 기다리고 있었어. 오늘은 둘이서 천천히 이야기하자.'
        : mode === 'study_with_me'
        ? '어서 와! 나도 책상 정리 다 끝냈어. 오늘도 무리하지 말고 내 페이스대로 가자.'
        : `다들 안녕! 청룡 아리아 방송 켰어! 오늘 주제는 ${topic}야, 편하게 채팅 남겨줘!`;
    return {
      source: 'live-local',
      reply,
      emotion: 'happy',
      expression: 'success',
      motionClip: 'emote_warm_wave',
      moodDelta: 2,
      choices: defaultChoicesFor(mode, 'happy', text),
    };
  }

  if (/귀엽|예쁘|사랑|좋아|심쿵|설레/.test(lower)) {
    const reply =
      mode === 'visual_novel'
        ? '갑, 갑자기 그런 말을 하면 뿔 끝까지 뜨거워지잖아… 그래도 나도 네가 여기 와주는 게 제일 좋아.'
        : '에헤헤, 고마워! 그렇게 말해주니까 용연 등불이 한층 더 반짝이는 것 같아.';
    return {
      source: 'live-local',
      reply,
      emotion: 'shy',
      expression: 'shy',
      motionClip: 'emote_greeting_bow',
      moodDelta: 3,
      choices: ['얼굴 빨개졌네?', '조금 더 가까이 와줘', '차 한 잔 같이 마시자'],
    };
  }

  if (/차|tea|마실|따뜻|휴식|피곤|졸려/.test(lower)) {
    return {
      source: 'live-local',
      reply: `지금 막 청옥 찻잎을 우렸어. 에너지 ${energy}%니까 잠시 어깨 힘 풀고, 따뜻한 차 한 잔 같이 마실까?`,
      emotion: 'resting',
      expression: 'resting',
      motionClip: 'emote_tea_ceremony',
      moodDelta: 2,
      choices: ['너무 좋다, 고마워', '오늘 어떤 일 있었어?', '이제 다시 집중해볼래'],
    };
  }

  if (/축하|성공|완료|해냈|대박|멋지|굿|최고/.test(lower)) {
    return {
      source: 'live-local',
      reply: '우와, 진짜 잘했어! 역시 너답네. 오늘은 특별히 용연식 축하 턴 한 바퀴 돌려줄게!',
      emotion: 'happy',
      expression: 'success',
      motionClip: 'emote_celebrate_twirl',
      moodDelta: 3,
      choices: ['고마워, 더 보여줘!', '다음 목표도 같이 정하자', '잠깐 쉬면서 축하하자'],
    };
  }

  if (/계획|아이디어|공부|코딩|작업|집중|스터디|목표/.test(lower)) {
    return {
      source: 'live-local',
      reply: '좋아, 나도 옆에서 화이트보드 펴고 같이 정리해줄게! 제일 먼저 끝내고 싶은 한 가지만 골라볼까?',
      emotion: 'thoughtful',
      expression: 'observing',
      motionClip: 'emote_whiteboard_sketch',
      moodDelta: 1,
      choices: ['25분 집중 타이머 시작!', '우선순위 같이 정하자', '조금 막히는 부분이 있어'],
    };
  }

  if (/놀아|장난|심심|재미|퀴즈|질문/.test(lower)) {
    return {
      source: 'live-local',
      reply: '흐응, 심심했구나? 그럼 비밀 하나 알려줄게. 사실 내가 꼬리를 살랑거릴 땐 엄청 기분이 좋다는 신호야!',
      emotion: 'teasing',
      expression: 'teasing',
      motionClip: 'idle_pond_sit',
      moodDelta: 2,
      choices: ['지금도 살랑거리는 중?', '다른 비밀도 알려줘', '용연에 숨겨둔 거 있어?'],
    };
  }

  if (/뭐\s*해|기분|어때|요즘/.test(lower)) {
    return {
      source: 'live-local',
      reply: `달빛 비치는 수면 보면서 '${topic}' 생각 중이었어. 네가 들어오니까 공간이 확 따뜻해진 느낌이야!`,
      emotion: 'thoughtful',
      expression: 'observing',
      motionClip: 'idle_sanctuary_look',
      moodDelta: 1,
      choices: ['무슨 생각 했어?', '방송 주제 바꿔볼까?', '오늘 칭찬 하나 해줘'],
    };
  }

  const trimmed = text.slice(0, 34);
  const reply =
    mode === 'visual_novel'
      ? `"${trimmed}"… 응, 네 말투가 참 좋다. 조금 더 들려줄래?`
      : mode === 'study_with_me'
      ? `"${trimmed}" 메모해둘게. 천천히 한 걸음씩 가면 분명 금방 끝날 거야.`
      : `"${trimmed}"! 오, 좋은 얘기네! 다들 들었지? 이건 오늘 방송 베스트 코멘트로 남겨둬야겠다.`;
  return {
    source: 'live-local',
    reply,
    emotion: mode === 'visual_novel' ? 'shy' : 'happy',
    expression: mode === 'visual_novel' ? 'shy' : 'success',
    motionClip: mode === 'study_with_me' ? 'emote_keyboard_craft' : 'emote_warm_wave',
    moodDelta: 1,
    choices: defaultChoicesFor(mode, mode === 'visual_novel' ? 'shy' : 'happy', text),
  };
}

export function buildIdleMonologue({ studioState = {} } = {}) {
  const mode = LIVE_MODES.includes(studioState?.mode) ? studioState.mode : 'broadcast';
  const lines =
    mode === 'study_with_me'
      ? [
          { reply: '잘 집중하고 있어? 나도 조용히 키보드 두드리면서 옆에 있을게.', emotion: 'thoughtful', motionClip: 'emote_keyboard_craft' },
          { reply: '어깨 한번 쭉 펴주고, 물 한 모금 마실 타이밍이야.', emotion: 'resting', motionClip: 'emote_tea_ceremony' },
        ]
      : mode === 'visual_novel'
      ? [
          { reply: '조용하니까 등불 소리까지 잘 들리네… 그래도 같이 있으니까 마음이 놓여.', emotion: 'shy', motionClip: 'idle_pond_sit' },
          { reply: '혹시 무슨 생각 하고 있었어? 나한테도 살짝 말해줘.', emotion: 'teasing', motionClip: 'idle_sanctuary_look' },
        ]
      : [
          { reply: '잠깐 채팅이 조용하네~ 용연 연못 위 연꽃들이 오늘은 유난히 예쁘게 피었어!', emotion: 'happy', motionClip: 'idle_pond_sit' },
          { reply: '오늘 하루 어땠어? 작은 일이라도 좋으니까 하나씩 들려줘.', emotion: 'idle', motionClip: 'emote_warm_wave' },
        ];
  const pick = lines[Math.floor(Date.now() / 1000) % lines.length];
  return {
    source: 'live-local',
    reply: pick.reply,
    emotion: pick.emotion,
    expression: EMOTION_TO_EXPRESSION[pick.emotion] || 'idle',
    motionClip: pick.motionClip,
    moodDelta: 0,
    choices: defaultChoicesFor(mode, pick.emotion, ''),
  };
}

function defaultState() {
  return {
    sessionRevision: 1,
    sessionId: `${LIVE_SESSION_BASE_ID}-r1`,
    config: {
      mode: 'broadcast',
      backdrop: 'sanctuary_night',
      topic: '오늘의 용연 소소한 이야기',
      voice: 'browser:local',
      idleMonologue: false,
      voiceEnabled: false,
    },
    affinity: 68,
    viewerCount: 1,
    lastEmotion: 'happy',
    lastChoices: defaultChoicesFor('broadcast', 'happy', ''),
    turns: [
      {
        id: 'turn-welcome',
        role: 'aria',
        text: '어서 와! 여기는 아리아의 1인 방송·대화 스튜디오야. 편하게 말 걸거나 아래 선택지를 눌러줘!',
        emotion: 'happy',
        expression: 'success',
        motionClip: 'emote_warm_wave',
        choices: ['오늘 방송 주제 알려줘', '시청자한테 인사해줘!', '따뜻한 차 한 잔 마시자'],
        source: 'live-system',
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

export function createLiveStudioStore({ dbPath = ':memory:' } = {}) {
  const isMemory = !dbPath || dbPath === ':memory:';
  const filePath = isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'live-studio.json');
  let state = defaultState();
  let activeTurn = null;

  const load = () => {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        const base = defaultState();
        const mergedCfg = { ...base.config, ...(parsed.config || {}) };
        mergedCfg.mode = normalizeLiveMode(mergedCfg.mode);
        mergedCfg.voice = normalizeLiveVoice(mergedCfg.voice);
        state = {
          ...base,
          ...parsed,
          config: mergedCfg,
          turns: Array.isArray(parsed.turns) ? parsed.turns.slice(-60) : base.turns,
          lastChoices: Array.isArray(parsed.lastChoices) && parsed.lastChoices.length > 0
            ? parsed.lastChoices.slice(0, 3)
            : base.lastChoices,
        };
      }
    } catch {
      // Keep clean default state if file is unreadable
    }
  };

  const persist = () => {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence failure
    }
  };

  load();

  return {
    getSessionId: () => state.sessionId,
    getState: () => ({
      sessionId: state.sessionId,
      sessionRevision: state.sessionRevision,
      config: { ...state.config },
      affinity: state.affinity,
      viewerCount: state.viewerCount,
      lastEmotion: state.lastEmotion,
      lastChoices: [...state.lastChoices],
      turns: state.turns.map((t) => ({ ...t })),
    }),
    updateConfig(patch = {}) {
      const next = { ...state.config };
      if (typeof patch.mode === 'string') next.mode = normalizeLiveMode(patch.mode);
      if (patch.backdrop && LIVE_BACKDROPS.includes(patch.backdrop)) next.backdrop = patch.backdrop;
      if (typeof patch.topic === 'string') {
        const clean = patch.topic.trim().slice(0, 80);
        if (clean) next.topic = clean;
      }
      if (typeof patch.idleMonologue === 'boolean') next.idleMonologue = patch.idleMonologue;
      if (typeof patch.voiceEnabled === 'boolean') next.voiceEnabled = patch.voiceEnabled;
      if (typeof patch.voice === 'string') {
        next.voice = normalizeLiveVoice(patch.voice);
      }
      state.config = next;
      state.lastChoices = defaultChoicesFor(next.mode, state.lastEmotion, '');
      persist();
      return this.getState();
    },
    beginTurn(sessionId = state.sessionId) {
      if (activeTurn || sessionId !== state.sessionId) return null;
      activeTurn = { sessionId, controller: new AbortController() };
      return activeTurn;
    },
    isCurrentTurn(token) {
      return activeTurn === token && token?.sessionId === state.sessionId && !token.controller.signal.aborted;
    },
    endTurn(token) {
      if (activeTurn === token) activeTurn = null;
    },
    appendTurn({ userText = null, reply, emotion = 'idle', expression = 'idle', motionClip = null, choices = [], source = 'live-local', moodDelta = 0 }) {
      const now = new Date().toISOString();
      if (userText && String(userText).trim()) {
        state.turns.push({
          id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'user',
          text: String(userText).trim().slice(0, 400),
          createdAt: now,
        });
      }
      const ariaTurn = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'aria',
        text: String(reply || '').trim(),
        emotion: LIVE_EMOTIONS.includes(emotion) ? emotion : 'idle',
        expression: expression || 'idle',
        motionClip: motionClip || null,
        choices: Array.isArray(choices) && choices.length > 0 ? choices.slice(0, 3) : defaultChoicesFor(state.config.mode, emotion, userText || ''),
        source,
        createdAt: now,
      };
      state.turns.push(ariaTurn);
      if (state.turns.length > 60) {
        state.turns = state.turns.slice(-60);
      }
      state.lastEmotion = ariaTurn.emotion;
      state.lastChoices = [...ariaTurn.choices];
      if (Number.isFinite(Number(moodDelta)) && Number(moodDelta) !== 0) {
        state.affinity = Math.max(0, Math.min(100, Math.round(state.affinity + Number(moodDelta))));
      }
      persist();
      return ariaTurn;
    },
    resetSession() {
      activeTurn?.controller.abort();
      activeTurn = null;
      state.sessionRevision = (Number(state.sessionRevision) || 1) + 1;
      state.sessionId = `${LIVE_SESSION_BASE_ID}-r${state.sessionRevision}`;
      state.lastEmotion = 'happy';
      state.lastChoices = defaultChoicesFor(state.config.mode, 'happy', '');
      state.turns = [
        {
          id: `turn-reset-${state.sessionRevision}`,
          role: 'aria',
          text: '새 방송 세션을 열었어! 이번에는 어떤 이야기로 시작해볼까?',
          emotion: 'happy',
          expression: 'success',
          motionClip: 'emote_warm_wave',
          choices: [...state.lastChoices],
          source: 'live-system',
          createdAt: new Date().toISOString(),
        },
      ];
      persist();
      return this.getState();
    },
  };
}
