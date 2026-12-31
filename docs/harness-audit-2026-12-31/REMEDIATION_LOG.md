# Brain 하네스 감사 조치 이력 (Remediation Log)

`docs/harness-audit-2026-12-31/` 감사 보고서의 [적용 순서](06-validation.md#2-적용-순서와-중단-기준)에 따라 단계별 코드 수정과 커밋을 추적한다. 최초 감사의 단계별 커밋은 `--no-gpg-sign`으로 분리 기록했다. 독립 리뷰 후속 작업은 저장소의 기존 서명 설정을 유지한다.

## 완료 요약

|단계|항목|심각도|커밋|핵심 변경|
|---|---|---|---|---|
|기준|감사 보고서 아카이브|—|`3a68867`|`docs/harness-audit-2026-12-31/` 기준 문서 커밋|
|0. 격리|**A01**|P0|`bacf5aa`|`apps/api/src/saas/queue/job-executor.ts`에 `(tenantId, sessionId)` SHA-256 격리 키(`buildScopedRuntimeSessionId`) 및 소유권 검증 적용 + `apps/api/tests/saas.test.ts` 회귀 테스트 추가|
|0. 격리|**A07**|P1|`8cd041c`|`apps/cockpit/public/app.js`에 정규화 기반 동일 출처 `/v1/` 판별(`isSameOriginApiUrl`) 적용 + `apps/cockpit/tests/cockpit-assets.test.mjs` 회귀 테스트 추가|
|0. 격리|**M10**|P1|`65819c0`|`DomainLesson.ownerScope` 도입, `DomainLibrary`·`runner.ts`·`prompts/index.ts`에 테넌트/로컬 경계 격리 적용 + `m10-domain-lesson-isolation.test.ts` 추가|
|1. 효과 직전 보호|**B01**|P1|`d428cad`|`core/engine/engine.ts`에서 미들웨어 `shortCircuit`·`interrupt`·미지원 액션 소비 및 저널 기록|
|1. 효과 직전 보호|**B03**|P1|`373f11f`|`plugins/mcp/mcp-client.ts` `inferMcpToolTier`에서 설정된 `defaultTier` 하한 보존|
|1. 효과 직전 보호|**E06**|P1|`270a518`|`modules/tasks/task-executor.ts`에서 `worktree`/`isolateWorktree` 요청 실패 시 원본 작업공간 실행 차단(fail-closed)|
|1. 효과 직전 보호|**R09**|P1|`cb81942`|`core/middleware/checkpoint-middleware.ts`에서 스냅샷 성공 후에만 턴 기록, `requireCheckpoint` 활성화 시 실패 차단|
|1. 효과 직전 보호|**S02**|P1|`9bd5625`|`modules/rsi/promoter.ts`·`proposal-store.ts`에서 `git reset`/HEAD/빌드/재시작 결과 검증, 실패 시 worktree 증거 보존 및 `recovery_required` 기록|
|1. 효과 직전 보호|**S03**|P1|`e95393a`|`modules/rsi/overlay-manager.ts`에서 사전 경로 검증, 적용 연산 추적 및 실패 시 역순 파일 원복|
|1. 효과 직전 보호|**A09**|P1|`fd60bbb`|`commands/session.ts`(`/rewind`) 및 `apps/api/src/routes/session-routes.ts` 체크포인트 경로를 세션 `workspaceRoot`/`pathGuard` 루트로 통일|
|1. 효과 직전 보호|**B06**|P1|`ea1d016`|`core/sandbox/sandbox-manager.ts`에서 `fallback_to_host=false`일 때 미등록·비활성 드라이버의 무단 `host-jail` 폴백 차단|
|1. 효과 직전 보호|**B07**|P1|`1c2fb1f`|`apps/live-control/src/live-orchestrator.ts` 도구 호출 큐 직렬화, 창 조회 후 세대(`_generation`) 재검사, 미확인 창 쓰기 입력 차단|
|1. 효과 직전 보호|**E02**|P1|`77dac70`|`core/engine/response-dispatcher.ts`에서 승인 필요(Tier 4) 도구가 섞인 다건 배치를 사전 거절하고 단건 재계획 요구|
|1. 효과 직전 보호|**S01**|P1|`4c3de6f`|`modules/rsi/promoter.ts`에서 승격 전 worktree clean 여부 및 `changedFiles` 범위 일치성 검증|
|1. 효과 직전 보호|**B02**|P1|`31e7238`|`core/engine/engine.ts`에서 승인된 호출이 미들웨어로 변경·리디렉션될 경우 `ApprovalMismatchError`로 실행 차단|
|1. 효과 직전 보호|**R02**|P1|`0486007`|`core/engine/engine.ts`에서 Tier 3+ 변경 도구의 저널 기록 실패 시 `JournalPersistenceError`로 실행 차단|
|2. 결과와 API 계약|**E01**|P1|`9437ec6`|`core/engine/response-dispatcher.ts`에서 배치 상한 초과 도구 호출을 무음 드롭 대신 명시적 거부로 전환하고 압력 기반 동시성 제한과 분리|
|2. 결과와 API 계약|**E03**|P1|`a2b76e5`|`types/protocol.ts`·`agent-loop.ts`·`plan-coordinator.ts`·`task-executor.ts`에 `limitReached` 및 비완료 플래그 전파, 오판 `completed` 차단|
|2. 결과와 API 계약|**E04**|P1|`d61e7ce`|`core/engine/plan-coordinator.ts`에서 검증 태그 엄격 파싱(충돌 태그→`UNVERIFIED`, 점수 0~100 검증) 및 재작업 후 `REWORKED_UNVERIFIED` 상태 분리|
|2. 결과와 API 계약|**E07**|P1|`b4dac45`|`modules/tasks/task-executor.ts`에서 테스트 외 환경의 러너 부재 시 모의 `Status: OK` 폴백 제거, `RunnerUnavailableError`로 fail-closed|
|2. 결과와 API 계약|**A02**|P1|`6c421b6`|`job-executor.ts` 승인/거절 경로를 `/approve` + `approved: boolean`으로 통일, `session-routes.ts` 불리언 검증 및 `job-worker.ts` `rejectSyncError` 기록|
|2. 결과와 API 계약|**A03**|P1|`7c6e903`|`InProcessBrainJobExecutor`·`HttpBrainJobExecutor`·`session-routes.ts` 간 `profile`/`profileId` 및 `model` 오버라이드 전파와 충돌 검증 통일|
|2. 결과와 API 계약|**A04**|P1|`b81ca79`|`session-routes.ts`·`job-executor.ts`·`job-worker.ts`에 실패/중단/상한 플래그 전파, `failed` 전이 및 `apiCalls: 0` 보존|
|2. 결과와 API 계약|**M06**|P1|`cd8296b`|`apps/api/src/routes/openai-compat-routes.ts`에서 HITL 인터럽트 발생 시 stateless 임시 세션 삭제 보류 및 만료 시각 기록|
|3. 영속성과 복구|**R01**|P1|`3b249bc`|`infra/state/index.ts`에 세션 리비전(`metadata.revision`) 및 실행 중 인터럽트(`executionPhase='executing'`) 덮어쓰기 차단 트랜잭션 적용|
|3. 영속성과 복구|**R08**|P2|`009f17c`|`infra/sqlite.ts`·`infra/state/index.ts`에서 `wal_checkpoint` 반환 행(`busy/log/checkpointed`) 검사, 구조화 요약 추가 및 완료 시에만 카운터 초기화|
|3. 영속성과 복구|**A05**|P1|`28fbb76`|`infra/state/index.ts` `flushPendingDetailed`/`flushAndClose` 강화 및 `apps/gateway/src/daemon.ts` 종료 경로에서 지연 저장 플러시 보장|
|3. 영속성과 복구|**A08**|P2|`e694c80`|`apps/gateway/src/gateway-core.ts` IPC `stop`을 `accepted: true`로 명확화·중복 방지, `daemon.ts` 단계별 정리 오류 집계 및 실패 시 `exit(1)`|
|3. 영속성과 복구|**R03**|P1|`73687d6`|`modules/tasks/task-store.ts` `saveTaskIfRunning`·`patchTaskMetadata` 추가, `task-executor.ts` 완료/예외/worktree 정리 시 취소·삭제 작업 부활 차단|
|3. 영속성과 복구|**R04**|P1|`75e2eb4`|`task-store.ts`·`worker.ts`에 단조 증가 `claimGeneration`, `ownerId`, `leaseExpiresAt`, `occurrenceKey` 도입 및 만료 리스 기반 복구 펜싱 적용|
|3. 영속성과 복구|**R11**|P2|`55fc5aa`|`modules/tasks/task-executor.ts`에서 `dispatchDelivery` 반환값을 별도 `deliveryStatus`(`pending/delivered/failed`)와 멱등 키로 영속화|
|3. 영속성과 복구|**E05**|P1|`189df07`|`project-orchestrator.ts`·`task-store.ts`에 불변 `projectId`, 순차 `dependsOn` 선행 완료 검사, 통일된 `autoEnqueue` 기본값 적용|
|3. 영속성과 복구|**R05**|P1|`d32bd8e`|`apps/api/src/saas/queue/job-worker.ts`에서 `approveJob` 시 `pendingResume` 승인 의도를 DB 메타데이터에 영속화·재시작 복구|
|3. 영속성과 복구|**R06**|P1|`70090ad`|`job-store.ts`·`job-queue.ts`·`job-worker.ts`에 SQLite `IMMEDIATE` 트랜잭션 기반 `claimNextQueuedJob` 도입으로 다중 워커 중복 실행 차단|
|3. 영속성과 복구|**R07**|P1|`efd6bc0`|`assistant.ts`(`cancelTask`) 및 `job-queue.ts`(`cancelJob`) 취소 시 활성 세션 런타임 `abortSession` 즉시 호출|
|3. 영속성과 복구|**R10**|P1|`f57f4fe`|`core/checkpoints/checkpoint-manager.ts` 대소문자 보존 루트 해시, 작업별 임시 `GIT_INDEX_FILE`, 루트 잠금, CAS `update-ref` 및 롤백 루트 일치 검증|
|4. 모델·비용·문맥|**M01**|P1|`1fd65cc`|`models/providers/base.ts`·`anthropic.ts`·`google.ts`에서 첫 스트림 델타 방출 이후 내부 재시도 금지(`markOutputEmitted`, `partialOutputEmitted`) 적용|
|4. 모델·비용·문맥|**M02**|P1|`c195519`|`models/providers/anthropic.ts` SSE 스트림 `TextDecoder` 및 잔여 버퍼 플러시, `error` 이벤트/잘못된 JSON 예외 처리, `message_stop` 종료 마커 필수화|
|4. 모델·비용·문맥|**M03**|P1|`ee00b58`|`openai-compat-routes.ts`·`base.ts`·`google.ts`에 `json_schema`/`maxTokens` 정규화 전달, v2 캐시 키에 `maxTokens`·스키마 SHA-256 지문 포함 및 무효 JSON 캐싱 차단|
|4. 모델·비용·문맥|**M04**|P2|`9d0b6bd`|`models/providers/base.ts`·`openai-compat-routes.ts`에 절대 `deadlineAt` 기반 재시도 백오프 상한 및 클라이언트 연결 종료 `AbortSignal` 전파 적용|
|4. 모델·비용·문맥|**M05**|P1|`fa7fef0`|`adaptive-execution.ts` `AsyncLocalStorage` 기반 요청 스코프 모델 오버라이드 도입, `openai-compat-routes.ts`·`session-routes.ts`·`job-executor.ts` 전역 `setActiveModel` 변이 제거|
|4. 모델·비용·문맥|**M07**|P2|`759b95e`|`models/execution-engine.ts` 토큰 추정을 CJK 인식 `estimateModelTokens` + 이미지 오버헤드(`1024/img`) + 출력 예약으로 교체하고 컨텍스트 초과 후보 필터링·차단|
|4. 모델·비용·문맥|**M08**|P2|`0697812`|`cost-ledger.ts`·`runtime-hooks.ts`·`execution-engine.ts`·`agent-loop.ts`에 동시 호출 인플라이트 예산 예약/해제, 원장 기록 실패 추적 및 단계별 실비용 합산 적용|
|4. 모델·비용·문맥|**M09**|P2|`e669daa`|`core/context/budget/compactor.ts`에서 LLM 압축 결과의 핵심 불변량(키-값·포트·경로·포커스) 검증/보강·폴백 및 이전 요약 복구 리비전 아카이브 적용|
|5. 운영·구조|**B04**|P2|`1a2ba41`|`kernel/registry.ts`·`plugins/loader.ts`에서 플러그인 소유권 핸들·별칭 충돌 검사 도입, `onLoad`/등록 실패 시 역순 롤백 및 미소유 항목 해제 차단|
|5. 운영·구조|**B05**|P2|`67252fa`|`core/skills/skill-installer.ts` 임시 세대 스테이징, 보조 파일 복사 완전성 검증, `.install-manifest.json` 기록 및 교체·리로드 실패 시 이전 세대 복구|
|5. 운영·구조|**B08**|P2|`4af2125`|`infra/log/index.ts`·`audit-logger.ts`·`mcp-transport.ts`·`delivery.ts` 전반에 공통 민감정보 정제, 콘솔 원문 차단, MCP stderr 최소화, 웹훅 URL 마스킹 및 `traceId` 상관 연계 적용|
|5. 운영·구조|**A06**|P1|`438b9e7`|`harness/brain/bin/brain.js`에서 소스 로더 준비 오류와 `main()` 실행 오류를 분리해 실행 시작 후 `dist` 중복 재진입 차단 및 런타임 모드(`BRAIN_RUNTIME_MODE`) 명시|
|5. 운영·구조|**D01**|P2|`77b1265`|`README.ko.md`·`README.md`·`BRAIN.md`·`RSI_ARCHITECTURE.md`에서 폐기된 PPC(`harness2-loop.ts`) 활성 참조 제거 및 `HARNESS_MODULARIZATION_PLAN.md` §9 역사적 스냅샷 명시|

## 전체 단계 현황 (49/49 완료)

- **단계 0 (격리)**: **완료 (3/3)** — `A01`, `A07`, `M10`
- **단계 1 (효과 직전 보호)**: **완료 (13/13)** — `B01`, `B02`, `B03`, `B06`, `B07`, `E02`, `E06`, `R02`, `R09`, `A09`, `S01`, `S02`, `S03`
- **단계 2 (결과와 API 계약)**: **완료 (8/8)** — `E01`, `E03`, `E04`, `E07`, `A02`, `A03`, `A04`, `M06`
- **단계 3 (영속성과 복구)**: **완료 (12/12)** — `R01`, `R03`, `R04`, `R05`, `R06`, `R07`, `R08`, `R10`, `R11`, `E05`, `A05`, `A08`
- **단계 4 (모델·비용·문맥)**: **완료 (8/8)** — `M01`, `M02`, `M03`, `M04`, `M05`(`session-routes.ts` 포함), `M07`, `M08`, `M09`
- **단계 5 (운영·구조)**: **완료 (5/5)** — `B04`, `B05`, `B08`, `A06`, `D01`

## 검증 메모

- 현재 샌드박스 셸 정책 제약으로 `node`/`pnpm` 테스트 러너 실행이 간헐 차단되어 회귀 테스트 스위트 전체 실행(`pnpm test`, `pnpm test:apps`, `pnpm typecheck`)은 로컬 터미널에서 한 번에 확인하는 것을 권장한다.

## 후속 실행 검증 (2026-12-31)

49건은 구현 완료 상태였으나 전체 실행 검증 전이었다. 기준 커밋 23cdd89에서 하네스 107/111, API 7/9 및 타입/빌드 오류가 실제 확인되었다. 원인과 수정, 재현 테스트 및 최종 재검증 결과는 [후속 회귀 검증](08-regression-validation.md)에 별도 기록한다. 최초 감사 및 구현 이력을 소급 변경하지 않는다.

## 독립 재검사 후 후속 조치

[09](09-post-remediation-review.md)에서 확인된 8개 반례와 인접 보안 경계를 [10](10-remediation-recheck.md)에서 보완했다. 구현·집중 검증 완료와 전체 suite/독립 검증 상태를 구분한다.

## 독립 리뷰 P1 7건과 P2 3건

[11](11-independent-codex-review.md)의 10개 반례를 수정 전 복제본에서 다시 관측하고 [12](12-independent-remediation.md)에 항목별 재현·해결·검증과 운영 한계를 기록했다. 앞 단계의 38개 파일과 이번 HTTP 수락·임대·취소·수동 실행·승인·전송 보완을 별도 변경 묶음으로 구분한다.

## 운영 후속 개선 (2026-12-31)

[13](13-operational-followup.md)에 세 가지 운영 의견에 대한 변경점, 호환 정책, 회귀 검증 및 운영 한계를 기록했다.
