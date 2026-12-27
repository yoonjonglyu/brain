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
          content: `npm install -g ryuis-brain@2.1.0\nbrain init\nbrain doctor\nbrain`,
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
              ['brain serve 3199', '웹 콕핏 실행 (http://127.0.0.1:3199)'],
              ['brain yongyeon', '용연 3D 신사 & 2D 오피스 실행 (http://127.0.0.1:3299)'],
              ['brain doctor / brain update apply', '필수·선택 런타임 진단 및 안전한 자가 업데이트'],
              ['brain backup create', '.env를 제외한 단일 .tar.gz 백업 생성'],
            ],
            en: [
              ['brain', 'Start interactive terminal REPL'],
              ['brain -C /path/to/repo', 'Run anchored to a specific project root'],
              ['brain serve 3199', 'Open Web Cockpit (http://127.0.0.1:3199)'],
              ['brain yongyeon', 'Launch Yongyeon 3D Shrine & 2D Office (http://127.0.0.1:3299)'],
              ['brain doctor / brain update apply', 'Verify core/optional runtimes and apply safe self-updates'],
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
            'AI 프로바이더 복수 등록: OpenRouter · OpenAI · Anthropic · Gemini · NVIDIA NIM 키를 여러 개 넣어 폴백 메시를 구성하거나 Ollama 로컬을 고릅니다.',
            '모델 파이프라인 & 승인 모드: 3단계 협업 파이프라인과 manual / auto / turbo HITL 정책을 즉시 설정합니다.',
            '24/7 게이트웨이 연결 검증: Telegram · Slack · Discord 토큰을 저장하자마자 실시간 연결 테스트를 실행할 수 있습니다.',
            '로컬 STT · 저장 경로 · 웹 포트: <BRAIN_HOME>/tools/stt/stt_cli.py를 자동 감지해 연결 제안하고 포트(기본 3199)를 저장합니다.',
          ],
          en: [
            'Language: Select Korean (ko) or English (en), persisted in system.locale.',
            'Multi-provider keys: Add primary and fallback keys for OpenRouter, OpenAI, Anthropic, Gemini, or NVIDIA NIM — or pick local Ollama.',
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
      ko: '브라우저에서 실시간 SSE 텔레메트리, RSI 패치 콘솔, Dolls 상태, 메모리 허브, 프로필 스튜디오를 관리합니다.',
      en: 'Monitor live SSE telemetry, RSI patches, Doll state, memories, and profiles from a browser dashboard.',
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
            ko: 'src/server/web/*.js 브라우저 스크립트는 tsc 컴파일에서 제외되고 원본 그대로 dist/src/server/web에 동기화됩니다.',
            en: 'Browser scripts in src/server/web/*.js are excluded from tsc transpilation and copied verbatim to dist/src/server/web.',
          },
        },
      },
      {
        heading: { ko: '주요 화면', en: 'Primary views' },
        bullets: {
          ko: [
            'Mission Control: 실행 현황, 모델 상태, 세션 요약을 한눈에 확인합니다.',
            'RSI Console: 실패 클러스터 진단과 제안 패치 목록을 검토합니다.',
            'Dolls Identity: Aria의 기분·에너지·기억·신념을 조회합니다.',
            'Memory Hub & Profile Studio: 장기 기억 검색과 직무/페르소나 프로필 편집을 지원합니다.',
          ],
          en: [
            'Mission Control: Live runtime overview, model readiness, and session telemetry.',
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
            '스케줄 크론(/cron)의 기본 catchUpPolicy는 run_once로 절전 복귀 후 폭주를 막습니다.',
          ],
          en: [
            'Allowlists block unauthorized chats and channels per platform.',
            'Risky tool calls pause behind inline approval buttons (Once / Session / Reject).',
            'Scheduled cron jobs default to catchUpPolicy: run_once to avoid wake-from-sleep bursts.',
          ],
        },
      },
    ],
  },
  {
    slug: 'voice',
    group: 'interfaces',
    eyebrow: { ko: '인터페이스 · 음성', en: 'Interfaces · Voice' },
    title: { ko: '로컬 오픈소스 음성 STT', en: 'Local Open-Source Voice STT' },
    lead: {
      ko: 'sherpa-onnx와 SenseVoiceSmall int8, Silero VAD 조합으로 텔레그램 보이스(.ogg)와 마이크 입력을 API 비용 없이 전사합니다.',
      en: 'Transcribe Telegram voice notes (.ogg) and microphone input offline using sherpa-onnx, SenseVoiceSmall int8, and Silero VAD.',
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
          content: `BRAIN_STT_CMD=E:\\.brain\\tools\\stt\\.venv\\Scripts\\python.exe E:\\.brain\\tools\\stt\\stt_cli.py`,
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
    title: { ko: 'Aria Doll & 용연(龍淵) 3D 신사 · 2D 오피스', en: 'Aria Doll & Yongyeon 3D Shrine · 2D Office' },
    lead: {
      ko: '선택적 동행자 Aria(dolls.db)와 3D 수묵 신사 · 2D 협업 오피스 메타버스 용연(apps/yongyeon)을 연결합니다.',
      en: 'Pair optional companion Aria (dolls.db) with Yongyeon (apps/yongyeon), a 3D ink-wash shrine and 2D collaboration office metaverse.',
    },
    sections: [
      {
        heading: { ko: '로컬 실행 & 메타버스 구성', en: 'Launch locally & metaverse highlights' },
        code: {
          label: 'Start Yongyeon Sanctuary',
          content: `brain yongyeon            # From global npm install\nnpm run yongyeon:serve    # From monorepo checkout\n# Open http://127.0.0.1:3299`,
        },
        body: {
          ko: 'Three.js r187과 @pixiv/three-vrm 3.7.0 기반 3D 수묵 신사와 Gather 스타일 2D 협업 오피스를 오가며 작업합니다. 용연 모티프 8종 AI 아키타입 3D 치비 및 CC0 VRM 프리셋, 에이전트별 커스텀 VRM/GLB 슬롯, 인월드 3D 방송 부스(OBS 오버레이 연동), VRChat 스타일 액션 휠·거울·포토부스, 인게임 그래픽·아바타 설정 패널(⚙️ 품질 프리셋 · FPS HUD · VRM 표시 정책)을 기본 제공합니다.',
          en: 'Switch seamlessly between a Three.js r187 / @pixiv/three-vrm 3.7.0 3D ink-wash shrine and a Gather-style 2D collaboration office. Includes 8 dragon-touched AI-archetype 3D chibi presets + CC0 VRM forge, per-agent custom VRM/GLB slots, an in-world 3D Broadcast Booth (with OBS overlay sync), a VRChat-style radial wheel, mirror, photo booth, and an in-game graphics/avatar settings panel (⚙️ quality presets, FPS HUD, and VRM display policy).',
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
              ['Modules & Interfaces', 'Dolls, RSI, Live Control, CLI, Gateway, Web Cockpit'],
            ],
            en: [
              ['Kernel', 'Constants, errors, pure protocol types, presets'],
              ['Infra', 'Paths, config, logger, SQLite, backups, i18n, updater'],
              ['Guards', 'PathGuard, SSRF Guard, hardline blocklist, approval grants'],
              ['Models', 'Provider adapters, router, circuit breaker, cost ledger'],
              ['Core', 'Execution engine, context budgets/compaction, memory, sessions'],
              ['Modules & Interfaces', 'Dolls, RSI, Live Control, CLI, Gateway, Web Cockpit'],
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
            '고유수용감각(Proprioception) 호스트 텔레메트리: 실시간 CPU·RAM·WAL 크기·LLM 지연을 감지해 호스트 압박 시 컨텍스트 압축 반사를 수행합니다.',
          ],
          en: [
            'Two-Zone Complexity Boundary: strictly isolates Zone A orchestration from context-blind Zone B atomic tools.',
            'Invariant #6 (Typed Internal Boundary): src/core/ passes pure TypeScript DTOs only; XML serialization happens strictly at the LLM wire boundary.',
            'Nociception Fatigue Monitor: tracks multi-turn error/retry fatigue with clean-turn recovery and live /status alerts.',
            'Proprioception Host Telemetry: senses live CPU, RAM, SQLite WAL size, and LLM latency to trigger compact-context reflexes under host pressure.',
          ],
        },
      },
    ],
  },
];
