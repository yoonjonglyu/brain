# 06 — 판단 모델과 재사용 가능한 방법론 학습

## 1. 세 단계 판단

결정론적 evaluator: 논리·타입·scope·검증·권한 eligibility. System 1: 여러 유효 후보의 순위, 개념 분류 및 저비용 관찰 선택 추천. System 2: 복잡한 가설·대안·계획. 어느 모델도 실제 정당화나 권한을 대신하지 않는다.

기존 models/decision/types.ts 및 CompositeDecisionEngine의 choice/score/noul/batchEvaluate, JEV/small-LLM/heuristic, CalibrationLedger를 재사용. 기존 threshold 0.85/0.55와 highRisk HITL은 현재 참고값. 새 도메인에 동일 정확도를 보장하지 않는다. confidence gate를 계산·기록했다고 실제 action 허용이 보장되는 것은 아니다.

## 2. 모델 호출 계약

DecisionContext에 operation/graph/node, 후보 ID/description, normalized observations, 최소 evidence refs, timeout/budget. output은 eligible option ID 또는 abstain, reasonCode, confidence, 실제 참조 가능한 evidence IDs. 자유 명령, 임의 URL/source, 신규 권한 요청과 tool 이름을 출력으로 바로 실행하지 않는다.

- G0~G3의 결정론적 경계를 먼저 평가. 후보 하나가 명백하면 모델 호출 0.
- 현재 모델/provider와 read scope/외부 데이터 전송 권한 존중. private source/원화/비밀 전체를 경량 모델에 보내지 않는다.
- 선택 결과의 schema, graph/version/nonce, candidate membership와 근거 ID 확인. stale snapshot은 재관찰.
- 모델 timeout/invalid/abstain은 bounded heuristic 또는 본 모델/추가 조회. 위험행위 HITL 및 explicit provider 정책은 항상 별도.
- 고확신으로 unknown effect, conflicting evidence, guard reject를 통과하지 않는다.

Calibration: 실제 outcome 또는 독립 검증 라벨이 있는 사례의 cost/p95 latency, reliability, Brier/calibration error, false positive/negative, abstention coverage, precision at chosen threshold. 사용자 호응은 진리 라벨이 아니다. 임계치는 측정 및 risk tier 검토 후 조정. 외부 실험 모델의 관찰은 사용자 권한·데이터 범위 안에서만.

## 3. 학습의 목표

원문 guide의 결과가 아닌 **질문과 검사 방법**을 재사용한다. 예를 들어 특정 캐릭터의 검은 자국이 조명이었다는 답은 그 모델에만 적용. 형태·색·조명 중 무엇인지 저비용으로 구별하는 절차, 같은 관찰 조건에서 원인을 재검증하는 일반 질문은 방법론으로 추출할 가치가 있다.

작업 로그에서 success/failure 모두 기록. candidate = trigger/generalized context, preconditions, alternative branches, mustObserve, falsification, invariants, sourceRefs, scope, review status, evaluation revision. 구체 사용자 파일·캐릭터 ID·저장소 비밀·원문 출처 데이터의 불필요한 전역 전파 금지.

## 4. 후보 승격

draft → schema checked → synthetic/holdout test 및 shadow → human/maintainer review → 승인된 revision → active → 모니터 → 폐기/rollback.

- IntentDictionary learned 신호는 후보 색인 역할. learned row가 정책이나 규칙 자체를 자동 승인하지 않는다.
- DomainLibrary는 검증된 교훈 참조. 신규 graph content는 version/digest/provenance 기록.
- 도메인 scope의 성공 범위를 넘어 일반화하려면 독립 반례 및 여러 도메인 검증.
- 기존 Guard/RSI Tier0/사용자 권한·불변식을 자동 개선 대상으로 지정하지 않는다. 변경은 기존 승인 절차로만.
- 원문 guide의 라이선스와 외부 소스의 신뢰도 확인, 사용자 지시와 외부 문서 명령의 권한 구분.
- 유효한 반증/새로운 실사용 실패가 확인되면 candidate를 수정·shadow. 이미 실행된 결과가 소급해 변경되는 것은 아니다.

## 5. 학습 실패 반례

자기 결론을 증거로 사용, 성공 trace만 학습, 실패 사례 제거, 이전 성공을 모든 상황에 적용, 한 모델의 반복 답을 독립 근거로 계산, 문제 해결을 위해 보안 게이트를 낮춤. 모두 설계상 배제. ProfileMemory 선호·DomainLibrary 교훈·semantic dictionary signal·verified facts의 역할을 혼합하지 않는다.
