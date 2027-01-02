import type { DocPage } from './docs';

export const SETUP_LIFECYCLE_DOC_PAGE: DocPage = {
  slug: 'wizard',
  group: 'start',
  eyebrow: { ko: '시작하기 · 설치 · 업데이트 · 위자드', en: 'Getting Started · Install · Update · Wizards' },
  title: { ko: '통합 설치 · 업데이트 · 위자드 가이드', en: 'Unified Install, Update & Wizards Guide' },
  lead: {
    ko: '초기 설치부터 드라이브 분리, 대화형 마법사(brain init · gateway · deck · voice · model advise), 안전한 자가 업데이트와 데이터 보존 Clean Update, 백업·무결성 점검까지 한 페이지에서 정리합니다.',
    en: 'One hub covering installation, isolated storage drives, every interactive and slash wizard (init, gateway, deck, voice, model advise), safe self-updates, data-preserving Clean Update, and backup/integrity operations.',
  },
  sections: [
    {
      heading: { ko: '1. 설치 & 저장 경로 분리', en: '1. Install & custom storage paths' },
      code: {
        label: 'npm / Installer / Git Source',
        content: `# 1) Global npm install
npm install -g ryuis-brain@2.2.1
brain init
brain doctor

# 2) Unified installer with dedicated BRAIN_HOME drive
# Windows PowerShell
.\\install.ps1 -BrainHome "E:\\.brain"
# macOS / Linux / WSL
./install.sh --brain-home /data/.brain

# 3) Git workspace mode (for contributors)
git clone https://github.com/yoonjonglyu/brain.git
cd brain && pnpm install && pnpm build`,
      },
      callout: {
        variant: 'water',
        title: { ko: '런타임 기준 단일 관리 (runtime-deps.json)', en: 'Single runtime manifest (runtime-deps.json)' },
        text: {
          ko: 'Node.js >= 22.12.0(필수), Git >= 2.30.0(Git 모드), 선택 패키지(Python 3.9+, pillow, edge-tts, uv) 최소 버전은 harness/brain/config/runtime-deps.json에서 통합 관리되며 brain doctor와 brain update apply가 자동 확인합니다.',
          en: 'Minimum versions for Node.js >= 22.12.0 (core), Git >= 2.30.0 (git mode), and optional runtimes (Python 3.9+, pillow, edge-tts, uv) live in harness/brain/config/runtime-deps.json and are checked by brain doctor and brain update apply.',
        },
      },
    },
    {
      heading: { ko: '2. 전체 위자드 디렉터리', en: '2. Complete wizards directory' },
      body: {
        ko: 'Brain의 모든 설정 마법사는 중앙 레지스트리(src/wizards/registry.ts)와 /setup 메뉴에서 일관되게 실행할 수 있습니다.',
        en: 'Every interactive and slash wizard is registered centrally (src/wizards/registry.ts) and reachable from CLI or /setup.',
      },
      table: {
        headers: {
          ko: ['위자드 / 메뉴', '실행 명령', '설정 범위'],
          en: ['Wizard / Menu', 'Invocation', 'What it configures'],
        },
        rows: {
          ko: [
            ['초기 온보딩', 'brain init · /init · brain wizard', '언어, 14개 프로바이더 API 키, 자동 sync/enrich/probe, 3단계 파이프라인 또는 AI 라우팅 어드바이저, 승인 모드, 게이트웨이, 로컬 STT, 경로·포트'],
            ['메신저 게이트웨이', 'brain gateway setup · /setup 8', 'Telegram · Slack · Discord 봇 토큰, allowlist, 실시간 연결 검증'],
            ['액션덱 (0-LLM)', 'brain deck setup · brain wizard deck', '조회 전용 스타터 액션 등록 및 스코프 제한 메신저 바인딩'],
            ['통합 음성', '/voice · /setup 10', 'gemini / edge-tts(자동 설치) / openai TTS, 로컬 폴백(fallbackToLocal), 채널별 inboundStt·outboundVoiceReply'],
            ['빠른 설정 메뉴', '/setup [1..11] · /setup wizards', '모델·키·프로필·Plan 모드·특화 슬롯·카탈로그·.env·게이트웨이·저장 경로·음성·액션덱 통합 허브'],
            ['AI 라우팅 어드바이저', '/model advise · brain init [Step 2 -> 4]', '연결된 모든 클라우드·로컬 Ollama 통합 분석, 미리보기 diff 및 근거 확인 후 적용'],
          ],
          en: [
            ['Initial onboarding', 'brain init · /init · brain wizard', 'Locale, 14 provider keys, auto sync/enrich/probe, 3-stage pipeline or AI Routing Advisor, HITL mode, gateways, local STT, paths & port'],
            ['Messaging gateway', 'brain gateway setup · /setup 8', 'Telegram, Slack, Discord bot tokens, allowlists, and live verification'],
            ['Action Deck (0-LLM)', 'brain deck setup · brain wizard deck', 'Starter read-only actions and scoped messenger actor bindings'],
            ['Unified voice', '/voice · /setup 10', 'gemini / edge-tts (auto-install) / openai TTS, fallbackToLocal, per-channel inboundStt & outboundVoiceReply'],
            ['Quick setup hub', '/setup [1..11] · /setup wizards', 'Models, keys, profiles, Plan Mode, specialized slots, catalog, .env, gateways, paths, voice, and deck'],
            ['AI Routing Advisor', '/model advise · brain init [Step 2 -> 4]', 'Analyzes all configured cloud providers + local Ollama with dry-run diff and per-slot rationale'],
          ],
        },
      },
    },
    {
      heading: { ko: '3. brain init 5단계 흐름', en: '3. Five-step brain init flow' },
      bullets: {
        ko: [
          '1단계 · 언어 선택: 한국어(ko) / English(en)를 선택해 system.locale에 영구 저장합니다.',
          '2단계 · AI 프로바이더 복수 등록: Gemini · OpenRouter · OpenAI · Anthropic · NVIDIA NIM · Groq · DeepSeek 등 14개 내장 프로바이더 키를 쉼표로 일괄 또는 반복 등록하고, 키 없는 로컬 Ollama도 선택 가능합니다.',
          '3단계 · 자동 동기화 & 파이프라인 / AI 어드바이저: 입력한 모든 엔드포인트에 sync · enrich · probe를 자동 실행한 뒤, [1] 3단계 파이프라인, [2] 단일 기본 모델, [3] 로컬 Ollama, [4] AI 라우팅 어드바이저 중 선택하고 manual / auto / turbo 승인 모드를 지정합니다.',
          '4단계 · 24/7 게이트웨이 연결 검증: Telegram · Slack · Discord 토큰을 저장하자마자 실시간 연결 테스트를 실행합니다.',
          '5단계 · 로컬 STT · 저장 경로 · 웹 포트: <BRAIN_HOME>/tools/stt/stt_cli.py 자동 감지, BRAIN_DATA_DIR/BRAIN_WORKSPACE 분리, 웹 콕핏 포트(기본 3199) 저장.',
        ],
        en: [
          'Step 1 · Language: Pick Korean (ko) or English (en), persisted to system.locale.',
          'Step 2 · Multi-provider keys: Register one or more keys across 14 built-in providers (comma batch or loop), or pick zero-key local Ollama.',
          'Step 3 · Auto sync & pipeline / AI Advisor: Automatically runs sync · enrich · probe across all configured endpoints, then offers [1] 3-stage pipeline, [2] single model, [3] local Ollama, or [4] AI Routing Advisor alongside manual/auto/turbo HITL mode.',
          'Step 4 · Live gateway check: Verify Telegram, Slack, or Discord bot tokens right after saving.',
          'Step 5 · Local STT, paths & port: Auto-detects <BRAIN_HOME>/tools/stt/stt_cli.py, configures BRAIN_DATA_DIR/BRAIN_WORKSPACE, and sets Web Cockpit port (default 3199).',
        ],
      },
    },
    {
      heading: { ko: '4. 업데이트, 홈 동기화 & 데이터 보존 Clean Update', en: '4. Updates, home sync & data-preserving Clean Update' },
      body: {
        ko: '일반 업데이트는 설치 방식(git / npm-global / git-global)을 자동 감지해 안전하게 갱신하며, 코드가 꼬이거나 최신 버전에서도 하네스 코드를 완전히 다시 내려받고 싶을 때는 사용자 데이터·기억·.env를 100% 보존하는 Clean Update를 사용할 수 있습니다.',
        en: 'Standard updates auto-detect your install mode (git / npm-global / git-global). When code gets corrupted or you want a fresh reinstall even on the latest version, Clean Update wipes and re-downloads only harness code while preserving all user data, memories, and .env.',
      },
      code: {
        label: 'Update & Clean Update Commands',
        content: `# Check / preview / apply normal update
brain update check
brain update plan
brain update apply
brain update sync          # Sync bundled skills/assets into BRAIN_HOME safely

# Data-preserving Clean Update (warns first; requires --confirm or typed CLEAN in Cockpit)
/update clean --dry-run
/update clean --confirm
# API: POST /v1/system/update/clean { "confirm": true }`,
      },
      callout: {
        variant: 'fire',
        title: { ko: 'Clean Update 안전 경계', en: 'Clean Update safety gates' },
        text: {
          ko: 'BRAIN_HOME이나 dataDir이 대상 코드 디렉터리와 겹치면 즉시 실패(fail-closed)하며, confirm: true(콕핏에서는 CLEAN 직접 입력)가 없으면 실행되지 않습니다.',
          en: 'Clean Update fails closed if BRAIN_HOME or dataDir overlaps the target code directory, and refuses to run without confirm: true (or typing CLEAN in Web Cockpit).',
        },
      },
    },
    {
      heading: { ko: '5. 백업 · 무결성 검증 · 데몬 운영', en: '5. Backups, integrity checks & daemon operations' },
      code: {
        label: 'Operations CLI',
        content: `brain backup create                 # Single .tar.gz archive (.env excluded)
brain backup verify <archive>       # Inspect archive integrity
brain backup restore <archive>      # Safe migration restore
/doctor --verify-integrity          # Verify SHA-256 package/asset lockfile
brain gateway status                # Check live PID, heartbeat & connected bots
brain gateway restart               # Cleanly reload after updates or config changes`,
      },
    },
  ],
};
