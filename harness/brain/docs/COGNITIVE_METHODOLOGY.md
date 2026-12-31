# Brain Cognitive Methodology & Decision Sequencing Specification

> **문서 버전**: 2.0.0 (Implemented — `src/core/methodology/` + `src/core/engine/methodology-loop-bridge.ts` + `config/methodology-rules.json`)
> **적용 범위**: `harness/brain` Zone A 실행 엔진 (`agent-loop.ts`, `methodology-loop-bridge.ts`, `response-dispatcher.ts`) · Zone B 방법론 커널 (`src/core/methodology/*`) · LLM 경계 렌더러 (`protocol/renderers.ts`, `protocol/builder.ts`)
> **연계 문서**: [`CORE_RULES.md`](./CORE_RULES.md) · [`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md) · [`MEMORY_AND_METHODOLOGY_TAXONOMY.md`](./MEMORY_AND_METHODOLOGY_TAXONOMY.md) · [`HARNESS.md`](./HARNESS.md)
> **핵심 목적**: 이미 구축된 Brain의 "하드웨어(도구·가드·기억·통각·고유수용감각)" 위에서 **어떤 상황에 무엇을 먼저 확인하고, 어떤 순서와 검증 기준으로 문제를 풀 것인지**를 동적 Key-Value 데이터 기반 결정론적 방법론(Cognitive Kernel)으로 구현한다.

---

## 1. 문제 진단: 하드웨어는 있는데 방법론이 없는 상태

현재 Brain 하네스는 생체 모사 계통(가드레일, SQLite 장기 기억, FactLedger, 통각 피로 계측, 고유수용감각, 프로바이더 폴백, RSI)을 높은 완성도로 갖추고 있습니다. 그러나 **실제 턴 안에서 문제를 푸는 사고 순서와 의사결정 규칙**은 다음과 같은 구조적 공백을 가지고 있습니다.

1. **정보원 우선순위 규칙 부재**: 메모리(`profile-memory` / `domain-library`), 로컬 파일(`file`/`editor`/`git`), 스킬(`skill`), 외부 웹 검색(`web`), 사용자 질문(`clarify`) 중 **무엇을 언제 먼저 호출해야 하는지** 엔진 차원의 우선순위 계약이 없어 LLM의 즉흥 판단에 의존합니다.
2. **작업 유형별 실행 순서(Playbook) 부재**: 단순 질의, 버그 수정, 기능 구현, 리팩토링, 아키텍처 설계가 모두 동일한 반응형 `while (iteration < max)` 루프(`agent-loop.ts`)로 진입합니다.
3. **완료 검증 게이트(Completion Gate) 미강제**: `CORE_RULES.md` Rule 1(확실성)과 Rule 4(검증된 인과)가 문서에는 선언되어 있으나, 코드/파일 변경 후 실제 검증 증거 없이 완료를 선언하는 흐름을 엔진이 구조적으로 막지 못합니다.
4. **개루프(Open-Loop) 텔레메트리**: `SessionFatigueMonitor`(통각)와 `ProprioceptionMonitor`(고유수용감각)가 상태를 측정하지만, 이 신호가 **"현재 가설 폐기 → 재탐색 / 범위 축소 / 사용자 에스컬레이션"** 같은 명시적 전략 전이로 닫혀 있지 않습니다.

---

## 2. 정보원 & 행동 우선순위 사다리 (Precedence Ladder)

에이전트가 턴을 시작하거나 막혔을 때 **무엇을 먼저 확인할지**는 아래 6단계 우선순위 사다리를 따릅니다. 상위 단계로 해결 가능한 질문을 하위 단계로 건너뛰거나, 순서를 역전하는 행위(예: 로컬 코드를 읽지도 않고 웹검색부터 수행)를 금지합니다.

```text
[L0] Zero-Tool Fast Path   — 일반 지식 · 순수 로직 · 주어진 텍스트 편집/번역 (도구 0회)
        ▼ (외부 사실 또는 로컬 상태가 필요할 때만 하강)
[L1] Local Primary Source  — 실제 로컬 파일 · 코드 · 설정 · Git · SQLite 1차 진실 원천
        ▼ (배경 맥락 · 과거 결정 · 반복 실패 이력이 필요할 때 병행/후속)
[L2] Memory & Domain Rules — profile-memory (개인 맥락) · domain-library (도메인 교훈)
        ▼ (정형화된 절차 · 특수 포맷 · 외부 시스템 조작이 필요할 때)
[L3] Skills & Recipes      — 내장/사용자 스킬 · MCP · 검증된 절차 로드
        ▼ (로컬과 기억에 없는 최신 외부 정보 · 공식 문서 · 에러 코드일 때)
[L4] External Web Search   — 웹 검색 → 반드시 1차 원문/공식 페이지 확인 (스니펫 단정 금지)
        ▼ (비가역 위험 · 복수 후보 충돌 · 필수 정보 누락 시에만)
[L5] User Clarification    — 선택지·근거를 갖춘 최소 질문 (clarify / HITL)
```

### 2.1 상황별 "무엇을 먼저 할 것인가" 판정 매트릭스

| 상황 / 신호 | 최우선 행동 (First Move) | 뒤따라야 할 행동 (Next) | 하지 말아야 할 행동 (Anti-Pattern) |
| :--- | :--- | :--- | :--- |
| **일반 개념 · 수학 · 주어진 글 다듬기** | **L0** 즉시 응답 | 없음 | 불필요한 웹검색·메모리 조회 |
| **로컬 버그 · 코드 수정 · 설정 확인** | **L1** 관련 파일·에러 로그 직접 읽기 | 필요 시 **L2**(`domain-library` 유사 실패 교훈) → 수정 → 검증 | 로컬 파일 안 읽고 웹검색/추측 패치 |
| **사용자 개인 선호 · 이전 작업 이어하기** | **L2** `profile-memory` / 최근 세션·타임라인 조회 | 관련 로컬 파일(**L1**) 교차 확인 | 과거 어시스턴트 답변만 믿고 재확인 생략 |
| **배포 · 크론 · 마이그레이션 · 특수 포맷 작업** | **L2**(`domain-library`) + **L3**(해당 스킬/레시피) 먼저 로드 | 절차에 맞춰 **L1** 점검 후 실행 | 절차/제약 확인 없이 바로 셸/쓰기 실행 |
| **최신 라이브러리 API · 버전 · 가격 · 실시간 사실** | **L4** 웹 검색 + 핵심 1차 문서 직접 열람 | 로컬 환경(**L1**)과 버전 대조 | 학습 시점 기억이나 검색 스니펫만으로 단정 |
| **모호한 대상 · 충돌하는 기록 · 비가역 변경** | **L1/L2**로 해소 가능한지 최대 1회 확인 | 해소 불가 시 **L5** 구체적 후보를 들어 질문 | 임의로 하나 찍고 파괴적 작업 진행 |

### 2.2 병렬 수집 vs 직렬 실행 규율

- **읽기/탐색 단계 (L1·L2·L3·L4)**: 서로 독립된 조회(예: 설정 파일 읽기 + 도메인 교훈 조회 + 최신 문서 검색)는 **1턴에 병렬 배치**해 지연과 토큰 낭비를 줄입니다.
- **쓰기/변이 단계**: 원인 특정과 계획이 끝나기 전에는 쓰기 도구를 호출하지 않으며, 쓰기 작업은 의존 순서대로 직렬 실행합니다.

---

## 3. 6대 작업 유형별 표준 방법론 (Task Archetype Playbooks)

턴 진입 시 분류기(`TaskArchetypeClassifier`)는 요청을 아래 6개 아키타입 중 하나로 분류하고, 해당 아키타입의 **필수 단계 그래프**와 **완료 조건(Definition of Done)**을 세션의 `MethodologyState`에 바인딩합니다.

| 아키타입 | 진입 신호 | 필수 실행 순서 (Phase Graph) | 완료 조건 (DoD / Completion Gate) |
| :--- | :--- | :--- | :--- |
| **`direct`** | 단순 질의, 계산, 텍스트 편집 | `Answer` | 도구 호출 없이 명확한 답변 |
| **`investigate`** | 분석, 감사, 현황 파악, 비교 | `Scope → Gather (L1/L2/L4) → Cross-Check → Synthesize` | 모든 주장에 1차 파일·도구·URL 근거 확보 |
| **`debug`** | 오류, 실패, 크래시, 이상 동작 | `Reproduce → Isolate Root Cause → Minimal Patch → Verify` | 원인 특정 증거 + 수정 후 재현 불가/테스트 통과 증거 |
| **`implement`** | 신규 기능, 엔드포인트, UI 추가 | `Inspect Contracts (L1~L3) → Boundary Check → Build → Verify → Sync Docs` | Zone A/B 경계 준수 + 빌드/테스트 검증 + 관련 문서 반영 |
| **`refactor`** | 구조 개선, 모듈 분리, 정리 | `Lock Baseline → Map Dependencies → Incremental Swap → Verify` | 기존 동작 불변식 유지 + 전체 회귀 검증 |
| **`design`** | 아키텍처, 의사결정, 트레이드오프 | `Ground Constraints (L1/L2) → Options & Trade-offs → Counterexamples → Recommend` | 대안 비교·반례 검토·결정이 뒤집히는 임계 조건 명시 |

---

## 4. 폐루프 실행 상태 머신 & 완료 게이트

방법론 커널은 단순 프롬프트 안내가 아니라 **Zone A 내부의 결정론적 상태 머신**으로 동작하며, 기존의 통각(`fatigue-monitor.ts`)·고유수용감각(`infra/telemetry/index.ts`)·사실 원장(`fact-ledger.ts`)과 폐루프로 결합됩니다.

```mermaid
stateDiagram-v2
    [*] --> CLASSIFY
    CLASSIFY --> DIRECT_ANSWER: archetype == direct
    CLASSIFY --> GROUND: archetype != direct

    GROUND --> HYPOTHESIZE: L1~L4 1차 근거 확보
    HYPOTHESIZE --> ACT: 계획 · DoD 확정
    ACT --> VERIFY: 쓰기/실행 완료

    VERIFY --> DELIVER: EvidenceGate 통과
    VERIFY --> DIAGNOSE: 검증 실패 / 증거 부족

    DIAGNOSE --> HYPOTHESIZE: 원인 재분류 (Pivot)
    DIAGNOSE --> ESCALATE: Fatigue == critical 또는 교착 한도 초과

    DIRECT_ANSWER --> [*]
    DELIVER --> [*]
    ESCALATE --> [*]
```

### 4.1 결정론적 완료 게이트 (`CompletionGate` — `tool_executions.db` + `FactLedger` 재사용)

중복 `EvidenceLedger` DB를 신설하지 않고, 기존의 **`tool_executions.db`**(`src/infra/tool-execution-journal.ts`)와 **`FactLedger`**(`src/core/context/fact-ledger.ts`)를 1차 진실 원천으로 그대로 재사용합니다. 쓰기/수정 도구(`editor`, `file` 쓰기, `shell` 변이, `git` 커밋 등)가 1회 이상 성공한 턴에서 모델이 최종 응답을 생성하려 할 때, 엔진은 `collectTurnEvidence()`로 현재 턴의 `lastMutationIndex` **이후** 실행된 검증 증거를 검사합니다.

- **통과 조건 A (Verified)**: 변이 이후 실행된 검증 명령(동적 KV `methodology_verification:verify_command` 매칭, `exitCode === 0`) 또는 문서 전용 변경의 readback(`file.read*`, `git.diff*`, `git.status*`)이 기록됨.
- **통과 조건 B (Honest Unverified)**: 환경/정책 제약(`blocked`/`rejected`)으로 검증을 실행할 수 없었던 사실이 기록되고, 최종 응답이 동적 KV `methodology_verification:honest_unverified` 기준으로 미검증 범위를 정직하게 명시함.
- **차단 (Gate Reject — 최대 1회)**: 위 두 조건 모두 없으면 최종 응답을 보류하고 `<system_feedback type="methodology_gate">`로 1회 검증 단계(`VERIFY`)로 되돌림. 2회차에도 미검증 상태이면 무한루프를 막고 `[Unverified Changes]` 배지를 부착해 정직하게 통과(`unverified_after_retry`).
- **무해성 보장**: `direct` 아키타입, 페르소나/대화형 프로필, 무인 Doll, 그리고 변이 0회 턴에는 개입하지 않음(`not_applicable`).

### 4.2 생체 신호 ↔ 전략 전이 폐루프 (Closed-Loop Reflexes)

| 계측 신호 | 출처 모듈 | 방법론 상태 머신 전이 동작 |
| :--- | :--- | :--- |
| **통각 `elevated`** | `fatigue-monitor.ts` | 동일 접근 반복 경고 + L1/L2 재확인 지시 주입 |
| **통각 `fatigued`** | `fatigue-monitor.ts` | 현재 가설 강제 폐기(`DIAGNOSE → Pivot`) — 다른 전략/도구 경로 요구 |
| **통각 `critical`** | `fatigue-monitor.ts` | 무의미한 추가 루프 중단 → 확보된 사실·실패 원인·선택지를 정리해 **L5 에스컬레이션** |
| **고유수용감각 `high`** | `infra/telemetry/index.ts` | 병렬 탐색 폭 축소, 컴팩션 우선, 경량 타겟 검증 우선 선택 |
| **동일 에러 패턴 ≥ 2회** | `tool-guardrail-evaluator.ts` | `domain-library.ts` 유사 교훈 자동 조회 → 미해결 시 사후 회고 후보 등록 |

---

## 5. 아키텍처 배치 및 단계적 구현 로드맵

`CORE_RULES.md` **Rule 2(Zone A/B 분리)**, **Rule 3(경계막 무결성)**, **Rule 5(예정 슬롯의 정직한 승격)**에 따라, 이 방법론 로직을 `agent-loop.ts`에 임시 조건문으로 덧대지 않고 독립된 Zone A 모듈과 선언형 규칙 매니페스트로 분리합니다.

### 5.1 파일 배치 (구현 완료)

- **선언형 규칙 SSOT**: `harness/brain/config/methodology-rules.json`
  - 6대 아키타입별 `priority`, `sourceOrder`, `phases`, `requiresVerification`, `maxGateRejects`, `firstMove`, `dodRule`, `templateArchetypeMap`, `evidence` 변이/문서 readback 맵, `closedLoop` 임계값, 선택형 `signalOverrides` 관리 (하드코딩 키워드/정규식 0건).
- **동적 Key-Value 시드 및 학습 저장소**: `src/core/seeds/intent-seeds.ts` + `IntentDictionary` (`semantic_dictionary.db`) + `SemanticMatcher`
  - `methodology_archetype` (`debug`, `implement`, `refactor`, `design`, `investigate`, `direct`) · `methodology_verification` (`verify_command`, `honest_unverified`) 카테고리.
  - 기본 시드는 `source='seed'`로 동기화되며, 사용자/학습 데이터(`source='user'|'learned'`)는 `learnMethodologySignal()` 및 `matchMethodologyArchetypeAsync()`를 통해 코드 수정 없이 영속 확장됨.
- **코어 엔진 모듈 (Zone B 순수 DTO/판정기)**: `harness/brain/src/core/methodology/`
  - `types.ts` — `TaskArchetype`, `MethodologyPhase`, `MethodologyState`, `MethodologyDirectiveDto`, `TurnEvidenceSummary`, `GateDecision`, `ClosedLoopReflexDecision` 순수 DTO (Invariant #6 준수)
  - `rules-loader.ts` — `config/methodology-rules.json` mtime 캐시 로더, 안전한 기본값, `signalOverrides` KV 동기화
  - `classifier.ts` — `IntentDictionary` 동적 Key-Value 분류기 (`conversational` L0 패스트 패스 + 우선순위 타이브레이크 + 비동기 `SemanticMatcher` 학습)
  - `playbooks.ts` — `MethodologyState` 팩토리 및 단계별 델타 `MethodologyDirectiveDto` 생성기 (`direct` 턴 토큰 0)
  - `gate.ts` — `tool_executions.db` 재사용 `collectTurnEvidence`, `evaluateCompletionGate`, `advanceMethodologyAfterTools`, `evaluateClosedLoopReflex`
  - `index.ts` — 공개 파사드 re-export
- **Zone A 얇은 조율 브리지 & LLM 경계**:
  - `src/core/engine/methodology-loop-bridge.ts` — `agent-loop.ts`를 700줄 미만(`663줄`)으로 유지하며 상태 초기화·반사 전이·`CompletionGate` 회송을 봉인
  - `src/protocol/renderers.ts` (`renderMethodologyDirectiveXml`) · `src/protocol/builder.ts` (`buildMethodologyGateXml`) — XML 직렬화를 경계면에만 격리 (`<system>` 100% 바이트 불변, Invariant #1)
  - `src/commands/session.ts` (`/status`) · `src/infra/execution-receipt.ts` & `src/commands/receipt.ts` (`/receipt`) — 런타임 방법론 1줄 요약 노출

### 5.2 3단계 승격 현황 (전 단계 구현 완료)

1. **Phase 1 — 동적 KV 시드 · 선언형 규격 · L0~L5 우선순위 주입** (`완료`): `config/methodology-rules.json`, `intent-seeds.ts` KV 카테고리, `classifier.ts`, `playbooks.ts`, `renderMethodologyDirectiveXml()`, `PromptBook` `<user_request><directives>` 주입 완료 (`<system>` 바이트 불변).
2. **Phase 2 — 결정론적 완료 게이트 (`CompletionGate`)** (`완료`): `tool_executions.db` 기반 `collectTurnEvidence()` 및 `evaluateCompletionGate()`를 `methodology-loop-bridge.ts`로 `agent-loop.ts`에 연결하고 `tests/core/methodology.test.ts`로 회귀 테스트 고정.
3. **Phase 3 — 생체 신호 폐루프 통합 & 관측성** (`완료`): `SessionFatigueMonitor`(`elevated`/`fatigued`/`critical`), `ProprioceptionMonitor`(`high`/`critical` 병렬 상한 2), `DomainLibrary`(동일 에러 ≥ 2회 시 자동 교훈 pull)를 폐루프 연결하고 `/status` · `/receipt` 노출 및 `CORE_ARCHITECTURE.md` `구현 완료` 승격.

---

## 6. 향후 확장 로드맵 (Phase 4+ — 미완성 차세대 인지 방법론)

> [!IMPORTANT]
> **Phase 1–3은 v1 결정론적 기반일 뿐이며, Brain의 인지 방법론은 아직 완결되지 않았습니다.** 현재 구현은 "요청 아키타입 분류 → L0~L5 우선순위 → 변이 후 검증 게이트 → 피로도 폐루프" 수준의 1차 제어 골격입니다. 아래 두 가지 핵심 축을 향후 단계적으로 반영해야 합니다.

### 6.1 Phase 4 — 상황-분기형 워크 메모리 방법론 (Conditional Working-Memory Decision Graph)

단순한 선형 `phase` 배열을 넘어, **특정 상황(Trigger/Signal)이 발생했을 때 어떤 기능을 1차로 호출하고, 그 반환 결과의 분기(Branch Outcome)에 따라 다음 호출 도구·검증·복구 경로가 달라지는 조건 분기형 방법론**으로 확장합니다.

- **핵심 개념**:
  - `Trigger/Situation → First Action → Observe Branch Result → Next Action (Branch A / Branch B / Escalate)`
  - 예: "로컬 실패 감지 → 1차로 `self.inspectSelfAsync` / 로그 확인 → 분기 1(설정 문제)이면 `applySettingAsync(dryRun)` → 분기 2(코드 버그)이면 `editor.grepSearchAsync` + 재현 테스트 → 분기 3(외부 API 장애)이면 폴백/사용자 보고.
- **워크 메모리 분기 상태 (`Working Memory Branch State`)**:
  - 현재 활성 분기 노드, 지금까지 시도/기각된 경로, 각 분기에서 확보한 중간 증거, 아직 미확인인 전제 조건을 구조화된 DTO로 유지해 다단계 턴에서도 맥락이 흔들리지 않도록 관리.
- **동적 Key-Value / 데이터 그래프 원칙**:
  - 상황-분기 규칙을 코드에 `if/else`로 하드코딩하지 않고, `IntentDictionary` (`semantic_dictionary.db`) + 선언형 데이터 그래프(`config/` 및 학습 저장소)로 계속 확장·수정 가능한 구조를 유지.

### 6.2 Phase 5 — 전용 판단 모델 연동 (Dedicated Judgment / Decision Model Layer)

0ms 결정론적 Key-Value 조회(`IntentDictionary`)와 무거운 메인 추론 LLM 사이에 **경량·고속 전용 판단 모델(System 1 / Decision Model — `src/models/decision/` 발전형)**을 배치해 워크 메모리 분기 그래프와 결합합니다.

- **역할 분담**:
  1. **복합·모호 상황의 1차 분기 판정**: 동적 KV 매칭만으로 결정하기 어려운 다중 의도/맥락 의존 상황에서 어떤 분기로 진입할지 빠르게 판정.
  2. **확신도 기반 실행 게이팅**: 도구 호출 반환값 직후 "계속 진행 / 다른 분기 전환 / 가설 폐기 / 사용자 확인(L5)"을 확신도(Confidence) 기준으로 판별.
  3. **상황-분기 KV 패턴의 자동 학습·일반화**: 성공/실패한 실행 궤적에서 재사용 가능한 `Trigger → First Move → Outcome Branch` 패턴을 추출해 데이터 사전에 반영(사용자 검수·승격 가능).

## 7. Phase 4–5 상세 설계 초안

[Phase 4–5 상세 설계 초안](./methodology/README.md) — 칸트의 인식론 및 형식 논리학을 바탕으로 상황별 판단 규격, 내부 모듈 조율, 증거·작업 기억, 전용 판단 모델 및 학습 방법론을 구체화한다. 기존 v1 구현은 유지하며 하위 문서의 내용은 **Draft / 미구현**이다.
