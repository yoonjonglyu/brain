# 11. 독립 코드 리뷰 — 2026-12-31

> 아래는 수정 전 독립 리뷰다. 이후 10건의 조치 및 검증 결과는 [12. 후속 조치와 회귀 검증](12-independent-remediation.md)에 기록했다.

**릴리스 보류 권고.** 임대 만료 후 완료 저장, 취소된 대기 작업의 실행, 수동 요청 하나로 다음 cron 회차까지 실행되는 경합, HTTP 응답 유실의 성공 처리와 메시지 중복 수신을 재현했다. 수정 우선순위는 실행 소유권과 결과 확정 경계다. 인증된 정상 경로에서 두 테넌트의 메모리나 영구 권한이 섞이는 현상은 이번 표본에서 관찰되지 않았다.

- 기준은 `39eb4c4462338863d00f3338d8376fcafd6a62da` 위의 로컬 수정 30개 파일(+1,242/−940)과 신규 7개 파일이다. [09 재검사](09-post-remediation-review.md), [10 조치 기록](10-remediation-recheck.md), 변경된 코드·테스트·문서와 관련 호출부를 대조했다. 두 격리 복제본 모두 대상 37개 파일의 SHA-256이 원본과 일치했다. 행 번호는 해당 수정본 기준이다.
- P1은 중복·미승인 실행, 다른 실행 중단, 결과 오확정으로 배포 전 수정이 필요한 항목이다. P2는 특정 배포·연동 조건에서 드러나는 문제다. 인접 기존 코드에서 비롯된 문제도 조치의 보장 범위에 영향을 주면 포함했다. 기준 커밋에서 모든 실험을 반복하지 않았으므로 신규 회귀 개수로 해석하지 않는다.
- 아래에서 `H/`는 `harness/brain/src/`, `T/`는 그 아래 `modules/tasks/`, `A/`는 `apps/api/src/`, `Q/`는 그 아래 `saas/queue/`를 뜻한다. 각 실험은 합성 작업과 임시 DB를 사용했다.

## 배포 전 수정할 P1 7건

### 1. HTTP 본문 유실이 성공으로 저장되고 다음 실행이 허용된다

`Q/job-executor.ts:36–45,181–207,210–239` · `Q/job-worker.ts:155–196,213–223` · `Q/job-store.ts:159–165`

실제 JobWorkerPool, JobQueue, JobStore와 HttpBrainJobExecutor를 연결했다. fetch 대역을 한 번만 호출하고 동일 세션 후속 작업의 claim을 시도했다. 승인·거절은 기존 claim을 awaiting_approval로 바꾸고 정확한 interrupt로 decideApproval을 먼저 기록했다.

| 주입 지점 | 실제 저장 상태 | 후속 claim |
|---|---|---|
| chat HTTP 200 뒤 json() 실패 | completed | 허용 |
| 승인 HTTP 200 뒤 json() 실패 | completed | 허용 |
| 거절 HTTP 200 뒤 json() 실패 | cancelled | 허용 |
| chat HTTP 200, success=false만 반환 | completed | 허용 |
| chat 대역이 요청을 받은 직후 연결 오류 | failed | 허용 |
| interrupted=true, ID 누락 | awaiting_approval, 임의 ID interrupt_pending | 차단 |

본문 예외를 빈 객체로 바꾸고 success를 검사하지 않는다. 일반 실행의 전송 예외는 failed로 분류된다. 원격 작업이 이미 도구를 실행했거나 승인 대기 중일 수 있다.

**개선** 응답 스키마와 success, 실제 interrupt ID를 검증한다. 수락 전 확정 실패와 전송 후 결과 불명을 구분하고, 후자는 승인·거절·일반 실행 모두 uncertain으로 묶어 확인 전 후속 claim을 막는다. 모호한 결과를 확정하는 운영 경로도 필요하다.

### 2. SQLite 쓰기 잠금 대기 중 만료된 queue lease로 완료할 수 있다

`Q/job-store.ts:115–121,135–157,198`

실제 두 번째 SQLite 연결을 worker thread에 열고 준비 신호를 기다렸다. 첫 연결로 250 ms 임대를 획득한 뒤 다른 연결이 650 ms 동안 BEGIN IMMEDIATE를 유지했다. 만료 전에 mutateClaim을 호출하자 **663 ms 대기 후 만료 431 ms 뒤** 콜백에 진입해 completed를 저장했다. 회수자가 먼저 상태를 바꾼 경우에는 기존 CAS가 막는다.

