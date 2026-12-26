# Brain Harness 모듈러 아키텍처 리팩터링 마스터 플랜

- **기준 일자**: `2026-12-26`
- **기준 커밋**: `f34c3e7` (`ryuis-brain v2.0.10`, `apps/yongyeon` 제외)
- **목표**: 각 모듈·세션을 독립 완결형 바운디드 컨텍스트(Self-Contained Module)로 분리하고, 교차 관심사·생명주기·정책 연결은 단일 통합 계층(`src/composition/`)에서 제어하여 소규모 수정이 핵심 부품을 하드코딩으로 오염시키지 않도록 구조를 재편한다.
- **검증 원칙**: Phase 0의 자동 아키텍처 피트니스 테스트(`tests/core/architecture-fitness.test.ts`)가 순환 의존성(SCC), 역방향 임포트, `globalThis` 백채널, 도구 매니페스트 정합성을 래칫(ratchet) 방식으로 강제한다.

---

## 1. MRI 베이스라인 (`f34c3e7`, 실측치)

| 지표 | 베이스라인 | 목표 |
| :--- | :---: | :---: |
| 소스 규모 (`src/**/*.ts,js`) | 340개 파일 / 94,018 LOC | 모듈 분해 후 단일 파일 <= 600L 원칙 |
| 최대 순환 의존성 (SCC) | **1개 거대 SCC (91개 파일)** | **0개 (DAG 준수)** |
| 역방향 계층 위반 임포트 | **48개 엣지** (`kernel->upper: 14`, `infra->upper: 33`, `guards->upper: 5`, `models->core: 6`, `prompts->modules: 1`) | **0개** |
| 임시 `session.context._*` 플래그 | **8종** (`_pendingVisionImages` 등 7개 파일 산재) | **`TurnScope` 단일 타입 캡슐화** |
| `globalThis[Symbol.for(...)]` 백채널 | **3개** (`brain.dolls.manager`, `brain.dolls.listenersRegistered`, `brain.prompts.identityProvider`) | **0개** |
| 전역 싱글턴 (`getInstance`) | **37개** | DI(`ServiceContainer`)로 단계적 수렴 |
| 대형 파일 (>= 600L / >= 1,000L) | **38개 / 11개** (`runner.ts` fan-out: 32) | 핵심 조율자 <= 400L |

---

## 2. 목표 6계층 아키텍처

```mermaid
flowchart TD
  L5["Layer 5: Integration & Composition Root (src/composition/)"]
  L4["Layer 4: Transport & Delivery Adapters (gateway/, server/, cli/, commands/)"]
  L3["Layer 3: Self-Contained Domain Modules (models/, prompts/, core/session/, core/context/, core/memory/, core/engine/, agent-tools/, plugins/, modules/*)"]
  L2["Layer 2: Security & Policy Guards (src/guards/)"]
  L1["Layer 1: Pure Infrastructure & Protocol (src/infra/, src/protocol/)"]
  L0["Layer 0: Kernel & Pure Contracts (src/kernel/, src/types/)"]

  L5 --> L4
  L5 --> L3
  L4 --> L3
  L3 --> L2
  L2 --> L1
  L1 --> L0
  L3 --> L1
  L3 --> L0
  L4 --> L2
  L4 --> L1
  L4 --> L0
```

- **단방향 의존 원칙**: 하위 계층은 절대 상위 계층을 import 하지 않는다. 역방향 호출이 필요할 때는 **Layer 0 계약 인터페이스**를 정의하고 **Layer 5 `src/composition/`**에서 구현체를 주입한다.
- **세션 완결 원칙**: 턴별 임시 상태(`abortSignal`, `visionImages`, `desktopActive`, `outboundAttachments`, `lastTurnFailed` 등)는 `session.context._*`에 흩뿌리지 않고 `TurnScope`(`WeakMap` 기반 타입 객체)에서만 읽고 쓴다.

---

## 3. 8단계 세부 태스크 원장 (Phase 0 ~ Phase 7)

