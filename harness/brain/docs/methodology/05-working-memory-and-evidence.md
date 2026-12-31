# 05 — 분기 작업 기억·증거·복구

## 1. 새로운 것은 판단의 연결 관계다

FactLedger는 작업 사실 원천, ToolExecutionJournal/ExecutionReceipt는 행동 상태 원천, AuditLogger/approval store는 신뢰/권한 원천이다. 신규 상태는 출처 원본을 중복 저장하지 않고 이들을 참조한다. v1의 lastMutationIndex/time/window 기반 coarse gate는 대상 및 operation별 의무 연결을 보강한다.

~~~ts
type WorkingMethodologyState = {
  scope: ScopeRef; operationId: string; requestId: string;
  graph: { id: string; revision: string; digest: string };
  currentNode: string; stack: Frame[]; seq: number; stateRev: number;
  goalRef: string; hypotheses: Hypothesis[];
  judgments: JudgmentRef[]; evidenceRefs: EvidenceRef[];
  obligations: { id: string; status: 'pending'|'satisfied'|'invalidated'|'blocked'; refs: EvidenceRef[] }[];
  effects: ActionRef[]; protectedEntities: EntityRevRef[];
  budget: { steps: number; pivots: number; modelCalls: number; deadline: string };
  pendingEffect?: { callId: string; key?: string; certainty: 'not-accepted'|'accepted'|'unknown' };
};
~~~

상태는 결론 전문이나 모델의 private reasoning을 저장하기 위한 것이 아니다. 간단한 결정 이유 코드, 사실과 가설, 근거·반증·결과·의무만 구조화한다.

## 2. 증거의 정확한 귀속

EvidenceRef = sourceKind/sourceId, actor/tenant/ws scope, observation time/seq, subject/revision, digest, access policy, observation/verification type. 도구 호출 성공이면 기존 journal call ID, 결과값은 read-authorized source에 연결. 실제 파일/HTTP 응답을 해석하는 단계는 해석·측정과 원본을 분리한다.

검증 계약: 대상 revision, 예상 관찰, 필요 부정 검사 및 관련 mutation barrier. tool succeeded는 원자 함수의 성공일 뿐 전체 사용자 목표 성공이 아니다. 오래된/다른 패키지 테스트 및 단순 명령 문자열은 증거 의무를 충족하지 않는다. 정적 설계/분석처럼 mutation 0회에도 주장별 근거 필요. 간단한 direct 질의는 fast path.

## 3. 내구성

초기 read-only shadow에서는 기존 Session 기반 compact snapshot + bounded transition ring. long-running/effectful graph를 도입 전에 아래를 검증한다.

- operationId+seq unique, compare-and-swap expected stateRev, duplicate event no-op.
- 효과 실행 이전 stable toolCallId/intent/필요 의무 durable 기록. 효과 결과는 기존 journal/receipt에 settle 후 전이. 별개 DB 간 원자성 가정 불가; crash reconciliation 필수.
- crash 전후 request 수락 여부 불명확하면 uncertain. 독립 조회/receipt 또는 idempotency contract가 없으면 재실행 금지. 기존 checkpoint는 파일 복구이지 외부 부작용까지 rollback하지 못한다.
- 취소/clear/reset 후 epoch fencing으로 늦은 결과를 격리. 실제 이미 발생한 효과는 지우지 않는다.
- tenant/workspace/session이 달라지면 이전 상태나 권한을 자동 재사용하지 않는다.
- operation의 graph revision과 선택 결과를 유지. 새 규칙으로 과거 실제 효과를 재작성하지 않는다.

저장 대안 A 메인 turn에 모두 누적(비권장, 무한 성장). B 기존 session state+저널 참조(초기 추천). C 독립 durable operation table(장기 작업 내구 필요성이 입증된 뒤). 별도 EvidenceLedger DB 및 전체 transcript 복제는 불필요. 실제 migration 시 기존 SQLite/WAL 운영·backups/retention/보안 정합성 검토.

## 4. 컨텍스트 규율

현재 node, 목표/권한 경계, graph pin/operation ID, 필요한 evidence 및 unresolved effect/obligation을 compact directive로 투영. 전문은 JIT pull. direct path에서 추가 토큰과 모델 호출 0 목표. 압축 때 필수 근거 참조·state fence를 유지하고 축약 전후 동일한 eligible transition을 얻는지 검증한다. 요약으로 사실이나 권한을 창조하지 않는다.

## 5. 완료와 정직성

verified/partial/blocked/unverified/uncertain을 분리한다. 사용자 응답은 retry budget 종료 시 미검증으로 전달해 무한루프를 막지만, 이후 release/비가역 mutation은 필요한 검증 없는 상태에서 진행하지 못한다. 취소 또는 미확정 효과의 기록은 삭제하지 않고 상태를 사용자에게 전달. Evidence별 retention은 기존 원천 및 접근권한에 종속되고 근거가 만료되면 새 관찰을 요구한다.
