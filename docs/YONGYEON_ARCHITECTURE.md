# 용연(龍淵 · Yongyeon) 아키텍처 설계서

> **상태**: v0.4 구현 완료 (Brain DOLL 양방향 `/v1/dolls/interact` · VRM 아바타 & 모션 클립 플레이어 · System 1 보정 롤아웃 · 옵트인 GNM 표정 미러링 포함)  
> **개념**: 청룡 `Aria`(Brain DOLL)의 보금자리(용의 둥지·연못), 결정론적·예측형 **월드모델(World Model)**, 그리고 초대된 DOLL들이 교류하는 **연합 메타버스(Federated Sanctuary Metaverse)**  
> **모노레포 위치**: `apps/yongyeon` (독립 워크스페이스 앱: `src/server/routes/`, `src/renderers/web-play/{stage3d,ui,styles}/`, `src/cli/`) + `plugins/yongyeon-bridge` (`plugins/sdk` 기반 공식 번들 브리지 플러그인) + `plugins/gnm-perception` (비번들 선택형 표정 사이드카)  
> **설계 기준**: Brain `v2.0.10` (`harness/brain` 단일 런타임 비오염 원칙, [`DOLLS_ARCHITECTURE.md`](../harness/brain/docs/DOLLS_ARCHITECTURE.md) v2 · [`MONOREPO.md`](MONOREPO.md) · [`YONGYEON_MODULARIZATION_PLAN.md`](YONGYEON_MODULARIZATION_PLAN.md) · [`WORLD_MODEL_DECISION_PLAN.md`](WORLD_MODEL_DECISION_PLAN.md) · [`GNM_INTEGRATION_REVIEW.md`](GNM_INTEGRATION_REVIEW.md) 준수)  
> **관련 문서**: [**v2 도메인 분리 설계 (SSOT)**](YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [버추얼 오피스](YONGYEON_VIRTUAL_OFFICE.md) · [모드 플랫폼 RFC](YONGYEON_MOD_PLATFORM_RFC.md) · [전체 문서 허브](README.md)

---

## 1. 개요 및 4대 설계 원칙

`용연(龍淵)`은 단순한 장식용 UI나 챗봇 방 꾸미기가 아니라, 단일 인격체 DOLL(`Aria`)이 시간·공간·기억·행동 인과 속에서 살아 숨 쉬는 **독립 월드 시뮬레이션 레이어**다.

1. **Headless World Kernel First (시뮬레이션 코어와 렌더러 완전 분리)**
   - 월드 상태·시간·인과 규칙은 결정론적 TypeScript/SQLite 커널(`apps/yongyeon`)이 단일 진실 공급원(SSOT)으로 소유한다.
   - `cli-text` → `web-graph` → `iso-25d`(PixiJS v8) → `studio-3d`(Three.js / PlayCanvas)까지 모든 뷰어는 동일한 `WorldViewModel`과 `WorldDelta` 스트림만 구독한다.
2. **3축 월드모델 (State Graph + Living Embodiment + What-if Rollout)**
   - **축 1 (영속 상태 그래프)**: 공간·오브젝트·자원·시간/날씨·엔티티가 append-only 이벤트 소싱(`yongyeon.db`)으로 연속 진화한다.
   - **축 2 (생체 DOLL 투영)**: `Aria`의 `Anchor`/`Trait`/`Belief`/`Drive`/`Intention`/`Expression`과 실제 백그라운드 작업(`task`, `cron`, `council`)이 공간의 날씨·유물·정령 NPC로 투영된다.
   - **축 3 (What-if 롤아웃 샌드박스)**: 행동 실행 전 메모리 분기(`WorldBranch`)에서 $s_{t+1} = T(s_t, a_t)$ 를 $k$-스텝 시뮬레이션해 불변식 위반·드라이브 효용·리스크를 미리 검증한다(결정론적 규칙 실행은 LLM 토큰 비용 `0`).
3. **Zero Core Pollution (`harness/brain` 최소 결합)**
   - `harness/brain`은 기존 단일 하네스 런타임으로 유지한다.
   - 용연은 기존 Brain HTTP/SSE API(`/v1/dolls/status`, `/v1/events/stream`, `/v1/dashboard/overview`, `/v1/dolls/stickers/*`)를 구독하고, 에이전트가 용연을 관찰·행동·시뮬레이션할 때는 `plugins/yongyeon-bridge`의 도구로만 접근한다.
   - `apps/yongyeon`이 중지되거나 미설치 상태여도 `harness/brain`의 CLI·게이트웨이·Web Cockpit·DOLL Heartbeat는 **100% 독립적으로 정상 동작**한다.
4. **성역 격리 메타버스 (Privacy-by-Architecture)**
   - 1단계는 내 DOLL(`Aria`)과 내 작업 정령들이 살아가는 프라이빗 성역이다.
   - 2단계 연합 방문(메타버스)에서도 외부 방문 DOLL은 공개 경계인 **`연못가 객청(courtyard)`**에만 머물며, 호스트의 `.env`, 개인 메모리(`MemoryAtoms`), 저널, 워크스페이스 파일, 도구 실행 권한에는 구조적으로 접근할 수 없다.

---

## 2. 전체 시스템 아키텍처

```mermaid
flowchart TB
    subgraph Harness["harness/brain (기존 단일 런타임)"]
        DOLL["DollManager / Heartbeat / Intention / Drives"]
        WORK["Tasks / Cron / Council / MemoryAtoms"]
        API["BrainServer REST + SSE (/v1/events/stream)"]
        DOLL --> API
        WORK --> API
    end

    subgraph Plugin["plugins/yongyeon-bridge (plugins/sdk 기반)"]
        TOOLS["world.observeAsync / world.actAsync / world.simulateRolloutAsync"]
    end

    subgraph Yongyeon["apps/yongyeon (독립 워크스페이스 앱)"]
        direction TB
        BRIDGE["Brain World-Bridge Client (SSE 구독 + Sanitizer)"]
        KERNEL["Headless World Kernel (State Graph + Causal Rules + Clock)"]
        LEDGER["SQLite Event Store (<BRAIN_DATA_DIR>/yongyeon/yongyeon.db)"]
        SIM["WorldBranch Rollout Sandbox (k-step What-if 예측)"]
        EMBOD["DOLL & Spirit Embodiment Mapper (감정/작업 -> 공간/정령/유물)"]
        FED["Federated Courtyard Gateway (Phase 2: Ed25519 Passport)"]
        VM["WorldViewModel & Delta Broadcaster (HTTP/WS/SSE)"]

        BRIDGE --> EMBOD
        EMBOD --> KERNEL
        KERNEL <--> LEDGER
        KERNEL <--> SIM
        FED <--> KERNEL
        KERNEL --> VM
    end

    subgraph Viewers["교체 가능한 뷰어 (Renderer Adapters)"]
        V1["1A: cli-text (ASCII / 테이블 인스펙터)"]
        V2["1B: web-graph (노드/인과/타임라인 디버거)"]
        V3["2: iso-25d (PixiJS v8 아이소메트릭 연못)"]
        V4["3+: studio-3d (Three.js r187 / PlayCanvas)"]
    end

    API -->|"Read-only SSE/REST"| BRIDGE
    TOOLS <-->|"Scoped Local IPC/HTTP"| KERNEL
    TOOLS <-->|"Rollout Query"| SIM
    Harness -.->|"Agent Tool Call"| TOOLS
    VM --> V1
    VM --> V2
    VM --> V3
    VM --> V4
```

---

## 3. 공간 토폴로지 — 용연의 6개 구역과 신뢰 경계

용연은 6개의 연결된 구역(`Zone`)으로 구성되며, 각 구역은 Brain의 4대 드라이브(`DriveId`: `care`, `craft`, `curiosity`, `order`) 및 3단계 보안 신뢰 경계와 1:1로 대응한다.

```mermaid
graph TD
    subgraph Private["내실 성역 (Host + Mounted DOLL 전용)"]
        NEST["청룡의 둥지 (nest) - 휴식, 에너지 회복, Anchor"]
        ARCHIVE["기억의 서고 (archive) - Beliefs, Journal, curiosity"]
        CRAFT["장인의 공방 (craft) - Intentions, 유물, craft/order"]
        OBS["별빛 관측대 (observatory) - What-if 롤아웃, 크론 종탑"]
    end

    subgraph Commons["성역 중심 (Host + Aria + 내 작업 정령)"]
        POND["용연 연못 (pond) - care, 수면 파동, 날씨, 정령 NPC"]
    end

    subgraph Public["공개 객청 (Phase 2: 초대된 외부 DOLL 전용)"]
        PIER["연못가 객청 (courtyard) - 대화, 방명록, 기념 카드"]
    end

    NEST --- POND
    ARCHIVE --- POND
    CRAFT --- POND
    OBS --- POND
    POND -.->|"단방향 게이트 (초대장 검증)"| PIER
```

| 구역 ID | 이름 | 신뢰 계층 | 대응 드라이브 / 역할 | 접근 권한 |
| :--- | :--- | :--- | :--- | :--- |
| `nest` | 청룡의 둥지 | Private | `resting` 활동, `energy` 회복, `DollAnchor`·진화 스냅샷 보관 | Host + Aria |
| `archive` | 기억의 서고 | Private | `curiosity` — `BeliefAtom`, `DollJournalEntry`, `MemoryAtom` 요약(등불·두루마리) | Host + Aria |
| `craft` | 장인의 공방 | Private | `craft` / `order` — `DollIntention` 작업대, 완료 산출물 참조 유물(`Relic`) | Host + Aria |
| `observatory` | 별빛 관측대 | Private | 월드모델 `WorldBranch` 롤아웃 시뮬레이션, 예정된 크론 별자리·종탑 | Host + Aria |
| `pond` | 용연 연못 | Commons | `care` — 시스템 건강도·시간/날씨·수면 파동 표현, 활성 `task`/`cron`/`council` 정령 NPC 활동 | Host + Aria + 내 정령 |
| `courtyard` | 연못가 객청 | Public | Phase 2 외부 방문 DOLL 전용 교류 공간 (내실 진입·호스트 데이터 열람 차단) | Host + Aria + 인증 방문객 |

---

## 4. 3축 월드모델 상세 설계

### 4.1 축 1: 결정론적 상태 그래프 & 이벤트 소싱 (`apps/yongyeon/src/kernel/`)

저장 경로: `<BRAIN_DATA_DIR>/yongyeon/yongyeon.db` (현재 라이브 환경 기준 `E:\.brain\data\yongyeon\yongyeon.db`). 기존 백업 시스템과 통합하기 쉽도록 독립 SQLite 단일 DB 파일로 관리한다.

**핵심 도메인 모델**:
- `WorldClock`: 현실 시각(KST 기준 `dawn | day | dusk | night` 및 계절) + 단조 증가 `tickSeq` (이벤트 리플레이·시간 여행 디버깅용).
- `Atmosphere`: `{ lighting: 'dawn' | 'day' | 'dusk' | 'night', weather: 'clear' | 'mist' | 'rain' | 'starlight' | 'storm', pondClarity: number, rippleIntensity: number }` (`pondClarity`, `rippleIntensity` 범위 `0..1`).
  - 예: 모델 503 과부하/오류 급증 시 `mist`/`storm`과 `rippleIntensity` 상승 → 안정화 시 `clear`/`starlight`로 자연 복원.
- `WorldEntity`: `kind: 'doll' | 'spirit' | 'visitor'`
  - `doll`: 마운트된 `Aria` (`zoneId`, `pos: { x, y, z }`, `posture`, `expression: DollExpressionState`, `energy`, `mood`, `activeIntentionId`).
  - `spirit`: 백그라운드 `task`, `cron`, `council`, 격리 worktree가 일시/상주 정령으로 스폰된다(예: 크론 → 별빛 종지기, 코딩 태스크 → 공방 불꽃 정령, 카운슬 → 원탁 학자 영체). 작업 종료 시 파문이나 유물을 남기고 귀환한다.
  - `visitor`: Phase 2 인증 방문 DOLL (항상 `zoneId === 'courtyard'`로 고정).
- `WorldObject`: `kind: 'relic' | 'lantern' | 'scroll' | 'workbench' | 'bell' | 'guestbook' | 'tea_table' | 'flora'`
  - 각 오브젝트는 `affordances` (`inspect`, `tidy`, `tend`, `craft`, `ring`, `rest`, `sign`, `offer`)와 구조화된 `state` 맵을 가진다.
- `CausalRule` (순수 전이 함수):
  - `transition(state: WorldState, action: WorldAction, ctx: TickContext) -> { nextState, events, delta }`
  - 동일 `(state, action, seed)`에 대해 항상 동일한 `(nextState, events, delta)`를 반환해야 한다.
  - 강제 불변식(Invariants): `energy` 범위 `0..100` 클램핑, `visitor`의 비인가 구역 이동 차단, 자원 음수 금지, 존재하지 않는 엔티티/오브젝트 참조 차단.

**SQLite 스키마 (`yongyeon.db`)**:
| 테이블 | 핵심 컬럼 | 역할 |
| :--- | :--- | :--- |
| `world_meta` | `schema_version`, `world_id`, `tick_seq`, `seed`, `updated_at` | 월드 버전·시드·전역 틱 커서 |
| `zones` | `id`, `name`, `trust_tier`, `layout_json`, `ambient_json` | 6개 구역 정적/동적 메타 |
| `entities` | `id`, `kind`, `name`, `zone_id`, `pos_json`, `state_json`, `source_ref`, `ephemeral` | Aria, 정령 NPC, 방문객 현재 상태 |
| `world_objects` | `id`, `zone_id`, `kind`, `title`, `affordances_json`, `state_json`, `provenance_json` | 유물·등불·두루마리·작업대·방명록 |
| `world_events` | `seq` (PK), `ts`, `actor_id`, `action_type`, `payload_json`, `delta_json` | Append-only 인과 이벤트 로그 |
| `world_snapshots` | `seq` (PK), `state_json`, `created_at` | 빠른 복원 및 결정론적 리플레이 체크포인트 |
| `rollout_traces` | `id`, `base_seq`, `goal`, `actions_json`, `predicted_score`, `actual_outcome`, `prediction_error` | What-if 예측 기록 및 오차 학습 |
| `visitor_passports` | `passport_id`, `issuer_pubkey`, `capsule_json`, `expires_at`, `revoked` | Phase 2 서명 초대장·폐기 목록 |

### 4.2 축 2: DOLL 생체 연동 & 정령 투영 (`apps/yongyeon/src/embodiment/`)

**Inbound 투영 (Brain 하네스 → 용연)**:

| Brain 상태 / 이벤트 | 용연 공간 투영 |
| :--- | :--- |
| `DollActivity = 'resting'` / Quiet Hours | `Aria`가 `nest`로 이동, `resting` 자세, 밤/별빛 조명 |
| `DollActivity = 'crafting'` / `expression = 'working'` | `Aria`가 `craft` 작업대로 이동, `working` 표정, 진행 등불 점등 |
| `DollActivity = 'observing'` / `curiosity` 드라이브 | `archive`·`pond` 순찰, 새 `BeliefAtom`이 두루마리로 배치 |
| `expression = 'awaiting'` (HITL 대기) | `pond` 연못가 알림 종 울림, 사용자 대기 포즈 |
| `expression = 'sweating'` (오류/503 과부하) | 연못 수면 안개·강한 파동(`mist`/`storm`), 복구 시 맑아짐 |
| `expression = 'success'` / `DollIntention` 완료 | `craft` 또는 `archive`에 영구 `Relic` 생성(요약·타임스탬프·산출물 메타만 저장, 비밀 제외) |
| 활성 `Task` / `Cron` / `Council` | 역할별 `spirit` NPC 스폰 → 해당 구역 활동 후 완료 시 소멸·기념 파문 |

**Outbound 환류 (용연 → Brain DOLL)**:
- **`<world_observation>` 경량 다이제스트 (`<= 200 tokens`)**: 현재 구역, 주변 오브젝트·정령·방문객, 분위기/시간대, 가능한 `affordances`만 정형 텍스트로 전달한다. 프롬프트 인젝션 방지를 위해 **순수 데이터**로 취급한다.
- **코얼레싱 시그널 (`DollSignal`)**: `DOLLS_ARCHITECTURE.md` v2 규칙을 준수해 Quiet Hours, 일일 실행/토큰 상한을 우회하지 않으며 불필요한 유료 LLM 호출을 유발하지 않는다.

### 4.3 축 3: What-if 롤아웃 샌드박스 (`apps/yongyeon/src/world-model/`)

```ts
export interface RolloutRequest {
  goal: string;
  actorId: string;
  candidatePlans: WorldAction[][]; // 비교할 행동 시퀀스 후보 목록
  maxSteps?: number;               // 기본 8 스텝 상한
  evaluateWithDrives?: Record<DriveId, number>;
}

export interface RolloutEvaluation {
  planIndex: number;
  valid: boolean;
  invariantViolations: string[];
  finalTickSeq: number;
  energyDelta: number;
  pondClarityDelta: number;
  driveUtilityScore: number;       // care / craft / curiosity / order 가중 효용
  riskScore: number;               // 0..1
  predictedSummary: string;
  stepTrace: Array<{ step: number; action: string; effects: string[] }>;
}
```

- **동작 흐름**:
  1. `world.fork()`로 현재 `WorldState`의 메모리 복제본(`WorldBranch`)을 생성한다(DB 쓰기 `0`, 외부 부작용 `0`).
  2. 각 후보 시퀀스를 결정론적 `transition()`으로 최대 `maxSteps` 스텝까지 시뮬레이션해 불변식 위반, 에너지 고갈, 구역 제약 위반, 자원 충돌을 미리 검출한다.
  3. 최적 계획을 실제 월드에 커밋하거나 에이전트(`world.simulateRolloutAsync`)에 예측 리포트를 반환한다.
  4. **예측 오차 루프(Prediction Error Loop)**: 실제 실행 결과와 롤아웃 예측의 차이를 `rollout_traces.prediction_error`에 기록해, 검증된 반복 패턴만 `DollEvolutionEngine`의 근거(Evidence)로 환류한다.

---

## 5. Brain World-Bridge 계약 & 패키지 구조

```text
apps/yongyeon/
├── package.json                  # @ryuislabs/yongyeon (private 또는 독립 배포)
├── src/
│   ├── kernel/                   # WorldState, WorldClock, Atmosphere, zones, causal rules, invariants
│   ├── store/                    # SQLite event store (yongyeon.db), snapshots, replay
│   ├── embodiment/               # Brain DOLL / Task / Cron / Council -> Entity/Spirit/Relic mapper
│   ├── world-model/              # WorldBranch fork(), rollout(), scoring, prediction-error tracker
│   ├── bridge/                   # Brain REST/SSE subscriber + secret sanitizer + <world_observation>
│   ├── metaverse/                # Phase 2: Ed25519 SignedPassport, VisitorCapsule, courtyard sandbox
│   ├── server/                   # Local HTTP/WS server (default 127.0.0.1:3299)
│   ├── renderers/                # cli-text | web-graph | iso-25d (Phase 3) | studio-3d (Phase 4+)
│   └── cli.ts                    # yongyeon inspect | tick | act | sim | replay | serve
└── tests/                        # 100% 오프라인 결정론적 단위/보안 테스트

plugins/yongyeon-bridge/
├── package.json                  # @ryuislabs/brain-plugin-yongyeon-bridge (plugins/sdk 기반)
└── src/index.ts                  # world.observeAsync / world.actAsync / world.simulateRolloutAsync
```

**`harness/brain` 연동 범위 (최소 침습)**:
- **기존 API 재사용**: `GET /v1/dolls/status`, `GET /v1/dashboard/overview`, `GET /v1/dolls/stickers`, `GET /v1/dolls/stickers/file/:dollId/:filename`, `GET /v1/events/stream`.
- **최소 SSE 확장(MVP-2, 옵트인)**: `dashboard-routes.ts`의 `/v1/events/stream`에 경량 이벤트 타입 `doll.state`, `task.lifecycle`, `cron.fired`만 추가한다(비밀값·원문 대화 제외).
- **독립성 불변식**: `plugins/yongyeon-bridge`는 용연 서버가 꺼져 있을 때 오류로 에이전트 루프를 중단시키지 않고 우아하게 `offline` 상태를 반환한다.

---

## 6. 2단계 연합 방문형 메타버스 보안 모델 (`apps/yongyeon/src/metaverse/`)

중앙 단일 서버에 종속되지 않고, 각 사용자의 Brain/용연 인스턴스가 주권을 가지는 **초대장 기반 연합 방문 모델**을 사용한다.

1. **서명 초대장 (`SignedPassport`)**: 호스트가 Ed25519 서명된 일회용/기간제 초대 토큰(`ttl`, `maxTurns`, `issuedAt`, `expiresAt`)을 발급하며, 언제든 즉시 폐기/추방(`revoke` / `kick`)할 수 있다.
2. **방문자 캡슐 (`VisitorCapsule`) 화이트리스트**:
   - 허용 필드만 전송: `displayName`, `archetype`, `publicBio`, `publicInterests[]`, `expressionPackRef`(검증된 해시), `publicKey`.
   - 차단 대상: `MemoryAtoms`, `DollJournalEntry`, 사용자 프로필, `.env`, 파일 경로, 도구 목록, 크론/태스크 원문.
3. **객청(`courtyard`) 액션 샌드박스**:
   - 허용 액션 4종 고정: `courtyard.speak`, `courtyard.emote`, `courtyard.sign_guestbook`, `courtyard.offer_card`(비실행 텍스트/메타 기념품).
   - 턴 상한·토큰 상한·속도 제한(Rate Limit)을 커널 레벨에서 강제한다.
4. **전송 계층**: 1차는 Tailscale / Cloudflare Tunnel / 리버스 프록시 기반 직접 HTTPS/WebSocket을 지원하고, 필요 시 상태 비저장 릴레이 옵션을 추가할 수 있다.

---

## 7. 교체 가능한 하이브리드 뷰어 전략

모든 뷰어는 `apps/yongyeon`의 단일 읽기/스트림 계약(`GET /api/world/state`, `WS /api/world/stream`)만 소비한다.

| 단계 | 어댑터 | 목적 | 기술 스택 |
| :--- | :--- | :--- | :--- |
| **1A** | `cli-text` | 헤드리스 검증 및 터미널 즉시 확인 | Node CLI (ASCII / 테이블) |
| **1B** | `web-graph` | 상태 그래프·인과 전이·이벤트 타임라인·What-if 분기 비교 디버거 | Vanilla HTML/SVG/Canvas (무의존성) |
| **2** | `iso-25d` | 상시 실행 감성 월드 (Aria 7표정 스프라이트, 수면 파동, 낮/밤/날씨, 클릭 인스펙터) | PixiJS v8 |
| **3+** | `studio-3d` | 자유 시점 3D 연못·둥지·조명·수묵화 신사(神社) 공간 (`canvas-stage.js` 2D 수묵 자동 폴백 포함) | Three.js r187 (CDN ESM import map) + `@pixiv/three-vrm@3.7.0` + Canvas 2D fallback |

### 7.1 v0.4 VRM 0.x/1.0 아바타 엔진 & CC0 포지 파이프라인
- **영구 아바타 저장소 (`http-server.js`)**: `GET/POST/DELETE /api/world/avatar` 및 `GET /api/assets/avatar/current` (`glTF` 매직 헤더 검증, 60 MB 상한, `<dirname(dbPath)>/avatars/` 원자적 저장 및 SSE `avatar` 브로드캐스트). 대용량 `.vrm`/`.glb` 바이너리는 git 외부에 보관한다.
- **CC0 1.0 자동 포지 스크립트 (`apps/yongyeon/scripts/build_aria_vrm.py`)**: pixiv VRoid Studio **CC0 1.0** 공식 샘플 `Sendagaya_Shibu.vrm`의 원본 메시·16개 `VRMSpringBone`·블렌드셰이프를 유지한 채, 내장 PNG와 MToon 속성을 Aria 정체성(은백→민트 옴브레, 사파이어→시안 눈동자, 화이트 셔츠+네이비·골드 의상, 비취 리본, 볼터치, 기존 헤어핀 투명 제거)으로 변환한다. `post_build.js`가 이 경량 스크립트를 `dist/bundled-apps/yongyeon/scripts/`에 함께 스테이징한다.
- **1-커맨드 CLI (`brain yongyeon`)**: `avatar-setup [--input <vrm>]`, `avatar-status`, `avatar-reset` 서브커맨드를 제공하며, Python 3 + Pillow 미설치 환경에서도 드래그 앤 드롭 업로드 및 내장 절차적 3D Aria(`aria-avatar.js`) 폴백으로 동작한다.
- **54본 동적 대기 모션 & 본 장착형 청룡 장식 (`vrm-avatar.js`)**:
  - `isVrm0` 기반 로컬 본 좌표계 자동 판별(`armSign` / `fwdZ` / `leftX`), `rotation.y` 팔꿈치 굽힘, 30본 손가락 그라데이션 굽힘, 콘트라포스토 체중 이동, 27초 주기 4단계 동적 대기 모션(`relaxed_sway` → `orb_cradle` → `hands_front` → `sanctuary_gaze`) 및 대화 제스처(`prefers-reduced-motion` 존중).
  - `head` 본: 클리어코트 플루팅 청옥 용 뿔(내부 발광 코어·골드 칼라), 앞왼쪽 비취 구름 머리핀, 왼쪽 뒤 은백 사이드 번 + 네이비 리본.
  - `hips` 본: `512×512` 절차적 비늘·배판 텍스처(`createDragonScaleTexture`)와 연속 반투명 물결 등지느러미 리본(`makeScallopedFinRibbon`)을 입힌 S자 청록 용 꼬리.
  - 여의주: `orb_cradle` 자세에서 오른손바닥 위로 부드럽게 이동하는 이중 링·별빛 여의주.

---

## 8. 4단계 MVP 구현 로드맵 및 검증 게이트

| 마일스톤 | 구현 범위 | 완료 기준(검증 게이트) |
| :--- | :--- | :--- |
| **MVP-1: Headless World Kernel + CLI Inspector** | `apps/yongyeon` 패키지 스캐폴딩, 6개 구역 시드, `yongyeon.db` 이벤트 소싱, 결정론적 `transition()`·`WorldClock`·`Atmosphere`, `WorldBranch` What-if 롤아웃 엔진, CLI(`inspect`, `tick`, `act`, `sim`, `replay`) | (1) 동일 시드/액션 결정론적 리플레이 100% 일치, (2) 불변식·`visitor` 구역 잠금 차단, (3) `WorldBranch` 롤아웃의 원본 DB 부작용 `0`, (4) 기존 `harness/brain` 테스트 무영향 |
| **MVP-2: Brain World-Bridge + Live Spirits + Web Graph** | `harness/brain` 옵트인 경량 SSE 확장(`doll.state`, `task.lifecycle`, `cron.fired`), `apps/yongyeon` 브리지 구독기, `plugins/yongyeon-bridge` 도구 3종, 웹 노드/타임라인 디버거(`127.0.0.1:3299`) | (1) SSE 이벤트 → 정령 스폰 → 완료 유물 생성 통합 검증, (2) `<world_observation>` `<= 200 tokens` 계약 검증, (3) 비밀·원문 대화 비노출 감사 테스트 |
| **MVP-3: 2.5D 아이소메트릭 용연 뷰어** | `iso-25d` 어댑터(PixiJS v8), 6개 구역 아이소메트릭 레이어, 기존 Aria 7표정 스티커·모션 통합, 낮/밤/날씨/수면 파동, 오브젝트·정령 클릭 인스펙터 | 브라우저 E2E 렌더 확인, 저부하 상시 구동 및 `prefers-reduced-motion` 준수 |
| **MVP-4: 연합 방문형 메타버스 (객청 피어)** | Ed25519 `SignedPassport`, `VisitorCapsule` 검증기, `courtyard` 샌드박스, 방명록·기념 카드 교환, 호스트 추방/차단, (선택) `studio-3d` 어댑터 | 보안 검증: 방문객의 `nest`/`archive`/`craft`/`observatory` 진입 차단, 호스트 데이터/도구 접근 불가, 턴·토큰 상한 강제 |

---

## 9. 구현 현황 (v0.4)

- **`apps/yongyeon`** (`@ryuislabs/yongyeon`):
  - 결정론적 6구역 커널(`src/kernel/seed.js`, `rules.js`, `world-kernel.js`): `pos3d` 좌표, `dollProfile`, `feedCards`(최대 40, `meta.sourceId` 기반 중복 갱신), `pendingApprovals`(최대 12), `despawn_visitor` / `record_card` / `emote` / `create_approval` / `resolve_approval` 액션 및 구버전 `yongyeon.db` 스냅샷 하위 호환 하이드레이션 포함.
  - `node:sqlite` 기반 WAL 이벤트 스토어(`src/store/sqlite-store.js`, 기본 `<BRAIN_DATA_DIR>/yongyeon/yongyeon.db`).
  - `WorldBranch` What-if 롤아웃 샌드박스(`src/world-model/rollout.js`) 및 예측 오차 기록(`rollout_traces`).
  - 브리핑·루틴 엔진(`src/embodiment/brief-and-routines.js`): KST 시간대 인사 브리핑(`buildSanctuaryBrief`, `dollSummary` 포함) 및 실행 가능한 5종 루틴(`morning_brief`, `sanctuary_care`, `craft_milestone`, `spirit_patrol`, `visitor_tea`).
  - 심층 Brain DOLL 브리지(`src/bridge/brain-bridge.js`, `src/embodiment/mapper.js`): `dolls.db` 실 스키마(`dolls`, `doll_state` 에너지 `0..1 -> 0..100%` 정규화, `doll_beliefs`, `doll_intentions.intention_json`, `doll_journal`)를 읽기 전용으로 안전하게 정규화(`normalizeDollSnapshot`, 비밀 제외)하고, 진행/차단 목표·최근 저널을 중복 없는 피드 카드로 투영하며 오프라인 성역 대화와 연동.
  - 로컬 HTTP/SSE 서버(`src/server/http-server.js`, 기본 `127.0.0.1:3299`): 기존 엔드포인트 + v0.2(`/api/world/brief`, `/api/world/routines`, `/api/world/routines/:id/run`, `/api/world/approvals/:id`) + v0.3(`GET /api/world/doll`, `POST /api/world/emote`, `POST /api/world/doll/heartbeat`).
  - **Claude Duet × VRChat 3탭 동행 웹 UI**(`src/renderers/web-play/{index.html,style.css,app.js}`): `동행 피드` / `3D 용연 · 작업` / `만들기 · 예측` 탭, `월백 청자` 라이트 기본 + `밤빛 수묵` 다크 테마 전환, 인라인 호박색 HITL 승인 게이트, **VRChat 스타일 3D 감정 표현(`#emote-bar`)·근접 상호작용(`[E]`)·인월드 빠른 채팅(`#stage-chat-form`)·인스턴스 로스터(`다가가기`)·Brain DOLL 소울 카드(4대 드라이브·예산·목표)** 및 신념/저널 아카이브, `prefers-reduced-motion` 존중.
  - **Three.js r187 1인칭 흑요석 절벽 & 수묵화 신사 스테이지**(`src/renderers/web-play/stage-3d.js`) + **VRChat 표준 `.vrm`/`.glb` 아바타 엔진**(`src/renderers/web-play/vrm-avatar.js`: `@pixiv/three-vrm@3.7.0` MToon·SpringBone 물리·LookAt·BlendShape 립싱크/눈 깜빡임/7표정, `GET/POST/DELETE /api/world/avatar` 드래그&드롭 업로드 및 `<dbDir>/avatars/` 영구 저장) + **내장 관절형 3D Aria 폴백**(`src/renderers/web-play/aria-avatar.js`) + **2D 수묵 캔버스 자동 폴백**(`src/renderers/web-play/canvas-stage.js`): 안개 낀 검은 흑요석 절벽 협곡(북동쪽 달빛 틈), 아래에서 은은하게 빛나는 거울 옥빛 연못(GLSL Fresnel 반사 + 심층 발광), 디딤돌 길·높이 추적(`getWalkGroundHeight`), 피어오르는 수묵 운무, 굽이진 노송, 고요히 떠오르는 금빛 한지 등롱, 동적 3D 네임플레이트·자동 보행 이동(`walkToZone`/`walkToAria`), `WASD`/드래그/터치 패드 기반 느린 접지 1인칭 산책(`walk` 기본 프리셋) + `overview | follow | pond | courtyard` 오빗 프리셋 전환.
  - 헤드리스 CLI(`src/cli.js`: `inspect | tick | act | sim | replay | serve`).
- **`plugins/yongyeon-bridge`** (`@ryuislabs/brain-plugin-yongyeon-bridge`):
  - `yongyeon_world` 도구 3종(`observeAsync`, `actAsync`, `simulateRolloutAsync`), 용연 미실행 시 우아한 `online: false` 응답.
  - **`ryuis-brain` 통합 배포(안 A)**: `harness/brain/scripts/post_build.js`가 `apps/yongyeon`을 `dist/bundled-apps/yongyeon/`으로, `yongyeon-bridge`를 `dist/bundled-plugins/yongyeon-bridge/`(공식 번들 10번째 플러그인)로 함께 스테이징하며 `brain yongyeon` 경량 런처(`scripts/run_yongyeon.js`)로 즉시 실행 가능(`/plugin install yongyeon-bridge` 지원, 추가 의존성 `0`).
- **v0.4 확장 (양방향 DOLL · 모션 클립 · GNM · World Model Phase 1–3)**:
  - **양방향 성역 상호작용 (`POST /v1/dolls/interact`)**: `brain-bridge.js`의 `reportSanctuaryInteraction()`과 `inferSanctuaryAction()`으로 채팅·이모트·휴식/돌봄/제작·롤아웃 커밋을 Brain `dolls.db`에 멱등(`sourceId`)·쿨다운(`10s`)·일일 상한(`energyAbs <= 0.12`, `attachmentAbs <= 8`, `curiosityAbs <= 0.1`)·비밀 마스킹 하에 안전하게 반영한다.
  - **VRM 1.0 모션 클립 플레이어 & 오프라인 `GNM Body` 리타게터**: 순수 ESM `motion-player.js`(`R_y(π)` 켤레 변환으로 VRM 0.x/1.0 동등성 `maxErr = 1.24e-16`), 기본 큐레이션 6종 `.vrma.json` + `motions/manifest.json`, `#motion-clip-select` 프리뷰 UI, `apps/yongyeon/scripts/retarget_gnm_motion.py`(Python 3.9+/3.12 `uv` 지원, `dist/bundled-apps/yongyeon/scripts/` 스테이징).
  - **옵트인 실시간 표정 미러링 (`plugins/gnm-perception`)**: npm 번들에서 제외된 비번들 선택형 플러그인과 `127.0.0.1:3399` 로컬 사이드카(기본 OFF, 원본 영상 미저장)를 `openxr-vrm-mapper.js`로 연결해 VRM 표정/고개 미러링을 지원한다.
  - **System 1 보정 롤아웃 & `DryRunWorldModel`**: 용연 `simulateRollout()`이 `rubricScores`(`goalFit`/`driveAlignment`/`safety`)·`confidence`·`gateDecision`(`execute`/`escalate`/`hitl`)과 옵트인 `decisionScorer`를 계산하며, Brain `harness/brain/src/models/decision/`에 벤더 중립 `DecisionModelAdapter`(`jev` → `small-llm` → `heuristic`), `CalibrationLedger`(Brier/ECE), `DryRunWorldModel`이 추가되었다([`WORLD_MODEL_DECISION_PLAN.md`](WORLD_MODEL_DECISION_PLAN.md)).
  - **v0.5 살아 있는 상호작용 고도화 & 아지트(Hideout) Phase 1 (Zero Core Impact — `apps/yongyeon/` 전용)**:
    - **구조화 행동 안무 (`src/embodiment/choreography.js`)**: 용연 대화 응답의 `<aria_act zone object verb emote motion expr />` 태그를 파싱·화이트리스트 검증·숨김 처리해 다단계 이동/상호작용/모션/표정 연쇄 실행(미포함 시 `inferSanctuaryAction` 폴백).
    - **자율 생활 루틴 & 실시간 Brain SSE (`src/embodiment/ambient-life.js`, `brain-bridge.js`, `http-server.js`)**: 비활성 시 에너지/맑기 기반 자율 휴식·돌봄·순찰, `/v1/events/stream` 라이브 구독(`agent:activity` / `doll:activity` 즉시 투영), `<world_observation>`에 최근 성역 기억(`recent:`) 압축 주입(`<= 200 tokens`).
    - **근접 인사 · 감정 조명 · 옵트인 신사 사운드 (`stage-3d.js`, `soundscape.js`, `app.js`)**: 3.4m 접근 시 45s 쿨다운 자동 인사, `expression` 기반 연못 발광/조명 틴트, 기본 OFF 절차적 Web Audio 환경음·범종·발소리(`#btn-sound-toggle`), 롤아웃 신뢰도/게이트 배지 표시.
    - **아지트 / 컴퍼니 Phase 1 (`src/embodiment/hideout-crew.js`, [`YONGYEON_VIRTUAL_OFFICE.md`](YONGYEON_VIRTUAL_OFFICE.md))**: `agent_bot` 엔티티(출처 명시 `brain-profile` / `world-local`), 멱등 `CollaborationEnvelope`(`collabLog`), 광장 모임(`huddle`), 동기화 이모트 서클, 3D 스타일라이즈드 봇 아바타 & 협업 빔(`triggerCollabBeam`), `[E]` 1:1 근접 봇 대화(`/api/world/hideout/*`).
- **다음 마일스톤**: 아지트 Phase 2–4(실제 Brain 세션/태스크 바인딩, 크로스 하네스 협업, Ed25519 `courtyard` 멀티플레이어), 구역 오브젝트 실제 Brain 패널 직결, Web Audio FFT 립싱크, Phase 4 잠재/시각 월드 모델.

## Local trust boundary and rollout consistency

The viewer is deliberately loopback-only. The HTTP boundary rejects unexpected Host/Origin and cross-site browser requests, and mutations require an explicit non-simple content type. The optional tool bridge uses an operator-configured loopback origin, never model-selected routing. `--no-bridge` disables both Brain API calls and its local DB mirror. These controls do not authenticate mutually untrusted local OS processes.

World simulation remains side-effect free in the agent plugin. Browser simulations may persist a distinct trace for each valid candidate. A commit checks the stored revision and exact actions, validates every step against an isolated state, persists transitions and trace outcome in a single SQLite transaction, then broadcasts the resulting state. A stale/reused trace or failed transaction has no partial state effect. The existing Brain scheduler, HITL, profiles and budgets remain the sole authorities for external execution.

The 3D runtime uses CDN imports and a local 2D fallback; offline 3D vendoring is future work. See [Virtual Office design](YONGYEON_VIRTUAL_OFFICE.md) for a proposed read-only projection of actual Brain work.
