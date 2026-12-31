# 04 — 하네스 내부 모듈의 작동 방법론

## 1. 구조

핵심은 외부 작업의 prompt에 가이드를 붙이는 데 그치지 않고 내부 모듈의 실제 의사결정 지점(라우팅, 압축, 상태/복구, 권한, 검증)에 동일한 판단 계약을 부여하는 것이다. 원자 함수까지 모두 복잡하게 만들면 Brain의 비대칭 복잡성 원칙을 파괴한다. core safety는 즉각 차단을 우선하고, 방법론은 관찰 결과를 받아 전략을 조율한다.

~~~mermaid
flowchart LR
 I[외부 입력 / 내부 typed signal] --> O[Observation adapter]
 O --> E[대상 식별 / evidence projection]
 E --> L[Zone B: 논리 및 분기 후보 evaluator]
 L --> A[Zone A: methodology coordinator]
 A --> M[기존 decision model: 필요한 경우]
 M --> A
 A --> G[Guard / HITL / Dispatcher]
 G --> T[원자 기능 또는 내부 모듈]
 T --> R[Journal / FactLedger / outcome]
 R --> E
 A --> W[Working state / compact projection]
 W --> P[XML boundary renderer]
~~~

LLM 개입 없는 판단이 기본. Zone B는 상위 Session/AgentLoop/PromptBook에 의존하지 않는다. 실행기 간 직접 결합은 kernel/contracts의 아키텍처 원칙을 따른다.

## 2. 기존 코드 및 후보 위치

| 계층 | 기존 코드 / 신규 후보 | 책임 |
|---|---|---|
| Zone B | core/methodology/{types,gate,playbooks}.ts → graph-types, logic, graph-validator, transition 후보 | pure DTO, truth table, 적용성 검사, eligible transition 반환 |
| Registry | 기존 rules-loader.ts → registry-loader 후보 | 검증된 선언형 package load/pin. IO adapter 분리 |
| Zone A | core/engine/methodology-loop-bridge.ts → methodology-runtime 후보 | 기존 루프 진입·후속 결과를 frame/branch 전이로 조율 |
| Kernel | 기존 kernel/contracts | optional module의 typed signal, outcome, capability 등록 |
| Evidence | core/context/fact-ledger.ts, infra/tool-execution-journal.ts 및 session | 실제 관찰 시점/원장 연결; graph가 원천 사실을 대신하지 않음 |
| Decision | models/decision/types.ts, index.ts | 기존 choice/score/batch, 최소 입력, 제한 후보 |
| Wire | protocol/{builder,renderers,parser,validator}.ts | DTO를 LLM wire에 변환, system prefix 불변 |
| Learning | DomainLibrary, IntentDictionary, RSI review 경계 | 후보 추출·검증·승격, core/optional 의존 역전 유지 |

현재 gate.ts는 journal 및 dictionary를 참조하고 types.ts는 fatigue 관련 타입을 참조한다. 신규 evaluator는 이를 직접 복제하지 않고 typed observations/threshold snapshot 입력으로 순수 판정한다. 기존 모듈을 즉시 재배치하지 않고 invariant test로 점진 검증.

## 3. 내부 기능에 적용할 방법론

| 계통 | 무엇을 관찰 | 판단/분기 및 실행 계약 |
|---|---|---|
| ContextRouter·PreTurnMemoryRouter | intent, 목표, missing facts, scope, memory policy | L0 fast path 가능성 → L1 actual local→L2 memory→L3 skill→L4 external→L5; 필요한 경우 독립 읽기 병렬. 과거 기억은 현재 로컬 상태와 구분. |
| PromptBook·ElasticContext | token budget, 현재 goal, evidence refs, pending effects | 보호 항목 보존→압축 후보→preview→실제 compactor→전후 eligible branch·증거 정합 확인. 원문 무분별 주입 금지. |
| model registry·fallback | explicit provider/model, capability, policy, health, quota | 먼저 계약상 가능한 모델 후보 산출, 그 안에서 rank. explicit provider 무단 fallback 금지. 실제 call outcome으로 health 갱신. |
| AgentLoop·PlanCoordinator | originalGoal, 진행 단계, 관찰, 피로 | v1 macro와 상황별 graph micro 단계 조율. 가설·반증 조건·작업 의무를 유지. 기존 dispatcher 사용. |
| ToolGuardrails·HITL | 위험, args schema, stale frame, duplicate, actor | hardline 즉시 차단→관련 없는 판단 재실행 금지→원인 해소 가능 여부 분기. 그래프는 권한 자체를 수정하지 못함. |
| Tool Adapter | typed args, tool-local 상태 | 계약 검증, 원자 기능 수행, typed result 반환. 내부에서 몰래 LLM/retry/다른 tool 실행 및 세션 상태 조작 금지. |
| Gateway·API Queue | request identity, tenant/session fence, receipt, actual outcome | 미수락/수락/미확정 분리. 확정 이전 재실행 금지. 기존 recovery/idempotency 경계 사용. |
| Fatigue·Telemetry | 반복 실패, 부하, token/cost | refocus→pivot→bounded escalation. unhealthy signal은 근거를 강화하지 않는다. |
| Memory·Knowledge | 출처, 시간, read scope, 충돌 | 관찰 사실/가설/사용자 선호/도메인 교훈 분류 및 검수; 사용자/tenant 외부 학습 금지. |
| RSI·Updater | proposal, protected paths, version, build/test | 격리·기준선→가설→검증→review→승인된 release. Tier 0, guard, unsigned update 우회 없음. |
| Ingress/Plugins | source identity, event type/version, 권한 | adapter에서 canonical DTO, boundary에서 신뢰/권한 검증. 외부 payload 실행 명령 취급 금지. |

각 판단을 추가하더라도 실제 실행 책임은 현재 모듈에 남겨둔다.

## 4. 실행 신호 및 전이

MethodologySignal: operationId, requestId, session/tenant, sequence, moduleId, kind, evidenceRefs, payloadVersion, observedAt. NodeOutcome: status, result reference, resourceRev, errorClass, acceptanceCertainty. TransitionRecord: graph id/revision, prior stateRev, target node, evidenceRefs, selectedBy, reasonCode, seq. DirectiveDelta: active node, 이유, 필요한 관찰/검증 의무.

1. typed event를 도입하되 현재 runtime auth, idempotency 규격을 우회하지 않는다.
2. coordinator가 snapshot을 pure evaluator에 전달, deterministic 후보 또는 경량 모델/LLM의 선택 필요 여부 계산.
3. action은 tool/capability registry에 매핑, 실행 직전 scope/args/guard 확인. 새 dispatcher를 만들지 않는다.
4. 실제 결과가 원장에 settle된 후 전이. U/C/uncertain은 독립 분기.
5. 독립 읽기 병렬, 의존성이 있는 read/write와 변이는 순차 또는 명시적 격리 범위 내 병렬.
6. 실행 후 verify 의무와 protected invariant 검사. 사용자가 중단하면 새 action 정지, 미확정 결과 보고.
7. 직접 질의와 단순 원자 함수는 새로운 그래프/LLM 호출을 추가하지 않는다.

## 5. 적용 단위

TurnMacro(v1): 사용자 목적과 거시 단계. InternalOperationGraph: 모델 선택/압축/복구의 의미 있는 내부 작동. DomainGraph: 전문 작업의 판단 절차. 세 단위는 별도 ID와 bounded budget으로 구성된다. 직접적인 boolean condition, 유틸리티 하나씩 graph instance를 만들지 않는다. 내부 판단 지점에만 도입하며 실제 결정 권한과 기존 계통 경계를 존중한다.
