# 월드 모델 × System 1 판단 모델(Jev) 연동 설계 플랜

> **Status**: Phase 1–3 Core Implemented (Bidirectional `POST /v1/dolls/interact`, System 1 `DecisionModelAdapter` + `CalibrationLedger`, `DryRunWorldModel` + Calibrated Rollout) · Phase 4 Latent/Visual Planned  
> **Scope**: `harness/brain` · `apps/yongyeon` · `plugins/yongyeon-bridge`  
> **Related Docs**: [`YONGYEON_ARCHITECTURE.md`](./YONGYEON_ARCHITECTURE.md) · [`DOLLS_ARCHITECTURE.md`](../harness/brain/docs/DOLLS_ARCHITECTURE.md) · [`HARNESS2_IMPLEMENTATION.md`](../harness/brain/docs/archive/HARNESS2_IMPLEMENTATION.md)

---

## 1. 개요: 왜 3층 인지 구조인가?

현재 Brain의 라우팅, 도구 결과 판정, 루프 정체 감지, Doll 하트비트 드라이브 선택, 용연 행동 결정은 **무거운 생성형 LLM(System 2)**에 의존하거나 **정적 정규식·산술 규칙**에 머물러 있다.

여기에 **System 1 판단 모델(예: TypeSafe AI Jev)**과 **월드 모델(World Model)**을 결합하면 Brain은 *"바로 실행 → 실패 후 재시도"* 루프에서 ***"예측(World Model) → 초고속 확률 판단(System 1) → 필요할 때만 깊은 추론(System 2)"*** 구조로 진화할 수 있다.

- **System 1 판단 모델 (Jev 계열)**:
  - 텍스트 생성 대신 단일 병렬 패스(`70~500ms`, 저비용)로 **보정된 확률(RLCD-calibrated confidence)** 기반의 3종 타입 출력을 반환한다.
  - `Choice` (열거형 중 하나 선택 + 확률 분포), `Score` (루브릭 등급 점수 + 신뢰도), `Noul` (이진 참/거짓 확률 `0..1`).
- **월드 모델 (World Model)**:
  - 실행 전에 **부작용 없이 `k`-스텝 앞을 시뮬레이션(`WorldBranch`)**해 불변식 위반·위험·효용을 사전 계산하고, 실행 후 **`prediction_error`**로 장기 학습 근거를 남긴다.
- **System 2 생성형 LLM**:
  - 복잡한 설계·코드 작성·자연어 대화·낮은 신뢰도(`confidence < τ_exec`) 엣지 케이스만 전담한다.

```text
                        ┌──────────────────────────────────────────────┐
                        │  User / Messenger / Yongyeon 3D / Cron Event │
                        └──────────────────────┬───────────────────────┘
                                               ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  Layer 1: System 1 판단 계층 — DecisionModelAdapter (Jev / Small-LLM / Heuristic)      │
│  • Choice: 프로필·모델 티어·도구 서브셋·Doll 드라이브·용연 행동 선택                    │
│  • Score:  후보 계획(k개) 병렬 채점 · Harness² PPC Probe · 진행도/드리프트 평가         │
│  • Noul:   완료 여부 · 실패/루프 정체 · 사용자 알림 가치 · 의미론적 위험 사전 감지       │
└───────────────────┬───────────────────────────────────────────────┬────────────────────┘
                    │ High confidence (>= τ_exec)                   │ Low confidence (< τ_exec)
                    ▼                                               ▼
┌─────────────────────────────────────────────┐   ┌──────────────────────────────────────┐
│  Layer 2: World Model 시뮬레이터             │   │  Layer 3: System 2 생성형 LLM + HITL │
│  • Yongyeon WorldBranch (결정론적 6구역)     │   │  • BrainEngine / Planner / Verifier  │
│  • Dry-run Action Simulator (파일/쉘/UI)     │   │  • Hardline Blocklist (불변)         │
│  • (향후) Latent/Visual Predictor (V-JEPA)   │   │  • 인라인 승인 게이트 (HITL)          │
└───────────────────┬─────────────────────────┘   └──────────────────┬───────────────────┘
                    └──────────────────────┬─────────────────────────┘
                                           ▼
                    ┌────────────────────────────────────────────────┐
                    │  Execution + Prediction-Error & Calibration    │
                    │  • rollout_traces.prediction_error 기록        │
                    │  • DecisionModel Brier/ECE 보정 로그           │
                    │  • DollEvolutionEngine / Harness² DomainLib    │
                    └────────────────────────────────────────────────┘
```