**원인과 개선** 기본 인자 nowMs가 트랜잭션 진입 전에 평가된다. renewClaim도 같은 시각을 전달한다. 쓰기 잠금 획득 후 소유권 확인과 같은 위치에서 현재 시각을 읽고, 갱신 기한도 그 시각부터 계산한다. 테스트용 고정 시각 대신 잠금 안에서 호출할 시계를 주입한다. 같은 실험에서 완료와 연장 모두 거부되는지 확인한다.

### 3. Assistant의 대기 작업을 취소하면 선행 턴이 멈추고 취소된 턴이 실행된다

`T/task-executor.ts:18–20,63–77,208–218,238` · `T/assistant.ts:364–387,398–404` · `H/core/session/session-runtime.ts:57–91`

실제 defaultSessionRuntime으로 assistant 세션 락을 잡고 선행 턴을 대기시켰다. 같은 세션의 Assistant 작업이 runner 대역에서 같은 락을 기다릴 때 다른 연결로 cancelCurrentTask를 호출했다. 5.4초 뒤 선행 턴을 풀었다. **선행 signal.aborted=true, 취소된 작업 본문 진입 1회, DB 상태 cancelled**였다. 대역은 받은 다섯 번째 인자를 그대로 withSessionLock에 넘겼다. 기존 SaaS signal 테스트는 통과한다.

**개선** 체크 실패 시 세션 단위 abort가 현재 락 보유자를 중단한다. leaseAbort.signal은 script에는 전달되지만 두 runner 호출에는 빠진다. 실행 세대별 컨트롤러를 cancel·delete·heartbeat와 연결하고 runner 및 facade에 signal을 전달한다. 락 획득 직후에도 소유권을 다시 확인한다. 회귀 조건은 선행 턴 정상 종료와 취소된 본문 진입 0회다.

### 4. CLI 수동 실행 준비와 claim 사이에서 다음 cron 회차가 조기 실행된다

`H/commands/task.ts:92–136` · `T/task-store.ts:313–332,606–626,660–687` · `T/task-executor.ts:52–58` · `T/cron-scheduler.ts:278–291`

실제 taskHandler의 retry를 호출했다. executeTask 진입 직전에 두 번째 연결이 due 작업을 선점해 세대 1을 완료하고 다음 시각을 1시간 뒤로 저장하도록 순서를 고정했다. 이어 원래 executeTask를 호출하면 동일 ID만으로 미래 예약도 선점해 세대 2의 runner가 즉시 1회 호출됐다. 별도의 단발 작업은 다른 연결이 running으로 유지했는데도 CLI가 완료 문구와 PENDING, No output을 반환했다. 이는 두 작업의 동시 실행에 의존하지 않는다.

**개선** 검토 확인, 수동 실행 준비, 세대 증가와 claim을 단일 IMMEDIATE 트랜잭션으로 묶고 이미 확보한 claim으로 실행한다. 분리해야 한다면 예상 세대·예약 시각·요청 ID를 함께 검증한다. 선점 실패의 CLI 응답은 최신 상태를 다시 읽어 구분한다. cron trigger도 동일한 경계를 사용한다.

### 5. 전송 원장 한 건 안에서 이미 수락한 메시지를 다시 보내고 일부 실패도 delivered가 된다

`T/task-executor.ts:168–180,356–376,393–401` · `T/task-store.ts:476–517,520–543` · `T/delivery.ts:106–132,220–249`

테스트 모드에서는 재시도가 생략되므로 독립 임시 홈에서 production 분기를 사용했다. registerDeliveryProviderLoader에 메모리 대역을 등록하고 설정 조회도 가짜 값으로 대체했다. sendMessage가 수신 횟수를 올린 뒤 첫 호출만 ECONNRESET을 던지고, sendPhoto는 실패하게 했다. **본문 수락 2회, 사진 실패 1회, 최종 deliveryStatus=delivered**였다. 실제 메신저를 호출하지 않았다.

**개선** 기존 sendWithTransientRetry는 제공자가 수락했는지 알 수 없는 오류에도 다시 호출한다. 멱등성을 보장하는 채널에만 동일 키로 재시도하고, 수락 여부가 불명확하면 첫 오류에서 uncertain으로 보존한다. 본문과 첨부별 결과를 기록하고 일부 실패를 전체 성공으로 표시하지 않는다. 원장 CAS와 프로세스 중단 후 sending 회수는 별개로 유효하다.

### 6. HITL 최종 CAS에서 졌는데도 runner가 성공을 반환한다

`H/core/engine/runner.ts:347–358,379–419` · `T/task-executor.ts:540–545,588–594` · `T/task-store.ts:366–381,444–460`

