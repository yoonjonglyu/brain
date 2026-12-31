# 감사 패치 독립 재검사 — 2026-12-31

대상: 로컬 `39eb4c4` (원격 main 대비 57개 커밋). 기존 49개 조치 커밋과 [08 회귀 검증](08-regression-validation.md)의 111/111 결과는 유지하되, 장애 창·동시성·실행 경계는 별도 판정한다. 이번 재검사는 해당 영역 중심의 표본 감사이며 나머지 49개 전부에 대한 독립 보증은 아니다. 실제 사용자 작업, 외부 메시지, LLM, 운영 DB, 배포에 접근하지 않았다. 임시 DB와 합성 fixture, stub runner를 사용했다.

## 판정: 릴리스 보류 권고

초기 원자 claim, 개별 세션 키와 DomainLibrary의 명시적 스코프, 일반 task 완료 fencing은 유효하다. 그러나 스코프를 전달하는 경로와 승인/취소/복구 상태 전이의 사각지대가 남는다. 아래 조치는 기존 감사 항목을 다시 열어야 한다.

| 항목 | 우선순위 | 검증 상태 | 결과 |
|---|---|---|---|
| M10/A01 HTTP 테넌트 컨텍스트 | P0 (HTTP executor 사용 시) | 통합 재현 | 다른 session ID이지만 두 요청 모두 tenantId 미설정; 학습 스코프 공유 |
| R04 임대 및 장애 복구 | P1 | DB 재현 + 코드 | 동일 살아 있는 PID, 미만료 lease의 실행을 pending으로 회수 |
| R06/R07 SaaS 상태 경합 | P1 | DB 재현 | 취소 후 stale completion이 상태 덮어씀; 초기 동시 claim은 통과 |
| R05/R06 승인 재개 및 crash recovery | P1 | 중단 상태 DB 재현 + 코드 | claim 완료 후 중단된 running job을 새 pool이 복구하지 않음 |
| R03/E03/A04 Assistant HITL 완료 | P1 | 실제 함수 재현 | cancelled + aborted resume을 completed로 덮고 완료 briefing 기록 |
| A04 HITL 오류 계약 | P1 | 실제 runner 재현 | 없는 interrupt에 Resume Error 텍스트만 반환; error 플래그 누락 |
| R07 HTTP/동일 세션 취소 | P1 (조건부) | HTTP stub + 코드 | HTTP 요청 signal 미전달, 로컬 session abort만 호출; job별 구분 없음 |
| R11 delivery 상태 기록 | P2 | 코드 검토 | idempotency key 기록만 존재, 회복/중복 차단 미확인 |

## 1. M10 / A01 — HTTP 경로가 ownerScope를 잃음

- `apps/api/src/saas/queue/job-executor.ts:94-103` in-process는 session.context.tenantId를 명시한다. 반면 HTTP executor `:194-249`는 해시 키를 포함한 URL과 message/profile/model/images만 보낸다.
- `apps/api/src/routes/session-routes.ts:151-159,211-218`은 session.context를 초기화하고 channel만 지정, tenantId를 바인딩하지 않는다.
- `harness/brain/src/core/engine/runner.ts:478-504` 및 `harness/brain/src/prompts/index.ts:403-412`는 tenantId에 따라 학습/검색 ownerScope를 결정한다. `domain-library.ts:597-614`는 unscoped 요청에서 local lesson을 읽는다.
- 실제 HTTP executor → 실제 session route → stub runner의 호출을 두 가짜 tenant로 연결했다. 결과: 서로 다른 sessionId이나 두 tenantId가 undefined. 별도 합성 lesson 검증에서 unscoped fixture marker는 unscoped guidance에 그대로 포함되고 명시적 tenant scope에서는 제외됐다. 실제 고객 데이터 유출을 재현한 것은 아니며 HTTP 모드 사용 시 발생하는 격리 결함이다.
- 수정: 인증된 내부 서비스 호출에 검증 가능한 tenant/job/session 바인딩을 전달하고 서버가 ID와 소유권을 검증한다. 신뢰되지 않은 body의 tenantId를 그대로 사용하지 않는다. 바인딩 실패 시 fail-closed. HTTP 및 in-process, chat/stream/resume 측 모두 tenant 간 학습/리콜/프로필 메모리 검증. 별도 HTTP executor를 사용하지 않는 배포는 즉시 위험이 낮지만 패키지 공개 전 닫아야 한다.

