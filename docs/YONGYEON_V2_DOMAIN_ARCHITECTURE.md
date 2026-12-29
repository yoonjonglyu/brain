# 용연(龍淵 · Yongyeon) v2 도메인 분리 아키텍처 설계서

> **상태:** 구현 완료 (Phase 0 ~ Phase 2B 전 단계 완료 · SSOT) · **작성일:** 2026-12-30  
> **대상:** `apps/yongyeon` (`Core` · `Play Domain` · `Work Domain` · `.yymod` Mod Platform · `Work → Play` 단방향 투영 브리지)  
> **빠른 이동:** [전체 문서 허브](README.md) · [기존 아키텍처](YONGYEON_ARCHITECTURE.md) · [버추얼 오피스/컴퍼니](YONGYEON_VIRTUAL_OFFICE.md) · [모드 플랫폼 RFC](YONGYEON_MOD_PLATFORM_RFC.md) · [모듈화 기록](YONGYEON_MODULARIZATION_PLAN.md) · [모듈형 i18n 설계](I18N_ARCHITECTURE.md) · [앱 README](../apps/yongyeon/README.md) · [모드 제작 가이드](../apps/yongyeon/docs/MOD_CREATOR_GUIDE.md)

---

## 1. 현행 구조 실측 진단

Phase 1–3 파일 분해([`YONGYEON_MODULARIZATION_PLAN.md`](YONGYEON_MODULARIZATION_PLAN.md))를 통해 `apps/yongyeon`은 725줄 초과 파일 0건·순환 참조 0건·디렉터리 상호 의존 0쌍을 달성했다. 그러나 **도메인 경계 자체가 "게임/월드(Play)"와 "작업공간/협업(Work)"으로 분리되지 않은 채 섞여 있는 상태**가 남아 있다.

| 계층 | 혼재된 실제 파일 | 실측 문제점 |
| :--- | :--- | :--- |
| **커널 · 상태** | [`world-kernel.js`](../apps/yongyeon/src/kernel/world-kernel.js), `quests-games-actions.js` *(Phase 0A에서 [`orb-hunt-actions.js`](../apps/yongyeon/src/domains/play/world/orb-hunt-actions.js) · [`quest-actions.js`](../apps/yongyeon/src/domains/work/tasks/quest-actions.js)로 분리)* | 단일 `WorldState`에 월드·미니게임(`atmosphere`, `miniGame`)과 작업상태(`quests`, `collabLog`, `whiteboard`, `pendingApprovals`)가 동거하며, 작업 퀘스트와 여의주 미니게임 핸들러가 한 파일에 결합되어 있었음. |
| **작업 모델 3중 파편화** | [`schema.js`](../apps/yongyeon/src/store/schema.js), [`work-item-service.js`](../apps/yongyeon/src/domains/work/tasks/work-item-service.js) | 기존 3중 파편화(`quests` / `collab_tasks` / `company_task_queue`)를 **Phase 1B (Track B P0)**에서 단일 `WorkItem` 투영 서비스·보드(`/api/work/items*`) 및 `work_item_receipts`(Brain `ExecutionReceipt` 링크)로 통합 완료. |
| **서버 조립 · 라우터** | [`context.js`](../apps/yongyeon/src/server/context.js), `hideout-coop.js` *(Phase 0B에서 [`play-games-routes.js`](../apps/yongyeon/src/server/routes/play/play-games-routes.js) · [`work-hideout-routes.js`](../apps/yongyeon/src/server/routes/work/work-hideout-routes.js)로 분리)* | 기존 15개 도메인 서비스가 평면적으로 조립되어 있었고, `hideout-coop.js` 하나에 스탠드업/봇 협업, 여의주 찾기, 릴레이/오목/낚시 협동 게임, 날씨/조명 제어가 함께 들어 있었음. *(Phase 0B에서 `{ core, play, work, adapters }` 계층형 컨텍스트로 재편 완료)* |
| **보상·인벤토리 3중 단절** | [`commands.js`](../apps/yongyeon/src/mods/commands.js), [`coop-games.js`](../apps/yongyeon/src/games/coop-games.js), `metaverse-hud.js` *(Phase 0C에서 [`play/progression-hud.js`](../apps/yongyeon/src/renderers/web-play/play/progression-hud.js) · [`work/focus-whiteboard.js`](../apps/yongyeon/src/renderers/web-play/work/focus-whiteboard.js)로 분리)* | 기존 단절된 `.yymod` 보상·협동/솔로 게임·메타버스 진행도(`localStorage`)·작업 완료 보상을 **Phase 1A (Track A P0)**에서 SQLite `play_progression` / `play_reward_ledger` / `play_inventory` / `play_codex` SSOT로 통합 완료. |
| **프론트엔드 UX** | [`index.html`](../apps/yongyeon/src/renderers/web-play/index.html), [`app.js`](../apps/yongyeon/src/renderers/web-play/app.js) | `#view-sanctuary` 상단 바에 게임·작업 혼합 버튼 14개와 팝오버 10여 개가 몰려 있고, 3D 신사(Play)와 2D 오피스(Work)가 단순 렌더러 토글로 묶여 양쪽 모두 몰입·생산성이 저하됨. |

