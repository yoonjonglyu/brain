export type Locale = 'ko' | 'en';
export type Theme = 'light' | 'dark';

export interface RuntimeNode {
  id: string;
  side: 'left' | 'right';
  label: Record<Locale, string>;
  meta: string;
  command: string;
  summary: Record<Locale, string>;
  boundary: Record<Locale, string>;
  docSlug: string;
}

export const SITE_VERSION = 'v2.2.2';
export const GITHUB_URL = 'https://github.com/yoonjonglyu/brain';
export const NPM_URL = 'https://www.npmjs.com/package/ryuis-brain';
export const RELEASES_URL = 'https://github.com/yoonjonglyu/brain/releases/tag/v2.2.2';

export const RUNTIME_NODES: RuntimeNode[] = [
  {
    id: 'terminal',
    side: 'left',
    label: { ko: '터미널 REPL', en: 'Terminal REPL' },
    meta: 'CLI · /memory · /receipt · /identity',
    command: 'brain',
    summary: {
      ko: '프로젝트 폴더 어디서나 파일·Git·셸 도구를 실행하고 동적 KV 인지 방법론 커널 v1(CompletionGate), 통합 /memory, /receipt 영수증, /identity 권한 위임, /doctor --verify-integrity 무결성 검증을 다루는 기본 작업 공간입니다.',
      en: 'Interactive command-line workspace for files, Git diffs, shell tools, Cognitive Methodology Kernel v1 (CompletionGate + dynamic KV signals), unified /memory, verifiable /receipt logs, scoped /identity delegation, and /doctor --verify-integrity checks.',
    },
    boundary: {
      ko: '세션과 승인 기록은 로컬 BRAIN_HOME에 보관되며, 선택한 모델 프로바이더만 외부로 호출합니다.',
      en: 'Sessions and approval grants stay in local BRAIN_HOME; only configured model providers are contacted.',
    },
    docSlug: 'quickstart',
  },
  {
    id: 'cockpit',
    side: 'left',
    label: { ko: '웹 콕핏 & 통합 API', en: 'Web Cockpit & Unified API' },
    meta: 'apps/api :3199 · apps/cockpit :3198',
    command: 'brain serve 3199',
    summary: {
      ko: '독립 분리된 apps/api(--endpoints=local|all|saas 프리셋·포트 분리 마운트)와 apps/cockpit(Pure JSON i18n·brain_locale 동기화)에서 호스트 자원 모니터링, 실시간 토큰 미터, /v1/dashboard/receipts, RSI, Dolls, Memory Hub, 원격 데스크톱을 다룹니다.',
      en: 'Standalone apps/api (composable --endpoints=local|all|saas presets & separate port mounts) paired with apps/cockpit (pure-JSON i18n synced on brain_locale) for Host Resources, Live Token Meter, /v1/dashboard/receipts, RSI, Dolls, Memory Hub, and remote desktop control.',
    },
    boundary: {
      ko: '보호된 REST API는 Bearer 토큰 인증으로 기본 잠금 처리됩니다.',
      en: 'Protected REST endpoints are fail-closed behind Bearer token authentication by default.',
    },
    docSlug: 'cockpit',
  },
  {
    id: 'gateway',
    side: 'left',
    label: { ko: '24/7 게이트웨이', en: '24/7 Gateway' },
    meta: 'apps/gateway · TG · Slack · Discord',
    command: 'brain gateway setup',
    summary: {
      ko: 'ryuis-brain/runtime을 인프로세스로 소비하는 독립 apps/gateway 데몬으로, PC가 켜져 있는 동안 메신저 작업 지시·승인 버튼(Once/Session/Reject)·브리핑을 처리합니다.',
      en: 'Standalone apps/gateway daemon consuming ryuis-brain/runtime in-process for always-on messenger tasks, inline approval buttons, and scheduled briefings.',
    },
    boundary: {
      ko: '발신자 화이트리스트와 채널별 세션 격리를 적용합니다.',
      en: 'Enforces sender allowlists and isolated sessions per platform channel.',
    },
    docSlug: 'gateway',
  },
  {
    id: 'voice',
    side: 'right',
    label: { ko: '통합 음성 & Live Control', en: 'Unified Voice & Live Control' },
    meta: 'sherpa-onnx · apps/live-control :3200',
    command: 'brain live',
    summary: {
      ko: 'SenseVoiceSmall int8 + Silero VAD 로컬 STT와 공통 TTS에 더해, 독립 apps/live-control(:3200)로 Gemini Live 실시간 음성·카메라·화면 스트리밍과 안전 게이트를 제공합니다.',
      en: 'Combines offline SenseVoiceSmall int8 + Silero VAD STT and shared TTS with standalone apps/live-control (:3200) for real-time Gemini Live audio/camera/screen streaming and safety gates.',
    },
    boundary: {
      ko: '로컬 STT와 명시적 TTS 선택이 기본이며, 클라우드 음성 폴백은 설정과 권한 정책 아래에서만 동작합니다.',
      en: 'Local STT and explicit TTS choices come first; cloud voice providers run only when configured and permitted.',
    },
    docSlug: 'voice',
  },
  {
    id: 'mcp',
    side: 'right',
    label: { ko: 'MCP & 플러그인', en: 'MCP & Plugins' },
    meta: '12 presets · 10 official',
    command: '/mcp catalog',
    summary: {
      ko: '표준 MCP 도구·리소스·프롬프트와 내장 공식 플러그인 10종으로 작업 범위를 확장합니다.',
      en: 'Extend capabilities with stdio/HTTP MCP servers and 10 bundled official plugins.',
    },
    boundary: {
      ko: '원격 MCP 서버는 사용자가 명시적으로 설치·연결한 경우에만 통신합니다.',
      en: 'Remote MCP servers are contacted only when explicitly installed and connected.',
    },
    docSlug: 'mcp',
  },
  {
    id: 'yongyeon',
    side: 'right',
    label: { ko: '용연 v0.2.0 · 4-Shell', en: 'Yongyeon v0.2.0 · 4-Shell' },
    meta: 'v0.2.0 · 4-Shell · 14-tool MCP · Mods',
    command: 'brain yongyeon',
    summary: {
      ko: 'Play/Work 도메인 완전 분리, 단방향 Work → Play 투영 브리지, 4-Shell UI, 9종 AI 아키타입과 5종 CC BY 4.0 VRM 컴패니언, 통합 WorkItem 보드(ExecutionReceipt 링크), SQLite 성장 경제·포토 갤러리·.yymod v1.1 game.define, 능력 매트릭스·감사 필터·/mobile 양방향 핸드오버·DB 화이트보드/집중 리포트를 제공합니다.',
      en: 'Complete Play/Work domain separation, one-way Work → Play projector, 4-Shell UI, 9 AI archetypes & 5 CC BY 4.0 VRM companions, unified WorkItem board (ExecutionReceipt links), SQLite Play economy/photo gallery/.yymod v1.1 game.define, Agent Capability Matrix, Audit filters, /mobile bidirectional handover sync, and DB Whiteboard/Focus Report.',
    },
    boundary: {
      ko: '핵심 하네스 상태와 분리된 로컬 SQLite 메타버스 저장소와 읽기 전용 dolls.db 미러를 사용합니다.',
      en: 'Uses its own local SQLite metaverse store and read-only dolls.db mirror isolated from the core harness.',
    },
    docSlug: 'yongyeon',
  },
];

