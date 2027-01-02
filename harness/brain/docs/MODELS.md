# Brain Model Subsystem Specification (Production Major Version)

---
- **문서 버전**: 2.2.2 (Enterprise Model Gateway, CostLedger & Automated Multi-Provider Catalog Lifecycle)
- **대상 레이어**: `src/models/`, `src/core/budget/cost-ledger.ts`, `config/models.json`
- **상위 연계**: [`docs/HARNESS.md`](./HARNESS.md)
- **핵심 목표**: 다중 LLM 프로바이더 추상화(`google`, `openai`, `nvidia`, `anthropic`, 로컬 `Ollama` 자동 탐지), 프로토콜 기반 실시간 벤더 카탈로그 동기화(`vendor-sync.ts`), 지능형 라우팅, 무중단 장애 폴백, `CostLedger` 실시간 비용 계량 및 하드 예산 상한, 스트리밍 및 취소 신호 전파
---

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

Brain Model Subsystem은 특정 AI 벤더나 단일 API에 종속되지 않는 **2계층 분리형 모델 게이트웨이(2-Layer Decoupled Model Gateway)**입니다.

현실에서는 **OpenRouter, Together AI, Groq, Nvidia NIM, AWS Bedrock**처럼 한 회사가 수십 개의 다양한 제조사(Anthropic, Meta, DeepSeek, OpenAI) 모델을 중계 서빙하는 복합 환경이 일반적입니다.  
따라서 Brain은 **서빙 엔드포인트(Serving Endpoints/Transports)**와 **논리적 모델 정의(Logical Models)**를 완전히 분리합니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Brain Harness Core                              │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ dispatch(modelId, prompt, options)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      ModelManager (Orchestrator)                       │
│ ────────────────────────────────────────────────────────────────────── │
│  • Logical Model Layer (모델별 티어, 컨텍스트 한도, 가격, 폴백 체인)    │
│  • Endpoint Router (해당 모델을 서빙하는 실제 엔드포인트/게이트웨이 매핑)│
│  • Fallback Mesh & Circuit Breaker (1차 실패 시 대체 모델/경로 핫스왑) │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ target endpoint & protocol
        ┌───────────────────────────┼───────────────────────────┐
        ▼                           ▼                           ▼
┌──────────────────┐        ┌──────────────────┐        ┌──────────────────┐
│  google-genai    │        │ openrouter (OAI) │        │ local-vllm (OAI) │
│ (Google Direct)  │        │ (Multi-Vendor Hub│        │ (Ollama/Offline) │
│ • gemini-3.8-flash│       │ • claude-3.5     │        │ • llama-3.1      │
│ • gemma-4-26b    │        │ • deepseek-r1    │        │ • qwen-2.5       │
└──────────────────┘        └──────────────────┘        └──────────────────┘
```

---

## 2. 프로바이더 통합 어댑터 인터페이스 (`IModelProvider`)

모든 프로바이더 구현체는 제조사 SDK의 차이점을 은닉하고 아래 인터페이스를 100% 만족해야 합니다.

```typescript
export interface ModelCallOptions {
  system?: string;
  temperature?: number;
  maxTokens?: number;
  stopSequences?: string[];
  signal?: AbortSignal; // 사용자 취소 및 가드레일 Abort 신호
  providerSpecific?: Record<string, any>;
}

export interface ModelUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  timeToFirstTokenMs?: number;
}

export interface ModelGenerationResult {
  text: string;
  finishReason: 'stop' | 'length' | 'content_filter' | 'abort' | 'error';
  modelId: string;
  provider: string;
  metrics: ModelUsageMetrics;
}

export interface IModelProvider {
  readonly providerId: string;
  initialize(config: Record<string, any>): Promise<void>;
  
  // 단일 호출
  generate(
    userPrompt: string,
    options?: ModelCallOptions
  ): Promise<ModelGenerationResult>;