---

## 2. 목표 3계층 아키텍처 (`Core` + `Play` + `Work` + `Work→Play Projector`)

핵심 원칙은 **"코드 의존성은 완전히 끊고, 사용자 경험은 단방향 이벤트 투영 어댑터로만 연결한다"**이다.

```mermaid
flowchart TB
    subgraph Shells["Presentation Shells"]
        PLAY_UI["Play Shell (3D 신사, 모드, 아바타, 게임, 포토)"]
        WORK_UI["Work Shell (2D 오피스, 작업 보드/DAG, 회의실, 운영)"]
        LIVE_UI["Live and Mobile Shell (Aria Live, 승인 PWA)"]
        LAB_UI["Lab and Mods Shell (월드모델, .yymod 관리, 설정)"]
    end

    subgraph Transport["HTTP, SSE and MCP Transport"]
        API_PLAY["/api/play/* (+ /api/world/* 호환)"]
        API_WORK["/api/work/* and MCP 14 Tools"]
        API_MODS["/api/mods/* (Owner Token 보호)"]
        SSE["Scoped SSE Channels (core, play, work)"]
    end

    subgraph Domains["Independent Domains (상호 import 금지)"]
        PLAY["Play Domain (src/domains/play/)"]
        WORK["Work Domain (src/domains/work/)"]
    end

    subgraph Bridge["One-way Projection Adapter"]
        PROJ["work-to-play-projector.js (기본 ON, 토글 가능)"]
    end

    subgraph Core["Core Platform (src/core/)"]
        BUS["Typed EventBus (core.*, play.*, work.*)"]
        DB["SQLite Persistence (Scoped Repos: core, play, work)"]
        ID["Identity, Security and AvatarPresetProvider"]
        BRAIN["Brain Bridge (REST, SSE, dolls.db)"]
    end

    PLAY_UI --> API_PLAY
    PLAY_UI --> API_MODS
    WORK_UI --> API_WORK
    LIVE_UI --> API_WORK
    LAB_UI --> API_MODS
    LAB_UI --> API_PLAY
    SSE --> PLAY_UI
    SSE --> WORK_UI

    API_PLAY --> PLAY
    API_MODS --> PLAY
    API_WORK --> WORK

    WORK -->|"publish work.*"| BUS
    PLAY -->|"publish play.*"| BUS
    BUS --> PROJ
    PROJ -->|"dispatch play commands"| PLAY

    PLAY --> DB
    WORK --> DB
    PLAY --> ID
    WORK --> ID
    BRAIN --> BUS
```

### 5대 불변 설계 규칙 (Architectural Invariants)

1. **`domains/play` ↮ `domains/work` 상호 직접 import 금지**
   - 두 도메인은 서로를 절대 직접 참조하지 않으며, 공통 타입·보안·영속성·이벤트 버스·`AvatarPresetProvider` 계약만 `src/core/`에서 주입받는다.
   - Phase 0에서 자동화된 아키텍처 가드 테스트로 교차 import 0건을 강제한다.