export const VERIFIED_METRICS: Array<{
  value: string;
  label: Record<Locale, string>;
  detail: Record<Locale, string>;
}> = [
  {
    value: '421',
    label: { ko: '순수 TS 모듈', en: 'Pure TS Modules' },
    detail: { ko: '1,000줄+ 0 · 사이클 0 · Zone B 위반 0', en: '0 >= 1k lines · 0 cycles · 0 Zone B' },
  },
  {
    value: '148 + 50+',
    label: { ko: '통과 테스트', en: 'Verified Tests' },
    detail: { ko: '용연 148 · 앱·돌·로컬 LLM 스위트', en: 'Yongyeon 148 · Apps, Dolls & Local LLM' },
  },
  {
    value: '30 / 30',
    label: { ko: 'Golden Eval', en: 'Golden Eval' },
    detail: { ko: '100% · 기준선 회귀 검증', en: '100% · baseline-diff CI gate' },
  },
  {
    value: '5',
    label: { ko: '모듈형 i18n 표면', en: 'i18n Surfaces' },
    detail: { ko: '2,579키 · 패리티·HTML 오류 0', en: '2,579 keys · 0 parity/HTML errors' },
  },
];

export const RELEASE_HIGHLIGHTS: Array<{
  id: string;
  tag: string;
  variant: 'wood' | 'water' | 'fire' | 'earth';
  title: Record<Locale, string>;
  summary: Record<Locale, string>;
  docSlug: string;
}> = [
  {
    id: 'model-routing',
    tag: 'Model Routing & Sync',
    variant: 'wood',
    title: { ko: '무하드코딩 자동 모델 라우팅 & 정렬', en: 'Automated Model Routing & Sorting' },
    summary: {
      ko: '14개 프로바이더와 커스텀 엔드포인트에서 sync → 멀티 카탈로그 보강 → 256토큰 스마트 프로브 → 세대·preview 인식 라우팅과 종류별 최신순 정렬을 자동 수행합니다.',
      en: 'Unified sync → multi-catalog enrich → 256-token smart probe → generation/preview-aware routing and kind-grouped newest-first sorting across 14 providers and custom endpoints.',
    },
    docSlug: 'model-routing',
  },
  {
    id: 'methodology',
    tag: 'Cognitive Kernel v1',
    variant: 'wood',
    title: { ko: '동적 KV 인지 방법론 커널', en: 'Dynamic KV Cognitive Methodology' },
    summary: {
      ko: 'L0–L5 추론 사다리, semantic_dictionary.db 동적 Key-Value 아키타입 신호, CompletionGate, 통각·고유수용감각·도메인 교훈 폐루프로 작업 완성도를 제어합니다.',
      en: 'L0–L5 reasoning ladder, dynamic Key-Value archetype signals in semantic_dictionary.db, CompletionGate, and closed-loop bio-reflexes keep execution grounded.',
    },
    docSlug: 'methodology',
  },
  {
    id: 'workspace',
    tag: 'Composable Apps',
    variant: 'water',
    title: { ko: '독립 워크스페이스 앱 & 2단계 다이어트', en: 'Standalone Apps & Tier 2 Diet' },
    summary: {
      ko: 'apps/api · gateway · cockpit · live-control이 ryuis-brain/runtime을 인프로세스로 소비합니다. CacheManager를 폐기하고 13개 SQLite DB / 31개 테이블로 통합했습니다.',
      en: 'apps/api, gateway, cockpit, and live-control run directly on ryuis-brain/runtime. Retired CacheManager and consolidated core storage to 13 SQLite DBs / 31 tables.',
    },
    docSlug: 'workspace',
  },
  {
    id: 'yongyeon-v2',
    tag: 'Yongyeon v0.2.0',
    variant: 'earth',
    title: { ko: 'Play / Work 도메인 분리 & 4-Shell UI', en: 'Play / Work Separation & 4-Shell UI' },
    summary: {
      ko: '상호 import 0건의 Play/Work 분리, 단방향 Work → Play 투영 브리지, SQLite 성장 경제·포토 갤러리, 통합 WorkItem 보드, 5종 CC BY VRM 컴패니언, /mobile 양방향 핸드오버를 완성했습니다.',
      en: 'Zero cross-import Play/Work domains, one-way Work → Play projector, SQLite Play economy & photo gallery, unified WorkItem board, 5 CC BY VRMs, and /mobile bidirectional handover sync.',
    },
    docSlug: 'yongyeon',
  },
  {
    id: 'action-deck',
    tag: 'Action Deck Phase 1–6',
    variant: 'wood',
    title: { ko: '등록형 0-LLM 즉시 실행 & 멀티스텝 시퀀스', en: 'Zero-LLM Action Deck & Multi-Step Sequences' },
    summary: {
      ko: '반복 작업을 타입 안전 버튼으로 등록해 CLI·웹 콕핏(SSE)·Telegram/Slack/Discord·Cron 스케줄러·용연 Work에서 LLM 없이 즉시 실행합니다. 승인·취소·Uncertain 펜싱과 시퀀스 워크플로를 지원합니다.',
      en: 'Register repeatable operations as typed actions and run them with zero LLM calls across CLI, Web Cockpit (live SSE), Telegram/Slack/Discord, Cron tasks, and Yongyeon Work, complete with approval gates, uncertain fencing, and multi-step sequences.',
    },
    docSlug: 'action-deck',
  },
  {
    id: 'dolls-r1-r7',
    tag: 'Dolls R1–R7 · Companion',
    variant: 'water',
    title: { ko: '단일 자아 · 다중 역할 Bot & Companion Mode', en: 'Single Self, Bounded Roles & Companion Mode' },
    summary: {
      ko: '단일 Mounted Doll 아래 다중 Bot 역할 격리(R1–R7)와 설정형 Companion Mode(Phase 2: incognito 무저장, Memory Drawer, 0=무제한 하트비트 예산, quietHoursEnabled 기본 false)를 통합했습니다.',
      en: 'Combines isolated multi-role Bots (R1–R7) with configurable Phase 2 Companion Mode: zero-persistence incognito, Memory Drawer, 0=unlimited autonomy budgets, and quietHoursEnabled=false by default.',
    },
    docSlug: 'dolls',
  },
  {
    id: 'mobile-commander',
    tag: 'Mobile & /bot',
    variant: 'wood',
    title: { ko: '모바일 3탭 커맨더 & Gateway /bot', en: 'Mobile 3-Tab Commander & Gateway /bot' },
    summary: {
      ko: '용연 /mobile 3탭 PWA와 Telegram/Slack/Discord /bot 명령으로 봇 상태와 예산을 보고, 작업을 지시하거나 중단할 수 있습니다.',
      en: 'Check bot status and budgets, dispatch work, or cancel running tasks from the Yongyeon /mobile 3-tab PWA and Gateway /bot commands.',
    },
    docSlug: 'mobile-commander',
  },
  {
    id: 'local-decision',
    tag: 'Local LLM & System 1',
    variant: 'water',
    title: { ko: '로컬 Ollama 안정화 & 판단 모델 슬롯', en: 'Local Ollama Loop & Decision Slot' },
    summary: {
      ko: '9B 이하 소형 모델의 타임아웃·컨텍스트·thinking 빈 응답 문제를 고쳤고, fast/decision 판단 모델을 Doll 하트비트와 라우팅 UI에 연결했습니다.',
      en: 'Fixes local Ollama timeouts, context caps, and empty thinking-only replies, and wires fast/decision models into Doll heartbeats and Cockpit routing.',
    },
    docSlug: 'local-decision',
  },
  {
    id: 'rsi-security',
    tag: 'RSI & /doctor',
    variant: 'fire',
    title: { ko: 'RSI 격리 워크트리 & 보안 진단', en: 'RSI Worktrees & Security Checks' },
    summary: {
      ko: '격리된 Git 워크트리 기반 자가 개선(RSI)과 /doctor 점검(패스포트 키 사이드카 이관, SHA-256 무결성 락파일)을 묶어 관리합니다.',
      en: 'Pairs worktree-isolated self-improvement (RSI) with /doctor checks for passport.key sidecar isolation and SHA-256 integrity lockfiles.',
    },
    docSlug: 'rsi-security',
  },
  {
    id: 'i18n',
    tag: 'Asharyu Web & i18n',
    variant: 'earth',
    title: { ko: 'Asharyu 웹 디자인 & Pure JSON i18n', en: 'Asharyu Web UI & Pure JSON i18n' },
    summary: {
      ko: '웹 콕핏(831키)과 용연(870키)에 빌드 없는 asharyu-design-web@1.1.0 음양 테마를 적용했습니다. 전체 5개 표면 2,579키 패리티를 CI에서 검사합니다.',
      en: 'Applies zero-build asharyu-design-web@1.1.0 Yin-Yang themes to Cockpit (831 keys) and Yongyeon (870 keys). CI enforces parity across 2,579 keys.',
    },
    docSlug: 'workspace',
  },
];

