# 03 — 방법론 패키지와 조건부 분기 그래프

## 1. 책임 분리

SkillBook은 기능 사용법, ToolRegistry는 원자 도구, IntentDictionary는 신호→ID 색인, DomainLibrary는 도메인 교훈이다. v1 methodology는 거시 작업 단계와 검증 가이드다. 신규 패키지는 "어떤 조건에서 어떤 관찰과 판단→행동→검증→후속 분기"를 표현하는 버전된 데이터이다. 기존 것들을 하나의 거대한 prompt나 만능 rule engine으로 합치지 않는다.

~~~ts
type MethodologyPackage = {
  schemaVersion: 1; id: string; revision: string;
  scope: 'core'|'domain'|'workspace'|'profile';
  origin: 'builtin'|'user'|'imported'|'learned';
  provenance: SourceRef[]; license?: string;
  appliesTo: { archetypes: string[]; signals: string[]; surfaces: string[] };
  requiredCapabilities: CapabilityRef[]; effectCeiling: EffectClass[];
  entry: NodeId; nodes: Node[]; edges: Transition[];
  requiredOutcomes: Obligation[]; protectedInvariants: InvariantRef[];
  limits: { steps: number; attemptsPerNode: number; modelCalls: number; depth: number };
};
type Node = {
  id: NodeId; kind: 'observe'|'interpret'|'judge'|'plan'|'action'|'verify'
      |'recover'|'escalate'|'finish'|'subgraph';
  purpose: string; preconditions: Expr;
  action?: { capabilityId: string; bindings: TypedBinding[]; effect: EffectClass };
  mustObserve?: EvidenceRequirement[]; expected?: Expr;
  preserve?: EntityRef[]; maxVisits: number;
};
type Transition = {
  id: string; from: NodeId; to: NodeId; when: Expr;
  outcome: 'supported'|'refuted'|'unknown'|'conflicting'|'blocked'|'uncertain'|'timeout';
  priority: number; reasonCode: string;
};
~~~

Expr, TypedBinding은 02의 제한형 AST·허용 필드 참조로 구성한다. 위 타입은 구현 확정 API가 아니다.

## 2. 작성 및 컴파일

JSON 등의 안전한 구조를 규격으로 저장하고 Markdown은 사람이 보는 설명과 근거. 외부 guide를 동적 실행 권한으로 자동 해석하지 않는다. 등록에는 출처/라이선스, schema validation, 안전한 식별자와 경로, node/edge 참조 및 중복 확인, 최대 byte/depth/cost, terminal 도달성, 각 outcome에 대한 명시적 처리 필요.

- 순환은 maxVisits와 timeout, graph budget을 가진 명시적 재관찰 루프만.
- 같은 priority에 복수 eligible branch → ambiguity, 자동 첫 번째 선택 금지.
- 변이 node의 action에는 범위·예상 결과·verify·recovery 계약이 필요. 외부 부작용은 별도 승인 상태와 result certainty를 기존 guard/receipt에서 참조.
- subgraph는 parent permission/budget/scope의 교집합으로 동작하고 child namespace 및 다른 operation ID와 격리.
- evaluator는 순수 함수. IO와 tool invocation은 coordinator/dispatcher에 맡김.
- 후보가 부족하면 v1 fallback 또는 observation; 위험한 변이/미확정 효과가 생략될 수 있는 fallback은 허용하지 않는다.

## 3. 선택과 구성

ContextRouter/IntentDictionary → archetype, trigger 후보. 내부 모듈은 typed event로 core graph를 선택하며 외부 untrusted text에 선택권을 주지 않는다. 도메인 graph는 목적 및 범위와 capability 일치. 사용자/프로젝트 커스터마이징은 업무 단계와 낮은 위험의 선택을 조정할 수 있으나 core safety를 override하지 못한다.

우선순위: 명시적 core invariant > 사용자 권한/목적(상위 정책 안) > 적용 조건 정확성 > 승인된 스코프 패키지 > v1 일반 방법론. 보안상 상충 규칙을 우선순위로 덮지 않고 거절. 모델 판단은 유효한 후보 집합 내에서만 순위/abstain.

graphId/revision/hash는 operation 시작에 pin한다. 업데이트 도중 현재 작업의 조건을 조용히 바꾸지 않는다. 이전 revision 부재 시 상태를 복구하기 전 effect 재실행 금지.

## 4. 저장・승격

제안 위치 config/methodologies/<id>.json 및 사용자 로컬 승인 패키지 경로. 현행 config/methodology-rules.json는 v1 SSOT로 유지. IntentDictionary에는 후보 ID의 검색 신호만 추가하고 본문 복제 금지. 학습 후보는 별도 검증 상태를 갖고 user/maintainer review, shadow, enabled revision 단계. 새로운 규격을 승인하기 전 기존 동작에 영향 없음.

## 5. 결정 재현성

같은 관찰 snapshot, graph revision, policy, sequence에서 같은 eligible set을 얻어야 한다. 모델 선택을 했으면 그 결과와 adapter/version, evidence ID를 transition input으로 기록하여 replay. 단순 seed만으로 LLM이 동일 출력을 재생산한다 가정하지 않는다. 권한과 시효는 실제 실행 시 재검증하며 replay 자체는 기본적으로 효과 없는 검증이다.
