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

export const SITE_VERSION = 'v2.1.1';
export const GITHUB_URL = 'https://github.com/yoonjonglyu/brain';
export const NPM_URL = 'https://www.npmjs.com/package/ryuis-brain';
export const RELEASES_URL = 'https://github.com/yoonjonglyu/brain/releases/tag/v2.1.1';

export const RUNTIME_NODES: RuntimeNode[] = [
  {
    id: 'terminal',
    side: 'left',
    label: { ko: '터미널 REPL', en: 'Terminal REPL' },
    meta: 'CLI · /receipt · /identity',
    command: 'brain',
    summary: {
      ko: '프로젝트 폴더 어디서나 파일·Git·셸 도구를 실행하고 /receipt 영수증, /identity 권한 위임, /doctor --verify-integrity 무결성 검증을 다루는 기본 작업 공간입니다.',
      en: 'Interactive command-line workspace for files, Git diffs, shell tools, verifiable /receipt logs, scoped /identity delegation, and /doctor --verify-integrity checks.',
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
    label: { ko: '웹 콕핏', en: 'Web Cockpit' },
    meta: '127.0.0.1:3199 · SSE',
    command: 'brain serve 3199',
    summary: {
      ko: 'Mission Control(호스트 CPU·RAM·Disk·GPU·프로세스 모니터링, 실시간 토큰 미터, /v1/dashboard/receipts 실행 영수증), RSI 콘솔, Dolls 상태, Memory Hub, Profile Studio, 원격 데스크톱 스트립을 한 화면에서 다루는 대시보드입니다.',
      en: 'Browser dashboard for Mission Control (live CPU/RAM/Disk/GPU/process telemetry, Live Token Meter, /v1/dashboard/receipts), RSI console, Dolls state, Memory Hub, Profile Studio, and remote desktop control.',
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
    meta: 'Telegram · Slack · Discord',
    command: 'brain gateway setup',
    summary: {
      ko: 'PC가 켜져 있는 동안 메신저로 작업을 지시하고 승인 버튼(Once/Session/Reject)과 브리핑을 받습니다.',
      en: 'Always-on messenger daemon delivering tasks, inline approval buttons, and scheduled briefings.',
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
    label: { ko: '통합 음성 STT · TTS', en: 'Unified Voice STT · TTS' },
    meta: 'sherpa-onnx · Unified TTS',
    command: 'BRAIN_STT_CMD=... / BRAIN_TTS_PROVIDER=...',
    summary: {
      ko: 'SenseVoiceSmall int8 + Silero VAD 로컬 STT와 채널 공통 TTS(브라우저/OS/Edge Neural/Custom/Gemini/OpenAI)로 CLI·콕핏·메신저·용연을 묶습니다.',
      en: 'Unifies offline SenseVoiceSmall int8 + Silero VAD STT with shared TTS backends (browser/OS/Edge Neural/Custom/Gemini/OpenAI) across CLI, Cockpit, messengers, and Yongyeon.',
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
    label: { ko: '용연 3D 신사 · 협업 허브', en: 'Yongyeon 3D · Collab Hub' },
    meta: '127.0.0.1:3299 · 14-tool MCP · Mods',
    command: 'brain yongyeon',
    summary: {
      ko: 'Aria VRM, 8종 AI 아키타입 VRM 프리셋, 실시간 협업 허브(회의실·작업 DAG·산출물 BlackBoard), 14도구 MCP, 선언형 다구역 모드를 갖춘 로컬 메타버스입니다.',
      en: 'Local 3D ink-wash shrine & 2D office metaverse with Aria VRM, 8 AI-archetype VRM presets, real-time Collab Hub (Rooms, Task DAG, Artifact BlackBoard), 14-tool MCP, and declarative multi-zone mods.',
    },
    boundary: {
      ko: '핵심 하네스 상태와 분리된 로컬 SQLite 메타버스 저장소와 읽기 전용 dolls.db 미러를 사용합니다.',
      en: 'Uses its own local SQLite metaverse store and read-only dolls.db mirror isolated from the core harness.',
    },
    docSlug: 'yongyeon',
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
      en: 'Combine 14 built-in providers — Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, Perplexity, and zero-key local Ollama — inside one 3-stage pipeline and fallback mesh.',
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
      ko: '370개 순수 TS 파일(JS shim 0개·순환 0건·1,000줄 초과 0개·14개 700줄+)의 6계층 순수 DAG, Invariant #6, 통각 피로 계측, 실시간 CPU·Disk 고유수용감각 반사를 코어 109 + 앱 27(API 9 · 게이트웨이 7 · 콕핏 2 · 라이브 9) 헤르메틱 슈트와 30시나리오 --baseline Golden Eval로 잠급니다.',
      en: 'A 6-layer pure DAG across 370 pure TS files (0 JS shims, 0 cycles, 0 files >= 1,000 lines, 14 >= 700) with Invariant #6, Nociception fatigue sensing, and CPU/Disk Proprioception reflexes locked by 109 core + 27 app (9 API, 7 gateway, 2 cockpit, 9 live-control) hermetic suites and a 30-scenario --baseline Golden Eval.',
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
      en: 'No. Core execution requires only Node.js 22.12+. Python 3.9+, Pillow, edge-tts, and uv are optional for Yongyeon VRM forge, Neural TTS, and the GNM webcam plugin — brain doctor and brain update apply verify them automatically against config/runtime-deps.json.',
    },
  },
  {
    id: 'faq-asharyu',
    title: {
      ko: '이 웹사이트는 어떤 디자인 시스템으로 만들어졌나요?',
      en: 'Which design system powers this website?',
    },
    content: {
      ko: '한국 수묵·담채 미학과 음양오행 토큰을 담은 asharyu-design-react@1.0.0 및 asharyu-design-token@2.1.2 패키지로 제작되었습니다. 상단 테마 버튼으로 양(라이트)/음(다크) 모드를 전환할 수 있습니다.',
      en: 'Built with `asharyu-design-react@1.0.0` and `asharyu-design-token@2.1.2`, applying Yin-Yang light/dark themes and Wu Xing semantic tokens. Toggle themes from the header anytime.',
    },
  },
];