---

## 2. 핵심 설계 원칙 (Brain 불변식)

1. **벤더 중립 추상화 (`DecisionModelAdapter`)**: 특정 API(Jev)에 강결합하지 않고 `choice` / `score` / `noul` 3종 프리미티브 인터페이스를 정의한다.
   - 1순위: `JevDecisionAdapter` (API 키 설정 시)
   - 2순위: `SmallLlmDecisionAdapter` (로컬 Ollama 또는 경량 Flash-Lite 구조화 출력)
   - 3순위: `HeuristicDecisionAdapter` (완전 오프라인 · 0비용 폴백)
2. **안전 경계 불변 (`Hardline Blocklist` 최우선)**: 판단 모델이 아무리 높은 확률(`0.99`)로 허용해도 [`shell-guard.ts`](../harness/brain/src/guards/shell-guard.ts), `Hardline Blocklist`, `turbo` 모드의 삭제·다운로드 HITL 확인 규칙은 절대 우회할 수 없다. 판단 모델은 **더 보수적으로 차단하거나 HITL로 승격할 수만 있고, 가드레일을 해제할 수 없다.**
3. **Zero Core Coupling**: `decisionModel.enabled = false`이거나 용연 서버가 꺼져 있으면 기존 Brain 경로에 `0ms` / `0-token` 영향만 남긴다.
4. **보정 신뢰도 게이트 (Confidence Gate)**:
   - `confidence >= τ_exec` (기본 예: `0.85`) + 불변식 통과 → System 1 결과 즉시 채택
   - `τ_hitl <= confidence < τ_exec` (기본 예: `0.55 ~ 0.85`) → System 2 LLM으로 에스컬레이션
   - `confidence < τ_hitl` 또는 고위험 → HITL 승인 요청

---

## 3. 제안 인터페이스 계약

### 3.1 `DecisionModelAdapter` (`harness/brain/src/models/decision/types.ts`)

```ts
export interface CalibratedResult<T> {
  value: T;
  confidence: number;           // 0..1 calibrated confidence
  probabilities?: Record<string, number>;
  source: 'jev' | 'small-llm' | 'heuristic';
  latencyMs: number;
  inputTokens?: number;
}

export interface DecisionOption {
  id: string;
  description: string;
}

export interface DecisionContext {
  task: string;                 // e.g. 'route_tier', 'step_verify', 'doll_drive'
  state: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;           // default 800ms
}

export interface DecisionModelAdapter {
  choice(ctx: DecisionContext, question: string, options: DecisionOption[]): Promise<CalibratedResult<string>>;
  score(ctx: DecisionContext, question: string, rubric: string[]): Promise<CalibratedResult<number>>;
  noul(ctx: DecisionContext, statement: string): Promise<CalibratedResult<boolean>>;
  batchEvaluate(
    ctx: DecisionContext,
    queries: Array<
      | { kind: 'choice'; id: string; question: string; options: DecisionOption[] }
      | { kind: 'score'; id: string; question: string; rubric: string[] }
      | { kind: 'noul'; id: string; statement: string }
    >
  ): Promise<Record<string, CalibratedResult<unknown>>>;
}
```

### 3.2 `WorldModelPort` (도메인 교체형 시뮬레이터 포트)

```ts
export interface WorldSimulationResult {
  valid: boolean;
  violations: string[];
  predictedDeltas: Record<string, number | string>;
  riskHints: string[];
  stepTrace: Array<{ step: number; action: string; ok: boolean; effects: string[] }>;
}

export interface WorldModelPort<TState = unknown, TAction = unknown> {
  readonly kind: 'symbolic-yongyeon' | 'dry-run-harness' | 'latent-visual';
  simulate(baseState: TState, actions: TAction[], maxSteps?: number): Promise<WorldSimulationResult>;
  computeError?(predicted: WorldSimulationResult, before: TState, after: TState): number;
}
```

### 3.3 `POST /v1/dolls/interact` (용연 → Brain DOLL 화이트리스트 계약)