  // 실시간 스트리밍 호출
  generateStream(
    userPrompt: string,
    options: ModelCallOptions,
    onChunk: (chunk: string) => void
  ): Promise<ModelGenerationResult>;
}
```

---

## 3. 지능형 라우팅 및 모델 계층화 (Model Routing & Tiering)

작업의 복잡도와 예산에 맞추어 모델을 3개 티어로 계층화하고, 런타임에 동적으로 라우팅합니다.

### 3.1 모델 티어 매트릭스

| 티어 | 대표 모델 | 특성 및 주 사용처 | 평균 지연시간 / 비용 |
| :---: | :--- | :--- | :--- |
| **Tier 1 (Flagship Reasoning)** | Claude 3.5 Sonnet, GPT-4o, Gemini 1.5 Pro | 아키텍처 설계, 다단계 플래닝, 복잡한 리팩토링, 보안 감사 | 2~5초 / High |
| **Tier 2 (High-Speed Workhorse)** | Gemini 1.5 Flash, GPT-4o-mini | 단일 파일 수정, 코드 설명, 린트 오류 교정, 툴 피드백 루프 | 0.5~1.5초 / Low |
| **Tier 3 (Local / Edge)** | Qwen 2.5 Coder 32B, Llama 3.1 8B (vLLM) | 로컬 오프라인 작업, 민감 사내 코드 분석, 단순 요약 | 로컬 자원 의존 / Zero API Cost |

### 3.2 작업 기반 동적 라우팅 (Task-Based Routing)
- **Plan Mode (`make-plan`)**: Tier 1 모델 강제 할당 (사고력 극대화).
- **Tool Observation Loop (Iteration > 0)**: 하네스 피드백 루프는 속도와 비용 절감을 위해 Tier 2 모델로 자동 다운시프트 지원.
- **Companion / Utility Mode**: 가벼운 Tier 2 또는 로컬 Tier 3 모델 매핑.

---

## 4. 장애 복구망 및 서킷 브레이커 (Fallback Mesh)

단일 프로바이더의 장애나 속도 제한(Rate Limit)이 전체 시스템의 다운타임으로 이어지지 않도록 메쉬형 폴백을 구성합니다.

```
 [Request to Primary Model: Claude 3.5 Sonnet]
                     │
                     ▼
             (HTTP 429 / 503?)
                     │
         ┌───────────┴───────────┐
      [No: OK]               [Yes: Fail]
         │                       │
         ▼                       ▼
    [Complete]        [Jittered Exponential Backoff (3 retries)]
                                 │
                     (Still failing after 3 retries?)
                                 │
                     ┌───────────┴───────────┐
                  [No: OK]               [Yes: Fail]
                     │                       │
                     ▼                       ▼
                [Complete]       [Hot-Swap to Secondary Model: Gemini 1.5 Pro]
                                             │
                                             ▼
                                     (HTTP 429 / 503?)
                                             │
                                 ┌───────────┴───────────┐
                              [No: OK]               [Yes: Fail]
                                 │                       │
                                 ▼                       ▼
                            [Complete]       [Emergency Fallback: GPT-4o]