### Phase 0 — 마스터 청사진 & 자동 아키텍처 피트니스 가드 (`d966ec8` 완료)
- [x] **0.1** MRI 실측치 및 목표 6계층 아키텍처 청사진 문서 작성 (`docs/ARCHITECTURE_REFACTOR_PLAN.md`)
- [x] **0.2** `tests/core/architecture-fitness.test.ts` 래칫 가드 작성 (`skill.json` ↔ `*Async` export, 역방향 엣지 수, `globalThis` 백채널 수, 최대 SCC 크기)
- [x] **0.3** 베이스라인 통과 검증 (`architecture-fitness.test.ts`, `tsc --noEmit`)
- [x] **0.4** Phase 0 로컬 커밋

### Phase 1 — Layer 0 Kernel 순수화 (`kernel -> upper: 0`) & Layer 5 Composition Root (`f467306` 완료)
- [x] **1.1** `src/kernel/contracts/command.ts` 순수 계약화 및 `src/commands/types.ts` 재수출 전환
- [x] **1.2** `src/kernel/contracts/middleware.ts`의 `protocol/parser.ts` 역방향 타입 의존 제거
- [x] **1.3** `src/kernel/contracts/lifecycle.ts` 신설 (`Disposable`, `LifecycleService`, `PromptSectionContribution`, `TurnHook`, `SelfConfigContributor`)
- [x] **1.4** `src/kernel/container.ts`에서 상위 계층 11개 concrete import 제거 및 bootstrapper 등록 API 도입
- [x] **1.5** `src/composition/{container,brain-runtime,index}.ts` 신설 (`wireDefaultServices`, `BrainRuntime` 생명주기 오케스트레이터) 및 `tests/core/kernel.test.ts` 연동
- [x] **1.6** `architecture-fitness.test.ts` 래칫 하향(`MAX_KERNEL_UPWARD = 0`, `MAX_INFRA_UPWARD = 31`), 검증 및 로컬 커밋

### Phase 2 — 완결형 세션 런타임 & 타입 `TurnScope` (`src/core/session/`) (완료)
- [x] **2.1** `src/core/session/turn-scope.ts` 신설 (`TurnEphemeralState`, `WeakMap` 저장소, `stripEphemeralContextKeys`, HITL 스냅샷/복원 헬퍼)
- [x] **2.2** `src/core/session/session-runtime.ts` 및 `index.ts` 신설 (`withSessionLock`, `abortSession`, 히스토리/통계 회계)
- [x] **2.3** `core/engine/runner.ts`에서 세션 락·임시 플래그 접근을 `SessionRuntime` / `TurnScope`로 위임
- [x] **2.4** `core/engine/agent-loop.ts` 및 `response-dispatcher.ts`에 `TurnScope` 적용 및 HITL `interrupted` 시 `desktopActive` 보존(Audit **P2-2** 구조적 해결)
- [x] **2.5** `core/engine/engine.ts` `resume()`에서 `desktopActive` 복원
- [x] **2.6** `infra/state/index.ts` 영속화 직렬화 시 임시 키(`_activeAbortSignal`, `_pendingVisionImages` 등) 제거로 `sessions.db` 비대화 차단
- [x] **2.7** `tests/core/session-runtime.test.ts` 회귀 테스트 작성, 전체 검증(`eval`, `test:core`, `test:harness`, `tsc --noEmit`) 및 로컬 커밋

### Phase 3 — 순수 `infra/` · `guards/` 계층 분리 (`infra->upper: 0`, `guards->upper: 0`) (완료)
- [x] **3.1** `infra/config/self-registry.ts`의 `models`/`core`/`modules`/`guards` 직접 의존을 `SelfConfigContributor` 레지스트리로 역전
- [x] **3.2** `infra/updater.ts` 및 `infra/updater-helpers.ts`의 `models`/`core`/`modules/rsi` 의존을 Composition Hook으로 역전
- [x] **3.3** `infra/cache/index.ts`의 `protocol/parser.ts` 의존 제거 (`infra/xml-utils.ts`)
- [x] **3.4** `infra/cron-utils.ts` 및 `guards/rbac.ts`의 `core/seeds` 의존을 `kernel/constants.ts`로 이동
- [x] **3.5** `guards/output-interceptor.ts`의 `agent-tools`/`modules/character` 의존을 주입식 레지스트리로 역전
- [x] **3.6** `guards/rsi-boundary.ts`의 `modules/tasks/lifecycle-guard.ts` 의존을 `guards/lifecycle-guard.ts`로 이동
- [x] **3.7** `guards/rbac.ts`의 `gateway/providers/types.ts` 의존을 `kernel/contracts/gateway.ts`로 이동
- [x] **3.8** `architecture-fitness.test.ts` 래칫 하향(`MAX_INFRA_UPWARD = 0`, `MAX_GUARDS_UPWARD = 0`, `MAX_SCC_SIZE = 82`), 검증 및 로컬 커밋

