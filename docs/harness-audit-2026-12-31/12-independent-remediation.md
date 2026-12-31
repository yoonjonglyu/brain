# 12. 독립 리뷰 후속 조치와 회귀 검증

[11. 독립 리뷰](11-independent-codex-review.md)에서 재현한 P1 7건과 P2 3건을 수정했다. 보고서 11의 판정과 줄 번호는 수정 전 스냅샷 기준이다. 아래 번호는 같은 반례를 가리킨다.

## 변경 경계와 검증 방법

- 기준은 `39eb4c4462338863d00f3338d8376fcafd6a62da`다. 첫 변경 묶음은 기존 미커밋 수정 30개, 신규 7개, 독립 리뷰 문서 1개다. 구현 전에 38개 파일을 인덱스에 따로 보존했다. 첫 서명 커밋은 `8f2108d8789264b6c64bee3066e66345c226b192`이며 Git 트리는 `b220754535e15f3d2b4a03e95288fdeb8a29040a`다.
- 두 번째 묶음은 아래 10건의 코드, 회귀 테스트와 문서다. 수정 전 합성 실험 4개를 첫 묶음에서 다시 실행했다. 시간과 횟수는 이번 실행의 관측값이다. 하네스와 API, 게이트웨이를 별도 임시 경로로 복제해 사용자 홈, 데이터, 테스트 DB를 분리했다. 실제 토큰과 제공자 설정을 제거하고 외부 Node 연결을 차단했다. 로컬 Git 이력과 설치된 의존성을 사용했다.
- 경로의 `H`는 `harness/brain/src`, `T`는 `H/modules/tasks`, `A`는 `apps/api/src`, `Q`는 `A/saas/queue`, `G`는 `apps/gateway/src`다. 함수명으로 최종 코드를 찾을 수 있다.

## P1

### 1. HTTP 결과를 확정할 수 없는 경우

- 재현. 실제 JobWorkerPool과 SQLite 큐에서 chat·승인·거절 직후 200 응답 본문을 잘랐다. 순서대로 completed, completed, cancelled가 저장됐다. 수락 직후 연결을 끊으면 failed, ID 없는 중단에는 임의 interrupt_pending이 생성됐다.
- 수정. `Q/job-executor.ts`의 `readRemoteOutcome`은 HTTP 상태, JSON, 출력, success와 실패 플래그의 일관성, 중단 ID를 검사한다. 리디렉션을 따르지 않는다. `Q/job-worker.ts`는 전송 후 결과가 모호하거나 중단 ID가 없으면 uncertain으로 기록한다.
- 검증. `apps/api/tests/saas-remote-outcome.test.ts`에서 본문 유실 세 경로, 상충하는 두 응답, 연결 단절, ID 누락을 각각 주입했다. 매번 전송 1회, 과금 갱신 0회, 같은 세션 후속 작업 queued를 확인했다.

### 2. 잠금 대기 중 만료된 임대

- 재현. 보조 연결이 BEGIN IMMEDIATE를 잡은 동안 만료 전에 완료 저장을 요청했다. 766 ms 대기 후 만료 시각을 531 ms 넘겨 completed가 저장됐다.
- 수정. `Q/job-store.ts`에서 claim, mutateClaim, renewClaim이 쓰기 잠금을 잡은 시점의 시간을 사용한다. 갱신 만료 시각도 그 안에서 산출한다.
- 검증. 같은 API 테스트의 `lockedLease`가 별도 worker thread와 Atomics로 실제 SQLite 잠금 순서를 제어한다. 400 ms 임대와 750 ms 잠금에서 만료 전에 호출했음을 확인하고 완료와 연장을 각각 거부하는지 검사했다. 회수 결과는 uncertain이었다.

### 3. 대기 작업 취소의 영향 범위