```ts
export type DollSanctuaryEvent =
  | 'sanctuary_chat'
  | 'emote'
  | 'rest'
  | 'tend_pond'
  | 'craft_relic'
  | 'rollout_feedback';

export interface DollInteractRequest {
  event: DollSanctuaryEvent;
  sourceId: string;             // 중복 재처리 방지용 멱등 키
  summary?: string;             // 비밀 마스킹된 공개 요약
  metadata?: Record<string, unknown>;
}
```

- 쿨다운·일일 유계 델타 상한(클램핑)을 강제해 `energy`, `attachment`, `curiosity`, `mood`를 안전하게 갱신한다.
- Quiet Hours 및 일일 자율 예산 불변식을 절대 우회하지 않는다.

---

## 4. 단계별 구현 로드맵

### Phase 1: 용연 ↔ Brain DOLL 양방향 연동 (기반 완성 — **핵심 구현 완료**)
현재 단방향(읽기 미러)인 [`brain-bridge.js`](../apps/yongyeon/src/bridge/brain-bridge.js)와 `dolls.db`를 양방향으로 안전하게 연결한다.

- **Brain 측**:
  - `POST /v1/dolls/interact` 엔드포인트 추가 (`harness/brain/src/server/routes/` + [`state-machine.ts`](../harness/brain/src/modules/dolls/state-machine.ts))
  - 허용 이벤트 6종에 대한 유계 델타 반영 및 중요 이벤트만 `doll_journal` 기록
- **용연 측**:
  - [`brain-bridge.js`](../apps/yongyeon/src/bridge/brain-bridge.js): `brain-api` 채팅 응답 시 경량 행동 제안(`suggestedAction` / `emote`)을 함께 반환해 Brain이 대화하면서 실제로 정자 이동·인사·연못 돌봄 수행
  - 성역 내 상호작용(휴식·연못 돌보기·이모트·유물 제작) 시 쿨다운을 거쳐 `/v1/dolls/interact` 호출
- **프롬프트 인지**: `yongyeon-bridge` 활성 시 `<world_observation>`(≤200 토큰)을 Doll Heartbeat 및 성역 세션에 선택 주입

### Phase 2: System 1 판단 모델 레이어 (`harness/brain/src/models/decision/`) (**핵심 구현 완료**)
벤더 중립 판단 엔진을 추가하고 효과가 큰 4개 핵심 루프에 연결한다.

- **신규 파일 구조**:
  - `types.ts` — `DecisionModelAdapter`, `CalibratedResult`, 신뢰도 임계값 상수
  - `jev-adapter.ts` — TypeSafe AI Jev REST 어댑터 (`800ms` 타임아웃, 서킷 브레이커 연동)
  - `small-llm-adapter.ts` — `gemini-flash-lite` / 로컬 Ollama 구조화 출력 폴백
  - `heuristic-adapter.ts` — 완전 오프라인 0비용 규칙 폴백
  - `calibration-ledger.ts` — 예측 확률 vs 실제 결과(Brier score / ECE) 누적 저장
- **우선 연결 지점 4곳**:
  1. **Adaptive Execution & 라우팅** ([`task-classifier.ts`](../harness/brain/src/models/task-classifier.ts), [`adaptive-execution.ts`](../harness/brain/src/core/engine/adaptive-execution.ts)): 정적 휴리스틱 승격 판정을 `Choice(tier)` + `Noul(needs_escalation)`로 보강
  2. **도구 결과·정체 검증기** ([`agent-loop.ts`](../harness/brain/src/core/engine/agent-loop.ts), [`computer-use-guard.ts`](../harness/brain/src/modules/desktop/computer-use-guard.ts)): 매 도구/UI 클릭 직후 `Noul(goal_progressed)` + `Score(drift_severity)`를 병렬 판정해 루프 정체·화면 드리프트 조기 차단
  3. **DOLL Heartbeat & 알림 게이트** ([`heartbeat-engine.ts`](../harness/brain/src/modules/dolls/heartbeat-engine.ts), [`interaction-policy.ts`](../harness/brain/src/modules/dolls/interaction-policy.ts)): `Choice(next_drive)` + `Noul(should_ping_user)`로 불필요한 유료 LLM 호출과 알림 스팸 절감
  4. **Harness² PPC Probe 채점기** ([`domain-library.ts`](../harness/brain/src/core/memory/domain-library.ts) · [`agent-loop.ts`](../harness/brain/src/core/engine/agent-loop.ts)): `Invariant Candidate` vs `Domain Candidate`를 병렬 `Score`로 채점해 `Compose` 품질 향상