```

- **Circuit Breaker 연동**: 특정 프로바이더에서 1분 내 에러율이 50%를 초과하면 해당 프로바이더를 일시 격리(Circuit Open, 60초)하고 즉시 보조 프로바이더로 트래픽 우회.

---

## 5. 실시간 토큰 및 비용 계량 (Cost Accounting)

`models/registry.json`에 정의된 1K 토큰당 단가를 바탕으로 세션 및 턴별 비용을 소수점 6자리까지 정밀 계산합니다.

### 5.1 단가 정의 레지스트리 (`models/registry.json`)
```json
{
  "models": {
    "gemini-1.5-pro": {
      "provider": "gemini",
      "modelName": "gemini-1.5-pro-latest",
      "contextWindow": 1048576,
      "pricing": {
        "inputPer1M": 3.50,
        "outputPer1M": 10.50,
        "cachedInputPer1M": 0.875
      }
    },
    "claude-3-5-sonnet": {
      "provider": "anthropic",
      "modelName": "claude-3-5-sonnet-20241022",
      "contextWindow": 200000,
      "pricing": {
        "inputPer1M": 3.00,
        "outputPer1M": 15.00,
        "cachedInputPer1M": 0.30
      }
    }
  }
}
```

---

## 6. 스트리밍 및 AbortSignal 제어 (Streaming Control)

1. **취소 전파 (Cancellation Propagation)**: 사용자가 터미널에서 `Ctrl+C`를 누르거나 웹에서 [중단]을 클릭하면, `AbortController.abort()`가 즉시 하네스 $\rightarrow$ 모델 어댑터 $\rightarrow$ 원격 HTTP 커넥션까지 도달하여 불필요한 토큰 낭비를 원천 차단.
2. **청크 버퍼링**: 가드레일 실시간 인터셉터([`docs/HARNESS.md`](./HARNESS.md#5))가 청크를 가로채어 검증할 수 있도록 `onChunk` 콜백 파이프라인 제공.

---

## 7. 벤더 모델 카탈로그 실시간 동기화 & 엔드포인트 관리 (`src/models/vendor-sync.ts`)

Brain은 모델명을 코드에 하드코딩하지 않고, 엔드포인트 프로토콜 어댑터(`VendorDiscoveryRegistry`)를 통해 실제 벤더 API에서 모델 목록과 스펙을 조회하여 사용자 레지스트리(`~/.brain/config/models.json`)를 **비파괴적으로 동기화**합니다.

### 7.1 프로토콜별 디스커버리 어댑터
| 어댑터 | 대상 엔드포인트 | 조회 엔드포인트 및 추출 메타 |
| :--- | :--- | :--- |
| **`google`** | `type: "google"` | `GET /v1beta/models` (페이지네이션 + `generateContent` 필터) → `inputTokenLimit`, `outputTokenLimit` |
| **`openrouter`** | `openrouter` / `openrouter.ai` | `GET /api/v1/models` → `context_length`, `pricing` (`inputPer1M`/`outputPer1M`), `supportsVision`, `supportsTools` |
| **`anthropic`** | `type: "anthropic"` | `GET /v1/models` → 활성 모델 목록, `display_name`, 토큰 제한 |
| **`ollama`** | `ollama` / `:11434` | `GET /api/tags` + `POST /api/show` → 로컬 설치 모델, `parameterCountB`, Modelfile `num_ctx`(`ollamaNumCtx`, `model_info.context_length`보다 우선), `vision`/`tools`/`thinking` 감지 |
| **`openai-compatible`** | `openai`, `nvidia`, 커스텀 OpenAI 호환 | `GET <baseURL>/models` → 활성 모델 및 선택적 컨텍스트/단가 메타 (vLLM/LM Studio/Groq/사내 게이트웨이 자동 지원) |

- **SSRF 방어 & 로컬 허용**: 원격 `discoveryUrl`은 `assertSafePublicUrl()`로 검증하며, 로컬 루프백(`localhost`/`127.0.0.1`)은 `ollama`·`isLocal` 엔드포인트에 한해 허용합니다.
- **비채팅 유틸리티 필터 (`isChatCapableModelId`)**: 임베딩(`embed*`), 리랭커(`rerank*`), 음성/이미지 생성 전용(`whisper`, `tts`, `dall-e`, `imagen`, `nvclip`) 모델은 신규 자동 등록 대상에서 제외합니다.

### 7.2 비파괴 머지 & 커스텀 보호 원칙
1. **커스텀 & 오버라이드 보존**: `/model add`로 추가한 모델(`origin: "custom"`)과 `/model set`으로 수정한 필드(`userOverrides`)는 벤더 동기화 시 덮어쓰지 않으며 `--prune`에서도 보호됩니다.
2. **라우팅 구조 불변**: `default`, `stages`, `specialized`, `presets`, `pipelinePresets`는 동기화 과정에서 임의로 덮어쓰지 않으며, 이를 참조하는 모델은 `--prune` 시에도 삭제되지 않습니다.
3. **안전한 장애·오프라인 처리**: API 키 미설정(`skipped`), 로컬 서버 미실행(`unreachable`), HTTP 오류(`error`), 빈 목록 반환 시에는 기존 모델을 절대 `deprecated` 처리하지 않습니다.
4. **소프트 비활성화 & 폴백 자동 제외**: 정상 응답(`status === "ok"`)에서 더 이상 제공되지 않는 모델은 `vendorStatus: "deprecated"`로 마킹되어 `FallbackRouter` 및 `_buildDynamicFallbackHops()`에서 자동 제외됩니다(벤더가 다시 제공하면 `available`로 자동 복구).

### 7.3 명령어 및 REST API
- **슬래시 / CLI**:
  - `/model sync [vendor] [--dry-run] [--no-add-new] [--prune] [--limit N] [--filter text] [--all]` (CLI: `brain model sync ...`)
  - `/model endpoint [list | add <name> <type> [baseURL] ... | remove <name> [--force]]` (CLI: `brain model endpoint ...`)
- **REST API**:
  - `GET /v1/models/routing`, `POST /v1/models/routing`: 현재 라우팅 요약 조회, 동적 전략 자동 배정(`balanced`/`economy`/`flagship`/`local`) 및 `autoSpecialized` 토글
  - `POST /v1/models/sync`: 벤더 동기화 실행 (`dryRun`, `endpoints`/`endpoint`, `addNew`, `prune`, `filter`, `limit`)
  - `GET /v1/models/endpoints`, `POST /v1/models/endpoints`, `DELETE /v1/models/endpoints/:name`: 벤더 엔드포인트 조회·추가·수정·삭제 (`?force=true`)

---

## 8. 역량 기반 동적 라우팅 프로필 & 투명 특화 분류 (`src/models/routing-profiles.ts`, `src/models/task-classifier.ts`)

1. **정적 프리셋 제거 & 동적 전략 (`balanced` / `economy` / `flagship` / `local`)**:
   - `config/models.json`의 중복 정적 `presets`/`pipelinePresets` 없이, 현재 API 키가 설정되고 `vendorStatus !== 'deprecated'`인 활성 모델 풀에서 `tier`, `pricing`, `contextWindow`, `supportsVision` 스펙 기준으로 `strong`·`work`·`fast`·`vision` 4역할을 자동 산출합니다(`/model auto [strategy] [--dry-run]`).
   - 사용자가 직접 `presets`/`pipelinePresets`를 넣은 경우에는 기존 커스텀 프리셋을 그대로 우선 사용합니다.
2. **특화 모델(`specialized`) 선택 기준 명시 및 토글 (`routing.autoSpecialized`)**:
   - **1순위**: 명시적 `[image]`, `[coding]`, `[reasoning]`, `[fast]`, `[blender]` 태그 / `--task` 플래그
   - **2순위**: 멀티모달 이미지 첨부 시 자동 `image` 슬롯 라우팅
   - **3순위 (`autoSpecialized: true`일 때만)**: `IntentDictionary` 및 `SPECIALIZED_TASK_CRITERIA` 5개 슬롯 휴리스틱 매칭 (`/model routing auto off`로 수동 태그·이미지만 사용하도록 전환 가능)
   - `getStageModel()` 및 `getSpecializedModel()`도 `vendorStatus === 'deprecated'` 모델을 자동 우회합니다.

---

## 9. 멀티모달 이미지 도구 & OpenAI 호환 비즈니스 AI 서비스 API (`src/models/image-gen.ts`, `src/server/routes/openai-compat-routes.ts`)

1. **로컬 이미지 읽기 & 프로토콜 기반 이미지 생성**:
   - `file.readImageAsync(filePath)`: 워크스페이스 내 `.png/.jpg/.jpeg/.webp/.gif` 파일을 안전하게 읽어 `_visionImage`로 VLM 컨텍스트에 첨부.
   - `system.generateImageAsync(prompt, ...)`: 설정된 Google Gemini/Imagen 또는 OpenAI 호환 엔드포인트로 이미지를 생성·저장하고 `_turnOutboundAttachments`로 API/웹/메신저에 자동 첨부.
2. **비즈니스 AI 서비스 API (`OpenAI` 호환 + 멀티테넌트 인증/쿼터)**:
   - `POST /v1/chat/completions`: `brain_mode: "agent"`(하네스 풀 루프) 및 `"direct"`(직접 LLM 메시 호출) 모두 지원하며, `stream: true` SSE·멀티모달 `image_url`·`response_format`·테넌트 격리 세션(`api-<tenantId>-<sessionId>`)·토큰 쿼터 차감을 제공.
   - `POST /v1/images/generations`, `GET /v1/openapi.json`: 이미지 생성 및 OpenAPI 3.1 스펙 엔드포인트 제공.
   - `POST /v1/sessions/:id/chat*` 및 `POST /v1/agent/jobs`도 `images[]`와 `model` 파라미터를 지원하며 웹 콕핏 채팅창 파일 첨부·`Ctrl+V` 붙여넣기·드래그앤드롭과 연동됩니다.
## Current BASIC quality routing (v2.0.10)

`harness.adaptiveExecution` defaults to `true`. BASIC normally uses the configured worker/default or specialized baseline model. Complex multi-step entry can select the planner; fresh screen/image evidence, uncertain desktop outcomes, higher-risk tool completions, repeated failures or repeated read/no-progress observations can select the verifier (or configured available vision model). Each choice uses the next existing reasoning call, not a separate inference or mandatory PLAN pipeline, and is bounded to four quality decisions per segment. The normal baseline resumes after the evidence is consumed. Health/circuit fallback is separate from quality routing.

Inline model/task flags, API and async job model overrides, and explicit manual session model pins are respected. Default/profile-derived models and pipeline worker assignments are not explicit pins; choosing a pipeline preset clears the manual pin. Unavailable models retain existing availability fallback behavior. Explicit PLAN mode and unattended Dolls retain their previous routing and budget/permission rules. See [Configuration](CONFIG.md) and [Adaptive Context Policy](ADAPTIVE_CONTEXT_POLICY.md) (the latter is a separate unimplemented proposal).


### Provider boundaries

See [per-feature provider policy](CONFIG.md#per-feature-provider-policy) for explicit selection, endpoint-scoped automatic fallback, capability-aware media adapters, and embedding compatibility. The Google adapter remains available; credential presence alone does not authorize cross-provider fallback.

---

## 10. Model Taxonomy v2, 4-Tier Multi-Modal Vendor Sync & Feature Slots (`src/models/taxonomy.ts`)

`models.json` `schemaVersion: 2`부터 모든 모델은 채팅 전용으로 가정하지 않고 `kind` / `runtime` / `modalities` / `classification` 메타데이터를 함께 보관합니다.

### 10.1 모델 타입(`kind`) 및 런타임(`runtime`) 분류
- **`kind`**: `chat`, `embedding`, `stt`, `tts`, `image-gen`, `video-gen`, `realtime`, `rerank`, `moderation`, `decision`, `world-model`, `other`
- **`runtime`**: `cloud`, `local-http` (Ollama/vLLM 등), `local-cli` (`edge-tts`/Whisper CLI), `os` (`windows-sapi`/`say`/`espeak`), `browser` (Web Speech API)
- **`modalities`**: `{ input: ('text'|'image'|'audio'|'video'|'pdf')[], output: ('text'|'image'|'audio'|'video'|'embedding')[] }`
- **채팅 라우팅 보호 가드**: `FallbackRouter.buildCandidateChain` (`isChatModel`)과 `routing-profiles.ts` (`buildCandidates`)는 `kind !== 'chat'` 모델을 자동 폴백·동적 프로필 후보에서 제외합니다.

### 10.2 4-Tier 분류 우선순위 (`classifyModel` in `src/models/taxonomy.ts`)
`vendor-sync.ts`는 더 이상 비채팅 모델을 일괄 드롭(`NON_CHAT_MODEL_RE`)하지 않고, `SYNCABLE_MODEL_KINDS` 전체를 아래 4단계 우선순위로 분류해 동기화합니다.

1. **Tier 0 — 사용자 오버라이드 (`user`)**: `/model set-type <id> <kind>`로 지정한 `userOverrides.kind` (동기화·`--prune` 시 최우선 보호)
2. **Tier 1 — 벤더 네이티브 API (`vendor-api`)**:
   - OpenRouter: `GET /api/v1/models?output_modalities=all`의 `architecture.input_modalities` / `output_modalities`
   - Google Gemini: `supportedGenerationMethods` (`generateContent`, `embedContent`, `bidiGenerateContent`, `predict`)
   - Ollama: `/api/show`의 `capabilities` (`completion`, `vision`, `tools`, `thinking`, `embedding`)
3. **Tier 2 — 원격 오픈 카탈로그 (`remote-catalog`)**: `https://models.dev/api.json` (6시간 TTL 캐시, SSRF 검증, 오프라인/실패 시 자동 스킵; `BRAIN_MODEL_CATALOG_REMOTE=false`로 비활성화 가능)
4. **Tier 3 — 내장 시드 카탈로그 (`seed-catalog`)**: `BUILTIN_SEED_RULES` (주요 OpenAI/Google/Anthropic/Groq/Ollama 멀티모달·임베딩·음성 모델 사전 정의)
5. **Tier 4 — 결정적 휴리스틱 (`heuristic`)**: 모델 ID 패턴 기반 최후 분류

