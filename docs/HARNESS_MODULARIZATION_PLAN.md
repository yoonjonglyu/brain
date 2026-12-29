# Brain Harness Modularization Audit & Roadmap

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