export const PILLARS: Array<{
  eyebrow: Record<Locale, string>;
  title: Record<Locale, string>;
  body: Record<Locale, string>;
}> = [
  {
    eyebrow: { ko: '01 · 프로바이더 독립', en: '01 · Provider-Agnostic' },
    title: { ko: '클라우드와 로컬을 자유롭게 조합', en: 'Cloud and local models on your terms' },
    body: {
      ko: 'Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek 등 14개 내장 프로바이더(키 없는 로컬 Ollama 포함)를 하나의 3단계 파이프라인과 폴백 메시로 묶습니다.',
      en: 'Combine 14 built-in providers (Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, Perplexity, and zero-key local Ollama) inside one 3-stage pipeline and fallback mesh.',
    },
  },
  {
    eyebrow: { ko: '02 · 로컬 퍼스트 안전성', en: '02 · Local-First Safety' },
    title: { ko: '데이터는 내 PC에, 위험 실행은 승인 아래', en: 'Data stays local; risky actions ask first' },
    body: {
      ko: '세션·장기 기억·SQLite DB는 BRAIN_HOME에 저장됩니다. 문맥 인식 셸 정책, 아웃바운드 이그레스 가드, SHA-256 무결성 락파일(/doctor --verify-integrity), 스코프 제한 Agent Identity(/identity), 우회 불가 하드라인 차단 목록이 실행 경계를 지킵니다.',
      en: 'Sessions, memory, and SQLite databases live in BRAIN_HOME. Context-aware shell policies, outbound egress guards, SHA-256 integrity lockfiles (/doctor --verify-integrity), scoped Agent Identities (/identity), and an unbypassable hardline blocklist guard every execution boundary.',
    },
  },
  {
    eyebrow: { ko: '03 · Two-Zone & 순수 DAG', en: '03 · Two-Zone & Pure DAG' },
    title: { ko: '생체 모사 경계와 6대 불변 원칙', en: 'Biomimetic boundaries locked in CI' },
    body: {
      ko: '421개 순수 TS 파일(JS shim 0개, 순환 0건, 1,000줄 초과 0개)의 6계층 순수 DAG와 Invariant #6, 통각 피로 계측, 호스트 자원 감지를 테스트와 30시나리오 Golden Eval로 검사합니다.',
      en: 'A 6-layer pure DAG across 421 TypeScript files (0 JS shims, 0 cycles, 0 files >= 1,000 lines), backed by Invariant #6, fatigue monitoring, host telemetry, and a 30-scenario Golden Eval.',
    },
  },
];