### 10.3 기능별 모델 슬롯 (`features.*`) 및 CLI 명령어
채팅용 `stages` / `specialized`와 별도로 비채팅·특수 기능 슬롯 `features` (`stt`, `tts`, `embedding`, `imageGen`, `video`, `realtime`, `decision`, `worldModel`)을 관리합니다.
- `/model list --kind <kind>`: 특정 타입 모델만 필터 조회 (`[endpoint/kind]` 배지 표시)
- `/model set-type <modelId> <kind>`: 모델 타입을 수동 교정하고 `userOverrides`로 잠금
- `/model feature [stt|tts|embedding|imageGen|video|realtime|decision|worldModel] [modelId|auto]`: 기능 슬롯별 모델 바인딩 조회·변경 (`decision` 슬롯은 `decision` 전용 모델과 경량 `chat` 모델 모두 허용, `worldModel`은 `world-model`/`video-gen` 허용)
- 로컬 엔진(`origin: "local-engine"`) 및 `features.*`에서 참조 중인 모델은 `vendor-sync --prune` 시 자동 보호됩니다.

### 10.4 멀티 카탈로그·웹검색 메타데이터 보강 (`src/models/metadata-enricher.ts`)
- **디스크 캐시 멀티 오픈 카탈로그**: `models.dev/api.json` + OpenRouter 공개 `/api/v1/models?output_modalities=all` + LiteLLM `model_prices_and_context_window.json` + Hugging Face `/api/models/<org>/<repo>`를 `~/.brain/data/cache/model-catalogs.json` (6시간 TTL)으로 교차 병합합니다.
- **명시적 공식 문서 웹 보강**: `/model enrich [modelId|--missing] [--web] [--dry-run] [--refresh]` 또는 `POST /v1/models/enrich` 실행 시 공식 도메인(`ai.google.dev`, `platform.openai.com`, `docs.anthropic.com`, `openrouter.ai`, `huggingface.co`, `ollama.com`, `docs.nvidia.com` 등) 우선 검색으로 결측 컨텍스트·출력 한도·단가를 추출하고 `metadataEnrichment.{source, sourceUrl, verifiedAt}`를 기록합니다(`userOverrides` 절대 보존).

