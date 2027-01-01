# Brain Harness Modularization Audit & Roadmap

> **Historical snapshot:** 2026-12-29 완료 단계의 설계/측정 기록. 현재 명령 구조는 [Command registry](../harness/brain/docs/COMMAND_REGISTRY.md), 아키텍처는 [Core architecture](../harness/brain/docs/CORE_ARCHITECTURE.md)를 참고한다. 기존 문서 링크를 위해 원래 경로를 유지한다.

- **기준일**: `2026-12-29`
- **대상**: `harness/brain/src/` (`.ts` / `.js` 전체)
- **연계 규율**: [`harness/brain/docs/CORE_RULES.md`](../harness/brain/docs/CORE_RULES.md) · [`harness/brain/docs/CORE_ARCHITECTURE.md`](../harness/brain/docs/CORE_ARCHITECTURE.md) · [`docs/YONGYEON_MODULARIZATION_PLAN.md`](./YONGYEON_MODULARIZATION_PLAN.md)

---

## 1. 베이스라인 실측 지표 (`2026-12-29`)

| 지표 | 실측값 | 비고 |
| :--- | ---: | :--- |
| 총 소스 파일 (`harness/brain/src/`) | **399개** | `node_modules`, `stickers` 제외 |
| 파일 단위 순환 참조 (`FILE_CYCLES`) | **0건** | 양호 (용연 리팩터링 전보다 건강) |
| **1,000줄 이상 대형 파일** | **10개** | 1순위 분해 대상 |
| **700줄 이상 중·대형 파일** | **30개** | 2순위 후보 |
| **디렉터리 상호 의존 쌍** | **8쌍** | 경계 역전·양방향 결합 구간 |
| 아키텍처 불변식 (`tests/core/invariants.test.ts`) | **Invariant #1–#6** | 모든 리팩터링 단계의 필수 게이트 |

---

## 2. Top 10 대형 파일 (`>= 1,000줄`) 및 분해 목표

| 순위 | 파일 경로 | 현재 줄 수 | 권장 분해 구조 |
| ---: | :--- | ---: | :--- |
| 1 | `models/index.ts` | **1,794** | 프로바이더 레지스트리, 라우팅 퍼사드, 카탈로그 동기화 오케스트레이션 분리 |
| 2 | `models/vendor-sync.ts` | **1,320** | 벤더 어댑터(`openrouter`, `google`, `ollama`, `models-dev`) + 분류기 모듈 분리 |
| 3 | `infra/updater.ts` | **1,229** | `git`/`npm` 채널 드라이버 + `~/.brain` 병합 플래너 분리 |
| 4 | `server/web/app.js` | **1,172** | 채팅 스트림/컴포저, 세션/프로필 스위처, 모달 트리거 분리 (클래식 IIFE, `WEB_JS_FILES` 등록) |
| 5 | `infra/config/index.ts` | **1,107** | `.env` IO, 키 레지스트리 헬퍼, 설정 퍼사드 분리 |
| 6 | `core/memory/profile-memory.ts` | **1,095** | Atom CRUD / Impulse / Recall 쿼리 헬퍼 분리 |
| 7 | `agent-tools/system/index.ts` | **1,093** | 프로세스 / 시스템 / 데스크톱 / 네트워크 서브핸들러 분리 |
| 8 | `server/web/cockpit-views.js` | **1,085** | `rsi-view.js`, `inspector-view.js`, `cmd-palette.js` 분리 (`resource-monitor.js` 패턴 적용) |
| 9 | `server/web/i18n.js` | **1,064** | `locales/en.js`, `locales/ko.js` 데이터 분리 (`web-ui-parity.test.ts` 파리티 규칙 유지) |
| 10 | `infra/config/self-registry.ts` | **1,019** | 도메인별 스키마 디스크립터(`runtime`, `voice`, `gateway`, `models`) 분리 |

---