- 재현. 같은 세션의 선행 턴이 락을 잡고 있을 때 다른 연결에서 후행 작업을 취소했다. 5.4초 뒤 선행 신호가 중단됐고 취소된 작업 본문이 1회 실행됐다.
- 수정. `T/task-executor.ts`가 실행 소유자 UUID별로 컨트롤러를 관리한다. runner와 facade에 신호와 소유권 재검사 함수를 전달한다. `H/core/engine/runner.ts`는 락 획득 직후 확인한다. `T/task-store.ts`의 취소·삭제는 전이 직전 행을 같은 트랜잭션에서 확보한다. `T/assistant.ts`와 `H/core/session/session-runtime.ts`는 해당 실행 또는 승인 토큰에 연결한 턴만 중단한다.
- 검증. `harness/brain/tests/harness/task-ownership-races.test.ts`에서 실제 세션 락과 별도 SQLite 연결, 5.4초 대기로 선행 턴 정상 종료와 후행 본문 0회를 확인했다. 승인된 실행 중 로컬 취소도 즉시 해당 신호에 반영됐다. 아래의 작업 회귀는 같은 파일에 있다.

### 4. CLI 재실행과 cron 선점 경쟁

- 재현. retry 준비와 실행 사이에 다른 연결이 회차를 끝내고 다음 시간을 1시간 뒤로 옮겼다. 기존 CLI가 세대 2를 즉시 실행했다. 단발 작업도 다른 실행자가 점유한 동안 완료 문구를 반환했다.
- 수정. `T/task-store.ts`의 `claimManualTaskRun`이 상태, 예약 시각, 갱신 시각, 세대를 대조하고 검토 확인과 선점을 하나의 IMMEDIATE 트랜잭션에서 수행한다. 의존성 차단 시 확인도 롤백한다. `H/commands/task.ts`와 `T/cron-scheduler.ts`는 확보한 claim을 넘긴다. 이전 호출 방식도 오래된 예약 또는 세대를 거부한다.
- 검증. 실제 CLI 핸들러의 실행 진입 직전에 경쟁 연결의 선점을 시도했다. 단발·반복 모두 실행 1회, 세대 1이었다. 다음 예약은 미래로 유지되고 오래된 입력은 수동·직접 경로 모두 거부됐다.

### 5. 응답 유실 및 첨부 부분 실패

- 재현. 운영 모드에서 본문 수락 뒤 ECONNRESET, 이어 사진 실패를 주입했다. 본문 수락 2회와 사진 실패 1회 뒤 delivered였다.
- 수정. `T/delivery.ts`는 모호한 실패를 자동 재시도하지 않는다. `G/providers/telegram.ts`는 작업 전송 시 내부 재시도도 끈다. 명시적인 형식 거절 뒤 평문 전환은 유지한다. `T/task-store.ts`의 task_delivery_parts는 메시지(0)와 첨부(1 이상)를 전송 전 uncertain으로 기록하고 해당 세대의 sending 원장에서 수락 응답 확인 후 delivered로 바꾼다.
- 검증. 본문 응답 유실과 첨부 실패를 독립 주입해 각각 [uncertain], [delivered, uncertain]을 확인했다. 전체 상태는 모두 uncertain이었다. `apps/gateway/tests/gateway-providers-integration.test.ts`는 메시지와 승인 버튼의 네트워크 오류를 검사한다. 운영 번들의 Telegram 구현에 가짜 fetch를 주입했을 때 최초 계측은 전체 2회였다. 스택을 분리하니 로컬 Ollama 탐색 1회와 sendMessage 1회였다. 전송 상태와 본문 상태 모두 uncertain이었다.

### 6. HITL 최종 저장 경쟁