### 10.5 프로바이더별 런타임 TPM/RPM 자동 학습 (`src/models/rate-limit-observer.ts`)
- **HTTP 응답 헤더 실측**: `OpenAICompatibleProvider`(`.withResponse()`)와 `AnthropicProvider`가 `x-ratelimit-*` 및 `anthropic-ratelimit-*` 헤더를 파싱해 `data/model-health.json`의 `rateLimits` (`source: 'header'`)에 자동 저장합니다.
- **헤더 미제공 프로바이더 AIMD 추정**: Google Gemini 등 헤더가 없는 프로바이더에서 `429`가 발생하면 직전 60초 누적 소비량(`TpmPacer.getConsumedTpm`)의 85%로 유효 TPM 상한을 동적 추정(`source: 'aimd'`)하고, 정상 호출이 이어지면 완만하게 상향(+5%/2분)합니다(수동 `tpmLimit` 및 `header` 실측값은 덮어쓰지 않음).
- **통합 역량 해석 및 총 토큰 페이싱**: `ModelManager.getModelCapabilities(id)`가 `modelHealthStore.getObservedRateLimits(id)`를 `resolveModelCapabilities()`에 주입해 `contextWindow`, `maxOutputTokens`, 유효 `tpmLimit`/`rpmLimit`을 단일 경로로 산출합니다(`userOverrides` 우선, 정적·실측값이 모두 양수면 `Math.min`, 유효 TPM `<= 32,000`이면 자동으로 `capacityClass: 'compact'` 적용). `ModelManager.getEffectiveTpmLimit` / `getEffectiveRpmLimit`은 이 해석 결과를 그대로 참조해 `TpmPacer`, `FallbackRouter`, `Elastic Context`에 연결하며, `_finalizeUsage()`는 프롬프트 토큰만이 아닌 **`totalTokens` (`prompt + completion`)** 기준으로 TPM 소비량을 기록합니다.