2. **단일 단방향 투영 브리지 (`adapters/work-to-play-projector.js`)**
   - 작업공간(`Work`)에서 발생한 실제 사건을 게임 세계(`Play`)의 연출·보상으로 번역하는 유일한 접점이다.
   - `work.task.started` → 담당 봇 `craft`/`archive` 이동 + `working` 모션
   - `work.task.completed` → 공방 유물(Relic) 생성 + 청옥(Jade) 보상 적립 + 축하 이모트
   - `work.room.message` / `work.dag.handoff` → 두 아바타 간 협업 빔 + 말풍선
   - `work.handover.requested` → 연못 알림종 + `awaiting` 표정
   - **기본 ON**으로 동작하며 사용자 설정에서 끌 수 있다. 꺼져 있거나 Play 렌더러가 비활성이어도 Work 도메인은 100% 독립 동작한다.
3. **Zero Core Pollution (`harness/brain/src/` 변경 0건)**
   - `harness/brain`은 단일 실행·권한·승인·스케줄링 권위(SSOT)로 유지한다. 용연의 게임 진행이나 모드가 하네스 권한을 확장하지 못한다.
4. **계약 보존 (Contract Preservation)**
   - `.yymod` Schema v1, 외부 MCP 14도구, `plugins/yongyeon-bridge`, 기존 `/api/world/*` 라우트를 하위 호환 어댑터로 유지한다.
5. **Scoped ViewModel & SSE 분리**
   - `GET /api/play/state`와 `GET /api/work/state` 및 SSE 채널(`play.*`, `work.*`)을 분리해 작업 로그가 쌓여도 3D 렌더러가 불필요하게 리렌더되지 않게 한다.

---

## 3. 확정 의사결정 요약

| # | 결정 항목 | 확정 내용 |
| :--- | :--- | :--- |
| **1** | **작업 모델 통합 방식** | `quests` + `company_task_queue` + `collab_tasks`(DAG)를 Work 도메인의 단일 **`WorkItem`** 모델로 통합. 기존 HTTP(`/api/world/quests*`, `/api/world/dag/*`, `/api/world/company/queue*`) 및 MCP 14도구는 얇은 호환 어댑터로 유지. 탐험/스토리/수집 퀘스트(`PlayQuest`)는 `Play`에 별도 분리. |
| **2** | **기본 첫 화면 (Landing Shell)** | 사용자가 **마지막으로 열어둔 탭을 자동 복원**(`Play` / `Work` / `Live` / `Lab & Mods`). 최초 방문 시 기본값은 **`Play`**. |
| **3** | **Work → Play 투영 브리지** | `adapters/work-to-play-projector.js` **기본 ON + 설정 토글 제공** (끄면 순수 업무 모드로 동작). |
| **4** | **고도화 우선순위** | **Phase 0(도메인 분리)** 완료 후 **Track A P0(Play 성장 DB · 게임 레지스트리)**와 **Track B P0(Work 통합 작업 보드 · 로스터)**를 **병행** 진행(모드 플랫폼 경계 통합 포함). |

---

## 4. `.yymod` 모드 플랫폼의 Play / Work 경계 반영

기존 [`.yymod` Schema v1 규격](YONGYEON_MOD_PLATFORM_RFC.md) (`capabilities`: `asset.render`, `world.zone.add`, `quest.define`, `dialogue.define`, `avatar.preset`), fail-closed ZIP/GLB/경로 예산 검증, `owner.token` 인증, content-addressed `blobs/sha256/` 저장소는 **그대로 보존**한다.

### 4.1 통합 Play 성장 · 인벤토리 경제 (3중 단절 해소)

현재 3곳으로 흩어진 보상/진행도 풀을 SQLite `play_progression`, `play_inventory`, `play_codex` 테이블로 통합한다. 모든 적립은 `sourceRef` 기반 **멱등(Idempotent) 중복 방지**를 적용한다.