- 재현. 5.25초 실행 중 임대 확인 3회 뒤 최종 비교·교환 직전에 취소를 먼저 기록했다. DB는 cancelled였으나 runner는 성공을 반환했다.
- 수정. `H/core/engine/runner.ts`의 `resume`이 최종 동기화 실패와 예외를 호출자에게 전달한다. 소유권을 잃은 실행에는 성공 이력과 후속 학습을 확정하지 않는다.
- 검증. 두 번째 연결이 최종 동기화에 앞서 취소하면 오류가 반환되고 완료 브리핑은 0건이다. 별도의 컴파일된 번들 실험에서도 갱신 3회, error=true, cancelled를 확인했다.

### 7. SaaS 승인 범위

- 재현. 동일한 fixture.txt 경로의 쓰기 내용을 alpha에서 beta로 바꾸어도 기존 세션 승인이 유효했다. 실제 파일 쓰기는 수행하지 않았다.
- 수정. `H/guards/approval-grants.ts`가 테넌트, 세션, 해석된 작업 디렉터리, 도구, 전체 JSON 인자의 SHA-256을 버전이 있는 승인 키로 사용한다. SaaS 승인 해제와 초기화도 해당 세션에 한정한다. 큐 저장소에서도 once와 session 이외의 승인 범위를 거부한다.
- 검증. 같은 인자는 승인되고 본문 변경과 작업 디렉터리 변경은 거부됐다. 초기화는 해당 승인 1건을 제거했다. 기존 로컬 영구 승인과 SaaS 메모리 경계 회귀도 유지했다.

## P2

### 8. 원격 job 및 세대 수락 기록

- 재현. 같은 서비스 인증과 소유자에 대해 동일 job의 세대 3, 3, 1이 모두 runner에 진입했다.
- 수정. `A/middleware/saas-turn-receipts.ts`와 `A/routes/session-routes.ts`가 인증된 chat, stream, approve 진입 시 remote_receipts.db에 먼저 수락 기록을 남긴다. 첫 실행은 세대 1이어야 한다. 직전 중단 ID를 정확히 잇는 다음 세대 승인만 허용한다. 같은 세대와 세션, 동작, 본문의 완료 건은 결과만 반환한다. 불일치, 진행 중, 미확정 기록은 충돌로 처리한다.
- 검증. `apps/api/tests/saas-session-binding.test.ts`가 중복, 동시 진입, 다른 본문, 건너뛴 세대, 이전 세대, 잘못된 중단 ID, 결정 반전과 스트림 재호출을 검사한다. 별도로 번들 API에서 한 결과를 저장하고 다른 수락 기록만 남긴 뒤 자식 프로세스를 종료했다. 새 프로세스는 완료 건을 재사용하고 미완료 건의 재진입을 차단했다.

### 9. 실행 중 cron 재등록

- 재현. 다른 연결이 점유한 이름에 enqueueTask를 다시 호출하자 같은 ID로 세대 1과 2를 연이어 받았다.
- 수정. `T/assistant.ts`와 `T/task-store.ts`의 `registerCron`이 이름 조회와 생성 또는 유휴 상태 확인 후 갱신을 같은 쓰기 트랜잭션에서 처리한다. 일반 자동 선점도 검토 필요 또는 승인 재개 중인 행을 제외한다.
- 검증. 직접 재등록은 거부됐고 기존 ownerId가 보존됐다. 다른 연결의 추가 선점은 실패했다.

### 10. 연속 승인과 결과 알림

- 재현. i1에 이어 i2가 발생하고 최종 완료된 뒤에도 발송은 총 1회였고 원장은 i1의 delivered였다.
- 수정. `T/task-executor.ts`와 `T/task-store.ts`가 다음 중단 ID 및 최종 결과마다 각각 원장을 등록한다. `T/assistant.ts`는 승인 거절 알림과 명시적 작업 취소를 구분한다. `H/types/protocol.ts`와 `G/daemon.ts`가 작업 측의 전송 상태를 공유해 게이트웨이의 독립 재발송을 막는다.
- 검증. i1, i2, 최종 결과의 키 3개와 호출 3회를 확인했다. i1 재사용은 거부됐다. 별도 거절 사례는 작업 상태 cancelled를 유지한 채 거절 결과 전달을 기록했다.