### 10.6 기본 내장 프로바이더(14종) 및 기본 모델 카탈로그 (`config/models.json`)
- 배포 기본 `config/models.json`이 `schemaVersion: 2`로 상향되어 채팅 + 멀티모달(`stt`, `tts`, `embedding`) 시드 모델과 `features` 슬롯, `providerDefaults`를 기본 포함합니다.
- 기본 내장 프로바이더는 기존 6종(`google`, `openrouter`, `openai`, `anthropic`, `nvidia`, `ollama`)에 주요 OpenAI 호환 프로바이더 8종(**`groq`**, **`deepseek`**, **`xai`**, **`mistral`**, **`together`**, **`fireworks`**, **`cerebras`**, **`perplexity`**)을 더해 총 **14종**으로 확장되었습니다.
- 각 신규 프로바이더의 API 키는 `settings.json` (`keys.<provider>`)과 환경변수(`GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`, `TOGETHER_API_KEY`, `FIREWORKS_API_KEY`, `CEREBRAS_API_KEY`, `PERPLEXITY_API_KEY`)에 일괄 연동되며, `/model sync` 및 `/model enrich` 실행 시 사용자 수동 오버라이드(`userOverrides`)를 보존하면서 최신 카탈로그로 갱신할 수 있습니다.

### 10.7 스트리밍 타임아웃 예산 및 핀 모델 라우팅 가드 (`src/models/index.ts`, `src/core/engine/engine.ts`)
- **스트리밍 홉별 타임아웃 강제**: `ModelManager.generateStream()`도 `generate()`와 동일하게 전체 `turnTimeoutMs` 잔여 시간과 홉별 `getEffectiveTimeoutMs(currentModelId, i > 0, remainingMs)`를 적용해 느린 스트림 홉에서 전체 턴이 무한 대기하지 않고 다음 폴백 후보로 전환됩니다.
- **핀 모델 우선 및 멀티모달 컨텍스트 전달**: `engine.ts`는 `--model` 플래그나 세션 핀 모델이 활성 상태일 때 자동 전문 라우팅(`specialized_routing`)을 실행하거나 오해의 소지가 있는 진행 이벤트를 발행하지 않으며, `session.context.pendingImages` 여부를 `hasImages`로 라우터에 전달해 비전 가능 모델 선택 정확도를 유지합니다.
- **동적 컨텍스트 경계 연동**: `resolveModelCapabilities()`에서 산출된 `maxOutputTokens`와 유효 `tpmLimit`은 [`ELASTIC_CONTEXT.md`](ELASTIC_CONTEXT.md)의 `resolveSoftBudget()` 및 `resolveModelCompactionPolicy()`에 직접 연결되어 출력 여유 공간 확보 및 프로그레시브 압축 임계치를 모델별로 자동 조정합니다.

---

## 11. 프로바이더 무관 카탈로그 자동화, 세대·프리뷰 인식 라우팅 & 동적 기본값 (`src/models/model-scoring.ts`)

고정 모델명 목록이 시간이 지나며 낡는 문제를 없애기 위해, 14개 내장 프로바이더와 커스텀 OpenAI 호환 엔드포인트 모두가 동일한 **4단계 자동 수명주기**를 탑니다.

### 11.1 4단계 자동 수명주기
1. **Discovery (`vendor-sync-adapters.ts`)**: `GET /models` 계열 어댑터로 실제 API 키에서 접근 가능한 모델·토큰 한도·모달리티·`createdAt`을 수집합니다.
2. **Taxonomy & Multi-Catalog Auto-Enrich (`taxonomy.ts`, `vendor-sync-merge.ts`, `catalog-sync-ops.ts`)**:
   - `lyria-*`, `deep-research-*`, `antigravity-preview-*`, `computer-use`, `robotics`, `customtools` 등 특수 비채팅 모델은 `other`로 분류해 일반 채팅 라우팅 오염을 차단합니다.
   - 기존 모델의 `kind`가 동일해도 더 높은 신뢰도(`vendor-api/high`, `remote-catalog/high`)로 `classification`을 승격합니다.
   - `models.dev` + OpenRouter + LiteLLM 디스크 캐시(6시간 TTL, 0 LLM 토큰)로 결측 `pricing`/`contextWindow`/`maxOutputTokens`를 자동 보강하고, `inferModelTier()`로 `tier(1|2|3)`를 데이터 기반으로 재계산합니다(`userOverrides` 절대 보존).
   - `capabilities.ts`에서 원격 `tier: 2`(128k+) 모델 및 대형 로컬 모델(`>=20B`, `>=64k` 컨텍스트, `tier <= 2`)은 `standard`(`compactPromptMode: false`)로 분류하며, 소형 로컬(`<=9B` → Tier 3)·`tier >= 3`·`<= 65k`·`TPM <= 32k`만 `compact`로 제한합니다. 로컬(`isLocal`) 기본 타임아웃은 `120s`(`localTimeoutMs`)로 분리하고, `slot-inspector.ts`는 `ollamaNumCtx`/`OLLAMA_CONTEXT_LENGTH` 기준(`×0.78`, 소형 최대 `16k` / 대형 최대 `32k`) 또는 미지정 시 안전 상한(소형 `6k` / 대형 `24k`)으로 로컬 예산을 제한합니다.