| 기존 보상 소스 | 기존 저장 위치 | v2 통합 귀속 |
| :--- | :--- | :--- |
| `.yymod` 퀘스트 보상 | `mod_state.inventory.jadePoints` | `play_progression` (청옥) + `play_inventory` (유물/아이템) · `mod_state`는 모드별 FSM 단계·방문 구역만 전담 |
| 협동/솔로 미니게임 | `coop-games.js` (`totalJadeEarned`, `jadeReward`, 낚시 `jade`) | `play_progression` + `play_codex` (어종·기록·업적) |
| 메타버스 상점/해금/칭호 | 브라우저 `localStorage` (`yongyeon_metaverse_progress_v1`) | `play_progression` + `play_inventory` (SQLite SSOT 이전, `localStorage`는 1회 마이그레이션 캐시) |
| 실제 작업 완료 보상 | 없음 (수동 연출) | `work-to-play-projector.js` 경유 `work.task.completed` → `play_progression` (토글 ON 시에만 적립) |

### 4.2 도메인별 모드 소비 계약

| 도메인 | 소비 허용 범위 | 경계 규칙 |
| :--- | :--- | :--- |
| **`Play Domain`** | `world.zone.add`, `quest.define`, `dialogue.define`, `asset.render`, `avatar.preset` (3D Aria/NPC/에이전트 VRM) + 향후 v1.1 선언형 `game.define` (`rules` kind 예정 슬롯) | 모든 확장 ID는 `<modId>:<localId>` 네임스페이스 유지. `CORE_RESERVED_IDS` 덮어쓰기 금지. |
| **`Work Domain`** | `src/core/`의 도메인 중립 **`AvatarPresetProvider`** 계약으로 노출되는 **읽기 전용 시각 메타데이터**(`archetype` → 초상화 URL, 표시명, 배지)만 2D 오피스 에이전트 카드에 소비 | `Work`는 `domains/play`나 모드 런타임을 **절대 import하지 않음**. 향후 v1.1 예약 슬롯: `office.theme`(2D 플로어플랜 테마), `workflow.template`(명시적 import 전용 체크리스트 — 자동 실행 금지, 하네스 권한 승격 0건). |

---

## 5. 목표 디렉터리 · SQLite · API · UI Shell 설계

### 5.1 디렉터리 구조 (`apps/yongyeon/src/`)

```text
apps/yongyeon/src/
├── core/                            # 공통 기반 (도메인 중립)
│   ├── event-bus.js                 # Typed Domain EventBus (core.*, play.*, work.*)
│   ├── identity.js                  # Entity/Agent ID 규약, provenance, sanitizer
│   ├── avatar-preset-provider.js    # Work/Play 공용 읽기 전용 아바타 메타 계약
│   ├── security/                    # loopback guard, owner-auth, passport
│   ├── persistence/                 # sqlite-store, schema, repos/{core,play,work}-repo.js
│   └── brain-bridge/                # REST/SSE/dolls.db/local-dialogue (기존 bridge/)
├── domains/
│   ├── play/                        # [Track A] 게임 · 월드 · 모드 · 아바타
│   │   ├── world/                   # zones, clock, atmosphere, causal rules, rollout
│   │   ├── games/                   # GamePlugin registry + orb-hunt, relay, gomoku, fishing
│   │   ├── progression/             # SQLite 청옥 경제, 인벤토리, 도감(Codex), 칭호
│   │   ├── mods/                    # .yymod manifest, resolver, runtime, registry, catalog
│   │   ├── social/                  # courtyard metaverse, emote circle, photo gallery
│   │   └── avatars/                 # avatar-store, VRM/GLB forge, motion manifest
│   └── work/                        # [Track B] 작업공간 · 멀티에이전트 · 컴퍼니 운영
│       ├── roster/                  # 통합 에이전트 레지스트리 (Builtin/MCP/Runner) + 5단계 생명주기
│       ├── tasks/                   # 통합 WorkItem (큐 + DAG + quest_logs + Brain task/receipt)
│       ├── collab/                  # collab-rooms, peer-messages, artifacts blackboard, whiteboard
│       ├── company/                 # permissions(3-tier), pre-audit, model-switch, skills, handovers, browser-bridges
│       ├── focus/                   # cowork/pomodoro 세션, 브리핑, Brain 루틴 투영
│       └── mcp/                     # 14도구 외부 MCP 어댑터 + peer-gateway/peer-runner
├── adapters/
│   └── work-to-play-projector.js    # 유일한 도메인 간 단방향 투영 브리지 (기본 ON + 토글)
├── server/
│   ├── context.js                   # { core, play, work, adapters } 계층형 ServerContext
│   ├── http-server.js               # 보안 가드 + 라우터 디스패처 + 생명주기
│   └── routes/
│       ├── play/                    # /api/play/*, /api/mods/*
│       ├── work/                    # /api/work/*
│       └── legacy-compat/           # 기존 /api/world/* 얇은 호환 어댑터
└── renderers/
    └── web-play/
        ├── shells/                  # play-shell.js | work-shell.js | live-shell.js | lab-shell.js
        ├── play/                    # stage3d/, avatars/, mods-play-hud, games-hud, progression-hud, photo/mirror
        ├── work/                    # office2d/, task-board, collab-hub, company-ops, focus-whiteboard
        └── shared/                  # state-store, sse-client, chat-voice, i18n (Pure JSON, React-ready), soundscape
```

