# 잔여 반례 패치 및 검증 — 2026-12-31

기준: `39eb4c4` 위의 로컬 수정. [09 독립 재검사](09-post-remediation-review.md)의 8개 반례를 대상으로 했다. 이번 단계에서 실제 운영 서비스 재시작, 배포, npm 발행, 커밋, 푸시, 실사용자 데이터나 외부 메시지 전송은 하지 않았다.

## 구현 요약

| 감사 항목 | 보완 |
|---|---|
| A01/M10 | HTTP executor의 내부 Bearer 인증과 검증된 tenant/logical session/job/generation 바인딩을 도입. 런타임 ID와 일치하지 않는 요청은 runner 전 403. SaaS 예약 세션의 기존 owner와 불일치하면 차단. 동일 테넌트도 세션 내 실행 직렬화. |
| R04 | 작업 소유권을 owner UUID + generation + lease로 검증하고 heartbeat를 갱신. 복구 CAS는 미만료 활성 작업을 보호한다. 종료·만료 결과가 불확실한 cron은 자동 반복 실행하지 않고 정지/검토 상태로 둔다. |
| R06/R07 | SaaS 작업 revision 및 실행 소유권 CAS, 상태 전이별 조건부 UPDATE. 취소 후 늦은 progress/completion, 잘못된 세대, 삭제된 레코드 재삽입 방지. 초기 claim과 동일 session의 pending approval도 직렬화. |
| R05 | 승인/거절 결정을 DB에 남긴다. claim 후 중단되어 실제 효과가 불명확한 running/legacy job은 uncertain으로 보존하고 원문을 재실행하지 않는다. |
| R03/E03/A04 | Assistant HITL은 현재 pending+interrupt+token 일치 시 한 번만 admission. token heartbeat 및 감시, cancel/unknown 상태와 완료의 CAS, 실패 플래그는 completed로 처리하지 않는다. 존재하지 않는 interrupt의 runner 오류에도 명시적 error 반환. |
| R07 HTTP | Worker의 job/claim별 AbortController, durable 취소 감시, HTTP fetch signal과 해당 원격 요청의 aborted/response-close 연결. 런타임 session lock 획득 뒤 그 turn에만 signal 연결; 대기 중 요청 취소는 이미 실행 중인 다른 turn을 중단하지 않는다. |
| R11 | task_deliveries의 occurrence/phase unique record, 전달 claim 및 결과 CAS. 불명확한 전송은 uncertain, 중복 자동 발송 차단; 늦은 결과는 다음 발생 회차 상태를 변경하지 않는다. |

## 추가로 발견한 인접 경계

- 기존 SaaS HTTP scope 누락 외, profile/LTM/chronicle이 local-global이라는 점을 확인. SaaS 예약 namespace에서는 scoped DomainLibrary 자동 학습만 보존하고 unscoped profile recall, global episode/chronicle event, local preference auto-write 및 공유 memory tool을 사용할 수 없게 했다. SaaS route의 shared companion memory 응답도 제한했다. 이는 의도적인 기능 절충이며 향후 owner-scope 저장소가 준비되면 복원한다.
- local 승인 모드와 persistent grant로 SaaS 행동이 허가되거나 SaaS grant가 local 공유 파일에 쓰이는 문제를 차단했다. SaaS는 manual 모드, exact session-specific grant만 지원한다. `always` scope는 SaaS API에서 거부하며 내부 resume에서도 persistent로 승격하지 않는다.
- streaming chat의 global modelManager 변경을 제거하고 ALS override 및 명시적 failure flag를 적용했다.
- CLI `/task run/trigger/retry`와 cron schedule/trigger/resume에서 상태를 덮어쓰지 않도록 CAS로 연결. 불확실한 실제 외부 결과가 확인되었을 때 별도 `retry-confirmed`/검토된 cron resume으로 처리한다. 기존 task proxy도 개별 필드 CAS로 보완했다.

## 검증 결과 (로컬, 합성 fixture)

- 신규 `harness/brain/tests/core/saas-turn-boundary.test.ts`: PASS. queued cancellation은 현재 turn을 건드리지 않음, 실제 활성 turn 취소, 오류 플래그, SaaS unscoped recall 및 global grant/turbo 차단과 session grants 검증.
- 신규 `apps/api/tests/saas-session-binding.test.ts`: PASS. 실제 executor → 실제 route → stub runner, 다른 tenant가 각자의 owner context를 받으며 binding/credential 불일치 요청은 runner 진입 전 403. per-request cancel 신호 검증.
- 신규 `apps/api/tests/saas-queue-fencing.test.ts`: PASS. 독립 DB connection CAS, legacy/expired recovery, durable decision, reserved metadata 주입 차단, 다른 job의 실행/요금에 영향을 주지 않는 취소.
- 신규 `harness/brain/tests/harness/task-lifecycle-fencing.test.ts`: PASS. lease/owner/generation CAS, HITL admission/실패 및 중복/회복, delivery occurrence/uncertainty.
- 기존 `cron-assistant-tools`, `cron-hardening`, `secretary`, `hermes-guardrails`, `saas` 집중 스위트 PASS. 모든 신규 테스트는 합성 데이터만 사용했다.
- Harness 생산 tsc 및 전체 typecheck, API 생산 tsc 및 전체 typecheck PASS. 기존 EventEmitter 응답 fixture의 타입 오류 수정.
- 최종 패치의 전체 112+ harness suite 및 전체 workspace build/smoke는 별도 독립 Codex 리뷰 단계에서 재검증한다. 이 문서는 기존 111/111 검증을 이번 신규 변경의 증거로 재사용하지 않는다.

## 남은 운영 리스크 / 검토 요구

- 외부 제공자가 이미 처리한 툴/전송 또는 remote request의 종료 여부는 exactly-once로 증명할 수 없다. 불명확하면 uncertain, 자동 재실행 금지. 작업별 상태는 실제 broker/provider의 idempotency 계약이 있을 때 추가 강화할 수 있다.
- job CAS와 tenant quota DB가 별도 트랜잭션이므로 중복 반영은 차단하지만 두 저장 사이 crash에서는 사용량 누락 가능. 이후 transactional outbox/ledger로 보완.
- 새 SaaS 바인딩은 서버 관리자 토큰을 신뢰하는 내부 서비스 전용이다. 자체적인 테넌트별 OS/파일시스템·플러그인 격리를 보증하지 않는다. public SaaS 배포는 별도의 workspace, allowlist 및 provider/resource 경계 검증이 필요하다.
- 예전 unscoped local 학습 기록의 소유자를 추측해 자동 이관하지 않았다. 배포 전 오래된 SaaS 세션 및 local-global 기록은 관리자가 검토한다.
- 오래된 실행 중 row에서 생존 PID만 있고 lease가 없는 경우 안전을 위해 자동 재실행하지 않는다. session.context.assistantTaskId 마커는 새 실행에서 생성.
- 사용자 요청에 따라 수정 후 독립 Codex 검토를 별도 진행한다. 리뷰는 코드·문서 확인, 회귀·적대적 테스트 및 신규 결함 보고에 한정하고 실제 배포/푸시/재시작하지 않는다.

### API 전체 재검증

pps/api/scripts/run_tests.ts hermetic suite: 11/11 PASS (신규 SaaS queue fencing, authenticated session binding 포함). 기존 broadcast, endpoint composition, localization, multimodal, routes, REST/WS SaaS, server remote security, web UI parity 모두 통과. 잔여 전체 harness 및 운영 번들 smoke는 독립 검토에 전달.
