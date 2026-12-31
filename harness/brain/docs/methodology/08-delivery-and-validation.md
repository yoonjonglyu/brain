# 08 — 개발 단계 및 검증 계획

현재 Draft로 코드·CI·DB·서비스를 변경하지 않는다. v1과 2.2.1 배포 안정성을 지킨다. 단계적 도입은 기존 render/guard/SSOT/decision engine을 재사용하면서 실패 시 꺼낼 수 있는 방식으로 한다.

| 단계 | 설계 범위 | 검증/완료 |
|---|---|---|
| 4a | pure Expr/Judgment, graph validator, read-only shadow | truth tables, unknown/conflict, graph bounds, no effect, replay |
| 4b | methodology bridge와 compact working state, diagnose/investigate | v1 parity, scope, 0 overhead direct, evidence binding |
| 4c | 내부 ContextRouter, compression, model routing, queue diagnostic | module-specific invariants, existing contracts preserved, shadow divergence |
| 4d | durable operation/verification obligations, journal recovery | crash/late/duplicates/uncertain, safe reconciliation |
| 5a | 제한 후보 decision model, abstain, calibration | invalid options, false acceptance, fallback/timeout, no authority bypass |
| 5b | domain methodology candidate & review | poison/privacy, holdout/rollback, graph revision pin |
| 5c | 모델링/개발/운영 등 도메인 확대 | 실제 도메인 검증과 사용성 확인 |

Shadow 단계에서 실제 동작/권한을 변경하지 않고 기존 결정과 제안 결정 차이를 기록한다. 성능·품질 지표의 기준은 기존 2.2.1 baseline 재실행과 함께 확정한다.

## 1. 필수 검증

- Unit: 네 값 AND/OR/NOT의 모든 조합, invalid types/cross-scope, quantifier 범위, node/edge 참조, cycles/budgets, evidence freshness.
- Property: 생성된 다수 graph/observations에서 금지 action unreachable, terminal 추가 write 없음, idempotent signal, 결과 재현 가능한 실패 seed.
- Finite model checking: bounded transition space에서 high-risk without HITL, uncertain auto retry, stale mutate 등의 상태가 도달 불가능한지 검사. 모델의 한계와 실제 시스템의 차이를 명시.
- Evidence: 다른 브랜치/시점/대상의 test, pre-mutation evidence, conflicting observations, undefined effect, 위조 proof에 대한 false verified 0(정의된 fixture 범위).
- Integration: tests/core/methodology.test.ts 및 invariant suites 유지. 기존 6 archetypes, gate/reflex, context compaction, build/package, gateway/session cancel, 앱/플러그인 entry point.
- Security: untrusted guide injection, invalid capability IDs, args prototype pollution, tenant isolation, RSI Tier0, policy/HITL, stale approval/revision. 기존 guard 비활성화 없이 동작.
- Recovery: crash before/after accept, receipt settle 전에 graph write 발생, late reset result, cancel, graph version 만료, missing idempotency. duplicate external mutation 0.
- Learning: source scope, user approval, shadow, incorrect pattern from single success, independent counterexample, scope contamination, rollback.

테스트 결과는 실제 구현 후 실행한 suite/버전의 범위로만 주장한다. 새 코드를 작성하지 않았으므로 신규 동작 테스트 미실시.

## 2. 평가

Golden Eval 기존 baseline 유지, paired scenarios 신규 추가. false completion, incorrect action, uncertain repeat, verified completion, pivots, unnecessary clarification, p50/p95 latency/model calls/tokens, compact context fidelity. 모델 confidence calibration은 별도 도메인 label 필요. 속도보다 권한과 근거 정확성을 우선한다. 직접 질의 zero additional model call 및 no graph prompt delta 목표.

## 3. 가시성과 롤백

/status 및 /receipt에 기존 DTO 확장(활성 graphId/rev/node, reasonCode, 미검증 obligation 개수, certainty, budget, shadow/active) 제안. 상세 evidence read는 권한 검증. 민감한 원본 및 reasoning 전문 전송하지 않는다. Gateway/API/Cockpit/CLI는 같은 계약.

phase flag default off/shadow. 새 revision은 검증된 이전 revision 보존. 진행 중 미확정 action은 graph를 꺼도 기존 ledger에서 reconcile 전 retry 금지. DB migration 필요 단계에서 backup·restore rehearsal. 기존 wire/XML/guard/RBAC/approval/Tier0은 새 방법론 활성 여부에 관계없이 동일하게 보존.

## 4. 결정·보류

1. 공학적 네 값 의미론과 제한 AST를 첫 순수 evaluator 후보로 지정하되 정확성/복잡도 평가 후 확정.
2. 초기 기존 session state 이용, 장기 durability의 별도 table은 4d 요구 증명 후 결정.
3. 최초 내부 적용은 읽기 전용 context/diagnostic, 정확한 의무별 증거 게이트. 효과 있는 모듈은 단계별 적용.
4. 기존 판단 모델 재사용, 도메인별 실측 후 추가 모델 검토.
5. 학습 범위 및 승격 기준은 사용자 검토로 확정. 철학적 인식의 한계와 형식 논리·공학적 검증은 서로 보완층이지 동일한 주장 아님.