### 5.2 SQLite 논리 소유권 매트릭스 (단일 파일 `yongyeon.db` 유지)

| 논리 소유자 | 테이블 | 비고 |
| :--- | :--- | :--- |
| **`core`** | `world_meta`, `visitor_passports`, `registered_peers` | 메타데이터, 서명 초대장, 피어 등록 원장 |
| **`play`** | `zones`, `entities`(월드 투영), `world_objects`, `world_events`, `world_snapshots`, `rollout_traces`, `mod_installs`, `world_mod_pins`, `mod_state`, `mod_events`, `mod_entitlements`, **`play_progression` (신규)**, **`play_inventory` (신규)**, **`play_codex` (신규)** | `mod_state`는 FSM·방문 구역 전담, 보상·재화는 `play_*`로 통합 |
| **`work`** | `peer_messages`, `collab_rooms`, `collab_room_messages`, `collab_artifacts`, `company_bot_permissions`, `company_audit_log`, `company_model_switches`, `company_skills`, `company_handovers`, `company_browser_bridges`, **통합 `work_items` / `work_item_logs` (신규 뷰·마이그레이션 계층)** ← 기존 `quests`, `quest_logs`, `collab_tasks`, `company_task_queue` | 기존 테이블 호환 유지 후 단계적 통합 |

### 5.3 API 네임스페이스 & Scoped SSE

- **Play**: `GET /api/play/state`, `/api/play/world/*`, `/api/play/games/*`, `/api/play/progression/*`, `/api/play/avatars/*`, `/api/mods/*`
- **Work**: `GET /api/work/state`, `/api/work/agents/*`, `/api/work/items/*`, `/api/work/rooms/*`, `/api/work/artifacts/*`, `/api/work/company/*`, `/api/work/focus/*`, `/api/work/whiteboard/*`
- **Legacy Compat**: 기존 `/api/world/*` 경로는 `routes/legacy-compat/`에서 새 서비스로 위임해 기존 19개 테스트 스위트와 외부 클라이언트를 보호한다.
- **Scoped SSE**: `/api/events?scope=all|play|work` (기존 `/api/world/stream` 호환) — 이벤트 접두사 `core.*`, `play.*`, `work.*`.

### 5.4 4-Shell UI 재편 (버튼 과밀 해소)