## 3. 디렉터리 상호 의존 감사 (8쌍 & 해소 전략)

### 3.1 Quick Wins (1–2개 역방향 엣지)

| 상호 의존 쌍 | 정방향 / 역방향 엣지 | 핵심 원인 및 해소 전략 |
| :--- | :--- | :--- |
| `commands <-> wizards` | `1` / `1` | `wizards/setup-commands.ts -> commands/types.ts` — `SlashCommandHandler` 계약 타입을 `kernel/contracts/commands.ts`로 이동 |
| `commands <-> plugins` | `2` / `2` | `plugins/loader.ts -> commands/registry.ts`, `plugins/manifest.ts -> commands/types.ts` — 계약 타입 + `CommandRegistry` DI 토큰을 `kernel/contracts/`로 승격 |
| `core <-> prompts` | `1` / `9` | `core/context/budget.ts -> prompts/index.ts` 단일 역방향 엣지 — 프롬프트 조합기 인터페이스를 주입형 계약으로 전환해 완전 단방향(`prompts -> core`) 달성 |
| `composition <-> server` | `1` / `2` | `composition/container.ts -> server/agent-backend/index.ts` — `server/server.ts`가 부트스트랩/런타임을 엔트리포인트 또는 DI로 주입받도록 정리 |

### 3.2 Medium (코어 엔진 · 도구 경계)

| 상호 의존 쌍 | 정방향 / 역방향 엣지 | 핵심 원인 및 해소 전략 |
| :--- | :--- | :--- |
| `core <-> harness` | `2` / `2` | `core/engine/{agent-loop,plan-coordinator}.ts -> harness/index.ts` ↔ `harness/index.ts -> core/{context/budget,skills/orchestrator}.ts` — `harness/`를 실행 파사드로 올리거나 `core`에 콜백 훅 주입 |
| `commands <-> core` | `15` / `1` | `core/engine/slash-commands.ts -> commands/index.ts` 단일 역방향 엣지 — 커맨드 디스패처를 `composition/` 또는 `commands/`에서 주입 |
| `agent-tools <-> core` | `15` / `5` | `core`가 `agent-tools/index.ts`·`voice/index.ts`를 직접 참조 — `kernel/contracts/tools.ts` 및 레지스트리 토큰 경계로 분리 |
| `agent-tools <-> modules` | `9` / `4` | `modules/{dolls,knowledge,live-control}` ↔ `agent-tools/{self,web,voice}` — 공용 어댑터/서비스 훅을 `composition/bootstrap.ts`에서 배선 |

---

## 4. 단계별 실행 로드맵 및 검증 게이트

각 Phase는 **단일 관심사 · 원자적 `--no-gpg-sign` 커밋**으로 진행하며 기능 변경과 리팩터링을 섞지 않는다.

1. **Phase 1 — Quick-Win DAG 단방향화 (위험도 낮음)**
   - `commands <-> wizards`, `commands <-> plugins`, `core <-> prompts`, `commands <-> core` 단일/소수 역방향 엣지 제거 (**8쌍 → 4쌍**)
2. **Phase 2 — Web Cockpit 대형 스크립트 분해 (독립적, 고효율)**
   - `server/web/cockpit-views.js` (1,085줄) → `rsi-view.js`, `inspector-view.js`, `cmd-palette.js`
   - `server/web/app.js` (1,172줄) → 채팅 스트림/컴포저 · 세션 스위처 · 모달 컨트롤러
   - `server/web/i18n.js` (1,064줄) → 로케일 데이터 파일 분리
3. **Phase 3 — `models/` · `infra/` 핵심 대형 파일 분해**
   - `models/vendor-sync.ts` (1,320줄), `models/index.ts` (1,794줄)
   - `infra/updater.ts` (1,229줄), `infra/config/index.ts` (1,107줄), `infra/config/self-registry.ts` (1,019줄)