3. **Endpoint-Scoped Smart Auto-Probe (`catalog-sync-ops.ts`)**:
   - 동기화된(`status === 'ok'`) 엔드포인트 범위 내에서만 미검증 채팅 모델을 최신 안정판 우선 라운드로빈으로 검사합니다(타 엔드포인트 누수 차단).
   - 사고(thinking) 모델이 토큰 부족으로 빈 응답을 반환하지 않도록 프로브 한도를 **`maxOutputTokens: 256` / `12s`**로 두고, 빈 응답은 영구 `non_chat` 격리 대신 `unverified`로 유지합니다.
4. **Dynamic Routing & Self-Healing (`routing-profiles.ts`, `routing-controls.ts`)**:
   - `healUnavailableRoutingSlots()`가 `deprecated`/`account_unavailable`/`non_chat`/누락 슬롯만 라이브 후보로 자동 치유합니다.
   - `apps/gateway/src/daemon.ts`의 5분 `healthTimer`에서 `ensureCatalogFreshAsync({ maxAgeMs: 24h, probeLimit: 3 })`를 비차단으로 호출해 카탈로그 신선도를 유지합니다.

### 11.2 세대 점수·프리뷰 정책·미가격 Day-0 모델 처리
- **세대 파싱 (`extractModelGenerationScore`)**: `gemini-4-neon`, `gemini-3.8-flash`, `qwen/qwen3.8-flash`, `claude-sonnet-4-6`, `gpt-6.1-sol`, `deepseek-v4.1` 등에서 semver 세대 점수를 추출합니다(`-latest` 별칭은 `3.05`, `tier1` 같은 단어 접미사나 `.8` 소수 꼬리는 제외).
- **프리뷰 정책 (`routing.allowPreview`)**:
  - `auto` (기본/권장): `balanced`/`economy`는 안정판(`stable`) 우선, `flagship`은 최신 `preview` 허용
  - `on`: 모든 전략에서 `preview`/`exp`/`beta` 허용
  - `off`: 모든 전략에서 안정판 우선
  - 전환: `/model routing preview <auto|on|off>` 또는 `POST /v1/models/routing { "allowPreview": true|false|"auto" }`
- **Day-0 미가격 & 경량 보호**: `balanced`/`flagship`에서는 미가격 최신 모델이 `Infinity` 페널티로 구형에 밀리지 않으며(`economy`/`fast`만 최저가 우선), `isLightTierModel()`로 `lite`/`mini`/`haiku`가 `balanced`의 `worker` 역할을 빼앗지 않도록 보호합니다.

### 11.3 종류별 카탈로그 정렬 & 동적 `providerDefaults` 병합
- **정렬 기준 (`compareCatalogModels`)**: `listModels()`, `/model list`, `GET /v1/models`, `models.json` 저장 순서가 모두 **`kind` (`chat`→`realtime`→`tts`→`stt`→...) → 활성 → `verified` → `stable`(preview 후순위) → 최신 세대순 → `tier` 오름차순**으로 통일됩니다. `/model list`는 종류별 섹션 헤더와 `[T#]`/`[preview]` 배지를 표시하며 번호 전환(`/model <n>`)도 동일 순서를 사용합니다.
- **동적 기본값 병합 (`resolveMergedProviderDefaults`)**: 정상·동일 메이저 세대의 큐레이션 슬롯은 유지하고, `deprecated`/누락/구세대 슬롯만 라이브 후보로 자동 대체합니다. 정적 기본값의 `gemini-3.1-pro`도 `gemini-pro-latest`로 갱신되었습니다.
- **온보딩·키 등록 자동 연동**: `/key <provider> <KEY>` 및 `brain init`(Step 1→2 사이)가 테스트 환경을 제외하고 해당 엔드포인트에 `sync + enrich + probe`를 자동 실행한 뒤 라이브 파이프라인을 제안합니다(오프라인 시 기존 카탈로그 폴백).