| 상단 탭 | 목적 | 포함 모듈 및 분해 내역 |
| :--- | :--- | :--- |
| **🌿 Play (용연 월드)** | 몰입형 3D 성역 · 게임 · 아바타 | `stage3d/` + `.yymod` 확장 공간 + 1인칭 탐험/근접 `[E]` + `games-hud` + **`play/progression-hud.js`** (`metaverse-hud.js`에서 청옥·보상·칭호 분리) + 아바타/모션 + 포토부스·거울·액션휠 |
| **🏢 Work (작업 스튜디오)** | 실제 에이전트 협업 · 컴퍼니 운영 | `office2d/` 플로어플랜 + 통합 `task-board` (리스트/칸반/DAG) + `collab-hub` (회의실·산출물·1:1/전체 스레드) + `company-ops` (권한/감사/핸드오버/스킬/MCP) + **`work/focus-whiteboard.js`** (`metaverse-hud.js`에서 포모도로·화이트보드 분리) |
| **🎙️ Live (아리아 라이브)** | 독립 음성·방송 세션 | Aria 고정 라이브 스튜디오 · OBS 오버레이 (현행 유지) |
| **🧭 Lab & Mods** | 월드모델 · 모드 관리 · 설정 | What-if 롤아웃·타임머신 · `.yymod` 설치/카탈로그 · `Work → Play` 투영 토글 · Brain 브리지·신념/저널 |

> **Landing Shell 정책**: `localStorage`의 마지막 활성 탭을 자동 복원하며, 최초 방문 시 기본값은 `Play`로 연다.

---

## 6. 단계별 구현 로드맵 및 검증 게이트