## 2. R04 — lease는 저장되지만 갱신되지 않음

- `task-store.ts:484-489,512-536`에서 lease 및 renewTaskLease가 정의됐으나 전체 src 호출 검색에서 갱신 호출은 정의 외 없음.
- `worker.ts:95-105,137,148`는 동일 PID인 살아 있는 소유자를 제외하지 못하고, 회수 결과를 무조건 saveTask한다. `assistant.ts:432`의 worker 시작 시 복구가 실행된다.
- 실험: fake cron을 임대 등록하여 상태 running, leaseExpiresAt > now를 검증. 동일 PID에서 recoverOrphanedTasks를 호출하자 회수 1, pending. 기존 worker가 계속 수행 중이라면 중복 외부 효과의 위험. 세대 증가로 늦은 완료만 차단되며 이미 시작된 효과를 취소하지는 않는다.
- 해결: 주기적 lease heartbeat를 실행과 묶고, 갱신 실패 시 실행 중단. 활성 owner identity(프로세스 incarnation+UUID+generation)를 검증하고 복구도 CAS 또는 IMMEDIATE tx로 수행. 결과 불확실한 외부 효과는 자동 재실행이 아니라 확인 필요 상태. occurrenceKey는 동일 occurrence 재처리 시 유지한다.
- 테스트: live same-PID, 다른 PID, 15분 이상 실행, 갱신/회수 경합, PID reuse, expired lease 이후 이전 worker 효과/완료 차단.

## 3. R06/R07 — SaaS claim만 원자화, 이후 전이는 무조건 REPLACE

- `job-store.ts:134-170`의 IMMEDIATE claim은 합성 두 번 claim에서 두 번째 null로 통과.
- `job-store.ts:61-83`의 INSERT OR REPLACE, `job-queue.ts:76-77,105` 및 `job-worker.ts:99-124,170-255`의 조회 후 별개 저장은 취소/세대 조건 없는 경합.
- DB 인터리빙 재현: worker A가 claim한 detached row 보유 → queue.cancelJob으로 cancelled 확인 → 구 row를 완료 상태로 updateJob → completed로 바뀜. 실제 병렬 시간 경쟁을 반복한 것이 아니라 경쟁에서 발생 가능한 저장 순서를 정확히 실행.
- 해결: 모든 전이를 expected state/generation/claimedBy 조건付き UPDATE로 단일 transaction 처리. 취소와 최종 결과는 CAS로 단일 승자, 변경 행 1일 때만 event/quota 처리. 삭제된 행을 REPLACE로 되살리지 않는다. 승인/거절도 awaiting_approval + exact interrupt에 조건 적용.
- 테스트: 서로 다른 DB connection, barrier로 중간 취소/완료 순서 강제, 중복 진행 및 quota 증가 0.

## 4. R05/R06 — 승인 정보 소비 전후의 crash window

- `job-worker.ts:153-166`는 persisted pendingResume을 executor 호출 전에 제거하고 lastConsumedResumeInterruptId만 기록.
- worker는 queued 상태만 claim; running에 대한 lease/recovery 실행 경로가 없다. crash 후 승인 intent의 완전한 내용 및 실행 여부가 불명확하다.
- 합성 DB에 claim 직후(소비 마커만 남은 running) 상태를 만든 뒤 새 pool을 실행했다. 실행 0, 상태 running 유지. 사용자가 결과를 영구 대기하게 될 수 있다. 임의 requeue를 추가하면 원문 재실행 위험이 존재한다.
- 해결: approved_intent / resume_claimed / execution_started / outcome_recorded를 durable ledger로 정립. 원본 interrupt 참조와 결정/세대 유지. interrupted session/실행 journal과 조합해서 재개 가능 또는 uncertain을 분리. 자동 원문 실행 금지.
- 테스트: 승인 직후·claim 직후·실행 직전·실행 직후 각 중단 지점을 실패 주입, 실제 resume 횟수 및 확정 상태 검증.

## 5. R03/E03/A04 — Assistant HITL 상태 전이 우회