### 11.4 멀티벤더·로컬 통합 AI 라우팅 어드바이저 (`src/models/routing-advisor.ts`)
정적 스크립트 라우팅(0토큰·즉시·오프라인 기본값)만으로 판단하기 어려운 **작업당 출력 토큰 효율, 실측 응답 지연·도구 스키마 준수율, 복수 클라우드+로컬 조합**을 위해 옵트인 에이전트 판단 계층을 제공합니다.

- **증거 자료 수집 (`buildAdvisorCandidateDossier`)**:
  - `scope`: `multi`(설정된 모든 클라우드 + 설치된 로컬 Ollama), `hybrid`(클라우드 추론 + 로컬 경량/프라이버시), `single`(단일 엔드포인트)
  - 수집 항목: 카탈로그 스펙(`pricing`, `contextWindow`, `maxOutputTokens`, `vision`/`tools`/`reasoning`, `preview`, `generationScore`) + `model-health.json` 실측 텔레메트리(`avgLatencyMs`, `breakerState`, `failureCount`, `okCount`, `schemaBreachStreak`, `tpmLimit`)
  - 선택적 웹 검색(`--web` / `useWeb: true`, 기본 `false`): `getWebEnrichHooks()?.searchWeb`로 공식 문서(`OFFICIAL_MODEL_DOC_DOMAINS`) 우선 스니펫을 수집해 판단 근거에 포함
- **판단 모델(Judge) 선정 & 결정적 가드레일**:
  - 연결된 `verified`·`CLOSED` 최상위 모델을 Judge로 자동 선정(`--judge <id>`로 수동 지정 가능)
  - Judge가 반환한 JSON의 모든 슬롯을 후보 목록·단일 스코프·`image` 비전 지원 여부로 결정적 검증하여 환각 ID/비호환 모델을 즉시 거부하고 베이스라인으로 복구
  - Judge 호출 실패나 파싱 실패 시에도 결정적 베이스라인으로 안전하게 폴백(`fallbackUsed: true`)
- **크로스 프로바이더 경계**: `multi`/`hybrid` 역할 배정은 자유롭게 벤더를 섞어 구성할 수 있지만, 런타임 장애 시 타 벤더로 데이터가 넘어가는 자동 폴백(`models.allowCrossProviderFallback`)은 기본 `false`(fail-closed)를 유지하고 안내 경고만 출력합니다.
- **진입점 (기본 dry-run 미리보기 → 명시적 적용)**:
  - CLI/메신저: `/model advise [--scope multi|hybrid|single] [--goal balanced|coding|economy|flagship|privacy] [--web] [--judge <id>] [--apply]` (별칭: `/model auto --ai ...`)
  - 위자드: `brain init` Step 2의 **`[4] AI 라우팅 어드바이저`** (미리보기 확인 후 적용)
  - REST API: `POST /v1/models/routing/advise` (`scope`, `goal`, `endpoint`, `judgeModel`, `useWeb`, `apply`)

### 11.5 전 프로바이더 통합 Thinking / Reasoning Effort 제어 (`src/models/reasoning-effort.ts`)
각 벤더가 서로 다른 파라미터 이름을 쓰더라도 단일 설정(`auto | minimal | low | medium | high`)으로 사고(thinking) 강도를 통합 제어합니다.
- **우선순위**: 호출 `options.config.reasoningEffort` → 모델별 `modelSettings[id].reasoningEffort` → 전역 `defaults.reasoningEffort` → `auto` 역할 힌트(`probe`/`fast`/`summary`→`minimal`, `heartbeat`/`doll`→`low`, `worker`/`default`→`medium`, `planner`/`verifier`/`coding`/`reasoning`→`high`).
- **벤더별 매핑**:
  - Google Gemini 3/4/`helium`: `thinkingConfig.thinkingLevel` (`MINIMAL`~`HIGH`) / Gemini 2.5: `thinkingBudget` (`0`/`1024`/`4096`/`16384`) / Gemma 등 비추론 모델 생략
  - OpenAI 공식(`o*`, `gpt-5/6`): `reasoning_effort` / OpenRouter: `reasoning.effort` / Ollama OpenAI 호환(`:11434` / `isLocal`): `supportsReasoning === true`일 때 `minimal`→`reasoning_effort: "none"`, `low|medium|high`는 그대로 전달(소형 `compact` 로컬 thinking 모델은 미지정 시 `"none"` 기본 적용, 추론 토큰만 생성되고 본문이 비어 있으면 경고 로그 출력) / 기타 호환 허브: `supportsReasoning === true`일 때만 전달
  - Anthropic Messages API: `minimal`은 비활성, `low`/`medium`/`high`는 `thinking.budget_tokens` (`1024`/`4096`/`10000`) + `max_tokens` 자동 확보 + `temperature: 1`
- **자동 400 폴백**: 어떤 모델이 해당 파라미터를 HTTP 400/422로 거부하면 런타임에서 즉시 비활성화하고 1회 자동 재시도합니다.
- **진입점**: `/model thinking [auto|minimal|low|medium|high] [modelId]`, `POST /v1/models/routing { "reasoningEffort": "..." }`, 웹 콕핏 **Routing & Advisor 모달**.