| 단계 | 작업 범위 | 완료 기준 (검증 게이트) |
| :--- | :--- | :--- |
| **Phase 0A ✅** | [`event-bus.js`](../apps/yongyeon/src/core/event-bus.js), [`avatar-preset-provider.js`](../apps/yongyeon/src/core/avatar-preset-provider.js), [`domains/play/world/orb-hunt-actions.js`](../apps/yongyeon/src/domains/play/world/orb-hunt-actions.js), [`domains/work/tasks/quest-actions.js`](../apps/yongyeon/src/domains/work/tasks/quest-actions.js) 분리 및 [`domain-boundary.test.mjs`](../apps/yongyeon/tests/domain-boundary.test.mjs) 교차 import/순환참조/1000줄 가드 추가 | `pnpm run test:yongyeon` 전 통과, 교차 import **0건**, 순환 참조 **0건** |
| **Phase 0B ✅** | [`domains/play/index.js`](../apps/yongyeon/src/domains/play/index.js), [`domains/work/index.js`](../apps/yongyeon/src/domains/work/index.js), [`work-to-play-projector.js`](../apps/yongyeon/src/adapters/work-to-play-projector.js) (기본 ON + SQLite 토글), `{ core, play, work, adapters }` [`context.js`](../apps/yongyeon/src/server/context.js), [`play-games-routes.js`](../apps/yongyeon/src/server/routes/play/play-games-routes.js) · [`work-hideout-routes.js`](../apps/yongyeon/src/server/routes/work/work-hideout-routes.js), `/api/play/*` · `/api/work/*` · `/api/events?scope=all\|play\|work` 신설 (`/api/world/*` 호환 유지) | 기존 HTTP/MCP 14도구/모드 테스트 100% 통과, 토글 OFF 영속화 및 Work 독립 동작·SSE 격리 검증 |
| **Phase 0C ✅** | [`web-play/shells/shell-router.js`](../apps/yongyeon/src/renderers/web-play/shells/shell-router.js) (`Play` / `Work` / `Live` / `Lab & Mods` 4-Shell + 마지막 탭 자동 복원), [`shells/projection-toggle.js`](../apps/yongyeon/src/renderers/web-play/shells/projection-toggle.js) (`Work → Play` 투영 토글 카드), [`play/progression-hud.js`](../apps/yongyeon/src/renderers/web-play/play/progression-hud.js) · [`work/focus-whiteboard.js`](../apps/yongyeon/src/renderers/web-play/work/focus-whiteboard.js) 분리 (`ui/metaverse-hud.js` 삭제), Shell별 상단 HUD 정돈 및 `play ↮ work` UI 교차 import 차단 가드 추가 | 3D/2D 전환·모드·게임·협업 허브·포모도로·화이트보드·투영 토글·4-Shell 복원 정상 동작, `harness/brain/src/` 변경 **0건** |
| **Phase 1 — Track A P0 ✅** *(병행)* | SQLite `play_progression` / `play_reward_ledger` / `play_inventory` / `play_codex` + [`progression-service.js`](../apps/yongyeon/src/domains/play/progression/progression-service.js)로 `.yymod`·미니게임·협동 게임·메타버스(1회 마이그레이션)·작업 완료 보상 일원화(`sourceRef` 멱등), [`game-registry.js`](../apps/yongyeon/src/domains/play/games/game-registry.js) (기본 4종 + 런타임 커스텀 등록), `/api/play/progression*` · `/api/play/games/registry*` 신설 및 [`progression-hud.js`](../apps/yongyeon/src/renderers/web-play/play/progression-hud.js) SSOT 연결 ([`play-progression-games.test.mjs`](../apps/yongyeon/tests/play-progression-games.test.mjs)) | 중복 보상 0건, 재시작 후 진행도·도감·칭호·원장 멱등 보존, 신규 미니게임 플러그인 등록 검증 |
| **Phase 1 — Track B P0 ✅** *(병행)* | 통합 [`work-item-service.js`](../apps/yongyeon/src/domains/work/tasks/work-item-service.js) · [`work-items-routes.js`](../apps/yongyeon/src/server/routes/work/work-items-routes.js) (`/api/work/items*`, `/api/work/office`), SQLite `work_item_receipts` (Brain `ExecutionReceipt` 링크), 협업 허브 통합 보드 [`web-play/work/task-board.js`](../apps/yongyeon/src/renderers/web-play/work/task-board.js) (리스트/칸반/DAG 전환) 및 `AvatarPresetProvider` 2D 오피스 카드 연동 ([`work-items-board.test.mjs`](../apps/yongyeon/tests/work-items-board.test.mjs)) | 레거시 `/api/world/quests*`·`/dag/*`·`/company/queue*` 호환 유지, Work 내 Play import **0건** |
| **Phase 2A — Track A ✅** | **Track A:** [`sanctuary-life.js`](../apps/yongyeon/src/domains/play/world/sanctuary-life.js) (6구역 상호작용 기믹·쿨다운·조명 연동 자율 NPC 스케줄), SQLite `play_photo_gallery` + [`photo-gallery.js`](../apps/yongyeon/src/domains/play/social/photo-gallery.js) (PNG/JPEG/WebP 매직바이트 검증·포토부스 자동 영속화), `.yymod` v1.1 선언형 `game.define` (`entries.games` · `dice_fortune`/`memory_chime`/`quiz_scroll`, [`play-phase2.test.mjs`](../apps/yongyeon/tests/play-phase2.test.mjs)) | 기믹 쿨다운(429)·스케줄·포토 영속/SVG 차단·`game.define` 보안 및 레지스트리 동기화 통과 |
| **Phase 2B — Track B ✅** | **Track B:** [`ops-analytics.js`](../apps/yongyeon/src/domains/work/roster/ops-analytics.js) (에이전트 능력 매트릭스 `/api/work/agents/matrix` · 감사 타임라인 다차원 필터 `/api/work/audit`), [`work-ops-routes.js`](../apps/yongyeon/src/server/routes/work/work-ops-routes.js), [`mobile.html`](../apps/yongyeon/src/renderers/web-play/mobile.html) PWA 양방향 핸드오버 동기화 (`/api/events?scope=work` · `/api/work/handovers*` · `work.handover.released`), SQLite `work_whiteboard_notes`/`work_focus_sessions` + [`focus-whiteboard-service.js`](../apps/yongyeon/src/domains/work/focus/focus-whiteboard-service.js) + [`focus-whiteboard.js`](../apps/yongyeon/src/renderers/web-play/work/focus-whiteboard.js) SSOT 및 집중 세션 리포트 ([`work-phase2.test.mjs`](../apps/yongyeon/tests/work-phase2.test.mjs)) | 능력 매트릭스·감사 필터·모바일 양방향 핸드오버(Play 격리)·화이트보드/집중 리포트 SQLite 재시작 영속 및 전 게이트 통과 |