4. **Phase 4 — `core/memory/` · `agent-tools/` · 코어/모듈 DAG 완성**
   - `core/memory/profile-memory.ts` (1,095줄), `agent-tools/system/index.ts` (1,093줄)
   - `composition <-> server`, `core <-> harness`, `agent-tools <-> core`, `agent-tools <-> modules` 경계 정리 (**잔여 상호 의존 0쌍 목표**)

### 필수 검증 게이트 (Phase 완료 시 공통)
1. `npm.cmd --workspace=ryuis-brain run typecheck`
2. `npm.cmd --workspace=ryuis-brain run build` (`dist/` 동기화 포함)
3. `npx tsx harness/brain/tests/core/invariants.test.ts` (Invariant #1–#6 통과)
4. 영향 범위 테스트 (`test:infra` / `test:server` / `test:core` / `test:context` / `test:memory`)
5. 정적 점검: `FILE_CYCLES=0`, 대상 디렉터리 상호 의존 쌍 감소 및 `dist/src/server/web/` 파리티 유지

---

## 5. Phase 1 완료 실측 결과 (`2026-12-29`)

| 지표 | Phase 1 전 | Phase 1 후 |
| :--- | ---: | ---: |
| 총 소스 파일 (`harness/brain/src/`) | 399개 | **401개** (`kernel/contracts/prompt.ts`, `kernel/command-registry.ts` 추가) |
| 파일 단위 순환 참조 (`FILE_CYCLES`) | 0건 | **0건** |
| 디렉터리 상호 의존 쌍 (`DIR_MUTUAL_PAIRS`) | **8쌍** | **4쌍** (`commands↔wizards`, `commands↔plugins`, `core↔prompts`, `commands↔core` 제거) |
| 잔여 상호 의존 쌍 | - | `agent-tools↔core`, `agent-tools↔modules`, `composition↔server`, `core↔harness` |
| 검증 결과 | - | `build` PASS · `invariants` **#1–#6 PASS** · `harness-runner` PASS · `routing-profiles` **5/5** · `slash-flags` **6/6** · `vendor-sync` **6/6** · `test:context` **4/4** · `test:infra` **3/3** |

- **적용 전략:** `kernelCommandRegistry` (Layer-0 공유 백킹 스토어) + `CommandRegistry(backing)` 위임, `PromptBookContract` (Layer-0 구조 인터페이스), `core/engine/slash-commands.ts`의 정적/동적 `commands` 역방향 결합 완전 제거 (테스트 `invariants`, `harness-runner`, `routing-profiles`, `slash-flags`, `vendor-sync`에 명시적 부트스트랩/커맨드 등록 반영).

---

## 6. Phase 2 완료 실측 결과 (`2026-12-29`)

| 지표 | Phase 2 전 | Phase 2 후 |
| :--- | ---: | ---: |
| 총 소스 파일 (`harness/brain/src/`) | 401개 | **407개** (`server/web/` 신규 6개 모듈 추가) |
| **1,000줄 이상 대형 파일 (`OVER_1000`)** | **10개** | **7개** (`app.js`, `cockpit-views.js`, `i18n.js` 해소) |
| **700줄 이상 중·대형 파일 (`OVER_700`)** | **30개** | **27개** |
| Web Cockpit JS `>= 1,000줄` | 3개 | **0개** (전부 `< 780줄`, 분해 대상·신규 파일 전부 `< 650줄`) |
| `dist/src/server/web/` 동기화 | - | **39개 에셋** (`locales/` 하위 포함) |
| 검증 결과 | - | `build` PASS · `test:server` **9/9 PASS** (`web-ui-parity` 포함, `locale-routes`에 `bootstrap.js` import 보완) · `invariants` **#1–#6 PASS** |

### 분해 전·후 줄 수 (`harness/brain/src/server/web/`)
- **`i18n.js`**: `1,064줄` → **`57줄`** (런타임) + `locales/en.js` (`512줄`), `locales/ko.js` (`512줄`)
- **`cockpit-views.js`**: `1,085줄` → **`573줄`** + `cockpit-inspector.js` (`373줄`), `cockpit-rsi.js` (`236줄`)
- **`app.js`**: `1,172줄` → **`643줄`** + `chat-renderer.js` (`277줄`), `static-i18n.js` (`229줄`)
- 클래식 브라우저 스크립트 규칙(최상위 `import`/`export` 없음) 및 `app.js` 내 `/chat/stream`·`/approve`의 `locale: currentLocale` 계약 유지.
- **후속 보완:** `tests/server/locale-routes.test.ts`에 `import '../../src/composition/bootstrap.js';`를 추가하여 Phase 1 이후 누락된 슬래시 커맨드 등록을 복구(`90.8s` LLM 폴백 타임아웃 → `9.98s` PASS).

### 잔여 `OVER_1000` (7개 — Phase 3/4 대상)
`models/index.ts` (1,794), `models/vendor-sync.ts` (1,320), `infra/updater.ts` (1,229), `infra/config/index.ts` (1,107), `core/memory/profile-memory.ts` (1,095), `agent-tools/system/index.ts` (1,093), `infra/config/self-registry.ts` (1,019).

---

## 7. Phase 3 완료 실측 결과 (`2026-12-29`)

| 지표 | Phase 3 전 | Phase 3 후 |
| :--- | ---: | ---: |
| 총 소스 파일 (`harness/brain/src/`) | 407개 | **421개** (`models/` +6, `infra/` +8 신규 모듈) |
| **1,000줄 이상 대형 파일 (`OVER_1000`)** | **7개** | **2개** (`models/`·`infra/` 5개 전부 해소) |
| **700줄 이상 중·대형 파일 (`OVER_700`)** | **27개** | **23개** |
| 파일 단위 순환 참조 (`FILE_CYCLES`) | 0건 | **0건** |
| 디렉터리 상호 의존 쌍 (`DIR_MUTUAL_PAIRS`) | 4쌍 | **4쌍** (신규 역방향/상호 의존 없음) |
| Zone B 순수성 위반 (`src/infra/` → 상위 계층) | 0건 | **0건** (`ZONE_B_VIOLATIONS=0`) |

### Phase 3A — `models/` 분해 전·후 줄 수 (커밋 `87a0574`)
- **`models/vendor-sync.ts`**: `1,320줄` → **`245줄`** + `vendor-sync-types.ts` (`122줄`), `vendor-sync-adapters.ts` (`548줄`), `vendor-sync-merge.ts` (`452줄`)
- **`models/index.ts`**: `1,794줄` → **`963줄`** + `catalog-sync-ops.ts` (`690줄`), `routing-controls.ts` (`475줄`), `execution-engine.ts` (`381줄`)
  - 모든 `export *`, `ModelManager` 공개/비공개 시그니처 및 테스트 몽키패치 위임(`ctx` 콜백) 유지.

### Phase 3B — `infra/` 분해 전·후 줄 수
- **`infra/updater.ts`**: `1,229줄` → **`304줄`** + `updater-types.ts` (`158줄`), `updater-home-sync.ts` (`168줄`), `updater-check.ts` (`250줄`), `updater-apply.ts` (`505줄`)
- **`infra/config/index.ts`**: `1,107줄` → **`489줄`** + `env-definitions.ts` (`510줄`), `env-store.ts` (`172줄`)
- **`infra/config/self-registry.ts`**: `1,019줄` → **`316줄`** + `self-registry-types.ts` (`158줄`), `self-registry-descriptors.ts` (`586줄`)

### 검증 결과 및 참고 사항
- **빌드 & 불변식**: `build` PASS (`dist/src/server/web` 39개 에셋 동기화) · `invariants` **#1–#6 PASS**
- **Phase 3A 테스트**: `vendor-sync` PASS (7.27s) · `routing-profiles` PASS (7.92s) · `model-*` **4/4 PASS** (17.99s)
- **Phase 3B 테스트**: `test:infra` **3/3 PASS** (`Host Resources`, `Runtime Deps`, `Telemetry`) · `self-config-control` PASS (7.51s) · `updater` PASS (12.90s) · `cli-config` PASS (9.55s)
- **후속 보완**: Phase 1 슬래시 커맨드 사이드 이펙트 import 제거로 누락되어 있던 `tests/core/{updater,cli-config}.test.ts`에 `import '../../src/composition/bootstrap.js';`를 추가해 복구.
- **기존 환경 특이 사항**: `tests/core/env-wizard.test.ts`의 테스트 2는 테스트가 `BRAIN_STT_CMD`를 삭제한 뒤 이 호스트의 `E:\.brain\tools\stt\.venv`가 감지되어 `init-wizard.ts:386`이 추가 확인 프롬프트를 출력하면서 스크립트된 21개 응답이 1개 부족해지는 기존 환경 이슈입니다. Phase 3 회귀가 아님(`BRAIN_STT_CMD` 설정 시 `runWizard('init')` 완주 및 `setupHandler`/`envHandler` 3개 단언 모두 `true`)을 확인했으며 범위 외이므로 미수정 상태로 유지.

### 잔여 `OVER_1000` (2개 — Phase 4 대상)
`core/memory/profile-memory.ts` (1,095), `agent-tools/system/index.ts` (1,093).

---

## 8. Phase 4 완료 실측 결과 (`2026-12-29`)

### Phase 4A — 최종 2개 대형 파일 분해 (커밋 `7655cc4`)
- **`core/memory/profile-memory.ts`**: `1,095줄` → **`639줄`** + `profile-memory-atoms.ts` (`459줄`), `profile-memory-compaction.ts` (`205줄`)
- **`agent-tools/system/index.ts`**: `1,093줄` → **`71줄`** + `diagnostics-ops.ts` (`244줄`), `process-app-ops.ts` (`332줄`), `desktop-ui-ops.ts` (`510줄`)

### Phase 4B — 잔여 디렉터리 상호 의존 4쌍 해소 (`4쌍 → 정적 0쌍`)
| 기존 상호 의존 쌍 | 해소 방식 |
| :--- | :--- |
| `composition <-> server` | `kernel/bootstrap.ts`에 `RuntimeLifecycleBridge`(`registerRuntimeLifecycle`/`getRuntimeLifecycle`) 추가, `composition/brain-runtime.ts`가 등록하고 `server/server.ts`의 정적 `composition/*` import 제거 |
| `core <-> harness` | `harness/runtime-hooks.ts` 도입, `core/context/budget.ts`·`core/skills/orchestrator.ts`가 동적 화살표 위임 등록, `harness/index.ts`의 `core/*` import 제거 |
| `agent-tools <-> modules` | `kernel/introspection-hooks.ts` 승격(`agent-tools/self/introspection-hooks.ts`는 배럴), `infra/abort-context.ts`로 abort/kill-switch 훅 이동, `guards/web-fetch.ts`로 `cleanHtml`·`fetchUrlContentAsync` 이동(`agent-tools/web/index.ts`는 재내보내기) |
| `agent-tools <-> core` | `kernel/tool-facade.ts` 라이브 Proxy 파사드 도입(`agent-tools/index.ts`가 `registerToolFacade(skills)`), `core/{context/context-router,engine/engine,engine/response-dispatcher,engine/runner}.ts` 전환 및 `engine.ts`의 abort 컨텍스트를 `infra/abort-context.ts`로 교체 |

- **동적 `import()` 전용 엣지까지 완전 해소 (`2026-12-29` 추가 마감):** 기존 지연 로드 2건(`gateway/index.ts:767 -> agent-tools/voice/index.ts`, `models/metadata-enricher.ts:470 -> agent-tools/web/index.ts`)도 `infra/abort-context.ts`(`registerKillSwitchTrigger`/`getKillSwitchTrigger`) 및 `models/runtime-hooks.ts`(`registerWebEnrichHooks`/`getWebEnrichHooks`) 훅으로 전환해 **정적+동적 통합 `DIR_MUTUAL_PAIRS=0`**을 달성했습니다.

### 검증 결과
- **빌드 & 불변식**: `build` PASS (`dist/src/server/web` 39개 에셋 동기화) · `invariants` **#1–#6 PASS**
- **회귀 테스트**: `test:protocol` **4/4 PASS** · `test:context` **4/4 PASS** · `test:memory` **8/8 PASS** · `test:server` **9/9 PASS** · `test:skills` **14/14 PASS** · `env-wizard` **PASS** · `model-enrichment-and-ratelimit` **PASS** · `core/kernel` **PASS** · `harness-runner` **PASS** · `dolls-v2` **PASS**
  - `tool-contracts.test.ts`는 모듈형 재내보내기(`export *`, `export { ... } from`, `import`/`export { ... }`) AST 추적을 지원하도록 보완해 **PASS**.
  - 단독 실행 테스트 13개(`desktop-computer-use`, `remote-desktop-hardening`, `parallel-tool-calling`, `agent-chronicle`, `character-isolation`, `memory-system`, `phase-a-companion`, `gateways`, `server`, `server-remote-security`, `web-ui-parity`, `plugin-and-mcp-hardening`, `skill-installer`)에 명시적 `import '../../src/composition/bootstrap.js';` 보완. (프로덕션 진입점 `src/cli/main.ts:10`, `src/gateway.ts:11`은 이미 import 중)
  - 호스트 환경 의존 테스트 2건(`voice-and-live-control.test.ts`: `voice.stt.cmd`/`voice.stt.customCmd` 런타임 초기화, `env-wizard.test.ts`: 로컬 `tools/stt/.venv` 자동 감지 프롬프트 응답 `'n'`)도 보강해 모두 **PASS**.

---

## 9. 전체 로드맵 종합 성과 (Baseline → Phase 4, 역사적 스냅샷)

> **역사적 스냅샷 안내**: 아래 표의 수치(`431개` 파일, `0쌍` 상호 의존)는 `2026-12-29` Phase 4 완료 시점의 정적 기록이다. 이후 커밋 `4f15087`(Tier 1 레거시 정리) 및 `docs/harness-audit-2026-12-31/` 감사 시점 기준으로는 `harness/brain/src/` 소스 파일 수가 **383개**로 축소되었으며, 동적 `import()` 간선까지 포함한 최신 모듈 경계 분석은 [`docs/harness-audit-2026-12-31/01-map.md`](harness-audit-2026-12-31/01-map.md)를 기준으로 참조한다.

| 지표 | 베이스라인 (`2026-12-29`) | Phase 4 완료 후 (당시 기록) | 변화 |
| :--- | ---: | ---: | :--- |
| 총 소스 파일 (`harness/brain/src/`) | 399개 | **431개** | +32개 집중 모듈 |
| **1,000줄 이상 대형 파일 (`OVER_1000`)** | **10개** | **0개** | **-100% 해소** |
| **700줄 이상 중·대형 파일 (`OVER_700`)** | **30개** | **21개** | **-30%** |
| 파일 단위 순환 참조 (`FILE_CYCLES`) | 0건 | **0건** | 무결성 유지 |
| 디렉터리 상호 의존 쌍 (당시 측정 기준) | **8쌍** | **0쌍** | **-100% 해소** |
| Zone B 순수성 위반 (`src/infra/` → 상위) | 0건 | **0건** | 무결성 유지 |
| 아키텍처 불변식 (`invariants.test.ts`) | #1–#6 | **#1–#6 PASS** | 전 단계 통과 |