export const FAQ_ITEMS: Array<{
  id: string;
  title: Record<Locale, string>;
  content: Record<Locale, string>;
}> = [
  {
    id: 'faq-free',
    title: {
      ko: 'API 키 없이도 Brain을 사용할 수 있나요?',
      en: 'Can I run Brain without any cloud API keys?',
    },
    content: {
      ko: '네. Ollama를 설치한 뒤 초기 마법사(brain init)에서 Ollama 로컬 파이프라인을 선택하면 클라우드 키 없이 실행됩니다. 음성 인식 역시 sherpa-onnx 기반 로컬 STT를 연결하면 API 비용이 발생하지 않습니다.',
      en: 'Yes. Install Ollama and pick the local Ollama pipeline in `brain init` to run without cloud keys. Pairing it with local sherpa-onnx STT keeps voice transcription offline too.',
    },
  },
  {
    id: 'faq-windows',
    title: {
      ko: 'Windows PowerShell에서 brain 명령이 차단되면 어떻게 하나요?',
      en: 'What if Windows PowerShell blocks the `brain` script?',
    },
    content: {
      ko: '실행 정책이 AllSigned 또는 Restricted인 환경에서는 PowerShell 래퍼(brain.ps1) 대신 brain.cmd doctor, brain.cmd init처럼 brain.cmd를 직접 실행하면 됩니다.',
      en: 'On systems with AllSigned or Restricted execution policies, invoke `brain.cmd` (for example `brain.cmd doctor` or `brain.cmd init`) instead of the `brain.ps1` shim.',
    },
  },
  {
    id: 'faq-privacy',
    title: {
      ko: '내 파일과 대화 기록은 어디에 저장되나요?',
      en: 'Where are my files and conversation history stored?',
    },
    content: {
      ko: '기본 경로는 ~/.brain(환경변수 BRAIN_HOME으로 E:\\.brain 등 다른 드라이브 지정 가능)입니다. 클라우드 모델·원격 MCP·메신저 봇은 직접 설정해 호출할 때만 외부로 데이터를 전송합니다.',
      en: 'Everything lives inside `~/.brain` (or any custom drive via `BRAIN_HOME`). Cloud models, remote MCP servers, and messaging bots only send data externally when configured and used.',
    },
  },
  {
    id: 'faq-python',
    title: {
      ko: 'Python이나 추가 패키지가 꼭 설치되어 있어야 하나요?',
      en: 'Do I need Python or extra packages installed?',
    },
    content: {
      ko: '아니요. 핵심 실행에는 Node.js 22.12+만 필요합니다. Python 3.9+, Pillow, edge-tts, uv는 용연 VRM 생성·Neural TTS·GNM 웹캠 플러그인 등 선택 기능용이며, brain doctor와 brain update apply가 config/runtime-deps.json 기준으로 상태를 자동 점검하고 한 줄 설치 명령을 안내합니다.',
      en: 'No. Core execution requires only Node.js 22.12+. Python 3.9+, Pillow, edge-tts, and uv are optional for Yongyeon VRM forge, Neural TTS, and the GNM webcam plugin. Run brain doctor or brain update apply to check them against config/runtime-deps.json.',
    },
  },
  {
    id: 'faq-methodology',
    title: {
      ko: '인지 방법론 커널 v1은 고정 키워드 매칭과 어떻게 다른가요?',
      en: 'How does Cognitive Methodology Kernel v1 avoid rigid keyword matching?',
    },
    content: {
      ko: '고정 분기 대신 semantic_dictionary.db의 동적 Key-Value 시드/학습 신호를 사용합니다. memory.learnSignalAsync로 상황에 맞는 키워드·아키타입을 데이터로 추가·수정할 수 있으며 CompletionGate가 완료 조건과 생체 반사 폐루프를 검증합니다.',
      en: 'Instead of hardcoded branches, it stores dynamic Key-Value archetype signals in semantic_dictionary.db. Add or refine signals at runtime via memory.learnSignalAsync while CompletionGate enforces completion criteria and bio-reflex loops.',
    },
  },
  {
    id: 'faq-yongyeon-v2',
    title: {
      ko: '용연 v0.2.0의 Play와 Work 도메인은 어떻게 분리되나요?',
      en: 'How are Play and Work domains separated in Yongyeon v0.2.0?',
    },
    content: {
      ko: 'Play(3D 신사·모드·게임·성장 DB·포토 갤러리)와 Work(2D 오피스·통합 WorkItem 보드·회의실·능력 매트릭스·감사 필터·집중 리포트)는 서로 직접 import하지 않으며 자동 가드 테스트로 잠겨 있습니다. 사용자 경험은 끌 수 있는 단방향 Work → Play 투영 브리지(기본 ON)로만 연결됩니다.',
      en: 'Play (3D shrine, mods, games, progression DB, photo gallery) and Work (2D office, unified WorkItem board, rooms, capability matrix, audit filters, focus report) have zero cross-imports enforced by automated tests. Experience bridges through a toggleable one-way Work → Play projector (ON by default).',
    },
  },
  {
    id: 'faq-action-deck',
    title: {
      ko: 'Action Deck은 일반 채팅 명령이나 셸 매크로와 무엇이 다른가요?',
      en: 'How is Action Deck different from chat prompts or raw shell macros?',
    },
    content: {
      ko: 'Action Deck의 Direct 경로는 LLM을 전혀 호출하지 않아(0 토큰·즉시 실행) 반복 작업에 빠르고 결정론적입니다. 임의 셸이나 위험 URL은 차단되며, 리비전 펜싱·멱등성 키·승인 대기·Uncertain 정합화·SHA-256 원격 티켓으로 안전하게 제어됩니다. 여러 액션을 묶는 멀티스텝 시퀀스와 Cron 스케줄러 트리거도 지원합니다.',
      en: 'Action Deck direct actions run with zero LLM calls (zero tokens, instant deterministic execution) while blocking arbitrary shell commands and unsafe URLs. Every run is guarded by revision fencing, idempotency keys, HITL approval gates, uncertain-outcome reconciliation, and SHA-256 remote tickets, with support for multi-step sequences and Cron triggers.',
    },
  },
  {
    id: 'faq-dolls',
    title: {
      ko: 'Dolls 다중 역할 Bot은 기존 단일 봇이나 다중 인격과 어떻게 다른가요?',
      en: 'How do Dolls multi-role Bots differ from a single bot or multiple personas?',
    },
    content: {
      ko: 'Dolls는 하네스에 장착된 단 하나의 자아(Mounted Doll)를 유지하면서, 개인·커뮤니티·팀 등 대상에 맞춰 역할별 세션 키·기억 범위·도구 교집합 권한·일일 예산·연결 장애를 완전히 격리합니다. R3–R6 다중 봇 기능은 기본 OFF 환경 변수로 보호되어 기존 환경에 영향 없이 단계적으로 켤 수 있습니다.',
      en: 'Dolls keeps one mounted self while strictly isolating session keys, memory scopes, intersected tool policies, daily budgets, and connection failures per role (owner, community, team). R3–R6 multi-bot features stay behind default-OFF flags so you can enable them incrementally.',
    },
  },
  {
    id: 'faq-companion',
    title: {
      ko: 'Companion Mode를 켜면 기존 코딩·도구 기능이나 시스템 프롬프트에 영향이 있나요?',
      en: 'Does Companion Mode affect core coding tools or system prompt caching?',
    },
    content: {
      ko: '기본값은 OFF(enabled: false)로 영향이 0입니다. 켜더라도 기억 단서(<companion_cue>)는 동적 <user_request>에만 주입되어 <system> 프롬프트 캐시는 바이트 단위로 유지됩니다. 세션/턴 단위 incognito를 켜면 메모리·에피소드·교훈·일대기 저장이 모두 생략되며, 자율 실행 예산(0=무제한)과 방해 금지 시간(기본 false)은 /doll autonomy 및 Cockpit에서 바로 조정합니다.',
      en: 'It defaults to OFF (enabled: false) with zero impact. When enabled, <companion_cue> is injected strictly into <user_request> so <system> prompt caching stays byte-immutable. Session/turn incognito skips all memory, episode, lesson, and chronicle writes, while autonomy budgets (0=unlimited) and quietHoursEnabled (default false) are adjustable via /doll autonomy or Cockpit.',
    },
  },
  {
    id: 'faq-asharyu',
    title: {
      ko: '이 웹사이트와 컴패니언 앱은 어떤 디자인 시스템을 쓰나요?',
      en: 'Which design system powers the website and companion apps?',
    },
    content: {
      ko: '공식 웹사이트는 asharyu-design-react와 asharyu-design-token으로 만들었고, 빌드 없이 도는 웹 콕핏과 용연 /mobile 커맨더는 같은 컴포넌트 패밀리와 음양오행 토큰을 담은 asharyu-design-web@1.1.0, asharyu-design-token@2.1.3을 씁니다. 상단 버튼으로 라이트/다크 모드를 바꿀 수 있습니다.',
      en: 'The website uses asharyu-design-react and asharyu-design-token. The zero-build Web Cockpit and Yongyeon /mobile Commander share the same 29 component families and Yin-Yang/Wu Xing tokens through asharyu-design-web@1.1.0 and asharyu-design-token@2.1.3.',
    },
  },
  {
    id: 'faq-local-small',
    title: {
      ko: '4B 이하 로컬 Ollama 모델로도 에이전트 루프를 돌릴 수 있나요?',
      en: 'Can small local Ollama models (<= 4B) run the agent loop?',
    },
    content: {
      ko: '네. 동기화 시 num_ctx와 파라미터 크기를 읽어 compact 예산과 120초 타임아웃을 자동 적용하고, thinking 모델에는 reasoning_effort: "none"을 전달해 본문이 비는 문제를 막습니다. 복잡한 코딩은 클라우드 모델을 쓰거나 fast/decision 보조 슬롯으로 로컬 모델을 묶는 구성을 권장합니다.',
      en: 'Yes. Sync inspects num_ctx and parameter size to set compact budgets and a 120s timeout, and sends reasoning_effort: "none" to prevent empty thinking-only replies. For heavy coding, pair a cloud main model with local models on the fast/decision slots.',
    },
  },
];