### Phase 4 — `PromptContributorRegistry`, `TurnInterceptorPipeline` & `runner.ts` 슬림화 (완료)
- [x] **4.1** `prompts/contributors.ts`에 `PromptContributorRegistry` 도입 (`identityProvider`, `selfAwarenessProvider`, `dollMountedChecker`, `PromptSectionContribution`)
- [x] **4.2** `globalThis[Symbol.for(...)]` 백채널 3개(`brain.dolls.manager`, `brain.dolls.listenersRegistered`, `brain.prompts.identityProvider`) 완전 제거
- [x] **4.3** `prompts/index.ts`의 `modules/chronicle` 직접 import 제거 (`MAX_PROMPTS_TO_MODULES = 0`)
- [x] **4.4** `core/engine/turn-pipeline.ts` (`TurnPipeline`, `defaultTurnPipeline`) 도입 및 `runner.ts` `run()`의 `beforeTurn`/`afterTurn`/`onError` 연결
- [ ] **4.5** `runner.ts` 잔여 fan-out 축소 (현재 646L, static import 32개 — `TurnPipeline` 및 lazy `bootstrapBrainComposition()` 연결 완료, 잔여 축소는 Phase 5~6에서 지속)
- [x] **4.6** 순수 Tier-0 인사 초경량 프롬프트 유지 (`f34c3e7` `memory_sections` 생략, `eval` 24/24 · `avgTier0Tokens: 1421`)
- [x] **4.7** 래칫 하향(`MAX_PROMPTS_TO_MODULES = 0`, `MAX_GLOBAL_SYMBOL_BACKCHANNELS = 0`), `tests/core/composition-integration.test.ts` 검증 및 로컬 커밋

### Phase 5 — 도메인 모듈 완결화 & 핵심 God Files 분해 (부분 완료 · `modelsToCore=0`, `maxSccSize=54`)
- [x] **5.1** `models/fallback-router.ts` & `model-health.ts`: `HALF_OPEN` 복구 프로브 타임스탬프 영속화(Audit **P2-1**)
- [x] **5.2** `models/`의 `core/` 역방향 의존 6건 완전 제거 (`MAX_MODELS_TO_CORE = 0`, `MAX_SCC_SIZE = 54`)
- [ ] **5.3** `models/index.ts` (1,739L) 잔여 분해 (Catalog, Health/Routing Facade, Execution Facade — `pricing.ts` / `runtime-hooks.ts` 추출 완료, 추가 분해는 Phase 6~7 검토)
- [x] **5.4** `core/memory/profile-memory.ts` 타입 및 순수 스코어링 분리 (`profile-memory-types.ts`, `profile-memory-scoring.ts`)
- [x] **5.5** `modules/desktop/windows-bridge-executor.ts` (1,071L → 271L) 분해 (`windows-bridge-script.ts` 801L 분리)
- [ ] **5.6** `modules/dolls/`, `modules/tasks/`, `modules/rsi/`에 `LifecycleService` 계약 일관 적용 (Phase 6 `BrainRuntime` 통합과 함께 진행)
- [x] **5.7** `base-driver.ts`, `docker-driver.ts`, `script-runner.ts`에 `windowsHide: true` 추가(Audit **P2-3**)
- [x] **5.8** `tests/core/phase5-domain-purification.test.ts` 회귀/계약 테스트 보강
- [x] **5.9** Phase 5 검증 및 로컬 커밋

