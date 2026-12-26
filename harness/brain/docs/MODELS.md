# Brain Model Subsystem Specification (Production Major Version)

---
- **문서 버전**: 2.2.0 (Enterprise Model Gateway, CostLedger & Live Vendor Catalog Sync)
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
| **`ollama`** | `ollama` / `:11434` | `GET /api/tags` + `POST /api/show` → 로컬 설치 모델, `context_length`, `vision` 감지 |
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