- `harness/brain/src/modules/tasks/task-executor.ts:535-603`의 syncAssistantHitlDecision은 기존 상태/세대/interrupt 검증 없이 approved=true이면 result와 상태를 completed 혹은 다음 cron pending으로 변경한다. error/abort/limitReached도 확인하지 않는다.
- 합성 cancelled task에 approved=true, error 및 isAborted=true resumeResult를 넘기자 cancelled → completed 변경과 completed briefing을 실제 실행으로 재현했다.
- 해결: 대기 상태+interrupt+generation 일치 CAS, terminal 상태 불변, 결과 실패 플래그 통합 처리. 다음 cron·briefing·delivery는 확정 outcome 이후 transactional/outbox. 오래된 approval은 무시 또는 명시적 실패.

## 6. A04 — API 오류 표현만 반환되는 resume catch

- `runner.ts:385-395`: partialStats 없는 exception에는 output 문자열 및 0 stats만 반환. `engine.ts:191-193`의 invalid/no interrupt가 대표적이다.
- 실제 runner.resume에 존재하지 않는 interrupt를 전달한 결과 Resume Error가 output에 있으나 result.error/isAborted 모두 undefined. session route `session-routes.ts:369-386`, worker의 success 판정은 명시 플래그를 보기 때문에 실패가 성공으로 분류될 수 있다.
- 해결: run/resume 동일한 typed failure contract, invalid interrupt/uncertain marker는 409 또는 명시적 failure result, 정상 output과 분리. API/HTTP/worker/assistant integration 테스트.

## 7. R07 — HTTP 취소가 원격 작업을 중단하지 못함

- `job-queue.ts:107-115`는 runtime import 후 현재 프로세스의 runner.abortSession(session key)를 호출한다. `job-executor.ts:194-249`는 fetch signal/remote cancel 계약 없음.
- stub fetch에서 init.signal undefined 확인. HTTP executor 활성 시 local runner와 remote executor의 process 경계 때문에 로컬 abort는 원격 실행 취소 보장이 아니다. 같은 tenant/session의 여러 job이 대기/실행하면 session 단위 abort는 다른 job을 중단시킬 가능성도 있다.
- 해결: 작업별 jobId+generation 기반 execution handle 및 AbortController. 승인된 remote cancel endpoint와 실제 acknowledgement, interruption 확인 전 cancel_requested/uncertain 상태 유지. 동일 세션에서 대기 job 취소가 현재 실행을 건드리지 않도록 분리.
- 검증: mock 원격 runner에서 첫 툴 이후 취소, 두 번째 실행 0, 다른 job 지속, 연결 단절/중단 불명확 상태 검사.

## 8. R11 — delivery key는 관측 기록이지 dedup 제어 아님

- `task-executor.ts:314-324,359-383,423-430,461-468`에 pending/delivered/failed 및 키 기록이 있으며 다른 소비자/재개 로직은 검색되지 않음. `patchTaskMetadata`는 관련 세대/키 조건을 받지 않아 다음 occurrence 상태 덮어쓰기도 가능하다.
- pending 기록 이후 crash는 전송 여부를 모르는 상태; 반환된 성공/실패 구분 자체는 개선.
- 해결: occurrence별 unique outbox, delivery attempt 상태·키와 CAS, 제공자 idempotency 지원 시 동일 키 전달. 지원하지 않으면 uncertain으로 두고 중복 전송 보장 주장 금지.
- 테스트: 발송 전/후 중단, 늦은 delivery result, 다음 occurrence와 충돌; 외부 전송 없이 fixture로 검증.

## 재검사 정리

이번 검증에서는 3개 독립 합성 probe 실행이 성공했고 위 재현 결과를 얻었다. 재현 스크립트는 OS 임시 디렉터리에 생성했으며, 운영 작업/서비스에 연결하지 않았다. 원래 테스트 통과와 새로운 반례는 모순되지 않는다. 조치 상태를 implementation landed / regression passed / adversarial verified로 분리하여 마지막 등급까지 닫는 방향을 권고한다. 실제 소스 패치, 커밋, 푸시, 게이트웨이 재시작은 수행하지 않았다.

### Focused existing regression rerun

- M10 DomainLibrary isolation: PASS.
- Cron hardening: PASS (10 sections).
- API SaaS: PASS (7 sections).

All three existing suites passed using independent temporary homes. The adversarial counterexamples above remain reproducible on the same baseline.