### Phase 3: `World Model × Decision Model` 통합 계획 루프 (MPC-Style Rollout) (**핵심 구현 완료**)
[`rollout.js`](../apps/yongyeon/src/world-model/rollout.js)의 정적 산술 효용 점수를 **판단 모델 기반 다목적 평가 + 예측 오차 학습 루프**로 격상한다.

1. **후보 생성**: System 2(또는 프리셋 정책)가 `k`개(3~5개) 행동 시퀀스 제안
2. **부작용 없는 롤아웃**:
   - 용연 도메인: `WorldBranch`로 `k`개 계획을 결정론적 시뮬레이션
   - Brain 일반 도메인(확장): `DryRunWorldModel` — 파일 diff 미리보기, git 영향 범위, 예상 토큰/비용, 가드레일 위험 티어 구조화 시뮬레이션
3. **병렬 System 1 채점**: `DecisionModel.batchEvaluate()`가 각 롤아웃 결과를 `Score(goal_fit, risk, drive_alignment)` + `Choice(best_plan)`로 일괄 평가
4. **신뢰도 게이트 실행**: 고신뢰·저위험 → 즉시 커밋 / 중신뢰 → System 2 검증 / 저신뢰·고위험 → 용연·메신저 HITL 승인 카드
5. **예측 오차 → 장기 진화 환류**:
   - 실행 후 `computePredictionError()`로 예측 vs 실제 차이를 `rollout_traces`에 저장
   - 반복적으로 오차가 작고 성과가 검증된 패턴만 `DollEvolutionEngine`(신념 근거) 및 `Harness² DomainLibrary`(도메인 교훈)로 승격

### Phase 4: 잠재·시각 공간 월드 모델 확장 (선택적 장기 트랙)
로컬 GPU 또는 외부 API 환경이 갖춰질 때 `WorldModelPort`의 구현체로 추가한다.
- `SymbolicWorldModel` (현재/CPU 전용): 용연 `WorldKernel` + Brain Dry-Run Planner
- `LatentVisualWorldModel` (향후): V-JEPA 2 계열 잠재 상태 예측기를 연결해 **Computer Use 화면 변화 예측 / 실패 사전 감지** 및 **3D 공간 상호작용**의 물리·시각 검증기로 확장

---

## 5. 검증, 비용 상한 및 관측 지표

- **100% 오프라인 결정론 테스트**: 모든 단위/회귀 테스트는 `HeuristicDecisionAdapter` + `MockDecisionAdapter`로 외부 키 없이 실행
- **지연·비용 가드**: 판단 모델 호출도 `CostLedger`에 분리 계량하며, 턴당 최대 호출 수·타임아웃(`800ms`) 초과 시 즉시 기존 휴리스틱으로 무중단 폴백
- **보정 지표 노출**: `/status` 및 웹 콕핏(`GET /v1/dashboard/overview`의 `decision` 필드, `GET /v1/models/decision/metrics`), 그리고 `POST /v1/world-model/dry-run`(최대 12스텝 안전 미리보기) API 구현 완료. `System 1 적중률`, `System 2 에스컬레이션 비율`, `Brier score / ECE`, `예측 오차 추이`, `절감된 LLM 토큰` 조회 가능.

---

## 6. 구현 착수 전 결정할 3가지

1. **구현 우선순위**: `Phase 1 (용연 ↔ Doll 양방향)` 먼저 vs `Phase 2 (Brain 코어 DecisionModel/Jev 어댑터)` 먼저
2. **System 1 실제 백엔드 1순위**: 실제 **Jev API 키** 연동 vs **로컬 Ollama / 경량 모델(Flash-Lite) + Jev 호환 어댑터**로 선검증
3. **용연 `dolls.db` 반영 강도**: 가벼운 일일 상한(예: `energy`/`attachment`/`curiosity` ±10/일)만 반영 vs 저널·신념 근거까지 적극 반영