실제 runner.resume과 Assistant singleton으로 정확한 interrupt를 승인했다. engine.resume 대역을 5.25초 지연시켜 최초·주기·종료 직전 갱신 3회를 확인했다. syncHitlDecision 진입 시점에 취소를 먼저 저장하고 원래 sync를 실행했다. CAS는 취소를 보존했지만 **DB cancelled, 반환 output=stub success, error=false**였다. sync의 null을 무시하며 예외도 로그만 남긴다.

**개선** 최종 전이 결과를 호출자에게 반환한다. 소유권 상실, 저장 실패, 취소 승리에는 명시적 불확실·취소 결과를 전달하고 완료 기록과 자동 학습을 확정 뒤로 옮긴다. 세션 저장과 task DB 사이 중단은 재조정 대상으로 남긴다.

### 7. SaaS 세션의 파일 쓰기 승인이 다른 내용에도 재사용된다

`H/guards/approval-grants.ts:184–198,224–236,253–258,342–347` · `H/core/engine/response-dispatcher.ts:327–331,429–437` · `H/agent-tools/file/skill.json:39–50`

합성 SaaS 세션에서 file.writeFileAsync의 경로 fixture.txt와 data=alpha를 session으로 기록한 뒤 실제 파일 쓰기 없이 isPreAuthorized만 평가했다. 동일 인자 true, **같은 경로의 data=beta도 true**, 다른 테넌트 세션 false였다. 파일 서명이 경로만 포함한다. manual에서 승인이 필요한 비멱등 쓰기에도 이 판정이 적용된다. 로컬 영구 grant가 테넌트로 넘어간 증거는 없다.

**개선** SaaS에서 동일 작업만 승인하려면 실제 적용되는 경로·워크스페이스·내용 등 의미 있는 인자를 모두 반영한다. 큰 본문은 표준화한 값의 다이제스트를 사용할 수 있다. 경로 단위 권한이 의도라면 승인 UI와 문서에 그 범위를 표시한다. 기존 승인 제거 함수도 saasApprovedGrants 처리 여부를 점검한다(`approval-grants.ts:384–421`).

## 조건부 및 연동 문제 P2 3건

### 8. 원격 실행의 job과 세대는 형식만 검사된다

`A/middleware/saas-session-binding.ts:32–57` · `A/routes/session-routes.ts:179–185,294–300,418–433` · `Q/job-executor.ts:160–171`

실제 executor와 route를 PassThrough 요청으로 연결하고 runner 진입을 계수했다. 정상 서비스 자격과 일치하는 소유자로 동일 job의 세대 3을 두 번, 이어 세대 1을 전달하자 **세 번 모두 진입**했다. 기존 소유자가 다른 경우에는 차단했다. 관리자 토큰으로 인증된 내부 서비스가 중복 전달하거나 오래된 요청이 늦게 도착하는 조건이다. 일반 테넌트의 인증 우회를 재현한 것은 아니다.

**개선** 원격 처리기가 job·세대·동작별 수락 및 결과를 원자적으로 기록하고 같은 요청에는 이전 결과를 반환한다. 낮은 세대는 거부하고 새 세대는 현재 소유권과 대조한다. 현재의 보장 범위는 서비스 인증과 tenant/logical session 일치까지다.

### 9. 기존 cron을 enqueueTask로 다시 등록하면 실행 중 행도 pending이 된다

`T/assistant.ts:255–276` · `T/cron-scheduler.ts:84–122` · `T/task-store.ts:552–562,610–616`

AssistantEngine.enqueueTask로 즉시 실행 가능한 cron을 등록하고 다른 연결이 claim한 뒤 같은 이름으로 다시 enqueue했다. 첫 임대가 유효한데도 **같은 ID에서 세대 1과 세대 2가 연이어 발급**됐다. 새 scheduler의 기존 행 수정 경로는 차단한다. 직접 호출이나 scheduler가 첫 조회에서 행을 못 찾은 직후 다른 등록·실행이 끼는 경우가 대상이다. 실제 중복 외부 전송까지 실행하지 않았다.

**개선** cron 생성·중복 조회·갱신을 같은 트랜잭션으로 묶고 기존 행은 동일한 idle CAS를 적용한다. 이름의 유일성을 DB에서도 검증한다. claim 쿼리에는 검토 필요 상태도 제외 조건으로 둔다.

### 10. 연속 HITL의 후속 단계가 최초 전달 성공 상태를 그대로 표시한다

`T/task-executor.ts:531–594` · `T/task-store.ts:366–381` · `apps/gateway/src/daemon.ts:203–257`

