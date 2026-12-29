# 용연(龍淵) Mod Platform — 설계 규격 v0.3

> 작성일: 2026-12-27 · 고도화: 2026-12-29 · 상태: 설계 규격 확정(RFC v0.3) · **P0–P3 + 창작자 SDK(`mod init`) + `avatar.preset`(`archetype` 슬롯 교체) + 3구역 확장 월드 구현 완료** (P4 실결제 대기)
> 기준 코드베이스: `apps/yongyeon` (3D 신사 + 2D 협업 오피스 + 8종 AI 치비/VRM 슬롯 + SQLite 메타버스 영속성)
> 목적: 용연을 AI 동행·버추얼 오피스에 게임성을 더하는 개인 성역으로 발전시키고, 웹을 넘어 향후 네이티브·게임엔진 등 타 플랫폼 이식까지 견디는 **렌더러·플랫폼 중립 선언형 모드 규격**으로 무료/유료/자유 라이선스 생태계를 연다.  
> 관련 문서: [**v2 도메인 분리 설계 (SSOT)**](YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [모드 제작 가이드](../apps/yongyeon/docs/MOD_CREATOR_GUIDE.md) · [기존 아키텍처](YONGYEON_ARCHITECTURE.md) · [버추얼 오피스](YONGYEON_VIRTUAL_OFFICE.md) · [전체 문서 허브](README.md)

---

## 1. 제품 방향, 범위 및 불변 원칙

Brain은 무료 오픈소스 하네스로 유지한다. 용연 역시 기본 성역(3D 신사 · 2D 오피스), Aria와의 대화·작업, 모드 로더와 제작 규격은 무료로 제공한다. 유료화 대상은 기본 기능의 인위적인 잠금이 아니라 새로운 공간, 캐릭터·외형, 모션, 시나리오·퀘스트, 독립 창작물 및 운영 편의 서비스다.

- **기본 플레이 루프**: 성역 방문 → 함께 할 활동 선택 → 짧은 도전/상호작용 → 결과·보상 → 성역 꾸미기/새 활동 발견.
- **권한·보상 분리**: 작업 성공은 실제 Brain 이벤트로 시각화하되, 게임 진행(수집물·칭호·퀘스트)과 실제 하네스 권한·실패·보상은 완전히 분리한다. 게임 플레이 없이 기존 업무 기능을 그대로 사용할 수 있어야 한다.
- **다크패턴 금지**: 연속 접속 강요, 감정적 압박, 확률형 구매(가챠)를 사용하지 않는다.
- **코어 비파괴(Zero Core Corruption)**: 모드를 끄거나 삭제하거나 용연 앱이 종료되어도 Brain CLI, 게이트웨이, DOLL(`dolls.db`) 및 기존 모드 없는 `yongyeon.db` 세이브는 100% 동일하게 동작한다.
- **플랫폼·렌더러 중립 이식성(Cross-Platform Portability)**: 모든 모드 스키마는 Three.js·HTML·CSS·DOM 전용 속성을 금지한다. 3D 좌표는 표준 오른손 Y-up 미터 좌표계, 모델은 표준 glTF 2.0(`.glb`)/VRM 1.0(`.vrm`), 모션은 `yongyeon.vrma.v1` JSON, 분위기/조명은 추상 토큰(`ambient.sky`, `ambient.particles`)만 사용해 향후 Electron·Tauri·Unity·Godot·모바일 네이티브로 클라이언트를 이식해도 기존 `.yymod` 팩이 100% 재사용되도록 보장한다.

| 모드 그룹 (`kind`) | 콘텐츠 예시 | v1 허용 범위 |
| :--- | :--- | :--- |
| `world` | 신사 별관, 별빛 도서관, 비경 탐험, 테마 오피스 | 선언형 구역(Zone), 장식/소품(Object), 조명/분위기 |
| `avatar` | VRM/GLB 캐릭터·의상·치비 팔레트·`yongyeon.vrma.v1` 모션 팩 | 로컬 정적 자산 및 프리셋 (기존 DOLL 정체성 불변) |
| `quest` | 짧은 에피소드, 선택지, 다회차 도전, 수집 퀘스트 | 유한 상태 머신(FSM) + 정적 대화 트리 |
| `social` | NPC 방문자, 협동 의식, 함께 공부/작업 루틴 | 로컬 NPC/동행부터; 외부 방문자는 별도 승인 경계 |
| `rules` | 미니게임·보상 규칙 | 허용된 선언형 규칙만; 임의 코드 실행은 후속 RFC |

**공식 버티컬 슬라이스 (2026-12-29 확장 완료)**:
- 무료 공간 확장 **`달빛 정원` (`ryuislabs.moon-garden` v0.2.0, CC0-1.0)**: 연못 북동쪽 3구역(초입·대나무 바람숲·달그림자 다실), 소품 8, NPC 3, 분기 대화 3, 연계 퀘스트 3(4종 트리거 전부 활용).
- 프리미엄 Mock 공간 확장 **`청옥 서원` (`ryuislabs.jade-academy` v1.1.0, `Commercial-All-Rights-Reserved`)**: 연못 북서쪽 3구역(본당·성좌 고서고·은하수 관측대), 소품 9, NPC 3, 분기 대화 3, 연계 퀘스트 3.
- 무료 아바타 팩 **`AI 컴패니언 모델 팩` (`ryuislabs.ai-companions` v1.0.0, CC0-1.0)**: 자체 제작 `Gemini 02` VRM 1.0 포함. 선택적 `avatars[].archetype` 필드로 Aria를 건드리지 않고 해당 AI 에이전트 슬롯만 교체한다.
- 렌더러 확장 필드: `zones[].radius`, `npcs[].pos3d`, `adjacent` 구역 간 자동 징검다리, `ambient.palette` 6종 테마, `object.kind` 10종 기본 실루엣, `"collect"` 수집 affordance.

---

## 2. 현재 코드베이스 통합 경계 및 모듈 설계

### 2.1 기존 모듈과의 결합 계약 (재사용 및 금지선)

| 기존 모듈 | 역할 | 모드 플랫폼 결합 규칙 |
| :--- | :--- | :--- |
| `apps/yongyeon/src/kernel/seed.js` | 코어 6구역(`nest`, `archive`, `craft`, `observatory`, `pond`, `courtyard`) 및 기본 객체 정의 | **불변 예약 ID (`CORE_RESERVED_IDS`)** 제공. v1 모드는 코어 ID를 절대 override 불가. |
| `apps/yongyeon/src/kernel/world-kernel.js` | 결정론적 상태 전이(`transition`), `getViewModel()`, SSE 델타 브로드캐스트 | 활성 `world_mod_pins`를 `ModResolver`로 합성해 읽기 전용 뷰(`mods`, 확장 `zones`/`objects`/`quests`)를 투영. `simulate()` 롤아웃은 실제 모드 권한/구매 데이터를 변이하지 않음. |
| `apps/yongyeon/src/store/sqlite-store.js` | `node:sqlite` (`DatabaseSync`) WAL 영속화, `expectedSeq` 원자적 트랜잭션 | 신규 4개 테이블(`mod_installs`, `world_mod_pins`, `mod_state`, `mod_events`)을 동일 마이그레이션 체계로 추가. |
| `apps/yongyeon/src/server/http-server.js` | 루프백 HTTP/SSE, Host/Origin 검증, `validateGlbV2Buffer` (GLB v2 + 외부 URI 차단) | `validateGlbV2Buffer`를 공용 유틸로 추출해 모드 에셋 검증과 공유. 모드 변경 API에는 **Owner Session CSRF 토큰** 적용. |
| `apps/yongyeon/src/renderers/web-play/` | `stage-3d.js`(3D 신사 + `⚙️` 그래픽/VRM 표시 정책), `canvas-stage.js`(2D 오피스) | 해시 기반 정적 에셋 URL(`/api/mods/assets/:sha256`)로 로드. 인게임 VRM 표시 정책(`all_vrm`/`aria_vrm_only`/`chibi_only`)을 모드 NPC/아바타에도 동일 적용. |
| `plugins/yongyeon-bridge` | 루프백·Aria 한정 하네스 브리지 | **자동 설치·권한 부여·결제 전면 금지**. 모드가 브리지를 통해 신규 하네스 권한을 얻지 못함. |
| `plugins/sdk` | GPL-3.0-or-later 하네스 플러그인 SDK | 용연 데이터 모드의 실행 엔진으로 재사용하지 않음. |

### 2.2 신규 `apps/yongyeon/src/mods/` 모듈 책임 분담 (Zone A / Zone B 분리)

```text
apps/yongyeon/
  src/mods/
    errors.js         # [Zone B] 구조화된 검증/충돌 에러 코드 (ERR_MOD_*)
    manifest.js       # [Zone B] manifest.json schemaVersion=1 & content JSON 정적 검증기
    capabilities.js   # [Zone B] v1 허용 권한 테이블, 금지 권한 차단, 위험 미리보기 리포트
    package-reader.js # [Zone B] 디렉터리/.yymod ZIP 안전 읽기, ZIP 슬립/폭탄/해시/GLB 검증
    resolver.js       # [Zone B] 네임스페이스·코어 ID 충돌·의존성 순환·퀘스트 FSM 검증 및 병합
    store.js          # [Zone B] Content-addressed blob 저장소 + SQLite 4개 테이블 CRUD
    registry.js       # [Zone A] inspect → stage → install → enable/disable → rollback 오케스트레이션
    commands.js       # [Zone A] 검증된 모드 액션(퀘스트 전이/대화/상호작용) → 커널 액션 변환
    assets.js         # [Zone B] 읽기 전용 해시 기반 에셋 스트리밍(MIME/CSP/시그니처 검증)
  tests/mods.test.mjs
  examples/mods/moon-garden/
```

```mermaid
flowchart LR
  Pack["로컬 폴더 / .yymod ZIP"] --> Reader["package-reader.js\n(ZIP 슬립·폭탄·해시·GLB)"]
  Reader --> Manifest["manifest.js + capabilities.js\n(스키마·권한·라이선스)"]
  Manifest --> Review["Owner 위험 미리보기 & 확정"]
  Review --> Registry["registry.js + store.js\n(Blob + mod_installs + pins)"]
  Registry --> Resolver["resolver.js\n(충돌·순환·FSM 검증)"]
  Resolver --> Kernel["world-kernel.js\n(expectedSeq 트랜잭션)"]
  Resolver --> Assets["assets.js\n(/api/mods/assets/:sha256)"]
  Kernel --> View["WorldViewModel / SSE\n(3D 신사 · 2D 오피스)"]
  Assets --> View
```

---

## 3. `.yymod` 패키지 및 4대 선언형 콘텐츠 스키마 (v1)

### 3.1 컨테이너 및 파일 화이트리스트

`.yymod`는 표준 ZIP 컨테이너(로컬 개발 시 디렉터리 직접 inspect/pack 지원)이며 UTF-8 `manifest.json`, 콘텐츠 JSON, 허용된 정적 에셋만 포함한다.

- **허용 확장자 화이트리스트**: `.json`, `.glb`, `.vrm`, `.png`, `.webp`, `.jpg`, `.jpeg`, `.ogg`, `.wav`, `.mp3`, `.txt`, `.md`
- **전면 금지**: `.js`, `.mjs`, `.cjs`, `.ts`, `.wasm`, `.html`, `.htm`, `.svg`(스크립트 내장 위험), `.sh`, `.ps1`, `.bat`, `.cmd`, `.exe`, `.dll`, `.so`, `.dylib`, 심볼릭 링크, 절대 경로, `..` 상위 경로, UNC/ADS 경로, 원격 URL/스크립트 훅, GLB/VRM 내부 외부 URI.
- **초기 자원 예산 (Fail-Closed)**:
  - 압축 패키지 최대 `60 MiB`, 해제 합계 최대 `150 MiB`, 파일 수 최대 `256`개, 압축비 `100:1` 초과(ZIP 폭탄) 거절.
  - 단일 `.glb`/`.vrm` 최대 `25 MiB`, 단일 이미지 최대 `8 MiB` (권장 최대 해상도 `2048x2048`), 단일 JSON 최대 `2 MiB`.

### 3.2 `manifest.json` 정밀 규격

```json
{
  "schemaVersion": 1,
  "id": "ryuislabs.moon-garden",
  "version": "0.1.0",
  "title": { "ko": "달빛 정원", "en": "Moonlight Garden" },
  "summary": { "ko": "연못 너머 고요한 달빛 정원과 등롱 3단계 퀘스트", "en": "A quiet moonlight garden and 3-step lantern quest" },
  "kind": ["world", "quest"],
  "engineApi": "1",
  "requires": [],
  "author": "RyuisLabs",
  "license": {
    "content": "CC-BY-4.0",
    "notice": "LICENSE.txt",
    "provenance": "PROVENANCE.json"
  },
  "rating": "general",
  "capabilities": ["world.zone.add", "quest.define", "dialogue.define", "asset.render"],
  "entries": {
    "world": "content/world.json",
    "quests": "content/quests.json",
    "dialogues": "content/dialogues.json"
  },
  "files": [
    { "path": "LICENSE.txt", "sha256": "<64-hex>", "bytes": 512 },
    { "path": "PROVENANCE.json", "sha256": "<64-hex>", "bytes": 420 },
    { "path": "content/world.json", "sha256": "<64-hex>", "bytes": 1024 }
  ]
}
```

- `id`: `/^[a-z0-9][a-z0-9-]{1,31}\.[a-z0-9][a-z0-9-]{1,47}$/` (소문자 reverse-DNS 고정).
- `version`: 엄격 SemVer `MAJOR.MINOR.PATCH` (`0.1.0`).
- `requires`: `[{ "id": "<modId>", "version": "<exact-semver>", "digest": "<optional-sha256>" }]` — v1은 정확한 버전 고정만 허용하며 누락·순환·해시 불일치는 즉시 거절.
- `files[]`: `manifest.json` 자신을 제외한 패키지 내 **모든 파일**을 빠짐없이 나열해야 함(누락/잉여 파일 거절). `notice`와 `provenance` 경로도 `files[]`에 포함되어야 함.
- `packDigest`: `manifest.json` 원문 바이트의 `sha256` + 정렬된 `files[]` 해시 목록으로 계산해 불변 식별자로 사용.

### 3.3 4대 선언형 콘텐츠 스키마

모든 선언 ID는 반드시 **`<modId>:<localId>`** 네임스페이스 형식을 강제한다.

#### (1) World Zone & Prop (`content/world.json`)
```json
{
  "zones": [
    {
      "id": "ryuislabs.moon-garden:garden",
      "name": { "ko": "달빛 정원", "en": "Moonlight Garden" },
      "trustTier": "commons",
      "adjacent": ["pond"],
      "layout": { "x": 500, "y": 95, "radius": 68, "color": "#1e3a5f", "accent": "#93c5fd" },
      "pos3d": { "x": 0, "y": 0.4, "z": -17 },
      "ambient": { "sky": "moonlit", "particles": "fireflies" }
    }
  ],
  "objects": [
    {
      "id": "ryuislabs.moon-garden:lantern",
      "zoneId": "ryuislabs.moon-garden:garden",
      "kind": "prop",
      "title": { "ko": "청옥 달빛 등롱", "en": "Jade Moon Lantern" },
      "affordances": ["inspect", "interact"],
      "pos3d": { "x": 1.6, "y": 0.0, "z": -16.2 },
      "meshRef": "assets/lantern.glb"
    }
  ],
  "npcs": [
    {
      "id": "ryuislabs.moon-garden:guide",
      "zoneId": "ryuislabs.moon-garden:garden",
      "name": { "ko": "등롱지기", "en": "Lantern Keeper" },
      "avatarArchetype": "gemini",
      "dialogueId": "ryuislabs.moon-garden:keeper-intro"
    }
  ]
}
```
- `adjacent`에는 코어 존 ID 또는 같은 모드가 선언한 존 ID만 허용.
- `affordances` 화이트리스트: `inspect`, `interact`, `rest`, `collect`, `talk`.
- 상한: 모드당 `zones <= 8`, `objects <= 64`, `npcs <= 16`.

#### (2) Quest FSM (`content/quests.json`)
```json
{
  "quests": [
    {
      "id": "ryuislabs.moon-garden:lantern-ritual",
      "title": { "ko": "꺼진 등롱에 불 밝히기", "en": "Light the Moon Lantern" },
      "start": "greet",
      "steps": [
        { "id": "greet", "prompt": { "ko": "등롱지기에게 인사하기", "en": "Greet the Lantern Keeper" }, "trigger": "interact", "target": "ryuislabs.moon-garden:guide", "next": "light" },
        { "id": "light", "prompt": { "ko": "청옥 등롱에 불 밝히기", "en": "Light the Jade Lantern" }, "trigger": "interact", "target": "ryuislabs.moon-garden:lantern", "next": "return" },
        { "id": "return", "prompt": { "ko": "등롱지기에게 보고하기", "en": "Report back to the Keeper" }, "trigger": "interact", "target": "ryuislabs.moon-garden:guide", "complete": true, "reward": { "itemId": "ryuislabs.moon-garden:jade-lantern", "jadePoints": 25 } }
      ]
    }
  ]
}
```
- 허용 `trigger`: `interact`, `visit_zone`, `collect_item`, `dialogue_choice`.
- 정적 검증(`resolver.js`): `steps <= 32`, `start` 존재, 모든 `next` 대상 유효, 최소 1개 `complete: true` 도달 가능, `target`이 유효한 존/객체/NPC ID인지 확인.

#### (3) Dialogue Tree (`content/dialogues.json`)
- 정적 노드 그래프 (`nodes <= 64`, 선택지 `choices <= 4`, 최대 턴 깊이 `<= 16`).
- 모든 텍스트는 `sanitizePublicText`로 정제하며, 선택지 결과는 `nextNode` 이동 또는 `emitEvent: "dialogue_choice"`(퀘스트 트리거)만 허용. LLM 도구 호출/셸/시스템 프롬프트 주입 금지.

#### (4) Avatar & Motion Pack (`content/avatars.json`)
- 에이전트/NPC용 커스텀 프리셋 선언 (`vrmRef` 또는 `chibiSpec`, `motionClips`는 기존 `yongyeon.vrma.v1` 스키마만 허용).
- 기존 DOLL(`Aria`)의 Anchor, 기억, Drive, 시스템 프롬프트는 절대 수정 불가.

---

## 4. 저장소, SQLite DDL 및 원자적 수명주기

### 4.1 Content-Addressed 디스크 레이아웃

```text
<BRAIN_DATA_DIR>/yongyeon/mods/
  blobs/sha256/<2-hex>/<64-hex>   # 불변 정적 에셋 & 콘텐츠 파일 (0o600)
  staging/<txId>/                 # inspect/install 임시 작업 공간 (완료/실패 시 즉시 삭제)
```

기존 `<BRAIN_DATA_DIR>/yongyeon/avatars/` 및 앱 소스 코드는 절대 덮어쓰지 않는다.

### 4.2 SQLite 스키마 추가 (`sqlite-store.js`)

```sql
CREATE TABLE IF NOT EXISTS mod_installs (
  mod_id TEXT NOT NULL,
  version TEXT NOT NULL,
  digest TEXT NOT NULL,
  trust_tier TEXT NOT NULL,         -- 'official' | 'signed' | 'local_unsigned'
  rating TEXT NOT NULL DEFAULT 'general',
  manifest_json TEXT NOT NULL,
  status TEXT NOT NULL,             -- 'installed' | 'removed'
  installed_at TEXT NOT NULL,
  PRIMARY KEY (mod_id, version, digest)
);

CREATE TABLE IF NOT EXISTS world_mod_pins (
  world_id TEXT NOT NULL DEFAULT 'default',
  mod_id TEXT NOT NULL,
  version TEXT NOT NULL,
  digest TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  pinned_seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (world_id, mod_id)
);

CREATE TABLE IF NOT EXISTS mod_state (
  world_id TEXT NOT NULL DEFAULT 'default',
  mod_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  PRIMARY KEY (world_id, mod_id)
);

CREATE TABLE IF NOT EXISTS mod_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  world_id TEXT NOT NULL DEFAULT 'default',
  mod_id TEXT NOT NULL,
  event_type TEXT NOT NULL,         -- 'install' | 'enable' | 'disable' | 'update' | 'rollback' | 'remove'
  from_version TEXT,
  to_version TEXT,
  digest TEXT NOT NULL,
  world_seq INTEGER NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL
);
```

### 4.3 원자적 수명주기 및 복구 규칙

1. **Inspect (무부작용)**: `staging/<txId>/`에서 압축 해제·검증 후 위험 미리보기(권한·추가 존/객체/퀘스트 수·예상 해시) 반환, 스테이징 즉시 삭제.
2. **Install (Owner 확정 필요)**: 검증 통과 후 파일들을 `blobs/sha256/`로 원자적 이동(rename)하고 `mod_installs`에 기록. 설치만으로 활성화되지 않음.
3. **Enable / Disable / Update**: `expectedSeq`를 포함한 SQLite 단일 트랜잭션으로 `world_mod_pins` 갱신 + `mod_events` 기록 + `world_events`에 핀 스냅샷 기록. 비활성화된 모드의 월드 객체는 렌더러에서 안전한 placeholder로 표시하고 `mod_state` 진행도는 보존.
4. **Rollback**: 직전 `mod_events`의 `(from_version, digest)` 및 백업된 `mod_state`로 단일 트랜잭션 복원.
5. **Garbage Collection**: `remove` 시 기본은 비활성화 + 어떤 `mod_installs`/`world_mod_pins`에서도 참조되지 않는 고아 blob만 정리. 세이브(`mod_state`) 완전 삭제는 별도 `purgeState: true`와 사용자 재확인 필요.

---

## 5. 권한, 격리 및 보안 경계 (Fail-Closed)

| 권한 (`capabilities`) | v1 정책 |
| :--- | :--- |
| `asset.render`, `world.zone.add`, `quest.define`, `dialogue.define`, `avatar.preset` | 허용 (정적 스키마 검증 + Owner 미리보기 필수) |
| 파일 R/W, 네트워크, 셸, 디바이스, MCP, 코어 프로파일/자격증명, HITL 제어, DOLL 기억/Anchor 수정 | **전면 금지** (`ERR_MOD_CAPABILITY_DENIED`) |

- **신뢰 등급**: `official`(배포 서명) / `signed`(외부 제작자 서명·출처 표시) / `local_unsigned`(경고 배너 + 명시적 Owner 승인 필수). 서명은 출처와 무결성만 보증하며 스키마·자원·권한 검증을 생략하지 않는다.
- **플랫폼 중립 Owner 인증 계약 (`owner.token` + Bearer/Header)**: HTML DOM 주입에 종속되지 않도록, 서버는 기동 시 `<BRAIN_DATA_DIR>/yongyeon/owner.token`(권한 `0o600`, 32바이트 CSPRNG 토큰 — Brain Web Cockpit의 `server.token`과 동일 패턴)을 관리한다. 모든 `POST/DELETE /api/mods/*` 변경 요청은 `Authorization: Bearer <token>` 또는 `X-Yongyeon-Owner-Token: <token>` 헤더를 필수로 검증한다. 웹 클라이언트는 루프백 부트스트랩에서 이를 받아 메모리 헤더로 전송하고, 향후 네이티브/모바일/게임엔진 클라이언트 및 외부 로컬 도구는 동일한 Bearer 계약(또는 IPC/로컬 토큰 읽기)으로 웹 의존성 없이 통신한다.
- **정적 에셋 서빙 격리**: `/api/mods/assets/:sha256`는 `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options: nosniff`, `Cache-Control: public, max-age=31536000, immutable` 헤더와 매직 바이트 기반 MIME 검증으로만 응답한다.
- **콘텐츠 등급**: 기본 `general`. 성인(`mature`) 등급은 별도 opt-in·성인 확인·신고/차단·법적 검토 완료 전까지 배포하지 않으며 MVP 성공 조건에서 제외한다.

---

## 6. 구조화된 에러 코드, HTTP API 및 CLI 계약

### 6.1 검증 에러 코드 (`src/mods/errors.js`)

| 코드 | 의미 |
| :--- | :--- |
| `ERR_MOD_SCHEMA` | `schemaVersion`, `id`, `version`, `engineApi` 또는 콘텐츠 JSON 스키마 위반 |
| `ERR_MOD_ZIP_SLIP` | 절대 경로, `..`, UNC, ADS, 심볼릭 링크, 대소문자 충돌 경로 감지 |
| `ERR_MOD_BUDGET_EXCEEDED` | 압축/해제 크기, 파일 개수, 압축비(ZIP 폭탄) 또는 개별 자산 상한 초과 |
| `ERR_MOD_FORBIDDEN_EXT` | 화이트리스트 외 확장자 또는 실행 가능 파일 포함 |
| `ERR_MOD_ASSET_INVALID` | GLB v2 시그니처 불일치, 외부 URI 포함, 손상된 이미지/파일 |
| `ERR_MOD_DIGEST_MISMATCH` | `files[]` SHA-256 해시 불일치 또는 누락/잉여 파일 존재 |
| `ERR_MOD_CAPABILITY_DENIED` | v1 허용 목록 외 권한 요청 |
| `ERR_MOD_CORE_OVERRIDE` | 코어 예약 ID(`nest`, `pond` 등) 또는 비-네임스페이스 ID 사용 |
| `ERR_MOD_DEP_INVALID` | 누락된 의존성, 버전 불일치 또는 순환 의존 감지 |
| `ERR_MOD_QUEST_FSM` | 도달 불가능한 퀘스트 단계, 잘못된 target 또는 종료 상태 부재 |
| `ERR_MOD_SEQ_CONFLICT` | `expectedSeq` 불일치 (동시 변경 충돌) |

### 6.2 HTTP API & CLI

- **HTTP (루프백 전용, 변경 API는 `X-Yongyeon-Owner-Token` 필수)**:
  - `GET /api/mods` — 설치된 모드 목록 + 활성 `world_mod_pins` + 해석 요약
  - `POST /api/mods/inspect` — 로컬 경로 또는 `.yymod` 바이너리 무부작용 검증 & 위험 미리보기
  - `POST /api/mods/install` — 스테이징 검증 + 원자적 설치 (`{ packPath, expectedDigest, allowUnsigned }`)
  - `POST /api/mods/:id/enable` · `disable` · `rollback` (`{ expectedSeq }`)
  - `DELETE /api/mods/:id` (`{ purgeState?: boolean }`)
  - `GET /api/mods/assets/:sha256` — 불변 해시 기반 에셋 스트리밍
  - SSE 이벤트: `mod_registry` (목록/핀 변경 시), 기존 `delta` (퀘스트/상호작용 상태 변경 시)
- **CLI (`brain yongyeon mod ...` / `apps/yongyeon/src/cli.js`)**:
  - `yongyeon mod validate <dir|pack.yymod>` — 제작자용 스키마·해시·FSM 정적 검증
  - `yongyeon mod pack <dir> [out.yymod]` — `files[]` SHA-256 자동 계산 + `.yymod` 패키징
  - `yongyeon mod inspect <dir|pack.yymod>` — 위험·권한·추가 콘텐츠 미리보기
  - `yongyeon mod list | install | enable | disable | rollback | remove` (`--dry-run` 지원)

---

## 7. 수익 모델 및 자유 라이선스 생태계

루트 [LICENSE](../LICENSE)의 GPLv3(§7 저작자 표시·출처/상표 조건 포함) 및 [plugin SDK](../plugins/sdk/package.json)의 GPL-3.0-or-later를 준수하면서, **외부 창작자가 무료·유료·자유 라이선스 중 원하는 방식으로 자유롭게 참여**할 수 있는 개방 구조를 채택한다.

| 분류 | 정책 |
| :--- | :--- |
| Brain/용연 코어·모드 로더·코어 결합 규칙 | 현 GPL 유지, 소스 제공 및 표시 준수 |
| 공식 무료 샘플(`moon-garden`) | CC0 프로시저럴 에셋 + 명확한 `PROVENANCE.json`으로 기준 레퍼런스 제공 |
| 서드파티/창작자 `.yymod` 데이터 팩 | **무료·유료·자유 라이선스 선택 보장** (`CC0`, `CC-BY-4.0`, `MIT`, `Commercial-All-Rights-Reserved` 등 `manifest.license.content`에 명시 + `LICENSE.txt`·`PROVENANCE.json` 첨부). 독립 데이터 팩은 GPL 코드에 강제 결합되지 않음 |
| 공식 유료 콘텐츠 & 향후 마켓/클라우드 | 선택적 독립 창작 팩·운영/전달·동기화 가치 판매. 무료 로컬 런타임 및 오프라인 사용 보장, GPL 권리 제한 DRM 금지 |

유료 전달 프로토콜(SKU↔digest 분리, 서명된 결제 webhook + 서버 ledger/idempotency, 만료형 download ticket, 환불 시 기존 합법 세이브 비파괴)은 P3 로컬 fixture 검증 이후 P4에서 착수한다. *(이 문서는 제품·아키텍처 설계 규격이며 법률 의견이 아니다.)*

---

## 8. 단계별 구현 로드맵 및 회귀 검증 기준

| 단계 | 핵심 산출물 | 종료 조건 (DoD) |
| :--- | :--- | :--- |
| **P0** | `errors.js`, `manifest.js`, `capabilities.js`, `package-reader.js`, `resolver.js`, 샘플 `moon-garden`, `mod validate/inspect/pack` CLI, `tests/mods.test.mjs` | 정상 샘플 통과 + 11종 `ERR_MOD_*` 악성/오류 거절 테스트 통과, 기존 앱 동작 100% 불변 |
| **P1** | `store.js`(Blob + SQLite 4테이블), `registry.js`, `assets.js`, HTTP API + Owner CSRF 토큰, 용연 UI `모드` 탭 | 설치 중단 원자성, `expectedSeq` 충돌/롤백, 기존 모드 없는 DB 무결성, 3D/2D 폴백 확인 |
| **P2** | `commands.js` + `world-kernel.js`/`stage-3d.js`/`canvas-stage.js` 연동 (`moon-garden` 3단계 퀘스트·NPC·등롱 실플레이) | 실제 5~10분 플레이로 구역 이동·대화·등롱 상호작용·보상 회수·비활성화 시 placeholder 및 진행도 보존 확인 |
| **P3** | 무료 샘플 + 공식 프리미엄 mock 카탈로그 (`jade-academy` fixture) | 잠금/해제·환불·오프라인·토큰 만료 fixture 검증 (외부 결제 없음) |
| **P4** | 저작권·라이선스·결제·개인정보 검토 통과한 첫 유료 팩 1종 | 실결제·전달·고객지원 검증 |
| **P5** | 창작자 SDK 분리, 외부 방문·코드 모드 별도 RFC | 수요 증거, moderation 및 격리 보안 검증 |

---

## 9. 확정된 아키텍처 결정 사항 (v0.3 Locked)

1. **ZIP 구현 방식 (확정)**: `apps/yongyeon` 무의존성 원칙을 유지해 내장 `node:zlib` 기반 순수 JS ZIP 리더/라이터(Store + Deflate만 허용, 중앙 디렉터리·로컬 헤더 이중 검증, ZIP 슬립/폭탄 차단)로 구현한다.
2. **라이선스 & 에셋 정책 (확정)**: 공식 무료 샘플(`moon-garden`)은 외부 저작권 0인 CC0 프로시저럴 에셋으로 제공한다. 그 외 창작자·서드파티 모드는 `manifest.license` + `LICENSE.txt` + `PROVENANCE.json` 표기 하에 **무료·유료·자유 라이선스를 제한 없이 선택**할 수 있게 열어 사용자 참여를 유도한다.
3. **플랫폼 중립 Owner 인증 & 이식성 (확정)**: 웹 전용 HTML 주입 대신 `<BRAIN_DATA_DIR>/yongyeon/owner.token` (`0o600`) 기반 **`Authorization: Bearer <token>` / `X-Yongyeon-Owner-Token`** 플랫폼 중립 계약을 채택하고, 모든 모드 스키마에서 웹·Three.js 종속 속성을 배제해 향후 데스크톱/모바일/게임엔진 클라이언트로 그대로 이식할 수 있게 설계한다.
