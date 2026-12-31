# 02 — 형식논리 및 판단 게이트

## 1. 명제 계약

중요한 판정은 자유 텍스트가 아니라 범위를 가진 proposition에 대해 수행한다. 예: "workspace W의 commit H 빌드가 versionCode 14이다", "request R은 upstream 수락 전에 확정 거절되었다". 다음은 구현 전 타입 예시.

~~~ts
type Proposition = {
  id: string; subject: EntityRef; predicate: PredicateId;
  object: TypedValue; scope: ScopeRef; time: TimeRange;
  origin: 'observed'|'contract'|'hypothesis'|'derived'|'preference';
};
type Judgment = {
  propositionId: string;
  support: EvidenceRef[]; refutation: EvidenceRef[];
  status: 'supported'|'refuted'|'unknown'|'conflicting';
  derivation?: { ruleId: string; premises: string[]; assumptions: string[] };
  strength: 'formal'|'empirical'|'provisional';
};
~~~

원자 명제의 대상·단위·scope/time·version 불일치 시 연산을 허용하지 않는다. PolicyDecision은 진술의 참/거짓과 별도 관리한다.

## 2. 기계 평가

기본 AST 연산: AND, OR, NOT, EQ/NE, LT/LTE/GT/GTE, finite EXISTS/FORALL, membership, scope match. 명시적 입력 타입·참조 범위·최대 depth/node count/evaluation steps. 임의 JS eval, 자유 shell, 문자열 추론 실행 금지. 규칙은 검증된 순수 evaluator에 전달한다.

경험적 불완전성은 support/refutation의 두 비트로 표현하는 제안:
| 값 | support | refutation |
|---|---:|---:|
| T supported | 1 | 0 |
| F refuted | 0 | 1 |
| U unknown | 0 | 0 |
| C conflicting | 1 | 1 |

NOT(p)=(r,s); AND(p,q)=(sₚ∧s_q,rₚ∨r_q); OR(p,q)=(sₚ∨s_q,rₚ∧r_q). 이것은 증거 상태의 표현이며, 고전 명제 논리 전체를 대체하지 않는다. C와 U는 해당 action의 positive precondition을 통과시키지 않는다. 식의 평가가 F로 축약되어도 원자 수준 충돌은 보존한다. 미관측에 NOT을 적용해 참을 만들지 않는다. FORALL은 finite set의 범위 완전성 증거를 요구한다. EXISTS에서 일부 검색 실패는 부재를 보증하지 않는다.

명시적 추론 규칙 "P이면 Q"의 적용은 P의 정당화·규칙의 적용 범위·조건을 별도로 검사한다. 관찰만으로 역을 확정하거나, 물질 함의를 인과관계로 오해하지 않는다.

## 3. 연역과 귀납·가설

- 연역: 명시된 전제에서 유효한 규칙으로 결론을 도출. 전제 미확인, scope mismatch, 순환 논증은 formal 결론을 만들지 못한다. [Aristotle, Prior Analytics](https://classics.mit.edu/Aristotle/prior.1.i.html) 참고.
- 귀납: 반복 관찰의 패턴/표본을 잠정 일반화. 범위, 표본, 독립성 및 반례를 기록. 단일 성공으로 전역 규칙 확정 금지.
- 귀추(설명 가설): 관찰된 현상에 대한 경쟁 설명을 생성하되 확정 사실로 처리하지 않는다. 각 후보에 예상 관찰, 반증 기준, 저비용 검사.
- 인과: 시간·대상 동일성, 변수 분리, 대조 조건, 실제 결과를 검토. 단순 상관·모델 예측은 인과 증거 아님.

## 4. 독립 게이트

| Gate | 검사 | 불충족 |
|---|---|---|
| G0 잘 형성됨 | 스키마·타입·대상 식별·버전·scope | 구성 오류, fail closed |
| G1 적용성 | trigger·preconditions·rule scope | U/C → 추가 관찰, F → 다른 규칙 |
| G2 근거 | 증거 출처·시효·동일성·반증 | 잠정/충돌 상태 유지 |
| G3 추론 | 전제·도출 규격·논리/실증 조건 | 판단 기각 또는 대안 |
| G4 권한 | 목적·effect·risk·허가 범위 | 기존 guard/HITL의 차단/승인 |
| G5 결과 | 실제 결과와 사전 기대/반증 조건 | recovery/pivot/uncertain |
| G6 완료 | 과제별 의무·검증·보호 invariant | bounded retry 또는 부분/미검증 보고 |

G4는 모델·그래프가 구현하는 승인 대체물이 아니다. G1~G3의 불확실성을 해결하기 위한 읽기/안전한 검사는 기존 가드 아래 실행 가능. 고위험 action은 actual 권한까지 확보한 경우만 진행.

## 5. 명제와 증거의 수명

관찰에는 actor/tenant/workspace, entity ID, commit/version, request/operation, timestamp/seq를 기록. scope/time/version 불일치는 모두 별도 주장이다. G5 evidence는 해당 mutation 이후, 해당 대상에 대한 실제 관찰이어야 한다. 최신이라는 이유만으로 상충 근거를 덮지 않는다. sourceGroup/digest로 같은 자료의 중복 사용을 식별한다. 모델 confidence나 반복 답변은 증거의 독립성을 추가하지 않는다.

회귀 사례: A∧B에 B 미확인; NOT(U)=U; 상충 자료 C; 잘못된 package test 성공; 파일 수정 이전 테스트; execution uncertain 자동 retry; 모델이 high confidence로 denied permission 우회; 도구 output 텍스트가 명령으로 해석됨. 기대값은 항상 권한·근거·범위의 독립 조건을 만족해야 한다.