dispatchDelivery 대역을 붙여 i1 대기 → i2 재중단 → 최종 완료 순으로 실제 runner와 Assistant 동기화를 실행했다. 잘못된 ID는 engine 진입 전 차단했다. i2 및 완료 시점 모두 전달 호출 수는 1이고 키는 interrupt:i1:local, 상태는 delivered였다. Gateway는 후속 버튼과 답변을 별도로 보낸다. 따라서 이 관측만으로 실제 알림 누락을 단정할 수 없다. 해당 경로는 runner가 반환한 error·isAborted 등도 확인하지 않고 승인·거절 문구와 success=true를 돌려준다. 이 마지막 판단은 코드 검토 결과다.

**개선** 각 interrupt와 최종 결과에 별도 전송 레코드를 생성한다. 실제 전송 담당자가 해당 키로 결과를 기록하고 Gateway가 runner 실패 플래그를 먼저 처리하도록 한다. 원장 통합 시 기존 Gateway 송신과 중복되지 않도록 한 곳만 발송을 맡는다.

## 기존 감사 항목 재판정

| 항목 | 확인된 방어와 남은 범위 |
|---|---|
| A01/M10 | 두 합성 테넌트 각각 HTTP chat·approve·stream과 in-process run, 총 8회 모두 tenant와 signal 일치. 다른 owner 및 SaaS always 거부. 강제 메모리 주입 시 합성 LTM 표식 미노출, profile·scene·LTM 읽기와 자동 선호 쓰기·episode·turn:completed 계수 모두 0. 동일 세션 내 승인 범위와 원격 중복은 7·8 참조. |
| R04 | 동일 PID의 살아 있는 claim 보호, 갱신 뒤 stale recovery 거부, 만료 cron의 검토 대기는 테스트 통과. 별도 진입점과 실행 신호는 3·4·9 참조. |
| R06/R07 | 두 연결에서 취소 후 stale progress·완료·과금 억제, 삭제 행 복원 차단 및 다른 job의 signal 독립성 통과. 잠금 대기 문제는 2 참조. |
| R05/R06 | 승인 intent의 재시작 전후 보존, claim 이후 중단 시 uncertain 및 후속 세션 차단 통과. HTTP 응답 장애는 1 참조. |
| R03/E03/A04 | 정확한 HITL admission, 중복 거부, 실패·회수와 늦은 결과 거부 통과. 호출자에게 결과를 알리는 경로는 6·10 참조. |
| A04 | 존재하지 않는 interrupt의 실제 runner.resume은 error를 반환한다. HTTP 어댑터와 Gateway의 별도 해석 문제는 1·10 참조. |
| R07 | HTTP 요청별 중단 신호 및 SessionRuntime의 signal 있는 대기 턴 취소 통과. Assistant는 같은 보호를 받지 못한다(3). |
| R11 | delivery key 중복 claim 차단, 늦은 결과의 다음 회차 오염 방지, sending 중단 후 uncertain 통과. 전송 내부 재시도와 후속 전달 기록은 5·10 참조. |

## 검증 환경과 재현 근거

Windows, Node v22.17.1. 로컬 추적 파일과 신규 파일을 OS 임시 디렉터리 두 곳에 복사했다. 설치된 의존성을 재사용하고 워크스페이스의 ryuis-brain 링크는 각 임시 복제본으로 연결했다. HOME·BRAIN_HOME·BRAIN_DATA_DIR·작업공간과 임시 디렉터리를 분리하고 제공자 관련 환경 변수를 제거했다. Node 외부 소켓 연결을 제한했다. 테스트 러너는 동시성 1, 빌드와 타입 검사는 낮은 우선순위에서 단계별로 실행했다. 전체 하네스 실행 중 별도 복제본에서 빌드 및 일부 검증을 진행했다.

| 대상 | 결과 |
|---|---|
| Harness | `tsx scripts/run_all_tests.ts --concurrency=1` 첫 실행 110/113, 528.07초. 아래에 재검증 내역을 구분했다. |
| API | `tsx scripts/run_tests.ts` 최초 10/11. Git 메타데이터 없는 복제본에서 server.test.ts:374의 업데이트 dry-run이 400을 반환했다. 격리 Git 초기화 후 전체 **11/11 통과**. |
| Typecheck | harness/brain과 apps/api의 로컬 `tsc --noEmit` 각각 종료 0. |
| Build | 루트 build 스크립트와 같은 순서로 harness/brain, apps/api, apps/gateway의 `tsc -p tsconfig.build.json`을 실행하고 `node harness/brain/scripts/post_build.js` 실행. 네 단계 모두 종료 0. pnpm 래퍼 자체는 실행하지 않았다. |
| Relocation smoke | `node harness/brain/scripts/verify_dist_smoke.js` 종료 0. 워크스페이스 링크 없는 새 위치에서 앱 4개가 단일 runtime으로 해석됨. Gateway·API·Cockpit import, 공식 플러그인 10개 설치·import, CLI 2.2.0, 새 홈 doctor, 번들 Yongyeon inspect 통과. |