## 실행 결과와 실패 기록

| 구분 | 실행 방법과 결과 |
| --- | --- |
| 집중 회귀 | 하네스 Task Ownership Races, Task Lifecycle Fencing, Cron 2종, SaaS Turn Boundary 통과. API 및 게이트웨이 경합·장애 회귀는 각 전체 실행에 포함 |
| 하네스 | `scripts/run_all_tests.ts --concurrency=1` 첫 실행 114/114 통과(651.11초). 실행 도중 일부 보완을 반영해 최종 빌드와 동일한 별도 복제본에서 다시 실행했다. 최종 114/114 통과(483.62초) |
| API | `apps/api/scripts/run_tests.ts` 12/12 통과 |
| 게이트웨이 | `apps/gateway/scripts/run_tests.ts` 7/7 통과 |
| 빌드 | 하네스 → API → 게이트웨이 순서로 각 패키지의 `tsc -p tsconfig.build.json` 및 루트에서 `node harness/brain/scripts/post_build.js` 통과 |
| 타입 | 하네스, API, 게이트웨이 각각 로컬 TypeScript의 `tsc --noEmit` 통과. 첫 검사에서 신규 CLI 테스트의 nullable 응답(TS18047)을 발견해 응답 존재 단언을 추가한 뒤 재검증 |
| 운영 번들 이전 | `harness/brain/scripts/verify_dist_smoke.js` 통과. 작업공간 링크 없이 번들 앱 4개가 같은 런타임을 해석하고 Gateway·API·Cockpit 모듈을 불러왔다. 플러그인 10개, 도구 명세 13개, 웹 자산 31개, CLI 버전·doctor·yongyeon inspect 확인 |

테스트 스크립트는 설치된 tsx로 실행했다. 최종 복제본의 변경 대상과 원본은 결과 문서 편집 전 파일별 SHA-256으로 대조했다. 위 운영 모드 실험은 실제 제공자 없이 임시 홈에서 빌드한 코드와 합성 입력으로만 실행했다. 두 번째 변경 묶음은 소스·테스트 23개 파일과 감사 문서·변경 로그 5개 파일이다.

## 운영 전 확인할 사항

- remote_receipts.db는 job별 최신 결과 본문을 보존한다. 파일 접근 권한, 민감한 출력의 보관 기한, 백업과 복구 정책을 정해야 한다. 자동 삭제는 구현하지 않았다. 기록을 너무 일찍 지우면 재실행 방지 근거도 사라진다. 같은 job을 받는 처리기는 일관된 수락 저장소를 사용해야 한다. 서로 분리된 호스트나 DB 사이의 중복 방지는 검증하지 않았다.
- 기존 수락 기록 없이 남은 승인, 실행 중 중단된 기록, 비정상 HTTP 상태와 응답 유실은 운영자가 실제 효과를 대조해야 한다. 자동으로 요청을 다시 보내지 않는다. 스트림 중복 요청에는 최종 결과만 반환한다. 기존 SaaS 승인 키나 JSON 인자 순서가 달라진 요청에는 재승인이 필요할 수 있다.
- 임대와 취소는 이미 발생한 외부 효과를 되돌리지 않는다. 다른 프로세스의 취소는 갱신 또는 다음 소유권 확인까지 지연될 수 있다. 세션, 작업 DB, 외부 제공자는 단일 트랜잭션을 공유하지 않는다. 메시지와 첨부 단위 상태는 제공자 내부의 긴 메시지 분할 조각까지 추적하지 않는다.
- 실제 모델, 메신저, 운영 DB, 다중 호스트 장애, 전원 손실, 실서비스 재시작은 검증 범위 밖이다. 로컬 검증을 위해 배포, 태그, 푸시 또는 게이트웨이 재시작을 수행하지 않았다.
