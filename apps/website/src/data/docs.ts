import type { Locale } from './content';

export interface DocSection {
  heading: Record<Locale, string>;
  body?: Record<Locale, string>;
  bullets?: Record<Locale, string[]>;
  code?: {
    label: string;
    content: string;
  };
  callout?: {
    variant: 'wood' | 'water' | 'fire' | 'earth';
    title: Record<Locale, string>;
    text: Record<Locale, string>;
  };
  table?: {
    headers: Record<Locale, string[]>;
    rows: Record<Locale, string[][]>;
  };
}

export interface DocPage {
  slug: string;
  group: 'start' | 'interfaces' | 'ecosystem';
  eyebrow: Record<Locale, string>;
  title: Record<Locale, string>;
  lead: Record<Locale, string>;
  sections: DocSection[];
}

export const DOC_GROUPS: Record<'start' | 'interfaces' | 'ecosystem', Record<Locale, string>> = {
  start: { ko: '시작하기', en: 'Getting Started' },
  interfaces: { ko: '인터페이스 & 음성', en: 'Interfaces & Voice' },
  ecosystem: { ko: '확장 & 아키텍처', en: 'Ecosystem & Architecture' },
};

export const DOC_PAGES: DocPage[] = [
  {
    slug: 'quickstart',
    group: 'start',
    eyebrow: { ko: '시작하기 · 설치', en: 'Getting Started · Install' },
    title: { ko: '빠른 시작', en: 'Quick Start' },
    lead: {
      ko: 'Node.js 22.12+ 환경에서 전역 설치부터 필수·선택 런타임 진단(doctor)까지 2분 안에 완료합니다.',
      en: 'Go from a clean machine with Node.js 22.12+ to a verified Brain installation (core & optional runtimes) in two minutes.',
    },
    sections: [
      {
        heading: { ko: '1. 전역 설치', en: '1. Install globally' },
        code: {
          label: 'npm (macOS / Linux / Windows)',
          content: `npm install -g ryuis-brain@2.2.1\nbrain init\nbrain doctor\nbrain`,
        },
        callout: {
          variant: 'water',
          title: { ko: 'Windows PowerShell 안내', en: 'Windows PowerShell note' },
          text: {
            ko: 'AllSigned/Restricted 정책으로 brain.ps1이 차단되면 brain.cmd init, brain.cmd doctor처럼 .cmd 명령을 사용하세요.',
            en: 'If PowerShell blocks brain.ps1 under AllSigned/Restricted policy, invoke brain.cmd directly.',
          },
        },
      },
      {
        heading: { ko: '2. 저장 드라이브 지정 설치 스크립트', en: '2. Unified installer with custom home path' },
        body: {
          ko: '데이터가 커질 것을 대비해 E:\\.brain이나 /data/.brain처럼 홈 디렉터리를 분리할 수 있습니다.',
          en: 'Isolate SQLite state, memories, and logs onto a dedicated drive or volume during installation.',
        },
        code: {
          label: 'Windows PowerShell / POSIX Shell',
          content: `# Windows\n.\\install.ps1 -BrainHome "E:\\.brain"\n\n# macOS / Linux / WSL\n./install.sh --brain-home /data/.brain`,
        },
      },
      {
        heading: { ko: '3. 필수 & 선택 런타임 (runtime-deps.json)', en: '3. Core & optional runtimes (runtime-deps.json)' },
        body: {
          ko: '모든 최소 버전 기준은 harness/brain/config/runtime-deps.json 단일 파일에서 관리되며 brain doctor와 brain update apply가 자동으로 점검합니다.',
          en: 'All minimum runtime versions are managed in one manifest (harness/brain/config/runtime-deps.json) and verified automatically by brain doctor and brain update apply.',
        },
        table: {
          headers: { ko: ['구분', '런타임 / 패키지', '사용처'], en: ['Tier', 'Runtime / Package', 'Used By'] },
          rows: {
            ko: [
              ['필수 (Core)', 'Node.js >= 22.12.0 · Git >= 2.30.0 (Git 모드)', 'Brain CLI, 게이트웨이, 웹 콕핏, 용연 서버, 자가 업데이트'],
              ['선택 (Optional)', 'Python 3.9+ (3.12+ 권장)', 'Python 샌드박스·문법 검증, 용연 VRM/TTS, GNM 사이드카'],
              ['선택 (Optional)', 'pillow >= 10.0 · edge-tts >= 6.1 · uv >= 0.4', '용연 CC0 VRM 생성, Neural 한/영 TTS, GNM 웹캠 플러그인'],
            ],
            en: [
              ['Core', 'Node.js >= 22.12.0 · Git >= 2.30.0 (Git mode)', 'Brain CLI, Gateway, Web Cockpit, Yongyeon server, self-update'],
              ['Optional', 'Python 3.9+ (3.12+ recommended)', 'Python sandbox/syntax check, Yongyeon VRM/TTS, GNM sidecar'],
              ['Optional', 'pillow >= 10.0 · edge-tts >= 6.1 · uv >= 0.4', 'Yongyeon CC0 VRM forge, Neural KO/EN TTS, GNM webcam plugin'],
            ],
          },
        },
      },
      {
        heading: { ko: '4. 기본 일상 명령', en: '4. Everyday commands' },
        table: {
          headers: { ko: ['명령', '설명'], en: ['Command', 'Purpose'] },
          rows: {
            ko: [
              ['brain', '대화형 터미널 REPL 시작'],
              ['brain -C /path/to/repo', '특정 프로젝트 루트에서 실행'],
              ['brain serve 3199', '웹 콕핏 실행 (http://127.0.0.1:3199) · apps/api --endpoints=all'],
              ['brain live', 'Gemini Live 실시간 음성·화면 컨트롤 (http://127.0.0.1:3200)'],
              ['brain yongyeon', '용연 v0.2.0 4-Shell 성소 & 오피스 (http://127.0.0.1:3299)'],
              ['brain deck setup | add | run', 'Action Deck 초기 설정 위자드 · 0-LLM 앱/URL 간편 등록 · 즉시 실행'],
              ['/memory ingest|chronicle', '통합 기억 수집 · 연대기 · 동적 KV 신호 조회'],
              ['brain doctor / brain update apply', '필수·선택 런타임 진단 및 안전한 자가 업데이트'],
              ['/receipt · /identity · /doctor --verify-integrity', '실행 영수증·토큰 미터, 스코프 제한 Agent Identity, SHA-256 무결성 검증'],
              ['brain backup create', '.env를 제외한 단일 .tar.gz 백업 생성'],
            ],
            en: [
              ['brain', 'Start interactive terminal REPL'],
              ['brain -C /path/to/repo', 'Run anchored to a specific project root'],
              ['brain serve 3199', 'Open Web Cockpit (http://127.0.0.1:3199) · apps/api --endpoints=all'],
              ['brain live', 'Launch Gemini Live audio/screen control (http://127.0.0.1:3200)'],
              ['brain yongyeon', 'Launch Yongyeon v0.2.0 4-Shell Sanctuary & Office (http://127.0.0.1:3299)'],
              ['brain deck setup | add | run', 'Action Deck setup wizard, zero-LLM app/URL shortcuts & instant execution'],
              ['/memory ingest|chronicle', 'Unified memory ingest, chronicle & dynamic KV signals'],
              ['brain doctor / brain update apply', 'Verify core/optional runtimes and apply safe self-updates'],
              ['/receipt · /identity · /doctor --verify-integrity', 'Execution receipts & Token Meter, scoped Agent Identity, and SHA-256 integrity checks'],
              ['brain backup create', 'Create single .tar.gz backup (.env excluded)'],
            ],
          },
        },
      },
    ],
  },
  {
    slug: 'wizard',
    group: 'start',
    eyebrow: { ko: '시작하기 · 마법사', en: 'Getting Started · Wizard' },
    title: { ko: '초기 설정 마법사', en: 'Onboarding Wizard' },
    lead: {
      ko: 'brain init(또는 brain setup)은 한·영 이중 언어 프롬프트로 모델 키, 승인 모드, 메신저 연결 검증, 로컬 STT 감지를 한 번에 안내합니다.',
      en: 'brain init (or brain setup) walks through language, multi-provider keys, approval modes, live gateway verification, and local STT detection.',
    },
    sections: [
      {
        heading: { ko: '5단계 설정 흐름', en: 'Five-step flow' },
        bullets: {
          ko: [
            '언어 선택: 한국어(ko) 또는 English(en)를 선택해 system.locale에 영구 저장합니다.',
            'AI 프로바이더 복수 등록: Gemini · OpenRouter · OpenAI · Anthropic · NVIDIA NIM · Groq · DeepSeek 등 14개 내장 프로바이더 키를 넣어 폴백 메시를 구성하거나 Ollama 로컬을 고릅니다.',
            '모델 파이프라인 & 승인 모드: 3단계 협업 파이프라인과 manual / auto / turbo HITL 정책을 즉시 설정합니다.',
            '24/7 게이트웨이 연결 검증: Telegram · Slack · Discord 토큰을 저장하자마자 실시간 연결 테스트를 실행할 수 있습니다.',
            '로컬 STT · 저장 경로 · 웹 포트: <BRAIN_HOME>/tools/stt/stt_cli.py를 자동 감지해 연결 제안하고 포트(기본 3199)를 저장합니다.',
          ],
          en: [
            'Language: Select Korean (ko) or English (en), persisted in system.locale.',
            'Multi-provider keys: Add primary and fallback keys across 14 built-in providers (Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek, and more) — or pick local Ollama.',
            'Pipeline & approval mode: Match a 3-stage pipeline and choose manual, auto, or turbo HITL policy.',
            'Live gateway check: Immediately verify Telegram, Slack, or Discord tokens after saving.',
            'Local STT, paths & port: Auto-detects <BRAIN_HOME>/tools/stt/stt_cli.py and configures BRAIN_DATA_DIR, BRAIN_WORKSPACE, and PORT.',
          ],
        },
      },
      {
        heading: { ko: '언제든 재실행하기', en: 'Re-running safely' },
        code: {
          label: 'CLI',
          content: `brain init            # Full 5-step onboarding wizard\nbrain gateway setup   # Messenger bots only\nbrain doctor          # Check config, SQLite, tools, and gateway`,
        },
      },
    ],
  },
  {
    slug: 'cockpit',
    group: 'interfaces',
    eyebrow: { ko: '인터페이스 · 웹', en: 'Interfaces · Web' },
    title: { ko: '웹 콕핏 (Web Cockpit)', en: 'Web Cockpit' },
    lead: {
      ko: '모듈형 웹 콕핏에서 실시간 SSE 텔레메트리, 호스트 자원 모니터링(CPU·RAM·Disk·GPU·상위 프로세스), 원격 데스크톱, RSI 콘솔, Dolls 상태, 메모리 허브, 프로필 스튜디오를 관리합니다.',
      en: 'Monitor live SSE telemetry, modular host resources (CPU/RAM/Disk/GPU/top processes), remote desktop, RSI patches, Doll state, memories, and profiles from a browser dashboard.',
    },
    sections: [
      {
        heading: { ko: '실행 및 인증', en: 'Launch & authentication' },
        code: {
          label: 'Start Web Cockpit',
          content: `brain serve 3199\n# Open http://127.0.0.1:3199 and authenticate with the printed Bearer token`,
        },
        callout: {
          variant: 'earth',
          title: { ko: '빌드 무결성 보장', en: 'Classic-script build safety' },
          text: {
            ko: 'apps/cockpit/public/의 브라우저 스크립트(Pure JSON 3개 네임스페이스 657키 i18n locales/, brain_locale 통일, resource-monitor.js 등 38개 에셋)는 코어 TS 컴파일과 분리되어 dist/bundled-apps/cockpit에 스테이징되며 독립 :3198 프록시로도 실행할 수 있습니다.',
            en: 'Browser scripts in apps/cockpit/public/ (38 assets including 657-key pure-JSON i18n locales/ synced on brain_locale and resource-monitor.js) are decoupled from core TS compilation, staged to dist/bundled-apps/cockpit, and runnable standalone via the :3198 proxy.',
          },
        },
      },
      {
        heading: { ko: '주요 화면', en: 'Primary views' },
        bullets: {
          ko: [
            'Mission Control & 호스트 자원 카드: 실시간 실행 현황, 모델 서킷 브레이커, SVG 스파크라인 기반 CPU·RAM·Disk·GPU·상위 5개 프로세스 모니터링(/v1/dashboard/resources), 실시간 토큰 미터, 실행 영수증 API(/v1/dashboard/receipts)를 제공합니다.',
            '원격 데스크톱 & 컴팩트 스트립: 모바일 친화 화면 제어와 실시간 자원 요약(/v1/desktop/resources, /desktop resources, /desktop help)을 지원합니다.',
            'RSI Console: 실패 클러스터 진단과 제안 패치 목록을 검토합니다.',
            'Dolls Identity: Aria의 기분·에너지·기억·신념을 조회합니다.',
            'Memory Hub & Profile Studio: 장기 기억 검색과 직무/페르소나 프로필 편집을 지원합니다.',
          ],
          en: [
            'Mission Control & Host Resources: Live runtime overview, circuit breaker mesh, SVG sparkline CPU/RAM/Disk/GPU/top-5 process monitoring (/v1/dashboard/resources), Live Token Meter, and verifiable Execution Receipts (/v1/dashboard/receipts).',
            'Remote Desktop & Resource Strip: Mobile-first desktop control paired with compact host telemetry (/v1/desktop/resources, /desktop resources, /desktop help).',
            'RSI Console: Review failure-cluster diagnoses and patch proposals.',
            'Dolls Identity: Inspect Aria state, energy, beliefs, and journal.',
            'Memory Hub & Profile Studio: Manage long-term memories and persona profiles.',
          ],
        },
      },
    ],
  },
  {
    slug: 'gateway',
    group: 'interfaces',
    eyebrow: { ko: '인터페이스 · 데몬', en: 'Interfaces · Daemon' },
    title: { ko: '24/7 메신저 게이트웨이', en: '24/7 Messaging Gateway' },
    lead: {
      ko: 'Telegram · Slack(Socket Mode) · Discord를 상시 데몬으로 연결해 외출 중에도 작업을 지시하고 승인합니다.',
      en: 'Keep Telegram, Slack (Socket Mode), and Discord connected as a persistent background daemon.',
    },
    sections: [
      {
        heading: { ko: '설정 및 시작', en: 'Setup and start' },
        code: {
          label: 'Gateway commands',
          content: `brain gateway setup     # Configure tokens and verify connection\nbrain gateway start     # Run background daemon\nbrain gateway startup   # Register windowless Windows logon task\nbrain gateway restart   # Reload updated .env and build`,
        },
      },
      {
        heading: { ko: '보안 및 세션 격리', en: 'Security & isolation' },
        bullets: {
          ko: [
            '플랫폼별 허용 채팅/채널 목록으로 인가되지 않은 요청을 차단합니다.',
            '위험 도구 호출은 인라인 버튼(Once / Session / Reject)으로 확인합니다.',
            '채널별 음성 응답 정책(disabled | on-request | mirror-voice)으로 요청 시 또는 음성 입력 수신 시에만 아웃바운드 음성 답장을 보냅니다.',
            '스케줄 크론(/cron)의 기본 catchUpPolicy는 run_once로 절전 복귀 후 폭주를 막습니다.',
          ],
          en: [
            'Allowlists block unauthorized chats and channels per platform.',
            'Risky tool calls pause behind inline approval buttons (Once / Session / Reject).',
            'Per-channel outbound voice reply policies (disabled | on-request | mirror-voice) send voice replies only on explicit request or mirrored voice notes.',
            'Scheduled cron jobs default to catchUpPolicy: run_once to avoid wake-from-sleep bursts.',
          ],
        },
      },
    ],
  },
  {
    slug: 'action-deck',
    group: 'interfaces',
    eyebrow: { ko: '인터페이스 · Action Deck (Phase 1–6)', en: 'Interfaces · Action Deck (Phases 1–6)' },
    title: { ko: 'Action Deck 사용 가이드', en: 'Action Deck Guide' },
    lead: {
      ko: '반복되는 명확한 작업을 타입 안전 버튼으로 등록해 CLI·웹 콕핏·메신저(Telegram/Slack/Discord)·Cron 스케줄러·용연 Work에서 LLM 없이(0-LLM) 즉시 실행하는 소프트웨어 Stream Deck 시스템입니다.',
      en: 'A software Stream Deck for Brain: register repeatable operations as typed actions and run them with zero LLM calls across CLI, Web Cockpit, Telegram/Slack/Discord, Cron tasks, and Yongyeon Work.',
    },
    sections: [
      {
        heading: { ko: '1. 핵심 원칙 & 3가지 실행 종류', en: '1. Core principle & three execution kinds' },
        body: {
          ko: 'Direct 경로는 LLM을 전혀 호출하지 않아(0 토큰·즉시 응답) 상태 확인, 앱/URL 실행, 시스템 제어에 빠르고 결정론적입니다. 생성이나 추론이 필요할 때만 사용자가 명시적으로 model 또는 agent 핸들러를 선택합니다.',
          en: 'Direct actions never call an LLM (zero tokens, deterministic latency) for status checks, app/URL shortcuts, and host controls. Generative or multi-step reasoning runs only when you explicitly register a model or agent handler.',
        },
        table: {
          headers: { ko: ['실행 종류', '위험도 (Tier)', '내장 핸들러 및 안전 경계'], en: ['Execution Kind', 'Risk Tier', 'Built-in Handlers & Safety Boundary'] },
          rows: {
            ko: [
              ['direct (조회)', 'Tier 1', '0-LLM. system-status, gateway-status, voice-status, tasks-summary'],
              ['direct (제어)', 'Tier 3–4', '0-LLM. launch-app, open-url, voice-channel-policy, sqlite-checkpoint, session-kill-switch'],
              ['model (변환)', 'Tier 2–3', '명시적 옵트인(model.transform). maxTokens <= 4096, 기본 allowFallback: false'],
              ['agent (위임)', 'Tier 4', '명시적 옵트인(agent.task). 항상 승인 대기(awaiting_approval) 강제, maxIterations <= 10'],
            ],
            en: [
              ['direct (read)', 'Tier 1', '0-LLM. system-status, gateway-status, voice-status, tasks-summary'],
              ['direct (control)', 'Tier 3–4', '0-LLM. launch-app, open-url, voice-channel-policy, sqlite-checkpoint, session-kill-switch'],
              ['model (transform)', 'Tier 2–3', 'Explicit opt-in (model.transform). maxTokens <= 4096, allowFallback: false by default'],
              ['agent (task)', 'Tier 4', 'Explicit opt-in (agent.task). Always pauses in awaiting_approval, maxIterations <= 10'],
            ],
          },
        },
      },
      {
        heading: { ko: '2. 1분 시작: 초기 위자드 & 간편 등록 (JSON 불필요)', en: '2. One-minute start: setup wizard & quick shortcuts' },
        body: {
          ko: '처음 시작할 때는 로컬 PC에서 초기 설정 위자드를 실행하거나, JSON 없이 앱·웹사이트 단축 액션을 바로 추가할 수 있습니다.',
          en: 'Run the local setup wizard to enable Tier 1 read starters, or add zero-LLM app and website shortcuts without writing JSON.',
        },
        code: {
          label: 'CLI Quick Start',
          content: `# 1. 초기 설정 위자드 (읽기 전용 기본 액션 선택 + 메신저 바인딩)\nbrain deck setup\n\n# 2. 앱 / 웹사이트 간편 등록 (0-LLM)\nbrain deck add app chrome --label "Chrome"\nbrain deck add url docs.ryuislabs.com --label "RyuisLabs Docs"\n\n# 3. 목록 확인 및 즉시 실행\nbrain deck list\nbrain deck run app-chrome`,
        },
        callout: {
          variant: 'fire',
          title: { ko: 'Fail-Closed 보안 차단 목록', en: 'Fail-closed security blocklist' },
          text: {
            ko: '임의 셸 명령, 실행 인자(args), 인터프리터(cmd, powershell, pwsh, bash, mshta, .bat, .ps1 등), 위험 URL 스킴(file, javascript, 비-루프백 http)은 검색과 등록 단계 모두에서 자동 차단됩니다.',
            en: 'Arbitrary shell commands, execution args, script interpreters (cmd, powershell, pwsh, bash, mshta, .bat, .ps1), and unsafe URL schemes (file, javascript, non-loopback http) are blocked fail-closed.',
          },
        },
      },
      {
        heading: { ko: '3. 고급 등록 · 리비전 펜싱 · AI Draft Assist', en: '3. Advanced registration, revision fencing & Draft Assist' },
        body: {
          ko: '설치된 핸들러를 조회해 정밀하게 등록·수정·비활성화·폐기할 수 있습니다. 실행 의미(핸들러·입력·승인 모드)가 바뀌면 revision이 올라가고 draft 상태로 전환되며, 기존 원격 콜백 티켓이 자동 폐기됩니다.',
          en: 'Inspect installed handlers to register, update, disable, or permanently revoke actions. Changing execution semantics bumps revision, moves the action back to draft, and auto-revokes older remote callback tickets.',
        },
        code: {
          label: 'Advanced CLI & Read-Only Draft Assist',
          content: `# 설치된 핸들러 확인\nbrain deck handlers\n\n# 명시적 등록 및 멱등성 키 실행\nbrain deck register host-status builtin.read.system-status --label "Host status" --enable\nbrain deck run host-status --rev 1 --key host-check-001\n\n# 읽기 전용 AI Draft Assist (초안 및 diff 미리보기만 반환, DB 변경/실행 0)\nbrain deck assist "Check voice status" --kind direct\n\n# 수정 후 재활성화 / 일시 중지 / 영구 폐기\nbrain deck update app-chrome --label "Google Chrome" --input '{"target":"chrome"}' --enable\nbrain deck disable app-chrome\nbrain deck unregister app-chrome`,
        },
      },
      {
        heading: { ko: '4. 웹 콕핏: 프로필 필터 · 실시간 SSE · Draft Assist', en: '4. Web Cockpit: profiles, live SSE & Draft Assist' },
        bullets: {
          ko: [
            '상단 간편 추가 카드에서 추천 프리셋 또는 설치된 앱 찾기(GET /v1/deck/apps)로 원클릭 등록할 수 있으며, 고급 핸들러/JSON 폼은 접이식으로 분리되어 있습니다.',
            '프로필 드롭다운으로 작업별 타일 그리드(GET/PUT/DELETE /v1/deck/profiles/:id)를 전환하고 리비전 충돌·중복 좌표를 자동 검증합니다.',
            'GET /v1/deck/events SSE 스트림에 자동 연결되어 Live 배지와 함께 액션·실행·프로필·시퀀스 상태가 실시간 갱신됩니다.',
            'AI Draft Assist 미리보기에서 제안된 핸들러·입력·diff·경고를 검토한 뒤 "폼에 적용" 버튼으로만 입력란에 채울 수 있습니다.',
          ],
          en: [
            'Use the top Quick Add card and Installed App Finder (GET /v1/deck/apps) for one-click shortcuts, while the advanced handler/JSON form stays tucked in a collapsible section.',
            'Filter tiles by saved layout profile (GET/PUT/DELETE /v1/deck/profiles/:id) with optimistic revision checks and duplicate-cell guards.',
            'Automatic EventSource connection to GET /v1/deck/events displays a Live badge and streams action, invocation, profile, and sequence updates in real time.',
            'Preview read-only AI Draft Assist proposals, field diffs, and warnings before clicking Apply to Form.',
          ],
        },
      },
      {
        heading: { ko: '5. 메신저 원격 제어 (Telegram · Slack · Discord)', en: '5. Remote messenger panels (Telegram, Slack, Discord)' },
        body: {
          ko: '로컬 관리자가 특정 계정·채널·역할(viewer 또는 operator)을 바인딩하면, 메신저에서 /deck 버튼 패널을 열어 원격으로 안전하게 실행할 수 있습니다. 원격에서는 등록·바인딩·승인 같은 관리 명령을 노출하지 않습니다.',
          en: 'Once a local owner binds a messenger actor, channel, and role (viewer or operator), users open /deck for native inline buttons. Management commands (register, bind, approve) are never exposed remotely.',
        },
        code: {
          label: 'Messenger Binding & Remote Usage',
          content: `# 로컬 터미널에서 텔레그램 사용자 바인딩\nbrain deck bind telegram <actorId> --channel <chatId> --role operator\n\n# 바인딩 목록 조회 및 권한 회수\nbrain deck bindings\nbrain deck unbind <bindingId>\n\n# 메신저에서 사용 가능한 명령\n# /deck            → 인라인 버튼 패널 (Telegram / Slack / Discord)\n# /deck list       → 허용된 액션 목록\n# /deck history    → 본인 실행 이력\n# /deck status <id>→ 특정 실행 상태 조회`,
        },
        callout: {
          variant: 'water',
          title: { ko: 'SHA-256 불투명 콜백 티켓', en: 'SHA-256 opaque callback tickets' },
          text: {
            ko: '버튼에는 평문 명령 대신 deck:<token> 불투명 토큰이 들어가며 DB에는 SHA-256 해시만 저장됩니다. 호출 시 actor·transport·channel·thread·action·revision·messageRef가 모두 일치해야 통과합니다.',
            en: 'Buttons carry an opaque deck:<token> ticket whose SHA-256 hash is stored in SQLite. Every click verifies actor, transport, channel, thread, action, revision, and messageRef.',
          },
        },
      },
      {
        heading: { ko: '6. 멀티스텝 시퀀스 (Phase 6)', en: '6. Multi-step sequences (Phase 6)' },
        body: {
          ko: '여러 등록 액션을 순서대로 묶어 하나의 워크플로(DeckSequence)로 저장하고 실행할 수 있습니다. direct 스텝은 0-LLM을 유지하며, 승인 대기나 uncertain 상태가 발생하면 즉시 정지해 안전 경계를 우회하지 않습니다.',
          en: 'Chain multiple registered actions into a persisted DeckSequence workflow. Direct steps remain strictly zero-LLM, while approval gates and uncertain outcomes pause or halt execution immediately.',
        },
        code: {
          label: 'Sequence Save & Run (Local HTTP API)',
          content: `# 시퀀스 저장 (PUT /v1/deck/sequences/morning-ops)\ncurl -X PUT "$BRAIN_API_URL/v1/deck/sequences/morning-ops" \\\n  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \\\n  -d '{"label":"Morning Ops","steps":[{"actionId":"host-status"},{"actionId":"tasks-summary"}]}'\n\n# 시퀀스 실행 (POST /v1/deck/sequences/morning-ops/runs)\ncurl -X POST "$BRAIN_API_URL/v1/deck/sequences/morning-ops/runs" \\\n  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \\\n  -d '{"clientIdempotencyKey":"morning-2027-01-02"}'`,
        },
        bullets: {
          ko: [
            '기본 Fail-Fast: 스텝이 실패하면 즉시 중단하며, 선택적으로 continueOnError: true를 지정한 스텝만 다음 단계로 진행합니다.',
            'HITL 보호: awaiting_approval이 발생하면 continueOnError 여부와 무관하게 HTTP 202와 함께 paused_for_approval로 일시정지합니다.',
            'Uncertain 펜싱: 외부 부작용이 불확실한 스텝이 나오면 즉시 uncertain으로 종료하고 운영자 정합화를 기다립니다.',
          ],
          en: [
            'Fail-fast by default: any failed step halts the sequence unless that step explicitly sets continueOnError: true.',
            'Unbypassable HITL: awaiting_approval always pauses the sequence (HTTP 202, status: paused_for_approval), even if continueOnError is set.',
            'Uncertain fencing: any uncertain outcome stops immediately so side effects are reconciled before retrying.',
          ],
        },
      },
      {
        heading: { ko: '7. Cron/Task 스케줄러 브릿지 & 용연 Work 연동', en: '7. Cron/Task bridge & Yongyeon Work integration' },
        bullets: {
          ko: [
            'Cron/Task 트리거: 별도 스케줄러를 추가하지 않고 기존 자율 비서 태스크 메타데이터에 deckActionId 또는 deckSequenceId를 지정하면 task-executor가 LLM 러너 없이(apiCalls: 0, tokens: 0) 멱등성 키(task:<taskId>:<generation>)로 결정론적 실행합니다.',
            '용연(Yongyeon) Work 전용 연동: GET /api/work/deck, POST /api/work/deck/actions/:id/run, POST /api/work/deck/sequences/:id/run 경로와 work_deck SSE 스코프를 통해 Work 모드에서만 액션/시퀀스를 호출하며 Play/Doll 페르소나와 완전히 격리됩니다.',
          ],
          en: [
            'Cron/Task bridge: set deckActionId or deckSequenceId in scheduled task metadata and task-executor invokes Action Deck deterministically with zero LLM calls (apiCalls: 0, tokens: 0) and idempotency key task:<taskId>:<generation> — no second scheduler.',
            'Yongyeon Work-only surface: GET /api/work/deck, POST /api/work/deck/actions/:id/run, and POST /api/work/deck/sequences/:id/run broadcast strictly on WORK_ONLY_EVENTS (work_deck), keeping Play/Doll persona state completely isolated.',
          ],
        },
      },
      {
        heading: { ko: '8. 실행 제어 & 로컬 HTTP API 레퍼런스', en: '8. Execution control & local HTTP API reference' },
        body: {
          ko: '모든 Action Deck API는 local/all 프리셋의 Bearer 인증 뒤에 보호되며, 향후 Stream Deck 같은 외부 물리 하드웨어 어댑터가 그대로 연동할 수 있는 표준 계약을 제공합니다.',
          en: 'All Action Deck routes require Bearer auth on local/all API presets and form a clean contract for external hardware adapters (such as physical Stream Deck bridges) without bundling vendor SDKs in core.',
        },
        table: {
          headers: { ko: ['메서드 / 경로', '기능'], en: ['Method / Path', 'Purpose'] },
          rows: {
            ko: [
              ['GET /v1/deck/handlers · /v1/deck/apps', '설치된 핸들러 및 안전한 로컬 앱 목록 조회'],
              ['GET / POST /v1/deck/actions', '액션 목록 조회 및 신규 draft 등록'],
              ['GET / PATCH / DELETE /v1/deck/actions/:id', '액션 상세, 리비전 검증 수정, 활성화/비활성화/폐기'],
              ['POST /v1/deck/action-drafts/assist', '읽기 전용 AI 초안 및 diff 미리보기'],
              ['POST /v1/deck/actions/:id/invocations', '액션 실행 요청 (멱등성 키·리비전 검증)'],
              ['GET /v1/deck/invocations (/:id)', '실행 원장 및 상태 상세 조회'],
              ['POST /v1/deck/invocations/:id/{approve,reject,cancel,reconcile}', '로컬 승인·거절·실행 취소·Uncertain 정합화'],
              ['GET / POST /v1/deck/bindings · DELETE /:id', '원격 메신저 actor 바인딩 관리'],
              ['GET / PUT / DELETE /v1/deck/profiles/:id', '프로필·타일 그리드 레이아웃 CRUD'],
              ['GET / PUT / DELETE /v1/deck/sequences/:id · POST /:id/runs', '멀티스텝 시퀀스 CRUD 및 순차 실행'],
              ['GET /v1/deck/events', '실시간 SSE 스트림 (초기 snapshot + 라이브 이벤트)'],
            ],
            en: [
              ['GET /v1/deck/handlers · /v1/deck/apps', 'Discover installed handlers and safe local apps'],
              ['GET / POST /v1/deck/actions', 'List actions and register new drafts'],
              ['GET / PATCH / DELETE /v1/deck/actions/:id', 'Inspect, revision-checked update, toggle state, or revoke'],
              ['POST /v1/deck/action-drafts/assist', 'Read-only draft proposal and field diff preview'],
              ['POST /v1/deck/actions/:id/invocations', 'Invoke action with idempotency key & revision fence'],
              ['GET /v1/deck/invocations (/:id)', 'Query invocation ledger and receipt details'],
              ['POST /v1/deck/invocations/:id/{approve,reject,cancel,reconcile}', 'Local approve, reject, live cancel, and uncertain reconcile'],
              ['GET / POST /v1/deck/bindings · DELETE /:id', 'Manage remote messenger actor bindings'],
              ['GET / PUT / DELETE /v1/deck/profiles/:id', 'Profile and tile-grid layout CRUD'],
              ['GET / PUT / DELETE /v1/deck/sequences/:id · POST /:id/runs', 'Multi-step sequence CRUD and sequential execution'],
              ['GET /v1/deck/events', 'Real-time SSE stream (initial snapshot + live events)'],
            ],
          },
        },
      },
    ],
  },
  {
    slug: 'dolls',
    group: 'interfaces',
    eyebrow: { ko: '자율 자아 · R1–R7', en: 'Autonomous Self · R1–R7' },
    title: { ko: 'Dolls: 단일 자아 · 다중 역할 Bot', en: 'Dolls: Single Self, Many Bounded Roles' },
    lead: {
      ko: '하네스에 장착된 단 하나의 자아(Mounted Doll)가 목적·채널·대상(Audience)에 따라 여러 경계 잡힌 Bot 역할로 투영됩니다. 세션·기억·권한·예산·연결 장애는 역할별로 완전히 격리되며, R3–R6 다중 봇 런타임은 기본 OFF 플래그 뒤에 안전하게 격리되어 있습니다.',
      en: 'One mounted Doll projects into multiple bounded Bot roles across channels and audiences. Sessions, memory, tool policies, budgets, and connection failures stay strictly isolated per role, with R3–R6 multi-bot runtime features gated behind default-OFF opt-in flags.',
    },
    sections: [
      {
        heading: { ko: '1. 핵심 철학: 1 Doll, N Roles', en: '1. Core philosophy: 1 Doll, N Roles' },
        body: {
          ko: '플랫폼마다 별도 인격을 복제하면 자아와 학습이 파편화되고, 단일 봇에 모든 채널을 합치면 외부 사용자에게 소유자 개인 기억이 유출될 수 있습니다. Dolls는 하나의 Mounted Self를 유지하면서 역할별 투영(Projection)과 정책 교집합으로 두 문제를 동시에 해결합니다.',
          en: 'Cloning independent personas per platform fragments identity and learning, while sharing one unfiltered bot leaks private owner memory to public chats. Dolls preserves one Mounted Self and projects scoped roles with strict policy intersections.',
        },
        bullets: {
          ko: [
            'Aria Personal (Telegram #1 · owner): 소유자 전용 대화, 개인 기억 허용, 넓은 도구 권한',
            'Aria Community (Telegram #2 · public_community): 동일 플랫폼·동일 채팅방에서도 독립 세션 키 부여, 개인 기억 자동 차단, 읽기 전용 도구만 허용',
            'Aria Dev (Slack · team): 지정 워크스페이스·채널·멤버 allowlist 안에서만 코드 검토 및 업무 지원',
          ],
          en: [
            'Aria Personal (Telegram #1 · owner): private owner chat with owner memory access and broader tool policy',
            'Aria Community (Telegram #2 · public_community): distinct canonical session key even on the same chat ID, private memory stripped, read-only tools',
            'Aria Dev (Slack · team): scoped to verified workspace, channel, and actor allowlists for team workflows',
          ],
        },
      },
      {
        heading: { ko: '2. R1–R7 단계별 아키텍처와 안전 경계', en: '2. R1–R7 architecture and safety gates' },
        table: {
          headers: {
            ko: ['단계', '영역', '핵심 메커니즘'],
            en: ['Stage', 'Domain', 'Core mechanism'],
          },
          rows: {
            ko: [
              ['R1', '단일 자아·정책 안정화', 'doll_mount_state 단일 포인터 + 단조 증가 mountEpoch, 턴 시작 자아 핀 고정, 패치 보존 채널 설정, 정책 불변 롤백'],
              ['R2', '자율 실행 신뢰성', '하트비트 lease_generation 펜싱, durable proactive outbox(uncertain 재전송 금지), 소유자 이벤트 분류기'],
              ['R3', '역할 모델 Shadow (기본 OFF)', 'BotRole·ChannelBinding 메타데이터(평문 토큰 거부), 비소유자 개인 신념 제거, 도구 교집합 ACL, 길이 접두사 SHA-256 세션 키'],
              ['R4', '단일 연결 Opt-In (기본 OFF)', '(connectionId, installationId, providerEventId) 중복 차단, 실시간 /stop, 턴 중 상태 변경 시 pre-commit 차단, 1회성 dollcb: 콜백'],
              ['R5', '다중 역할·연결·예산 (기본 OFF)', 'connectionId 프로바이더 레지스트리, 중복 토큰/설치 차단, 연결별 429/장애 백오프 격리, 전역+역할별 이중 예산 및 미관측 비용 추적'],
              ['R6', '제한된 Proactivity·감사 (기본 OFF)', '역할별 owner opt-in, 전역+역할별 Quiet Hours·쿨다운·일일 상한, uncertain 잠금·수동 정산, 원문 없는 감사 로그, Bot 간 Handoff 가드'],
              ['R7', '검증된 경험·방법론 게이트', 'append-only typed evidence, 재시도·비신뢰 출처·상충 근거 승격 차단, Evidence/Action/Completion 게이트, 비파괴 교정·승인 취소'],
            ],
            en: [
              ['R1', 'Single self & policy integrity', 'Singleton doll_mount_state + monotonic mountEpoch, turn-start identity pinning, patch-preserving channels, policy-preserving rollback'],
              ['R2', 'Reliable autonomous execution', 'Fenced heartbeat lease_generation, durable proactive outbox (zero uncertain auto-retry), verified owner turn event classifier'],
              ['R3', 'Role model shadow (default OFF)', 'BotRole & ChannelBinding metadata (raw secret rejection), private belief stripping, tool intersection ACL, length-prefixed SHA-256 session keys'],
              ['R4', 'Single-connection opt-in (default OFF)', 'Exact (connectionId, installationId, providerEventId) dedup, live /stop abort, mid-turn pre-commit re-check, one-time dollcb: callbacks'],
              ['R5', 'Multi-role & dual budgets (default OFF)', 'connectionId provider registry, duplicate token/install guards, per-connection 429/failure isolation, global+role budget caps & unobserved cost tracking'],
              ['R6', 'Bounded proactivity & audit (default OFF)', 'Owner opt-in policy, global+role quiet hours & cooldowns, uncertain lock & manual reconciliation, trace-only audit log, Bot-to-Bot handoff guard'],
              ['R7', 'Verified experience & gates', 'Append-only typed evidence, replay/untrusted/conflict blocking, Evidence/Action/Completion gates, non-destructive correction & revocation'],
            ],
          },
        },
      },
      {
        heading: { ko: '3. 단계적 활성화 (Feature Flags)', en: '3. Progressive activation (Feature Flags)' },
        body: {
          ko: 'R1–R2 무결성과 R7 검증된 경험 계층은 기본 탑재되어 있으며, R3–R6 다중 봇 기능은 기본 OFF 환경 변수로 단계별 활성화합니다. 활성화 전까지는 기존 사용자 환경에 아무런 외부 효과를 일으키지 않습니다.',
          en: 'R1–R2 integrity and R7 verified experience are built in, while R3–R6 multi-bot features stay disabled by default until explicitly enabled step by step.',
        },
        code: {
          label: 'Feature Flags (.env)',
          content: `# 1) R3 Role model & read-only shadow evaluation
BRAIN_DOLL_BOT_ROLES_ENABLED=true

# 2) R4 Authenticated single-connection inbound & dollcb: callbacks
BRAIN_DOLL_BOT_INBOUND_ENABLED=true

# 3) R5 Multi-role connection registry & per-connection isolation
BRAIN_DOLL_BOT_MULTI_ENABLED=true

# 4) R6 Bounded proactive outbox (also requires per-role owner opt-in)
BRAIN_DOLL_BOT_PROACTIVE_ENABLED=true`,
        },
      },
      {
        heading: { ko: '4. 역할·바인딩·예산·Proactive 설정 흐름', en: '4. Configuring roles, bindings, budgets & proactivity' },
        body: {
          ko: '모든 역할은 draft 및 deny-all 상태로 시작합니다. credentialRef에는 실제 API 토큰 평문이 아닌 환경 변수/시크릿 참조 키만 넣어야 하며, 평문 토큰을 전달하면 즉시 거절됩니다.',
          en: 'Every role starts in draft and deny-all mode. credentialRef must hold a secret or environment reference name — raw provider tokens are rejected fail-closed.',
        },
        code: {
          label: 'Role & Budget API (curl)',
          content: `# 1. Create a public community role bound to mounted Doll 'aria'
curl -X POST "$BRAIN_API_URL/v1/dolls/roles" \\
  -H "Content-Type: application/json" \\
  -d '{"botId":"aria-community","dollId":"aria","profileRef":"community","publicAlias":"Aria Community","purpose":"Public FAQ helper","audienceKind":"public_community","allowedTools":["search_web"]}'

# 2. Preview scoped identity projection (zero external effects)
curl -X POST "$BRAIN_API_URL/v1/dolls/roles/aria-community/preview"

# 3. Activate role & set daily role budget cap
curl -X POST "$BRAIN_API_URL/v1/dolls/roles/aria-community/status" \\
  -H "Content-Type: application/json" -d '{"status":"active"}'

curl -X PUT "$BRAIN_API_URL/v1/dolls/roles/aria-community/budget" \\
  -H "Content-Type: application/json" \\
  -d '{"dailyMaxRuns":30,"dailyMaxTokens":50000,"dailyMaxCostUsd":0.5}'`,
        },
      },
      {
        heading: { ko: '5. 검증된 경험(R7)과 비파괴 교정·취소', en: '5. Verified experience (R7) & non-destructive correction' },
        body: {
          ko: '모델의 추측이나 외부 사용자 발언은 신뢰 근거로 집계되지 않으며, 동일 세션의 재시도나 상충하는 독립 근거가 있는 후보는 승격이 차단됩니다. 사용자가 승인한 뒤에도 교정이나 승인 취소를 실행하면 과거 근거 기록을 지우지 않고 상태를 전이해 감사 추적성을 유지합니다.',
          en: 'Model guesses and external audience messages never count as trusted evidence, and retries or conflicting independent evidence block promotion. Even after approval, user corrections and revocations transition status without deleting historical evidence records.',
        },
        code: {
          label: 'Verified Experience API (curl)',
          content: `# Record verified evidence
curl -X POST "$BRAIN_API_URL/v1/dolls/experience/evidence" \\
  -H "Content-Type: application/json" \\
  -d '{"dollId":"aria","category":"habit","statement":"Prefer concise bullet reports","sourceKind":"owner_interaction","sourceId":"msg-101","independenceKey":"session-101","scopeId":"doll:aria:owner:private"}'

# Approve, correct, or revoke a candidate
curl -X POST "$BRAIN_API_URL/v1/dolls/experience/candidates/<candidateId>/approve" \\
  -H "Content-Type: application/json" -d '{"approvedBy":"owner"}'`,
        },
      },
      {
        heading: { ko: '6. 로컬 REST API 요약 (/v1/dolls/*)', en: '6. Local REST API summary (/v1/dolls/*)' },
        table: {
          headers: {
            ko: ['엔드포인트', '기능'],
            en: ['Endpoint', 'Purpose'],
          },
          rows: {
            ko: [
              ['GET /v1/dolls/status · POST /v1/dolls/toggle', '단일 마운트 상태·mountEpoch 조회 및 마운트/언마운트'],
              ['GET / POST /v1/dolls/roles · PATCH /:id · POST /:id/{preview,status}', 'BotRole CRUD, 읽기 전용 투영 미리보기, 상태 전환'],
              ['POST /v1/dolls/roles/shadow-evaluate', '외부 효과 없는 Shadow 라우팅·세션 키·권한 비교'],
              ['GET / POST /v1/dolls/bindings', 'ChannelBinding 조회 및 등록 (중복 credentialRef 차단)'],
              ['GET /v1/dolls/connections/health', '연결별 health·429 백오프·서킷 상태 조회 (녹색 오판 금지)'],
              ['GET /v1/dolls/budgets · PUT /v1/dolls/roles/:id/budget', '전역+역할별 예산 현황·미관측 비용 조회 및 역할 한도 설정'],
              ['PUT /v1/dolls/roles/:id/proactive-policy · GET /v1/dolls/proactive/{outbox,audit}', 'Proactive opt-in 정책, outbox·감사 로그 조회 및 수동 정산(reconcile)'],
              ['GET /v1/dolls/experience/candidates · POST /evidence · POST /candidates/:id/{approve,correct,revoke}', 'R7 검증된 경험 근거 기록, 승인 진화, 비파괴 교정·승인 취소'],
            ],
            en: [
              ['GET /v1/dolls/status · POST /v1/dolls/toggle', 'Inspect singleton mount state & mountEpoch, mount or unmount'],
              ['GET / POST /v1/dolls/roles · PATCH /:id · POST /:id/{preview,status}', 'BotRole CRUD, read-only projection preview, and lifecycle status'],
              ['POST /v1/dolls/roles/shadow-evaluate', 'Read-only shadow routing, canonical session key & policy comparison'],
              ['GET / POST /v1/dolls/bindings', 'List and create ChannelBindings (blocks duplicate credentialRef)'],
              ['GET /v1/dolls/connections/health', 'Inspect per-connection health, 429 backoff & circuit state'],
              ['GET /v1/dolls/budgets · PUT /v1/dolls/roles/:id/budget', 'Inspect global+role budgets & unobserved costs, set per-role caps'],
              ['PUT /v1/dolls/roles/:id/proactive-policy · GET /v1/dolls/proactive/{outbox,audit}', 'Manage proactive opt-in policy, outbox/audit inspection & reconciliation'],
              ['GET /v1/dolls/experience/candidates · POST /evidence · POST /candidates/:id/{approve,correct,revoke}', 'Record typed evidence, approve evolution, correct or revoke non-destructively'],
            ],
          },
        },
      },
    ],
  },
  {
    slug: 'voice',
    group: 'interfaces',
    eyebrow: { ko: '인터페이스 · 음성', en: 'Interfaces · Voice' },
    title: { ko: '통합 음성 STT · TTS', en: 'Unified Voice STT · TTS' },
    lead: {
      ko: 'sherpa-onnx + SenseVoiceSmall int8 + Silero VAD 오프라인 STT와 전 채널 공통 TTS 설정(voice.tts.*, voice.channels.*)으로 CLI·콕핏·메신저·용연의 음성을 일원화합니다.',
      en: 'Unify offline sherpa-onnx + SenseVoiceSmall int8 + Silero VAD transcription with shared cross-channel TTS settings (voice.tts.*, voice.channels.*) across CLI, Cockpit, messengers, and Yongyeon.',
    },
    sections: [
      {
        heading: { ko: '처리 우선순위', en: 'Transcription priority' },
        bullets: {
          ko: [
            '1순위: 로컬 CLI (BRAIN_STT_CMD) — 상주 서버 호출 시 수백 ms 단위 응답',
            '2순위: Google Gemini Audio (gemini-3.5-flash-lite → gemini-3.8-flash 404 자동 폴백)',
            '3순위: OpenAI Whisper API (whisper-1)',
            '4순위: Groq Whisper API (whisper-large-v3-turbo)',
          ],
          en: [
            'Tier 1: Local CLI (BRAIN_STT_CMD) — warm daemon responds in sub-second latency',
            'Tier 2: Google Gemini Audio (gemini-3.5-flash-lite -> gemini-3.8-flash 404 fallback)',
            'Tier 3: OpenAI Whisper API (whisper-1)',
            'Tier 4: Groq Whisper API (whisper-large-v3-turbo)',
          ],
        },
      },
      {
        heading: { ko: '중요 모델 선택 주의사항', en: 'Important model version note' },
        callout: {
          variant: 'fire',
          title: { ko: 'SenseVoice 2024-07-17 다국어 기본판 사용', en: 'Use SenseVoice 2024-07-17 multilingual base' },
          text: {
            ko: '2025-09-09 아카이브는 광둥어(yue) 특화 모델이므로 한국어·영어·일본어·중국어 인식이 무너집니다. 반드시 sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17을 사용하세요.',
            en: 'The 2025-09-09 archive is Cantonese fine-tuned and breaks Korean/English/Japanese/Mandarin. Always use sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.',
          },
        },
        code: {
          label: '.env configuration',
          content: `BRAIN_VOICE_ENABLED=false\nBRAIN_STT_CMD=E:\\.brain\\tools\\stt\\.venv\\Scripts\\python.exe E:\\.brain\\tools\\stt\\stt_cli.py\nBRAIN_TTS_PROVIDER=browser:local   # browser:local | os:local | edge-tts | custom | gemini | openai | disabled\nBRAIN_TELEGRAM_VOICE_REPLY=disabled # disabled | on-request | mirror-voice`,
        },
      },
    ],
  },
  {
    slug: 'mcp',
    group: 'ecosystem',
    eyebrow: { ko: '확장 · MCP & 플러그인', en: 'Ecosystem · MCP & Plugins' },
    title: { ko: 'MCP & 공식 플러그인', en: 'MCP & Official Plugins' },
    lead: {
      ko: '표준 MCP 프로토콜(stdio / HTTP SSE)과 내장 공식 플러그인 10종으로 외부 도구와 데이터에 안전하게 연결합니다.',
      en: 'Connect external tools and data safely through stdio/HTTP MCP servers and 10 bundled official plugins.',
    },
    sections: [
      {
        heading: { ko: 'MCP 빠른 사용법', en: 'MCP quick usage' },
        code: {
          label: 'Slash commands',
          content: `/mcp                  # List active MCP connections\n/mcp catalog          # Browse 12 official presets\n/mcp install context7 # Install a preset\n/mcp add api https://example.com/mcp`,
        },
      },
      {
        heading: { ko: '번들 공식 플러그인 10종', en: '10 bundled official plugins' },
        body: {
          ko: 'code-graph, markdown-vault, rss-briefing, env-doctor, sqlite-explorer, git-insights, api-inspector, clipboard-tools, data-table, yongyeon-bridge가 기본 포함됩니다.',
          en: 'Includes code-graph, markdown-vault, rss-briefing, env-doctor, sqlite-explorer, git-insights, api-inspector, clipboard-tools, data-table, and yongyeon-bridge.',
        },
      },
    ],
  },
  {
    slug: 'yongyeon',
    group: 'ecosystem',
    eyebrow: { ko: '확장 · 3D 성소', en: 'Ecosystem · 3D Sanctuary' },
    title: { ko: 'Aria Doll & 용연(龍淵) v0.2.0', en: 'Aria Doll & Yongyeon v0.2.0' },
    lead: {
      ko: '선택적 동행자 Aria(dolls.db)와 Play/Work 도메인이 분리된 4-Shell 메타버스 용연(apps/yongyeon v0.2.0)을 연결합니다.',
      en: 'Pair optional companion Aria (dolls.db) with Yongyeon v0.2.0 (apps/yongyeon), a 4-Shell metaverse separating Play and Work domains.',
    },
    sections: [
      {
        heading: { ko: '로컬 실행 & v0.2.0 Play/Work 분리 구성', en: 'Launch locally & v0.2.0 Play/Work architecture' },
        code: {
          label: 'Start Yongyeon Sanctuary',
          content: `brain yongyeon            # From global npm install\nnpm run yongyeon:serve    # From monorepo checkout\n# Open http://127.0.0.1:3299`,
        },
        body: {
          ko: 'Play(3D 수묵 신사 · 모드 · 게임 · SQLite 성장 경제 play_progression/inventory/codex · 6구역 기믹 & NPC 스케줄 · 포토 갤러리 play_photo_gallery · .yymod v1.1 game.define)와 Work(2D 오피스 · 통합 WorkItem 보드 & ExecutionReceipt 링크 · 협업 회의실/DAG · 에이전트 능력 매트릭스 · 감사 타임라인 필터 · /mobile 양방향 핸드오버 동기화 · DB 화이트보드/집중 리포트)를 상호 import 0건으로 분리하고 단방향 Work → Play 투영 브리지(기본 ON, 토글 가능)와 4-Shell UI로 제공합니다. 9종 AI 아키타입과 5종 CC BY 4.0 VRM 1.0 컴패니언(ai-companions 1.2.0), Pure JSON i18n(832키 · brain_locale)을 포함합니다. (151 JS 모듈 · 0 사이클 · 0 교차 import · 124/124 테스트 통과)',
          en: 'Separates Play (3D ink-wash shrine, mods, games, SQLite progression/inventory/codex, 6-zone gimmicks & NPC schedule, play_photo_gallery, .yymod v1.1 game.define) from Work (2D office, unified WorkItem board with ExecutionReceipt links, collab rooms/DAG, Agent Capability Matrix, Audit Timeline filters, /mobile bidirectional handover sync, DB Whiteboard & Focus Report) with zero cross-imports, a toggleable one-way Work → Play projector (default ON), and a 4-Shell UI. Ships 9 AI archetypes, 5 authored CC BY 4.0 VRM 1.0 companions (ai-companions 1.2.0), and pure-JSON i18n (832 keys, brain_locale). (151 JS modules, 0 cycles, 0 cross-imports, 124/124 tests passing)',
        },
      },
      {
        heading: { ko: 'Dolls 단일 하네스 정체성 (Aria)', en: 'Dolls Single-Harness Identity (Aria)' },
        bullets: {
          ko: [
            'Zero Core Coupling: 미장착 시 추가 토큰 0, DB 쓰기 0을 보장합니다.',
            '결정론적 <doll_identity>: work(low) · 대화(medium) · 자율(full) 강도에 맞춰 280토큰 목표 이내로 조립합니다.',
            '7종 투명 SD 스티커: idle · working · observing · awaiting · success · sweating · resting 상태를 0-토큰으로 매핑합니다.',
            'Fail-Closed 자율 Heartbeat & 유계 진화: dollAllowedTools 화이트리스트, Quiet Hours, evidenceCount >= 3 신념 승격, /doll rollback 지원.',
          ],
          en: [
            'Zero Core Coupling: guarantees 0 extra tokens and 0 DB writes when unmounted.',
            'Deterministic <doll_identity>: scales within a 280-token target across work, chat, and autonomous heartbeats.',
            '7 transparent SD stickers: maps idle, working, observing, awaiting, success, sweating, and resting with 0 extra tokens.',
            'Fail-Closed Heartbeat & bounded evolution: dollAllowedTools allowlist, Quiet Hours, evidenceCount >= 3 promotion, and /doll rollback.',
          ],
        },
        code: {
          label: 'Doll Slash Commands',
          content: `/doll init Aria
/doll status
/doll density expressive
/doll heartbeat --dry-run
/plugin install yongyeon-bridge`,
        },
      },
    ],
  },
  {
    slug: 'methodology',
    group: 'ecosystem',
    eyebrow: { ko: '확장 · 인지 & 기억', en: 'Ecosystem · Cognition & Memory' },
    title: { ko: '인지 방법론 커널 v1 & 통합 기억', en: 'Cognitive Methodology Kernel v1 & Memory' },
    lead: {
      ko: '동적 Key-Value 아키타입 신호, CompletionGate, 생체 반사 폐루프 및 2단계 기억 다이어트로 에이전트 판단의 일관성과 검증 가능성을 높입니다.',
      en: 'Ground agent judgment with dynamic Key-Value archetype signals, CompletionGate, closed-loop bio-reflexes, and a consolidated 13-DB memory architecture.',
    },
    sections: [
      {
        heading: { ko: '동적 KV 신호 & CompletionGate', en: 'Dynamic KV Signals & CompletionGate' },
        bullets: {
          ko: [
            'L0–L5 추론 사다리: 단순 조회부터 다단계 설계·복구까지 작업 난이도에 맞는 전략을 선택합니다.',
            '고정 키워드 금지 원칙: 기본 시드 위에 semantic_dictionary.db의 동적 Key-Value 신호(memory.learnSignalAsync / listSignalsAsync)를 데이터로 축적합니다.',
            'CompletionGate & 폐루프 반사: 완료 조건·검증 근거와 함께 통각(피로), 고유수용감각(호스트 부하), DomainLibrary 교훈을 다음 턴 판단에 반영합니다.',
            'Phase 4+ 로드맵: 특정 상황에서 분기별 도구를 선택하는 조건부 워크 메모리 그래프와 전용 판단 모델 연동을 예정 슬롯으로 관리합니다.',
          ],
          en: [
            'L0–L5 reasoning ladder: matches rigor to task complexity from lookups to multi-step architecture and recovery.',
            'Dynamic Key-Value rule: avoids rigid hardcoded keywords by storing extensible archetype signals in semantic_dictionary.db via memory.learnSignalAsync / listSignalsAsync.',
            'CompletionGate & bio-reflexes: pairs completion evidence checks with Nociception fatigue, Proprioception host pressure, and DomainLibrary lessons.',
            'Phase 4+ roadmap: reserves a conditional work-memory branching graph and dedicated decision-model slot as planned work.',
          ],
        },
      },
      {
        heading: { ko: '2단계 기억 다이어트 (13 DB / 31 테이블)', en: 'Tier 2 Memory Diet (13 DBs / 31 Tables)' },
        body: {
          ko: '중복 캐시 레이어인 CacheManager와 <knowledge_cache>를 폐기하고 /memory ingest|chronicle 명령으로 단일화했습니다. 현재 실행 중인 방법론 상태와 호스트 부하는 아래 도구·명령으로 즉시 점검할 수 있습니다.',
          en: 'Retired the redundant CacheManager and <knowledge_cache> layers and unified ingestion/chronicle under /memory ingest|chronicle. Inspect live methodology state and host pressure directly:',
        },
        code: {
          label: 'CLI & Introspection Tools',
          content: `/memory ingest <path>                 # Unified document ingestion\n/memory chronicle                     # View persistent chronicle\nself.inspectSelfAsync({"scope": "methodology"})\nmemory.listSignalsAsync()\nsystem.getHostResourcesAsync({"includeSlow": false})`,
        },
      },
    ],
  },
  {
    slug: 'workspace',
    group: 'ecosystem',
    eyebrow: { ko: '확장 · 모노레포 & i18n', en: 'Ecosystem · Monorepo & i18n' },
    title: { ko: '조합형 워크스페이스 앱 & 모듈형 i18n', en: 'Composable Apps & Modular i18n' },
    lead: {
      ko: '순수 런타임 파사드(ryuis-brain/runtime) 위에 5개 독립 앱과 Pure JSON 다국어 아키텍처(CI 래칫)를 분리 배치했습니다.',
      en: 'Five standalone companion apps consume ryuis-brain/runtime in-process, paired with React-ready pure-JSON i18n locked in CI.',
    },
    sections: [
      {
        heading: { ko: '독립 워크스페이스 앱 구성 (APP_REGISTRY)', en: 'Standalone Workspace Apps (APP_REGISTRY)' },
        table: {
          headers: { ko: ['패키지 / 앱', '기본 포트', '역할'], en: ['Package / App', 'Default Port', 'Role'] },
          rows: {
            ko: [
              ['apps/api (@ryuis-brain/api)', ':3199', '조합형 REST · OpenAI 호환 · WebSocket · 선택형 SaaS (--endpoints, --mount, --extra-endpoint)'],
              ['apps/cockpit (@ryuis-brain/cockpit)', ':3198 / 내장', 'Zero-build Mission Control 웹 콕핏 SPA & /v1/* SSE 프록시'],
              ['apps/gateway (@ryuis-brain/gateway)', '데몬 / IPC', 'Telegram · Slack · Discord 24/7 상시 게이트웨이 (ryuis-brain/runtime 인프로세스)'],
              ['apps/live-control (@ryuis-brain/live-control)', ':3200', 'Gemini Live 실시간 음성·카메라·화면 스트리밍 & Live Studio UI'],
              ['apps/yongyeon (@ryuislabs/yongyeon v0.2.0)', ':3299', 'Play/Work 분리 4-Shell 3D 수묵 성소 · 2D 오피스 · 모드 플랫폼'],
            ],
            en: [
              ['apps/api (@ryuis-brain/api)', ':3199', 'Composable REST, OpenAI-compat, WebSocket & optional SaaS (--endpoints, --mount, --extra-endpoint)'],
              ['apps/cockpit (@ryuis-brain/cockpit)', ':3198 / embedded', 'Zero-build Mission Control Web Cockpit SPA & /v1/* SSE proxy'],
              ['apps/gateway (@ryuis-brain/gateway)', 'daemon / IPC', '24/7 Telegram, Slack & Discord gateway (in-process ryuis-brain/runtime)'],
              ['apps/live-control (@ryuis-brain/live-control)', ':3200', 'Real-time Gemini Live audio/camera/screen streaming & Live Studio UI'],
              ['apps/yongyeon (@ryuislabs/yongyeon v0.2.0)', ':3299', 'Play/Work separated 4-Shell 3D shrine, 2D office & mod platform'],
            ],
          },
        },
      },
      {
        heading: { ko: '모듈형 i18n Phase 0–4 (CI audit:i18n 래칫)', en: 'Modular i18n Phase 0–4 (CI audit:i18n Ratchet)' },
        body: {
          ko: '모든 웹 앱은 향후 React 19 · asharyu-design-react 전환 시 사전을 그대로 재사용할 수 있도록 순수 JSON 카탈로그와 brain_locale 저장 키로 통일했습니다.',
          en: 'All web surfaces share pure-JSON catalogs and the unified brain_locale storage key so dictionaries migrate directly to React 19 and asharyu-design-react.',
        },
        table: {
          headers: { ko: ['표면 (Surface)', 'EN / KO 키 수', '비고'], en: ['Surface', 'EN / KO Keys', 'Notes'] },
          rows: {
            ko: [
              ['harness/brain', '670 / 670', '6개 모듈 카탈로그 · CLI 명령어 25/25 전환 (rawOnly=0)'],
              ['apps/cockpit', '657 / 657', 'Pure JSON 3개 네임스페이스 · viewsWithZeroT=0'],
              ['apps/yongyeon', '832 / 832', 'Pure JSON 4개 네임스페이스 · withI18n=31 · rawKoOnly=0'],
              ['apps/live-control', '39 / 39', 'Pure JSON (studio.{en,ko}.json) · 실시간 언어 전환'],
              ['apps/gateway', '27 / 27', 'GATEWAY_CATALOG · gt(locale, key, params)'],
            ],
            en: [
              ['harness/brain', '670 / 670', '6 modular catalogs · 25/25 CLI commands localized (rawOnly=0)'],
              ['apps/cockpit', '657 / 657', '3 pure-JSON namespaces · viewsWithZeroT=0'],
              ['apps/yongyeon', '832 / 832', '4 pure-JSON namespaces · withI18n=31 · rawKoOnly=0'],
              ['apps/live-control', '39 / 39', 'Pure JSON (studio.{en,ko}.json) · live toggle'],
              ['apps/gateway', '27 / 27', 'GATEWAY_CATALOG · gt(locale, key, params)'],
            ],
          },
        },
      },
    ],
  },
  {
    slug: 'architecture',
    group: 'ecosystem',
    eyebrow: { ko: '확장 · 설계 원칙', en: 'Ecosystem · Architecture' },
    title: { ko: '6계층 순수 DAG 아키텍처 & 보안', en: '6-Layer Pure DAG & Security' },
    lead: {
      ko: '순환 참조 0건(0-SCC) 단방향 모듈 계층과 하드라인 가드레일로 장기 유지보수와 안전 실행을 뒷받침합니다.',
      en: 'A zero-SCC one-way dependency graph and hardline guardrails keep Brain maintainable and predictable.',
    },
    sections: [
      {
        heading: { ko: '단방향 계층 구조', en: 'Layered dependency order' },
        table: {
          headers: { ko: ['계층', '역할'], en: ['Layer', 'Responsibility'] },
          rows: {
            ko: [
              ['Kernel', '상수, 에러, 순수 프로토콜 타입, 프리셋'],
              ['Infra', '경로, 설정, 로거, SQLite, 백업, i18n, 업데이터'],
              ['Guards', 'PathGuard, SSRF Guard, Hardline 차단, 승인 그랜트'],
              ['Models', '프로바이더 어댑터, 라우터, 서킷 브레이커, 비용 원장'],
              ['Core', '실행 엔진, 컨텍스트 예산/압축, 메모리, 세션, 체크포인트'],
              ['Modules & Interfaces', 'Dolls, RSI, CLI & 통합 런처 (apps/api · apps/gateway · apps/cockpit · apps/live-control 분리)'],
            ],
            en: [
              ['Kernel', 'Constants, errors, pure protocol types, presets'],
              ['Infra', 'Paths, config, logger, SQLite, backups, i18n, updater'],
              ['Guards', 'PathGuard, SSRF Guard, hardline blocklist, approval grants'],
              ['Models', 'Provider adapters, router, circuit breaker, cost ledger'],
              ['Core', 'Execution engine, context budgets/compaction, memory, sessions'],
              ['Modules & Interfaces', 'Dolls, RSI, CLI & Unified Launcher (apps/api, apps/gateway, apps/cockpit, apps/live-control extracted)'],
            ],
          },
        },
      },
      {
        heading: { ko: '생체 모사 계통 & Invariant #6', en: 'Biomimetic Systems & Invariant #6' },
        bullets: {
          ko: [
            'Two-Zone 복잡성 경계: 복잡한 조율(Zone A)과 문맥 무지 원자 도구(Zone B)를 엄격히 분리합니다.',
            'Invariant #6 (타입 기반 내부 경계): src/core/ 내부는 순수 TypeScript DTO만 유통하고 XML 직렬화는 LLM 경계에서만 수행합니다.',
            '통각(Nociception) 피로 누적계: 멀티턴 반복 오류·재시도 피로를 추적해 턴 회복 및 /status 경고를 제공합니다.',
            '고유수용감각(Proprioception) 호스트 텔레메트리: 모듈형 수집기(CPU %, RAM, 디스크 볼륨, GPU, 상위 프로세스, WAL, 지연)가 실제 CPU 압박(70/82/92%)과 디스크 압박(90/95%)을 감지해 반사적 컨텍스트 압축·/status·doctor 경고로 연결합니다.',
            '순수 DAG 모듈화 완료: harness/brain/src 383개 순수 TS 파일(JS shim 0개) 기준 1,000줄 초과 파일 0개, 700줄 초과 14개, 파일 사이클 0건, Zone B 위반 0건을 유지하며, HTTP/API·선택형 SaaS는 apps/api, 24/7 메신저·IPC 게이트웨이는 apps/gateway로 분리되었습니다. 또한 app-launcher.js 기반 통합 앱 런처로 진입점을 일원화했고 최대 스크립트 길이를 run_gateway.js 505줄로 유지합니다.',
            '인지 방법론 커널 v1 & 2단계 기억 다이어트: 동적 Key-Value 아키타입 신호(semantic_dictionary.db), CompletionGate, 폐루프 생체 반사를 통합하고 CacheManager를 폐기해 코어 저장소를 13개 SQLite DB / 31개 테이블로 정제했습니다.',
          ],
          en: [
            'Two-Zone Complexity Boundary: strictly isolates Zone A orchestration from context-blind Zone B atomic tools.',
            'Invariant #6 (Typed Internal Boundary): src/core/ passes pure TypeScript DTOs only; XML serialization happens strictly at the LLM wire boundary.',
            'Nociception Fatigue Monitor: tracks multi-turn error/retry fatigue with clean-turn recovery and live /status alerts.',
            'Proprioception Host Telemetry: modular collectors (CPU %, RAM, disk volumes, GPU, top processes, WAL, latency) wire real CPU (70/82/92%) and disk (90/95%) pressure into compact-context reflexes, /status, and doctor.',
            'Pure DAG Modularization Complete: across 383 pure TS files in harness/brain/src (0 JS shims) — 0 files >= 1,000 lines, 14 files >= 700 lines, 0 file cycles, and 0 Zone B violations; HTTP/API & optional SaaS live in apps/api and the 24/7 messenger/IPC gateway lives in apps/gateway, orchestrated through a unified app launcher (app-launcher.js) with max script size at 505 lines (run_gateway.js).',
            'Cognitive Methodology Kernel v1 & Tier 2 Diet: integrates dynamic Key-Value archetype signals (semantic_dictionary.db), CompletionGate, and closed-loop bio-reflexes while retiring CacheManager to keep core storage at 13 SQLite DBs / 31 tables.',
          ],
        },
      },
      {
        heading: { ko: '신뢰·검증·하네스 방어 계층', en: 'Trust, Verification & Harness Defense' },
        bullets: {
          ko: [
            '실행 영수증 & 실시간 토큰 미터: SQLite WAL tool_executions.db에 종료 코드·변경 파일·정책 결정·actorId·재시도 체인을 기록하고 /receipt, /status Token Meter, GET /v1/dashboard/receipts로 제공합니다.',
            '스코프 제한 Agent Identity: agent_identities.db에 SHA-256 해시 bid_ 토큰, TTL 만료, 최대 리스크 티어, 스킬/경로/도메인 스코프, 개별 폐기(/identity)를 저장하고 ResponseDispatcher에서 identity_denied로 차단합니다.',
            '문맥 인식 셸 정책 & 옵트인 샌드박스: 접두 래퍼(env/sudo/command/timeout/xargs 등) 반복 해제, sideEffects 분류, ws= 워크스페이스 스코프 승인 그랜트, 옵트인 BRAIN_SANDBOX_SHELL=true 라우팅을 적용합니다.',
            '아웃바운드 이그레스 가드 & 무결성 락파일: allow_public/allowlist 및 와일드카드 차단 목록(egress-guard.ts), 핵심 설정·스킬·플러그인 SHA-256 락파일 및 저장소 자동실행 설정 경고(/doctor --lock-integrity|--verify-integrity)를 제공합니다.',
            '판단 중심 스킬 & AGENTS.md 브릿지: 핵심 이식 스킬 12종을 Check First · Refuse Shortcuts · Required Evidence로 통일하고, 신뢰되지 않은 저장소 AGENTS.md는 <user_request> 경계에만 주입합니다.',
            '30시나리오 기준선 비교 평가: 결정론적 Golden Eval 30종(harness_defense, receipt_and_identity, judgment_skills 포함)과 --baseline / --update-baseline 회귀 검사를 CI 기준으로 운영합니다.',
          ],
          en: [
            'Execution Receipts & Live Token Meter: SQLite WAL tool_executions.db captures exit codes, touched files, policy decisions, actorId, and retry chains — exposed via /receipt, /status Token Meter, and GET /v1/dashboard/receipts.',
            'Scoped Short-Lived Agent Identity: agent_identities.db stores SHA-256 hashed bid_ tokens with TTL expiry, max risk tier, skill/path/domain scopes, and isolated revocation (/identity), enforced as identity_denied in ResponseDispatcher.',
            'Context-Aware Shell Policy & Opt-In Sandbox: iteratively strips wrapper prefixes (env/sudo/command/timeout/xargs), classifies sideEffects, scopes grants by ws=, and routes non-daemon commands to SandboxManager when BRAIN_SANDBOX_SHELL=true.',
            'Outbound Egress Guard & Integrity Lockfile: allow_public vs allowlist + wildcard blocklist (egress-guard.ts), SHA-256 digests for configs/skills/local plugins plus repo auto-exec warnings (/doctor --lock-integrity|--verify-integrity).',
            'Judgment-First Skills & AGENTS.md Bridge: 12 portable skills standardized with Check First, Refuse Shortcuts, and Required Evidence; untrusted repo AGENTS.md context enters strictly inside <user_request>.',
            '30-Scenario Baseline-Diff Eval: deterministic Golden Eval (including harness_defense, receipt_and_identity, and judgment_skills) guarded by --baseline / --update-baseline regression checks.',
          ],
        },
      },
    ],
  },
];