### 하네스 재검증

**첫 실행 110건과 개별 재실행 3건을 합쳐 모든 113개 스위트의 통과를 확인했다.** 같은 조건의 한 차례 실행에서 113/113을 얻은 것은 아니다. 테스트와 생산 소스를 수정하지 않았다. 빌드한 격리 복제본에서 같은 runner의 `--filter=<이름>`으로 각 1/1 통과를 확인했다.

- `rsi-boundary`는 tests/core/rsi-boundary.test.ts:106에서 실패했다. 소스 설치 판정에 .git 존재가 필요하다(`H/guards/rsi-boundary.ts:570–582`, `H/infra/updater-helpers.ts:92–110`). 임시 Git 초기화 뒤 통과했다.
- `cron-hardening`은 tests/harness/cron-hardening.test.ts:154에서 Slack fetch 대역의 전송 결과가 false였다. Gateway 빌드와 runtime 산출물을 갖춘 복제본에서 통과했다. 초기 원인이 어느 import에서 발생했는지는 독립적으로 분리하지 못했다.
- `skills-suite`는 tests/skills/skills-suite.test.ts:67에서 최근 커밋이 비어 실패했다. 원본의 기존 로컬 커밋 3개를 임시 저장소에만 읽어 들이고 HEAD가 기준과 일치함을 확인한 뒤 통과했다. 외부 검색은 오프라인 소켓 오류로 처리했고 실제 검색 품질은 검증하지 않았다.

### 추가 테스트 구성

임시 파일 4개를 패키지 루트에서 로컬 tsx로 실행했다. 모두 종료 코드 0으로 관측값을 수집했다. 반례를 재현하는 실험의 종료 코드이며 위 10건의 해소를 뜻하지 않는다. 아래 순서와 각 항목의 주입 지점은 향후 회귀 테스트로 옮길 수 있다.

| 임시 검사 | 대역과 관측값 | 수정 후 기대 조건 |
|---|---|---|
| api-review.ts | fetch 응답 6종, SQLite 별도 writer와 Atomics 동기화. 1·2 | 불명확한 수락에는 후속 claim 0, 임대 만료 후 변경 0행 |
| task-review.ts | 메모리 접근 계수기, 두 TaskStore, 실제 세션 락, 지연된 engine, 가짜 전송 클래스. 3·5·6·7·9 | 타 턴 abort 0, 취소 후 실행 0, 수신 1회 이하, CAS 패배 시 오류, 다른 인자는 재승인, 중복 임대 0 |
| binding-review.ts | HTTP 요청·응답 스트림과 runner 대역, 두 tenant에 같은 논리 세션 사용. 8 | 소유자 일치 8/8 유지, 동일 실행 중복 및 낮은 세대의 추가 진입 0 |
| cli-review.ts | 실제 taskHandler.execute와 별도 DB 연결을 사용한 선점, 두 차례 HITL 연쇄. 4·10 | 미래 회차 실행 0, 선점 패배 시 완료 문구 없음, 단계별 전달 상태 분리 |

## 확인하지 않은 범위

실제 제공자·메신저의 수신, 운영 DB, 서비스 재시작, 실환경 프록시의 연결 중단 전파, 다중 호스트 장애와 장시간 프로세스 정지는 검증하지 않았다. 임대 경과는 잠금 대기, 합성 시각 및 DB 중단 상태로 시험했다. 실사용자 데이터 유출이나 외부 효과의 정확히 한 번 실행을 입증하지 않는다. 관리자 토큰 기반 내부 서비스의 신뢰, 플러그인·파일 시스템·워크스페이스 격리, 별도 DB의 quota 원장 원자성은 [10의 운영 한계](10-remediation-recheck.md)로 남는다. 전체 Gateway·Cockpit·플러그인·Yongyeon 테스트와 패키지 설치·배포는 범위 밖이다. 원본 저장소에는 이 문서만 추가했으며 소스 변경, 커밋, 푸시, 게이트웨이 재시작, npm 배포는 수행하지 않았다.
