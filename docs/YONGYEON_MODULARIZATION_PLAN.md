# 용연(龍淵 · Yongyeon) 모듈화 및 확장 아키텍처 설계서

> **상태:** Phase 1–3 완료 (v1.1) · **작성일:** 2026-12-29  
> **대상:** `apps/yongyeon` (서버 · 3D/2D 렌더러 · UI 컨트롤러 · CLI · 테스트)  
> **관련 문서:** [**v2 도메인 분리 설계 (SSOT)**](./YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [`YONGYEON_ARCHITECTURE.md`](./YONGYEON_ARCHITECTURE.md) · [`YONGYEON_VIRTUAL_OFFICE.md`](./YONGYEON_VIRTUAL_OFFICE.md) · [`YONGYEON_MOD_PLATFORM_RFC.md`](./YONGYEON_MOD_PLATFORM_RFC.md) · [`MONOREPO.md`](./MONOREPO.md) · [전체 문서 허브](./README.md)

---

## 1. 배경 및 현행 코드베이스 실측 진단

용연(`apps/yongyeon`)은 초기 1인칭 수묵 성역 프로토타입에서 출발해 현재 **결정론적 월드모델, 버추얼 오피스/에이전트 컴퍼니(Phase 1–5), 14도구 외부 MCP 게이트웨이, 공유 회의실·작업 DAG, 선언형 `.yymod` 모드 플랫폼(P0–P3), 협동 미니게임, VRM/치비 아바타 파이프라인, Aria Live Studio**까지 아우르는 대형 앱으로 성장했다.

도메인 로직 자체는 `src/mods/`, `src/peers/`, `src/company/`, `src/games/`, `src/kernel/` 등으로 이미 비교적 잘 분리돼 있으나, **진입점·라우터·렌더러·UI 오케스트레이터 4곳**에 책임이 과도하게 집중돼 있어 기능 추가 시 변경 반경과 회귀 위험이 커진 상태다.

### 1.1 실측 병목 현황 (`2026-12-29` 기준)

| 파일 | 실측 규모 | 집중된 책임 및 결합도 문제 |
| :--- | :--- | :--- |
| `src/server/http-server.js` | **~3,730줄** (159 KB) | `src/server/` 내 유일한 파일. 아바타 스토어·GLB v2 검증·Python VRM 포지(`L41–460`), 13개 서비스 조립(`L463–570`), **65개+ HTTP 라우트**(`L602–3645`), Brain SSE 브리지 생명주기(`L3652+`)가 단일 클로저에 결합됨. |
| `src/renderers/web-play/stage-3d.js` | **~3,410줄** (132 KB) | 순수 씬 빌더(`L19–783`)와 `createStage3D()` 단일 클로저(`L784–3410`), 410줄짜리 `setAnimationLoop`(`L2817–3228`)가 1인칭 보행·아바타·봇 리액션·협업 빔·모드 소품·날씨·수면 파문 상태를 직접 공유. |
| `src/renderers/web-play/app.js` | **~4,190줄** (189 KB) | `mods-panel.js`, `mod-play-hud.js`, `coop-game-hud.js`는 콜백 주입형으로 분리돼 있으나, 나머지 UI가 **모듈 전역 `let` 19개(`L82–100`)**와 **~2,200줄짜리 `boot()` 클로저(`L1968–4190`)**에 중첩됨. |
| `src/renderers/web-play/style.css` | **57 KB** | 테마 토큰·레이아웃·3D/2D HUD·모드/컴퍼니 팝오버·반응형 규칙이 단일 시트에 혼재. |
| `src/cli.js` | **33 KB** | `serve`, `inspect`, `sim`, `avatar-*`, `mcp`, `mcp-install`, `mod *` 서브커맨드가 단일 파일에 집중. |
| `tests/yongyeon.test.mjs` | **114 KB** | 최근 기능은 14개 별도 테스트 파일로 분리됐으나 코어 통합 테스트 파일 하나가 비대화됨. |

---

## 2. 불변 설계 원칙 (Modularization Invariants)

1. **Zero Core Pollution (`harness/brain` 비오염)**
   - 모듈화 전 과정에서 `harness/brain/src/` 변경은 **0건**을 유지한다.
   - `plugins/yongyeon-bridge` 및 외부 MCP 클라이언트(14도구)의 인터페이스 계약은 변경하지 않는다.
2. **계약 보존형 리팩터링 (Contract-Preserving Refactor)**
   - HTTP API 경로·응답 스키마·상태 코드·보안 헤더(`Host`/`Origin`/`Content-Type` 검증), SSE 이벤트명(`delta`, `peer_state`, `character_react`, `collab`, `metaverse`, `avatar`, `choreography` 등), `WorldViewModel`, `yongyeon.db` 스키마, `.yymod` Schema v1은 100% 보존한다.
   - `createStage3D()`의 25개 반환 메서드와 Playwright 스모크 검증용 `window.__yongyeon3d` 핸들 계약을 유지한다.
3. **단방향 의존성 DAG (No Cycles)**
   - `store` → `kernel` → `domain services (mods/peers/company/games/embodiment)` → `server/routes` → `renderers` 방향만 허용하며 역방향·순환 참조를 금지한다.
4. **Zone A / Zone B 경계 준수**
   - **Zone A (조립·조율):** `http-server.js`, `stage-3d.js`, `app.js` 진입점은 컨텍스트 생성, 모듈 등록, 생명주기 오케스트레이션만 담당한다(목표: 진입점 `<= 300줄`).
   - **Zone B (순수·단일 책임 모듈):** 라우터, 씬 빌더, 3D 레이어, UI 컨트롤러는 주입받은 컨텍스트 인터페이스에만 의존한다(목표: 모듈당 `<= 400~600줄`).
5. **확장 우선 슬롯 (Open for Extension)**
   - 향후 새 도메인 API, 새 3D/2D/Live2D 표현 방식, 새 아바타 파이프라인, 새 미니게임, 새 클라이언트(Electron/Tauri/모바일/게임엔진)를 붙일 때 **기존 코어 파일을 수정하지 않고 모듈 등록만으로 확장**할 수 있어야 한다.

---

## 3. 목표 아키텍처 및 4대 확장 규약 (Extension Contracts)

```mermaid
flowchart TB
    subgraph Core["Headless Core (SSOT)"]
        STORE["store/sqlite-store.js"]
        KERNEL["kernel/world-kernel.js"]
        WM["world-model/ + embodiment/"]
        STORE --> KERNEL
        KERNEL --> WM
    end

    subgraph Domains["Domain Services (Independent)"]
        MODS["mods/ (registry, runtime, catalog)"]
        PEERS["peers/ (gateway, runner, rooms, dag, passport)"]
        COMP["company/ (company-service)"]
        GAMES["games/ (coop-games)"]
        AVATAR["server/avatar-store.js (VRM/GLB + forge)"]
    end

    subgraph Server["HTTP/SSE Transport (Zone A + Route Plugins)"]
        CTX["server/context.js (Shared ServerContext)"]
        ENTRY["server/http-server.js (Security + Dispatcher)"]
        ROUTES["server/routes/*.js (Route Modules)"]
        LIFE["server/bridge-lifecycle.js (Brain SSE + Timers)"]
        CTX --> ENTRY
        ENTRY --> ROUTES
        CTX --> LIFE
    end

    subgraph Client["Swappable Renderers (Web / Future Native)"]
        APP["web-play/app.js (UI Orchestrator)"]
        UICTRL["web-play/ui/*.js (Feature Controllers)"]
        STAGE["web-play/stage-3d.js (3D Orchestrator)"]
        LAYERS["web-play/stage3d/*.js (Stage Layers + Builders)"]
        CANVAS["web-play/canvas-stage.js (2D Office)"]
        APP --> UICTRL
        APP --> STAGE
        APP --> CANVAS
        STAGE --> LAYERS
    end

    Core --> Domains
    Domains --> CTX
    ROUTES --> Domains
    ENTRY <-->|"Loopback HTTP / SSE"| APP
```

### 3.1 서버 라우트 확장 규약 (`ServerContext` + `RouteHandler`)

`http-server.js`의 `if (pathname === ...)` 체인을 제거하고, 도메인별 라우트 모듈을 **순서 배열**로 등록한다.

```js
// src/server/routes/<domain>.js 표준 시그니처
export function createDomainRouter(ctx) {
  // ctx: { kernel, bridge, broadcast, peerGateway, peerRunner, companyService,
  //        collabRooms, collabDag, passportAuthority, ownerAuth,
  //        modRegistry, modRuntime, modCatalog, coopGames,
  //        avatarStore, agentAvatarStore, liveStudio, touchUserActivity }
  return async function handleDomainRoute(req, res, { pathname, method, parsedUrl }) {
    // 처리했으면 true, 해당 경로가 아니면 false 반환
    return false;
  };
}
```

- **확장 효과:** 새 도메인(예: 신규 에셋 생성 파이프라인, 신규 멀티플레이어 프로토콜, 외부 워크플로우 어댑터)을 추가할 때 `src/server/routes/<new-domain>.js`를 만들고 `http-server.js`의 `routers` 배열에 한 줄만 등록하면 된다.
- **Content-Type 예외 규칙**도 라우트 메타데이터(`binaryPostMatchers`)로 선언해 미들웨어 하드코딩을 없앤다.

### 3.2 3D 스테이지 레이어 규약 (`StageContext` + `StageLayer`)

`stage-3d.js` 내부의 거대한 클로저와 `setAnimationLoop`를 **레이어 인터페이스**로 분해한다.

```js
// src/renderers/web-play/stage3d/<layer>.js 표준 시그니처
export function createXxxLayer(stageCtx) {
  // stageCtx: { THREE, scene, camera, renderer, canvas, materials,
  //             getPalette, getTheme, getWorld, isReducedMotion, callbacks }
  return {
    name: 'agents',
    update(world) {},        // WorldViewModel 갱신 시 호출
    tick(dt, elapsed) {},    // 애니메이션 루프 매 프레임 호출
    onThemeChange(pal) {},   // 라이트/다크/분위기 전환 시 호출
    dispose() {},            // destroy() 시 GPU 리소스 정리
    api: {},                 // createStage3D() 외부 공개 메서드에 병합
  };
}
```

- **확장 효과:** 직접 3D 모델링 대신 **프로시저럴 연출, 2.5D 빌보드/스파인/Live2D 레이어, CC0/모드 프롭 레이어, 새로운 인터랙션 기믹**을 추가할 때 `stage3d/`에 새 레이어 파일 하나만 추가하면 코어 렌더 루프(`stage-3d.js`)를 건드리지 않는다.

### 3.3 웹 UI 컨트롤러 규약 (`UiContext` + `createXxxController`)

이미 검증된 `mods-panel.js` · `mod-play-hud.js` · `coop-game-hud.js` 패턴을 앱 전체로 통일한다.

```js
// src/renderers/web-play/ui/<feature>.js 표준 시그니처
export function createXxxController(uiCtx) {
  // uiCtx: { api, store, getStage, getLang, t, escapeHtml,
  //          showSpeech, soundscape, onWorldRefresh }
  return {
    mount() {},              // DOM 이벤트 바인딩 (1회)
    render(world, bridge) {},// 상태 변경 시 뷰 갱신
    destroy() {},
  };
}
```

- **확장 효과:** 전역 `let` 19개를 `ui/state.js`의 단일 상태 저장소(구독 가능)로 모으면, 새 탭이나 팝오버 추가 시 `boot()`가 비대해지지 않는다.

### 3.4 향후 멀티 클라이언트 / 대체 표현 방식 확장 경계

- **렌더러 독립성:** `WorldViewModel`과 SSE 델타 스트림, `.yymod` Schema v1은 이미 Three.js/DOM 비종속 규약으로 설계돼 있다.
- 향후 3D 모델링 대신 **2D 일러스트/픽셀/아이소메트릭 오피스 강화**, **Live2D/스파인/스프라이트 아바타**, 또는 **Electron/Tauri/Godot 네이티브 클라이언트**를 도입하더라도 `src/renderers/<new-viewer>/`만 병렬로 추가하고 동일한 `http-server` API를 구독하면 된다.

---

## 4. 단계별 리팩터링 로드맵 (안전한 분리 순서)

회귀 위험이 낮고 자동화 테스트 커버리지가 높은 계층부터 순차 진행한다.

### Phase 1 — 백엔드 `src/server/` 모듈화 (1순위 · 최우선)

| Step | 대상 (`http-server.js` 기준) | 분리 결과물 | 검증 기준 |
| :--- | :--- | :--- | :--- |
| **1A** | `L41–460` 유틸 · GLB 검증 · VRM 포지 · 아바타 스토어 | `src/server/http-utils.js`<br>`src/server/avatar-store.js` | `pnpm run test:yongyeon` 전 통과 |
| **1B** | `L463–3645` 서비스 컨텍스트 + 65개+ 라우트 | `src/server/context.js`<br>`src/server/routes/mods.js` (`L613–898`, 선언형 `binaryPostMatchers`)<br>`src/server/routes/world.js` (`L899–1119`, `L1243–1416`)<br>`src/server/routes/live-voice.js` (`L1120–1242`)<br>`src/server/routes/company.js` (`L1417–1734`)<br>`src/server/routes/hideout-coop.js` (`L1735–2019`)<br>`src/server/routes/collab.js` (`L2020–2428`)<br>`src/server/routes/hideout-messaging.js` (방송·1:1 채팅·여권·화이트보드·봇·퀘스트)<br>`src/server/routes/peers.js` (피어 등록·SSE·인박스·하트비트·피드백)<br>`src/server/routes/avatars-metaverse.js` (`L3350–3593`, 선언형 `binaryPostMatchers`)<br>`src/server/routes/static.js` (`L3601–3645`) | HTTP 계약 테스트(mods, company, collab-rooms, collab-dag, realtime-gather, mcp-experience, cc0-avatars, yongyeon) 100% 통과 |
| **1C** | `L3652–3730+` Brain SSE 이벤트 및 주기 타이머 | `src/server/bridge-lifecycle.js` | `http-server.js` **300줄 이하** 달성 + 전체 테스트 통과 |

### Phase 2 — 3D 렌더러 `stage-3d.js` 모듈화 (2순위)

| Step | 대상 (`stage-3d.js` 기준) | 분리 결과물 | 검증 기준 |
| :--- | :--- | :--- | :--- |
| **2A** | `L19–783` 순수 GLB 로더 · 씬 빌더 (무위험) | `web-play/stage3d/glb-loader.js`<br>`web-play/stage3d/environment-builders.js` | 브라우저 3D 로드 및 `window.__yongyeon3d` 정상 노출 |
| **2B** | `L784–3410` 클로저 및 `setAnimationLoop` 분해 | `web-play/stage3d/walk-controller.js` (보행·지형·근접)<br>`web-play/stage3d/agents-layer.js` (네임플레이트·봇 아바타·말풍선·`reactBot`·협업 빔)<br>`web-play/stage3d/mod-layer.js` (모드 소품·수면 파문·애니메이션)<br>`web-play/stage3d/atmosphere-layer.js` (날씨·반딧불·등롱·테마) | `createStage3D()` 25개 반환 API 및 `window.__yongyeon3d` 100% 호환, `stage-3d.js` **350줄 이하** |

### Phase 3 — UI 컨트롤러 `app.js` · `cli.js` · `tests/` 모듈화 (3순위)

| Step | 대상 | 분리 결과물 | 검증 기준 |
| :--- | :--- | :--- | :--- |
| **3A** | `app.js` `boot()` 내 대형 팝오버·드로어 (`L2812–4190`, ~1,400줄) | `web-play/ui/zone-drawer.js`<br>`web-play/ui/office-popovers.js`<br>`web-play/ui/company-ops-popover.js`<br>`web-play/ui/broadcast-booth.js` | 각 팝오버·드로어 기능 동일 동작 |
| **3B** | `app.js` 전역 상태(`L82–100`) 및 패널 렌더러(`L500–1967`) | `web-play/ui/state.js`<br>`web-play/ui/stage-controller.js`, `ui/metaverse-hud.js`<br>`web-play/ui/feed-panel.js`, `ui/hideout-panel.js`, `ui/chat-voice-controller.js`, `ui/avatar-controller.js`<br>`web-play/styles/` (`tokens.css`, `layout.css`, `popovers.css`, `hud.css`) + `style.css` 엔트리 | `app.js` 450줄 (초기 4,190줄 대비 -89%), 기존 `index.html` DOM ID 및 CSS 캐스케이드 100% 호환 |
| **3C** | `src/cli.js` (33 KB) & `tests/yongyeon.test.mjs` (114 KB) | `src/cli/{serve,world,avatar,mcp,mod}.js`<br>`tests/core-kernel.test.mjs`, `tests/http-world.test.mjs`, `tests/avatars-live.test.mjs` 등 | `pnpm run test:yongyeon` 및 CLI 주요 커맨드 정상 |

### Phase 4 — 워크스페이스 패키지 승격 기준 (선택 · 조건부)

`docs/MONOREPO.md` 원칙에 따라 **조기 패키지 분산은 피하고**, Phase 1–3의 디렉터리 경계가 안정된 뒤 아래 조건 중 하나가 실제로 발생할 때만 모노레포 패키지로 승격한다:

- **승격 트리거:** (1) 웹 외 두 번째 클라이언트(Electron/Tauri/모바일/게임엔진)가 커널/모드 검증기를 직접 `import`해야 할 때, 또는 (2) 모드 SDK/CLI를 외부 창작자용 npm 패키지로 독립 배포할 때.
- **승격 시 목표 경계:**
  - `@ryuislabs/yongyeon-kernel` (`kernel/`, `store/`, `world-model/`, `embodiment/`)
  - `@ryuislabs/yongyeon-collab` (`peers/`, `company/`, `mcp/`)
  - `@ryuislabs/yongyeon-mods` (`mods/`)
  - `apps/yongyeon` (HTTP 서버 · CLI · `renderers/web-play/` 조립 앱)

---

## 5. 단계별 검증 게이트 및 작업 규율

각 Step 완료 시 반드시 아래 게이트를 통과한 뒤 다음 Step으로 넘어가며, 한 번의 커밋에는 **단일 Step의 구조 이동만** 담는다(기능 변경과 리팩터링 혼합 금지):

1. **자동화 테스트:** 워크스페이스 루트에서 `pnpm run test:yongyeon` 실행 및 전 스위트 통과.
2. **CLI 스모크:** `node apps/yongyeon/src/cli.js inspect`, `node apps/yongyeon/src/cli.js mod validate apps/yongyeon/examples/mods/moon-garden` 정상 동작.
3. **런타임 경계 확인:** `harness/brain/src/` 변경 0건, 순환 `import` 0건, 진입점 파일 크기 목표 충족.
4. **오프라인 호환성 확인:** 브라우저 ESM 상대 경로(`./stage3d/...`, `./ui/...`)만 사용해 별도 번들러 없이 `http-server` 정적 서빙과 `vendor:3d` 오프라인 모드가 그대로 동작함을 확인.

---

## 6. Phase 1–3 완료 실측 결과 및 2차 후보 (`2026-12-29`)

### 6.1 실측 결과

| 지표 | 분리 전 | 분리 후 |
| :--- | :--- | :--- |
| `src/server/http-server.js` | ~3,730줄 | **148줄** (선언형 `binaryPostMatchers` + 10개 라우터) |
| `src/server/routes/peers-passports.js` | 939줄 (단일 파일) | `hideout-messaging.js` (**486줄**) + `peers.js` (**468줄**) 2분할 |
| `src/renderers/web-play/stage-3d.js` | ~3,410줄 | **337줄** (`stage3d/` 9개 레이어·빌더 — `environment-builders.js` 294줄/`terrain-builders.js` 565줄, `agents-layer.js` 637줄/`bot-effects.js` 216줄) |
| `src/renderers/web-play/app.js` | ~4,190줄 | **301줄** (`ui/` 15개 컨트롤러 — `world-stream.js`, `collab-hub.js`, `collab-rooms-view.js`, `collab-dag-view.js` 포함) |
| `src/renderers/web-play/style.css` | 2,100줄 (단일 시트) | 6줄 엔트리 + `styles/{tokens,layout,popovers,hud}.css` |
| `src/cli.js` | ~660줄 (33 KB) | **69줄** (`cli/` 5개 서브커맨드) |
| `src/server/routes/{collab,peers}.js` | 라우터 순서 의존 | `RESERVED_PEER_SEGMENTS`(`register`, `runner`) + 명시적 프리픽스 가드로 순서 독립 |
| `src/store/sqlite-store.js` | 1,553줄 (27테이블 단일 파일) | **56줄** 퍼사드 (`paths.js` 20줄 · `schema.js` 392줄 · `repos/{core-world,peers-collab,company}-repo.js` 224/472/401줄, `store/` 외부 의존 **0건**) |
| `src/kernel/rules.js` & `rollout.js` | 1,257줄 단일 switch + `world-model/` 분리 | **100줄** 디스패처 (`rules/{helpers,world,entities-cards,hideout-collab,quests-games}-actions.js` 117/374/216/275/254줄) + `kernel/rollout.js`(238줄, `world-model/rollout.js` 10줄 호환 배럴) |
| `src/company/company-service.js` | 1,027줄 단일 서비스 | **122줄** 퍼사드 (`{constants,permissions-audit,task-queue,skills-handovers}.js` 135/265/243/346줄) |
| `src/renderers/web-play/vrm-avatar.js` | ~1,818줄 단일 로더·애니메이터 | **285줄** 로더·오케스트레이터 (`avatars/{vrm-idle-pose,dragon-geometry,dragon-accessories,vrm-animator}.js` 358/195/497/555줄) |
| `src/renderers/web-play/aria-avatar.js` | ~1,418줄 단일 리깅·애니메이터 | **660줄** (`avatars/{aria-face-geometry,aria-rig-animator}.js` 291/337줄) |
| `src/renderers/web-play/canvas-stage.js` | ~1,334줄 단일 2D 오피스 렌더러 | **344줄** 오케스트레이터 (`office2d/{constants,floorplan-layer,entities-hud-layer}.js` 124/385/488줄) |
| `src/renderers/web-play/agent-avatars.js` | ~1,039줄 단일 치비·아키타입 | **450줄** 오케스트레이터 (`avatars/{agent-archetypes,agent-chibi-accessories}.js` 393/197줄) |
| 정적 무결성 (129개 JS) | - | 구문 오류 **0건** · ESM import/export 바인딩 오류 **0건** · 파일 순환 참조 **0건** · `harness/brain/src/` 변경 **0건** |
| 대형 파일 분포 | 1,000줄 이상 다수 | **725줄 이상 0건** (최대: `voice/tts-engine.js` 724줄) |
| 디렉터리 상호 의존 | 3쌍 (`kernel↔store`, `kernel↔world-model`, `bridge↔embodiment`) | **0쌍 (`NONE`)** — 전 계층 완전 단방향 DAG 달성 |
| 회귀 테스트 (`test:yongyeon`) | 누락 E2E 4종 + 회귀 1건 | 19개 용연 스위트 + `plugins/yongyeon-bridge/test.mjs` (**105 / 105 통과**) |

### 6.2 잔여 선택적 정리 후보 (중형 모듈)

대형(725줄 이상) 파일 분해, `app.js` 300줄대 경량화, `collab` ↔ `peers` 라우터 순서 독립화, 순환 참조 제거는 모두 완료되었다. 아래는 필요 시에만 검토하는 중형 파일 목록이다:

- **중형 모듈 (600–724줄):** `voice/tts-engine.js`(724줄), `peers/peer-gateway.js`(667줄), `renderers/web-play/aria-avatar.js`(661줄), `renderers/web-play/stage3d/agents-layer.js`(637줄), `renderers/web-play/agent-vrm-kit.js`(608줄).
