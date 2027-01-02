import type { DocPage } from './docs';

export const MODEL_ROUTING_DOC_PAGE: DocPage = {
  slug: 'model-routing',
  group: 'start',
  eyebrow: { ko: '시작하기 · 모델 라우팅', en: 'Getting Started · Model Routing' },
  title: { ko: '동적 모델 라우팅 & 카탈로그 자동화', en: 'Dynamic Model Routing & Catalog Automation' },
  lead: {
    ko: '고정된 모델명 목록에 묶이지 않고 14개 내장 프로바이더와 커스텀 OpenAI 호환 엔드포인트 전체에서 최신 모델을 자동 수집·보강·검증·정렬해 역할별로 배정합니다.',
    en: 'Discover, enrich, verify, sort, and route the latest models across 14 built-in providers and any custom OpenAI-compatible endpoint — without hardcoded model presets.',
  },
  sections: [
    {
      heading: { ko: '1. 무하드코딩 · 프로바이더 독립 설계', en: '1. Provider-agnostic, zero-hardcoded design' },
      body: {
        ko: '정적 모델 리스트는 신규 모델이 출시될 때마다 빠르게 낡고, 구형 모델이나 폐기(deprecated) 모델이 계속 선택되는 문제를 만듭니다. Brain은 모든 프로바이더(Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, Perplexity, 로컬 Ollama, 커스텀 엔드포인트)를 하나의 데이터 기반 수명주기로 통합합니다.',
        en: 'Static model tables rot quickly whenever vendors ship new generations or deprecate older models. Brain runs every built-in provider (Gemini, OpenRouter, OpenAI, Anthropic, NVIDIA NIM, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, Perplexity, local Ollama) and custom OpenAI-compatible endpoint through one unified data-driven lifecycle.',
      },
      bullets: {
        ko: [
          '수동 지정(userOverrides)과 사용자가 고정한 전략(custom)은 항상 보존됩니다.',
          '기본 설정·위자드(brain init)·/key 등록·/model sync·24시간 백그라운드 갱신이 모두 같은 파이프라인을 공유합니다.',
          '오프라인이나 테스트 환경에서는 외부 호출 없이 기존 등록 카탈로그로 안전하게 폴백합니다.',
        ],
        en: [
          'Explicit userOverrides and custom-pinned slots are always preserved across syncs.',
          'Onboarding (brain init), /key registration, /model sync, and 24-hour background refresh all share one pipeline.',
          'Offline and test environments fall back cleanly to the local registry with zero blocking calls.',
        ],
      },
    },
    {
      heading: { ko: '2. 4단계 자동 수명주기', en: '2. Four-stage automated lifecycle' },
      table: {
        headers: {
          ko: ['단계', '역할', '핵심 안전 장치'],
          en: ['Stage', 'What happens', 'Key safeguards'],
        },
        rows: {
          ko: [
            ['1. Discovery', 'GET /models 계열 어댑터로 실제 API 키에서 접근 가능한 모델·컨텍스트·모달리티 수집', 'SSRF 검증, 키 미설정/오류 시 기존 모델 deprecated 미처리'],
            ['2. Auto-Enrich & Taxonomy', 'models.dev + OpenRouter + LiteLLM 디스크 캐시(6h TTL, 0 토큰)로 가격·출력한도·tier(1/2/3) 자동 보강', 'lyria/deep-research/antigravity-preview/computer-use/robotics 등 비채팅 모델을 other로 자동 분리'],
            ['3. Smart Auto-Probe', '동기화된 엔드포인트 범위의 미검증 채팅 모델을 최신 안정판 우선 라운드로빈으로 경량 검증', 'maxOutputTokens: 256 / 12s(thinking 모델 보호), 빈 응답은 unverified 유지, 404/403은 즉시 차단'],
            ['4. Routing & Self-Heal', '검증된 활성 모델 풀에서 역할별 최적 모델 배정 + 깨진 슬롯만 자동 복구', 'Gateway 5분 healthTimer에서 24h TTL 경과 시 비차단 1회 자동 갱신'],
          ],
          en: [
            ['1. Discovery', 'Protocol adapters fetch live models, token limits, and modalities accessible by your API key', 'SSRF-guarded URLs; skipped/unreachable/error responses never falsely deprecate existing models'],
            ['2. Auto-Enrich & Taxonomy', 'Disk-cached models.dev + OpenRouter + LiteLLM catalogs (6h TTL, 0 LLM tokens) fill pricing, limits, and inferred tier (1/2/3)', 'Non-chat specialists (lyria, deep-research, antigravity-preview, computer-use, robotics) are isolated as kind=other'],
            ['3. Smart Auto-Probe', 'Round-robin lightweight check on unverified chat models scoped strictly to synced endpoints, newest stable first', 'maxOutputTokens: 256 / 12s protects thinking models; empty replies stay unverified; 404/403 are quarantined'],
            ['4. Routing & Self-Heal', 'Computes dynamic role assignments from verified active models and heals only broken or deprecated slots', 'Gateway healthTimer triggers non-blocking refresh when last sync exceeds 24h'],
          ],
        },
      },
    },
    {
      heading: { ko: '3. 동적 전략, 3단계 파이프라인 & 역량 보호', en: '3. Dynamic strategies, 3-stage pipeline & capacity guards' },
      body: {
        ko: 'Brain은 4가지 전략 프로필에서 Planner · Worker · Verifier 3단계 역할과 5개 특화 슬롯(image, coding, reasoning, fast, blender)을 실시간으로 계산합니다.',
        en: 'Four dynamic strategy profiles compute Planner, Worker, Verifier, and five specialized task slots (image, coding, reasoning, fast, blender) directly from your active verified pool.',
      },
      table: {
        headers: {
          ko: ['전략', '목표', '선정 기준'],
          en: ['Strategy', 'Goal', 'Selection rule'],
        },
        rows: {
          ko: [
            ['balanced (권장)', '성능·비용·속도 균형', 'Planner/Verifier: 최신 Tier 1 · Worker: 일반 표준 Tier 2(lite 후순위) · Fast: Tier 3 최저가'],
            ['economy', '속도·비용 최우선', '전 슬롯을 검증된 최저가·경량 모델(Tier 3/2) 중심으로 배정'],
            ['flagship', '최대 추론·성능', '최고 역량·최신 세대 모델(기본 auto 정책에서 최신 preview 포함)을 Planner/Verifier에 배정'],
            ['local', '키 없는 오프라인 실행', '로컬 Ollama에 실제 설치된 모델만 사용해 3단계 파이프라인 구성'],
          ],
          en: [
            ['balanced (Recommended)', 'Balanced capability, cost & speed', 'Planner/Verifier: newest Tier 1 · Worker: standard Tier 2 (non-lite) · Fast: lowest-cost Tier 3'],
            ['economy', 'Lowest cost & latency', 'Routes all stages to the cheapest verified Tier 3/2 model'],
            ['flagship', 'Maximum reasoning power', 'Assigns highest-capacity, newest-generation model (including latest preview under auto policy)'],
            ['local', 'Zero-key offline execution', 'Uses locally installed Ollama models exclusively'],
          ],
        },
      },
      callout: {
        variant: 'wood',
        title: { ko: 'TPM 제약 · 로컬/compact 분류 보호', en: 'TPM constraints & local/compact capacity guards' },
        text: {
          ko: '원격 Tier 2(128k+) 모델과 대형 로컬 모델(>=20B, 64k+, Tier 1~2)은 standard(compactPromptMode: false)로 정상 취급하며, 소형 로컬(<=9B → Tier 3)·Tier 3·컨텍스트 65k 이하·TPM 32k 이하 모델만 compact로 분류합니다. 로컬 기본 타임아웃(120s), runtime num_ctx 기반 예산 캡(소형 6k~16k / 대형 24k~32k), Ollama minimal → reasoning_effort: "none" 매핑으로 로컬 에이전트 루프 안정성을 보장합니다.',
          en: 'Remote Tier 2 (128k+) models and large capable local models (>=20B, 64k+, Tier 1–2) resolve to standard capacity (compactPromptMode: false); only small local (<=9B → Tier 3), Tier 3, <=65k context, or <=32k TPM models use compact mode. Dedicated 120s local timeout defaults, runtime num_ctx soft-budget caps (6k–16k compact / 24k–32k large), and Ollama minimal → reasoning_effort: "none" keep local agent loops reliable.',
        },
      },
    },
    {
      heading: { ko: '4. 세대 점수 & Preview 기본 정책', en: '4. Generation scoring & preview policy' },
      body: {
        ko: '모델 ID의 semver 세대 점수(예: gemini-4-neon, gemini-3.8-flash, qwen/qwen3.8-flash, claude-sonnet-4-6, gpt-6.1-sol)를 추출해 구형 모델이 싸다는 이유만으로 상위 슬롯을 독점하지 않도록 합니다. 아직 가격이 카탈로그에 없는 Day-0 최신 모델도 balanced/flagship에서 Infinity 페널티 없이 정상 경쟁합니다.',
        en: 'Semantic generation scores extracted from model IDs prevent older models from winning strong/work roles solely because they are cheaper. Day-0 models whose pricing has not landed in public catalogs yet still compete fairly in balanced and flagship (only economy sorts strictly by lowest known cost).',
      },
      table: {
        headers: {
          ko: ['routing.allowPreview', 'balanced / economy', 'flagship', '설정 명령'],
          en: ['routing.allowPreview', 'balanced / economy', 'flagship', 'Command'],
        },
        rows: {
          ko: [
            ['auto (기본·권장)', '안정판(stable) 우선', '최신 preview 포함', '/model routing preview auto'],
            ['on', 'preview/exp 허용', 'preview/exp 허용', '/model routing preview on'],
            ['off', '안정판 우선', '안정판 우선', '/model routing preview off'],
          ],
          en: [
            ['auto (Default)', 'Prefer stable releases', 'Allow latest preview', '/model routing preview auto'],
            ['on', 'Allow preview/exp', 'Allow preview/exp', '/model routing preview on'],
            ['off', 'Prefer stable releases', 'Prefer stable releases', '/model routing preview off'],
          ],
        },
      },
    },
    {
      heading: { ko: '5. 종류별 카탈로그 정렬 & 동적 기본값', en: '5. Kind-grouped catalog sorting & dynamic defaults' },
      bullets: {
        ko: [
          '일관된 정렬 순서: /model list, listModels(), GET /v1/models, models.json 저장 순서가 모두 kind(chat → realtime → tts → stt → ...) → 활성 → verified → stable(preview 후순위) → 최신 세대순 → tier 오름차순으로 통일됩니다.',
          '빠른 탐색 UI: /model list는 종류별 섹션 헤더와 [T1/T2/T3] · [preview] 배지를 표시하며, /model <번호> 전환도 같은 순서를 따릅니다.',
          '동적 providerDefaults 병합: 정상·동일 메이저 세대의 큐레이션 슬롯은 유지하되, deprecated·누락·구세대 슬롯은 방금 동기화된 라이브 모델로 자동 교체합니다.',
          '위자드 & 키 즉시 연동: brain init(Step 1→2)와 /key <provider> <KEY>는 해당 엔드포인트를 즉시 동기화·검증하고 최신 파이프라인을 제안합니다.',
        ],
        en: [
          'Unified sort order: /model list, listModels(), GET /v1/models, and models.json persistence all sort by kind (chat → realtime → tts → stt → ...) → active → verified → stable before preview → newest generation → tier asc.',
          'Clear CLI scannability: /model list prints kind section headers plus [T1/T2/T3] and [preview] badges, and numeric switching (/model <n>) uses the exact same order.',
          'Dynamic providerDefaults merge: Healthy curated assignments in the same major generation are kept, while missing, deprecated, or older-major slots automatically upgrade to live candidates.',
          'Instant wizard & key sync: brain init (between Steps 1 and 2) and /key <provider> <KEY> automatically sync, enrich, and probe that endpoint before proposing your pipeline.',
        ],
      },
    },
    {
      heading: { ko: '6. 멀티벤더 · 로컬 통합 AI 라우팅 어드바이저', en: '6. Multi-vendor & local AI Routing Advisor' },
      body: {
        ko: '정적 스크립트 라우팅(0토큰·즉시·오프라인 기본값) 위에 옵트인 에이전트 판단 계층을 추가했습니다. 작업당 출력 토큰 효율, 실측 지연시간, 도구 스키마 준수율, 복수 클라우드와 로컬 Ollama 조합까지 한꺼번에 고려해 추천안과 슬롯별 근거를 제시합니다.',
        en: 'Layered on top of instant zero-token script routing, the opt-in AI Routing Advisor evaluates per-task token efficiency, live latency and tool-compliance telemetry, and cross-vendor or hybrid cloud+local combinations — returning a diff and per-slot rationale.',
      },
      table: {
        headers: { ko: ['옵션', '동작'], en: ['Option', 'Behavior'] },
        rows: {
          ko: [
            ['--scope multi (기본)', '설정된 모든 클라우드 프로바이더와 설치된 로컬 Ollama를 자유롭게 역할별로 조합'],
            ['--scope hybrid', '고난도 추론·코딩은 클라우드, 빠른 요약·프라이버시 작업은 로컬 Ollama 우선 조합'],
            ['--scope single', '단일 엔드포인트 내부 모델만으로 모든 역할 구성'],
            ['--goal balanced|coding|economy|flagship|privacy', '판단 목표 지정 (기본 balanced)'],
            ['--web (기본 OFF)', '공식 문서·벤치마크 검색 스니펫을 판단 근거에 추가 포함'],
            ['--apply (기본 dry-run)', '미리보기 diff 확인 후 실제 models.json에 strategy: "advisor"로 저장'],
          ],
          en: [
            ['--scope multi (Default)', 'Freely mixes all configured cloud providers and installed local Ollama models across roles'],
            ['--scope hybrid', 'Assigns heavy reasoning/coding to cloud and fast/private tasks to local Ollama when available'],
            ['--scope single', 'Restricts every role to a single endpoint'],
            ['--goal balanced|coding|economy|flagship|privacy', 'Guides the judge objective (default balanced)'],
            ['--web (Default OFF)', 'Adds official-doc and benchmark web snippets to the judge dossier'],
            ['--apply (Default dry-run)', 'Persists strategy: "advisor" + advisorMeta only after explicit confirmation'],
          ],
        },
      },
      callout: {
        variant: 'water',
        title: { ko: '결정적 가드레일 & 크로스 프로바이더 경계', en: 'Deterministic guardrails & cross-provider boundary' },
        text: {
          ko: 'Judge가 존재하지 않는 모델 ID나 비전 미지원 모델을 image 슬롯에 추천하면 결정적으로 거부·복구합니다. 또한 역할 배정은 벤더를 섞어 구성해도, 런타임 장애 시 다른 벤더로 데이터가 넘어가는 자동 폴백(models.allowCrossProviderFallback)은 기본 false(fail-closed)를 유지하고 안내 경고만 표시합니다.',
          en: 'Hallucinated IDs and non-vision picks for the image slot are deterministically rejected and healed from baseline. Cross-vendor role assignments are allowed in multi/hybrid scopes, while runtime cross-provider failover (models.allowCrossProviderFallback) stays fail-closed (false) by default with an advisory warning.',
        },
      },
    },
    {
      heading: { ko: '7. 주요 CLI & REST API 레퍼런스', en: '7. CLI & REST API reference' },
      code: {
        label: 'CLI / Slash Commands',
        content: `# View kind-grouped catalog (newest stable verified models at the top)
/model list
/model list --kind tts

# Sync, auto-enrich (0 tokens), smart-probe (default 5), and self-heal slots
/model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-enrich] [--prune]

# Inspect routing, preview policy, and auto-assign strategies
/model routing
/model routing preview <auto|on|off>
/model routing auto <on|off>
/model auto [balanced|economy|flagship|local] [--dry-run]

# Opt-in Multi-Vendor + Local AI Routing Advisor (dry-run by default)
/model advise [--scope multi|hybrid|single] [--goal balanced|coding|economy|flagship|privacy] [--web] [--judge ID] [--apply]
/model auto --ai [goal] [--scope multi|hybrid|single] [--apply]

# Cross-provider unified Thinking / Reasoning Effort (auto 400-fallback included)
/model thinking [auto|minimal|low|medium|high] [MODEL_ID]

# Inspect/reset runtime health & manage endpoints / overrides
/model health [reset [modelId]]
/model endpoint [list|add <name> <type> [baseURL]|remove <name>]
/model enrich [modelId|--missing] [--web] [--dry-run]
/model set-type <modelId> <kind>
/model feature [stt|tts|embedding|imageGen|video|realtime|decision|worldModel] [modelId|auto]`,
      },
      table: {
        headers: { ko: ['엔드포인트', '설명'], en: ['Endpoint', 'Purpose'] },
        rows: {
          ko: [
            ['GET /v1/models[?kind=...]', '정렬된 모델 카탈로그·엔드포인트·기능 슬롯·활성 모델 조회'],
            ['GET /v1/models/routing', '활성 전략, allowPreview 정책, 3단계 역할, 특화 슬롯 및 동적 프로필 요약'],
            ['POST /v1/models/routing', '전략 자동 배정(strategy), allowPreview(true|false|"auto"), autoSpecialized 변경'],
            ['POST /v1/models/routing/advise', '멀티벤더·로컬 AI 라우팅 어드바이저 실행 (미리보기 기본, apply=true 저장)'],
            ['POST /v1/models/sync', '벤더 동기화 + autoEnrich + 스마트 probe + autoHealSlots 실행'],
            ['POST /v1/models/enrich', '멀티 카탈로그 및 선택적 공식 문서 웹 검색(--web) 메타데이터 보강'],
          ],
          en: [
            ['GET /v1/models[?kind=...]', 'Sorted model catalog, endpoints, feature bindings, and active model'],
            ['GET /v1/models/routing', 'Active strategy, allowPreview policy, stages, specialized slots & dynamic profiles'],
            ['POST /v1/models/routing', 'Apply strategy, toggle allowPreview (true|false|"auto") or autoSpecialized'],
            ['POST /v1/models/routing/advise', 'Run multi-vendor + local AI Routing Advisor (dry-run default, apply=true persists)'],
            ['POST /v1/models/sync', 'Run vendor discovery + autoEnrich + smart probe + autoHealSlots'],
            ['POST /v1/models/enrich', 'Enrich missing specs via multi-catalog cache or opt-in official docs search'],
          ],
        },
      },
    },
  ],
};