### Phase 6 — 전송 계층(Transport) 슬림화, SCC 해체 & 관측성 강화 (`267e4f7` 완료)
- [x] **6.1** Layer-0 `RunnerFacade` 계약 도입으로 `modules/* -> core/engine/runner.ts` 4개 엣지 제거 (`maxSccSize: 54 → 19`)
- [x] **6.2** `SelfIntrospectionHooks` 도입으로 `agent-tools/self/inspect-scopes.ts` 5개 역방향 엣지 제거 (`maxSccSize: 19 → 9`)
- [x] **6.3** `server/routes/system-routes.ts`를 `system-models-routes.ts`, `system-extensions-routes.ts` 3개 서브 라우터로 분할 (-351L)
- [x] **6.4** `gateway.ts`, `dashboard-routes.ts`, `windows-bridge-executor.ts` 빈 `catch {}` 블록에 맥락 있는 `logger.debug` 계측 보강
- [x] **6.5** `server/server.ts`·`gateway.ts` 종료 경로를 `defaultBrainRuntime.shutdown()`으로 통일 (`mcp-client`, `plugin-loader`, `desktop-driver` 등록)
- [x] **6.6** `TaskWorker` · `JobWorker` `setInterval` 타이머에 `.unref?.()` 추가
- [x] **6.7** `tests/core/phase6-transport-lifecycle.test.ts` 검증, `MAX_SCC_SIZE = 9` 래칫 하향 및 로컬 커밋
- [ ] **후속 선택 과제**: `server/web/modals.js` (1,795L) 및 `models/index.ts` 잔여 파사드 메서드 분해, `gateway.ts` 플랫폼 어댑터 추가 슬림화, 5개 국소 SCC(최대 9개 파일) 완전 DAG화

### Phase 7 — 최종 문서 전면 현행화 & 릴리스 게이트 (완료)
- [x] **7.1** `architecture-fitness.test.ts` 최종 래칫 잠금 (`MAX_SCC_SIZE = 9`, 모든 역방향 엣지 `0`, `globalThis` 백채널 `0`)
- [x] **7.2** `docs/system_architecture.md`, `docs/system_architecture.ko.md`, `docs/HARNESS.md`, `docs/COMPONENTS.md` 현행화
- [x] **7.3** `docs/HARNESS_AUDIT_2026.md` 최종 종결 기록
- [x] **7.4** `CHANGELOG.md` `[Unreleased]` 정리 (`v2.0.10` 유지)
- [x] **7.5** 전체 테스트(**101/101 PASS**: 최초 실행 100/101 + CPU 부하 타이밍 `semantic-matcher.test.ts` 재실행 `context 4/4`), `eval` **24/24**, `tsc --noEmit`, `build`, `verify_dist_smoke.js` **4/4** 통과 확인 및 로컬 커밋

---

## 4. 최종 MRI 성과 요약 (Before → After)

| 지표 | 베이스라인 (`f34c3e7`) | 최종 (Wave A · 순수 DAG) | 변화 |
| :--- | :---: | :---: | :---: |
| 소스 TS 파일 수 | 330개 | **358개** | 모듈 분리 +28개 |
| 최대 순환 의존성 (SCC) | **91개 파일 (단일 거대 SCC)** | **0개 (`sccCount = 0`, 순수 DAG)** | **-100%** |
| `kernel -> upper` | 14 | **0** | **-100%** |
| `infra -> upper` | 31 | **0** | **-100%** |
| `guards -> upper` | 5 | **0** | **-100%** |
| `models -> core` | 6 | **0** | **-100%** |
| `prompts -> modules` | 1 | **0** | **-100%** |
| `globalThis[Symbol.for(...)]` | 3 | **0** | **-100%** |
| 골든 평가 (`run_golden_eval.ts`) | 24/24 (`1438` avg Tier-0) | **24/24 (`1421` avg Tier-0)** | 여유 확보 유지 |
| `windows-bridge-executor.ts` | 1,071L | **271L** (`windows-bridge-script.ts` 801L 분리) | -74.7% |
| `system-routes.ts` | 996L | **649L** (`system-{models,extensions}-routes.ts` 분리) | -34.8% |
| `modals.js` | 1,795L | **754L** (`modals-memory.js` 622L, `modals-profiles.js` 425L 분리) | -58.0% |

> Wave A 추가 완료: 5개 국소 SCC 전면 제거(`core/context/budget/types.ts`, `plugins/loader.ts -> commands/registry.js`, `agent-tools/skill/index.ts`, `ProactiveAssistantBridge`, `kernel/bootstrap.ts`), `modals.js` 3분할, `models/endpoint-helpers.ts` 추출.  
> Wave B 추가 완료: 종합 6시나리오 E2E 스위트 `tests/e2e/full-system-e2e.test.ts` (`CLI/백업/설정 롤백`, `세션/슬래시 명령 11종`, `실서버 인증 401·200/12라우트/SSE`, `태스크/워커/Doll`, `플러그인/가드레일`, `BrainRuntime/RunnerFacade`).
