import type { DocPage } from './docs';

export const DOLLS_DOC_PAGE: DocPage = {
  slug: 'dolls',
  group: 'interfaces',
  eyebrow: { ko: '자율 자아 · R1–R7 & Companion', en: 'Autonomous Self · R1–R7 & Companion' },
  title: { ko: 'Dolls: 단일 자아 · 다중 역할 Bot & Companion Mode', en: 'Dolls: Single Self, Bounded Roles & Companion Mode' },
  lead: {
    ko: '하네스에 장착된 단 하나의 자아(Mounted Doll)가 목적·채널·대상(Audience)에 따라 여러 경계 잡힌 Bot 역할로 투영됩니다. R3–R6 다중 봇 런타임과 Phase 2 Companion Mode(Dot/Muse 스타일 재사용형)는 기본 OFF 옵션으로 안전하게 제어됩니다.',
    en: 'One mounted Doll projects into multiple bounded Bot roles across channels and audiences. Both R3–R6 multi-bot runtimes and Phase 2 configurable Companion Mode (Dot/Muse reuse-first glue) stay safely gated behind default-OFF opt-in controls.',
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
        en: 'Every role starts in draft and deny-all mode. credentialRef must hold a secret or environment reference name; raw provider tokens are rejected fail-closed.',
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
            ['GET / PUT /v1/dolls/companion · GET /memory-drawer · GET /live-instruction', 'Companion Mode 8개 설정, Memory Drawer, Live Doll 지침 투영'],
            ['GET / PUT /v1/dolls/autonomy', '자율 실행 예산(0=무제한)·실행 횟수·간격·방해 금지 시간 조회 및 수정'],
            ['POST /v1/sessions/:id/incognito', '세션 단위 무저장(incognito) 전환 (채팅 body incognito 지원)'],
            ['GET / POST /v1/dolls/roles · PATCH /:id · POST /:id/{preview,status}', 'BotRole CRUD, 읽기 전용 투영 미리보기, 상태 전환'],
            ['GET / POST /v1/dolls/bindings · GET /connections/health', 'ChannelBinding 등록 및 연결별 health·429 백오프·서킷 상태'],
            ['GET /v1/dolls/budgets · PUT /v1/dolls/roles/:id/budget', '전역+역할별 예산 현황·미관측 비용 조회 및 역할 한도 설정'],
            ['PUT /v1/dolls/roles/:id/proactive-policy · GET /v1/dolls/proactive/{outbox,audit}', 'Proactive opt-in 정책, outbox·감사 로그 조회 및 수동 정산(reconcile)'],
            ['GET /v1/dolls/experience/candidates · POST /evidence · POST /candidates/:id/{approve,correct,revoke}', 'R7 검증된 경험 근거 기록, 승인 진화, 비파괴 교정·승인 취소'],
          ],
          en: [
            ['GET /v1/dolls/status · POST /v1/dolls/toggle', 'Inspect singleton mount state & mountEpoch, mount or unmount'],
            ['GET / PUT /v1/dolls/companion · GET /memory-drawer · GET /live-instruction', '8 Companion Mode toggles, Memory Drawer snapshot, and Live Doll instruction'],
            ['GET / PUT /v1/dolls/autonomy', 'Inspect and update autonomy budget (0=unlimited), runs, interval & quiet hours'],
            ['POST /v1/sessions/:id/incognito', 'Toggle session-level zero-persistence incognito (also supported per chat turn)'],
            ['GET / POST /v1/dolls/roles · PATCH /:id · POST /:id/{preview,status}', 'BotRole CRUD, read-only projection preview, and lifecycle status'],
            ['GET / POST /v1/dolls/bindings · GET /connections/health', 'ChannelBindings and per-connection health, 429 backoff & circuit state'],
            ['GET /v1/dolls/budgets · PUT /v1/dolls/roles/:id/budget', 'Inspect global+role budgets & unobserved costs, set per-role caps'],
            ['PUT /v1/dolls/roles/:id/proactive-policy · GET /v1/dolls/proactive/{outbox,audit}', 'Manage proactive opt-in policy, outbox/audit inspection & reconciliation'],
            ['GET /v1/dolls/experience/candidates · POST /evidence · POST /candidates/:id/{approve,correct,revoke}', 'Record typed evidence, approve evolution, correct or revoke non-destructively'],
          ],
        },
      },
    },
    {
      heading: { ko: '7. Companion Mode (Phase 2: Dot / Muse 재사용형 설정)', en: '7. Companion Mode (Phase 2: Dot / Muse Reuse-First)' },
      body: {
        ko: '별도의 신규 DB·스케줄러·음성 엔진을 중복 구축하지 않고, 기존 Doll 신념/저널/의도, Memory, Live Control, Cockpit, Yongyeon /mobile PWA를 얇게 묶습니다. 동적 <companion_cue>는 <user_request>에만 주입되므로 <system> 프롬프트 캐시는 바이트 단위로 불변입니다.',
        en: 'Reuses existing Doll beliefs/journal/intentions, Memory, Live Control, Cockpit, and Yongyeon /mobile PWA with zero duplicate DBs, schedulers, or voice engines. Dynamic <companion_cue> is injected strictly into <user_request> so <system> prompt caching stays byte-immutable.',
      },
      table: {
        headers: {
          ko: ['설정 키 (settings.json)', '기본값', '설명'],
          en: ['Config key (settings.json)', 'Default', 'Purpose'],
        },
        rows: {
          ko: [
            ['companion.enabled', 'false', 'Companion Mode 마스터 스위치'],
            ['companion.incognitoDefault', 'false', '전역 기본 무저장(incognito) 모드'],
            ['companion.recallCuesEnabled', 'true', '동적 <user_request>에 짧은 <companion_cue> 주입'],
            ['companion.conversationalHeartbeat', 'true', '자율 알림을 1~2문장 대화형 오프닝으로 전환'],
            ['companion.cadenceAdaptive', 'true', '미응답 핑 시 적응형 백오프(cadence_deferred) 적용'],
            ['companion.openingStyle', 'warm', 'warm | concise | playful'],
            ['companion.liveBindDoll', 'true', 'Live Control 음성 세션에 장착된 Doll 말투·신념 반영'],
            ['companion.collapseToolLogsInUi', 'true', 'Cockpit 채팅 내 <tool_call> 카드를 요약 토글로 접기'],
          ],
          en: [
            ['companion.enabled', 'false', 'Master toggle for Companion Mode'],
            ['companion.incognitoDefault', 'false', 'Global default zero-persistence incognito mode'],
            ['companion.recallCuesEnabled', 'true', 'Inject bounded <companion_cue> into dynamic <user_request>'],
            ['companion.conversationalHeartbeat', 'true', 'Prefer natural 1–2 sentence conversational heartbeat openings'],
            ['companion.cadenceAdaptive', 'true', 'Defer proactive pings adaptively (cadence_deferred) when unanswered'],
            ['companion.openingStyle', 'warm', 'warm | concise | playful'],
            ['companion.liveBindDoll', 'true', 'Bind mounted Doll voice style & beliefs into Live Control'],
            ['companion.collapseToolLogsInUi', 'true', 'Fold <tool_call> XML cards behind a compact toggle in Cockpit'],
          ],
        },
      },
      code: {
        label: 'Companion Mode CLI',
        content: `/doll companion                  # Show all 8 Companion Mode settings
/doll companion on               # Enable Companion Mode globally
/doll companion style playful    # Switch tone: warm | concise | playful
/doll incognito on               # Zero-persistence for current session only
/doll drawer                     # Inspect beliefs, intentions, journal & R7 candidates`,
      },
    },
    {
      heading: { ko: '8. 자율 실행 & 하트비트 예산 (/doll autonomy)', en: '8. Autonomy & Heartbeat Budget (/doll autonomy)' },
      body: {
        ko: '기존 하드코딩 기본값이던 자율 실행 정책을 CLI, API, Cockpit에서 직접 제어할 수 있습니다. dailyTokenBudget과 maxDailyAutonomousRuns에 0을 지정하면 무제한으로 동작하며, 방해 금지 시간(quietHoursEnabled)은 기본 false입니다. true로 켜면 비강제 정기 하트비트는 해당 시간대에 실행을 건너뛰어(quiet_hours_paused) 낮 예산을 아낍니다. 하트비트 응답 언어는 opts.locale, 현재 스코프, system.locale 순으로 결정되어 session.context.responseLocale에 반영되며 <system> 프롬프트는 그대로 유지됩니다.',
        en: 'Autonomy limits are configurable across CLI, API, and Cockpit. Setting dailyTokenBudget or maxDailyAutonomousRuns to 0 removes the cap (unlimited). quietHoursEnabled defaults to false; when enabled, non-forced scheduled ticks skip execution (quiet_hours_paused) to preserve daytime budgets. Heartbeat output language resolves from opts.locale, scoped locale, and system.locale into session.context.responseLocale while keeping <system> byte-immutable.',
      },
      code: {
        label: 'Autonomy CLI & API',
        content: `/doll autonomy show              # Inspect budget (default 120,000), runs & quiet hours
/doll autonomy budget 0          # 0 = unlimited daily token budget
/doll autonomy runs 0            # 0 = unlimited daily autonomous runs
/doll autonomy quiet on          # Skip scheduled runs during configured quiet hours
/doll autonomy quiet 23-8        # Set window (23:00–08:00) and enable quiet hours
/doll autonomy quiet off         # Disable quiet hours (default)`,
      },
    },
  ],
};
