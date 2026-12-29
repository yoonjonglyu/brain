# 용연 아지트 (Yongyeon Agent Company / Hideout & VRChat Gameplay)

> **Status**: **Phase 1–5 Implemented** (Hideout Crew · Office Projection & Zone Drawers · Persistent Peer Gateway & 9-Tool MCP · Ed25519 Passports · Quest Board · Jade Orb Hunt · **Phase 5 P0–P2 Company Ops: 3-Tier Permissions · Task Queue · Pre-Audit · Model-Switch · Skills/Routines · Browser MCP Vault Separation · Handovers · `/mobile` PWA**)
> **Scope**: `apps/yongyeon` (독립 월드/아지트 레이어 — `harness/brain/src/` 변경 **0건**, 기존 단일 하네스 실행·권한·승인 경계 불변)  
> **Related Docs**: [**v2 도메인 분리 설계 (SSOT)**](./YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [`YONGYEON_ARCHITECTURE.md`](./YONGYEON_ARCHITECTURE.md) · [`YONGYEON_MOD_PLATFORM_RFC.md`](./YONGYEON_MOD_PLATFORM_RFC.md) · [`WORLD_MODEL_DECISION_PLAN.md`](./WORLD_MODEL_DECISION_PLAN.md) · [`GNM_INTEGRATION_REVIEW.md`](./GNM_INTEGRATION_REVIEW.md) · [전체 문서 허브](./README.md)

---

## 1. 비전: 에이전트 컴퍼니/아지트 × VRChat 동행 공간

용연을 단순한 모니터링 대시보드가 아니라 **여러 전문 에이전트 봇들이 각자의 작업 구역을 오가며 협업하고, 사용자가 직접 걸어 다니며(`WASD`/터치/1인칭) 말을 걸고 광장 모임·이모트·게임플레이를 즐기는 VRChat 감성의 아지트(Hideout)**로 진화시킨다.

### 불변 설계 원칙 (Authority & Honesty Invariants)
1. **단일 실행 권한 (`harness/brain`)**: Brain이 실제 작업 스케줄링·권한·HITL 승인·예산을 소유한다. 용연은 두 번째 실행 엔진이나 우회 스케줄러를 만들지 않는다.
2. **투명한 출처 표기 (`provenance` / `worldLocal`)**: 모든 `agent_bot`과 `CollaborationEnvelope`는 출처(`'brain-session' | 'brain-profile' | 'world-local'`)와 `worldLocal: boolean`을 명시한다. 월드 내부 연출·롤플레이가 실제 Brain 도구 실행으로 오인되지 않게 표시한다.
3. **유휴 LLM 비용 0 (`0 tokens when idle`)**: 아지트 순찰, 봇 간 협업 연출, 모임, 동기화 이모트는 결정론적 커널 액션으로 동작하며 유휴 상태에서 모델 API를 호출하지 않는다.
4. **오프라인·Stale 정직 표기**: Brain API나 외부 봇이 꺼져 있으면 `unknown`/`world-local`로 표시하고, 가짜로 "작업 중"인 것처럼 꾸미지 않는다.

---

## 2. 6구역 아지트 공간 매핑

| 구역 ID | 신사 명칭 | 아지트 / 컴퍼니 역할 | 주 상주 존재 | 신뢰 경계 |
| :--- | :--- | :--- | :--- | :--- |
| `pond` | 용연 연못 | **중앙 광장 / 라운지** (스탠드업 모임 · 소셜 이모트 · 상태 거울) | `Aria`, 전체 모임 | Commons |
| `craft` | 장인의 공방 | **개발·제작 스튜디오** (구현 · 빌드 · 유물 산출물) | `장인 카이` (`builder`) | Private |
| `archive` | 기억의 서고 | **리서치·문서 서고** (기억 · 신념 · 자료 조사) | `서기관 미라` (`researcher`) | Private |
| `observatory` | 별빛 관측대 | **전략·관제 데스크** (설계 · 크론 · 롤아웃 검증) | `설계자 노아` (`architect`) | Private |
| `nest` | 청룡의 둥지 | **휴게 라운지** (에너지 회복 · `Anchor` · 스냅샷) | `Aria` (휴식 시) | Private |
| `courtyard` | 연못가 객청 | **외부 게스트 객청** (초대된 외부 봇/DOLL 격리 교류 · 방명록) | 인증 방문객 | Public |

---

## 3. 데이터 계약 (Phase 1 구현 완료)

### 3.1 `agent_bot` 엔티티
```ts
{
  id: string;                // 예: 'bot_architect', 'bot_builder', 'bot_researcher'
  kind: 'agent_bot';
  name: string;              // 예: '설계자 노아'
  zoneId: string;            // 유효 구역 (최대 8기)
  provenance: 'brain-session' | 'brain-profile' | 'world-local';
  state: {
    role: string;            // 'architect' | 'builder' | 'researcher' | ...
    accentColor: string;     // 3D 봇 배지·헤일로·네임플레이트 색상
    bio: string;
    status: 'idle' | 'working' | 'collaborating' | 'waiting';
    expression: string;
    mood: string;
    currentTask: string | null;
    lastEmote: string | null;
    lastEmoteAt: string | null;
    lastSpeech: string | null;
  };
}
```

### 3.2 `CollaborationEnvelope` (`state.collabLog`, 최대 40건 멱등 보관)
```ts
{
  id: string;                // envelopeId (중복 수신 시 멱등 무시)
  kind:
    | 'message'
    | 'help_requested'
    | 'task_proposed'
    | 'task_assigned'
    | 'artifact_shared'
    | 'result_reported'
    | 'acknowledge';
  fromId: string;            // 'user' | 'aria' | agent_bot id
  toId: string;              // 'user' | 'aria' | agent_bot id | 'all'
  zoneId: string;
  summary: string;           // 비밀 마스킹, <= 200 chars
  taskRef: string | null;
  correlationId: string | null;
  worldLocal: boolean;       // true면 아지트 로컬 연출/대화, false면 실제 Brain 세션 근거
  at: string;                // ISO timestamp
}
```

---

## 4. VRChat 게임플레이 루프 (Phase 1 구현 완료)

- **1인칭 자유 이동 & 로스터**: `WASD`/터치 패드로 아지트 전역을 걸어 다니고, 우측 로스터에서 각 봇의 **`다가가기`**(1인칭 글라이드) 또는 **`말 걸기`** 실행.
- **타겟 근접 상호작용 (`[E]`)**: `Aria`뿐 아니라 어떤 `agent_bot`에게든 `3.5m` 안으로 다가가면 `[E] <봇 이름>에게 말 걸기 · 협업` 프롬프트가 뜨고 1:1 대화(`POST /api/world/hideout/chat`)가 실행된다.
- **광장 스탠드업 모임 (`huddle`)**: 버튼 한 번으로 `Aria`와 모든 `agent_bot`이 중앙 광장(`pond`)에 모여 인사·안건 공유(`task_proposed`) 협업 로그를 생성한다.
- **동기화 이모트 서클**: `Aria` 또는 사용자가 이모트를 쓰면 같은 구역의 모든 `agent_bot`이 함께 반응해 점프·이모트 호응을 펼친다.
- **3D 협업 빔 (`triggerCollabBeam`)**: 봇↔봇·봇↔Aria 협업/대화 이벤트가 발생하면 두 아바타 사이에 빛나는 곡선 아크 빔이 3.2초간 그려진다(`prefers-reduced-motion` 존중).
- **협업 API**:
  - `GET /api/world/hideout` — 봇 목록·협업 로그·출처 요약
  - `POST /api/world/hideout/seed` — 팀 소환 (Brain `models.json` 스테이지 모델이 감지되면 `brain-profile`, 없으면 `world-local`)
  - `POST /api/world/hideout/huddle` — 광장 모임 소집
  - `POST /api/world/hideout/collab` — 명시적/자동 봇 간 협업 이벤트 + 3D 빔 브로드캐스트
  - `POST /api/world/hideout/chat` — 특정 봇과 1:1 대화

---

## 5. 4단계 로드맵

| 단계 | 범위 | 핵심 검증 기준 |
| :--- | :--- | :--- |
| **Phase 1: 아지트 MVP (구현 완료)** | `agent_bot` 엔티티, `CollaborationEnvelope` 멱등 로그, 기본 크루 3인(출처 명시), 광장 모임·동기화 이모트·3D 아바타 & 협업 빔·`[E]` 타겟 대화, 0-토큰 유휴 협업 | 결정론 리플레이, 중복 `envelopeId` 차단, 비밀 마스킹, `worldLocal` 표기, `harness/brain/src/` 변경 0건 |
| **Phase 2: 실제 Brain 세션/태스크 바인딩 (구현 완료)** | `office-projection.js` 순수 프로젝션, `GET /api/world/office`, `POST /api/world/dry-run`, 6구역 `#zone-drawer` 인스펙터(`pond` System 1 지표, `nest` 휴식/차, `archive` 신념·저널 검색, `craft` 작업·유물, `observatory` 크론·Dry-Run, `courtyard` 피어 등록·해제·MCP JSON 복사) | 실제 작업 상태(`queued`/`running`/`needs_input`/`succeeded`/`failed`/`unknown`), `stale > 45s`, 오프라인 허위 작업 0건 |
| **Phase 3: 로컬 피어 게이트웨이 & MCP 어댑터 (구현 완료)** | `peer-gateway.js`(SHA-256 토큰 해시·`timingSafeEqual`·`courtyard`/`hideout` 스코프·`maxHops=3`·속도 제한), 양방향 `inbox`/`thread`/`feedback`/`reply`/`heartbeat`/`events` SSE API, `peer-runner.js`(옵트인 호출형 Runner + Kill Switch), `collab-rooms.js`(공유 회의실·`@mention`·`maxTurns`·일시정지), 무의존성 stdio MCP 서버(`src/mcp/mcp-server.js`, **14도구**) | 토큰 비노출, 타 봇 사칭 차단(403), 객청 경계 차단(403), 홉·레이트 제한(429), SSE 즉시 푸시·재접속 재생·Kill Switch·회의실 E2E |
| **Phase 4: 멀티플레이어 & 미니게임 확장 (핵심 구현 완료)** | Ed25519 초대장(`src/peers/passport.js`) 기반 `courtyard` 손님 입장·폐기, SQLite 영구 피어 레지스트리(`registered_peers`)·**메시지(`peer_messages`)·작업 로그(`quest_logs`)·회의실(`collab_rooms`/`collab_room_messages`)**, 5단계 생명주기(`registered`/`connected`/`idle`/`working`/`disconnected`)·`connectionMode`(`persistent`/`on_demand`/`builtin`), 공용 퀘스트 보드(HTTP + MCP 14도구, `accept`/`progress`/`report`/`fail`/`retry`), 공간 집결(`POST /api/world/hideout/gather`), VRChat `여의주 빛 모으기` 미니게임(5/5 유물 보상) & 날씨/조명 제어 | 위변조·만료·폐기 초대장 차단(403), 재시작 후 피어 토큰·오프라인 수신함·회의실 유지, 중복 방지(`clientMessageId`), `correlationId` 답변 연결, `maxTurns` 자동 종료 |

### 5.1 외부 봇 (Hermes · Dot · Muse · Claude Code · Codex) MCP 연동 예시

```json
{
  "mcpServers": {
    "yongyeon-hermes": {
      "command": "node",
      "args": [
        "apps/yongyeon/src/cli.js",
        "mcp",
        "--url", "http://127.0.0.1:3299",
        "--bot-id", "hermes",
        "--name", "Hermes",
        "--role", "assistant",
        "--scope", "hideout"
      ]
    }
  }
}
```

- 외부 봇이 제공하는 MCP 도구 **14종**: `yongyeon_join`, `yongyeon_heartbeat`, `yongyeon_observe`, `yongyeon_inbox`, `yongyeon_thread`, `yongyeon_move`, `yongyeon_emote`, `yongyeon_feedback`, `yongyeon_reply`, `yongyeon_list_quests`, `yongyeon_update_quest`, `yongyeon_pin_note`, `yongyeon_gather`, `yongyeon_room_say`.
- 호출형(`on_demand`) 클라이언트는 등록 직후 `registered` (`canReceiveRealtime: false`) 상태로 표시하며 상주 중인 것처럼 연출하지 않는다.
- 일반 대화 탭(`#composer-chat-target`)과 3D 성역 바(`#stage-chat-target`)에서 **일반(Aria) / 전체(`@all`, `POST /api/world/hideout/broadcast`) / 특정 캐릭터**를 선택해 대화할 수 있으며, **Live 뷰는 Aria 고정**을 유지한다.
- 외부 피어 봇에게 보낸 메시지는 가짜 응답을 지어내지 않고 SQLite `peer_messages`에 영속 저장(`clientMessageId` 중복 방지, `sent`/`delivered`/`read`/`awaiting_reply`/`replied`/`failed` 상태 관리, `correlationId` 답변 연결)하며, SSE `character_react` · `peer_state` · `collab` 이벤트가 `stage-3d.js`의 `reactBot()`(캐릭터 전용 3D 말풍선·시선 회전·실상태 기반 표정/링 모션)으로 직결된다.
- 통합 조회 `GET /api/world/agents/unified`는 내장·외부 MCP·호출형 에이전트를 토큰 노출 없이 동일한 스키마로 반환하며, 작업 이력은 `quest_logs`(`GET /api/world/quests/:questId/logs`)에 기록된다.
- 공유 산출물 BlackBoard(`GET/POST /api/world/artifacts`, SHA-256·버전 체인)와 의존성 기반 작업 DAG(`GET/POST /api/world/dag/tasks`, `/{start,complete,approve,fail,retry}`)는 `dependsOn` 순환 차단(DFS), `lockResource` 배타 락(`409`), 리뷰어/HITL 승인 게이트, 완료 시 후속 작업 자동 해제 및 SSE `yongyeon.task_ready` 깨우기를 제공한다.

---

## 6. Phase 5: 컴퍼니 운영 고도화 (Aside · OpenBot 패턴 통합)

별도 브라우저나 네이티브 앱을 용연 안에 중복 구현하지 않고, **Aside**(웹 컨텍스트·권한·Skill/Routine·Vault 분리)와 **OpenBot**(작업 큐·컨텍스트 유지·모바일 승인 / 감사 선기록·핸드오버)의 핵심 패턴을 용연 컴퍼니 구조에 결합한다.

| 단계 | 흡수 패턴 | 용연 반영 계층 | 핵심 범위 |
| :--- | :--- | :--- | :--- |
| **P0 (코어·DB · 구현 완료)** | OpenBot 작업 큐 · 감사 선기록 · Aside 권한 3단계 | `src/company/company-service.js`, `src/store/sqlite-store.js`, `src/server/http-server.js`, `canvas-stage.js` | 봇별 작업 큐(`queued`/`needs_approval`/`running`/`paused`/`succeeded`/`failed`/`cancelled`), 외부 도구 호출 전 감사 행(`pending`→`completed`/`failed`/`denied`) 선기록, 오피스 봇 카드 **권한 3단계**(`Read only` / `Guard` / `Full access`), `FallbackRouter` **모델 전환 노트** 타임라인 및 `/api/world/company/*` API·2D 컴퍼니 운영 패널 |
| **P1 (하네스 연동 · 구현 완료)** | Aside Skill · Routine | `src/company/company-service.js`, `src/bridge/brain-bridge.js`, 공간 화이트보드 | 완료된 작업 절차를 `Skill`(목표·도구 제한·출력 형식)로 저장·추출·재실행(`/api/world/company/skills*`)하고, `harness/brain` 스케줄/cron을 읽기 전용 **Routine 카드**(`/api/world/company/routines`, `office.routineCards`)로 공간 화이트보드에 노출 |
| **P2 (외부 확장·모바일 · 구현 완료)** | Aside 브라우저 MCP · OpenBot 모바일 승인 · 핸드오버 | `src/company/company-service.js`, `src/server/http-server.js`, `canvas-stage.js`, `mobile.html` | 외부 브라우저 MCP 레지스트리(`/api/world/company/browser-bridges`, 루프백/`stdio:` 전용 · `external_vault_only` Vault 분리), 로그인/2FA/캡차 **핸드오버 배지**(`control_requested`/`control_released`, 2D 봇 카드 배지 + 사람 전용 해제), 승인·핸드오버·음성 응답 전용 **경량 모바일 뷰(PWA)**(`/mobile`, `/mobile-manifest.json`) |

### Phase 5 HTTP API & 모바일 PWA 요약

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/world/company` | 봇 권한·큐·선기록 감사·모델 전환·Skill·핸드오버·브라우저 MCP 통합 스냅샷 |
| `PUT` | `/api/world/company/bots/:botId/permission` | Aside 3단계 권한 설정 (`read_only` / `guard` / `full_access`) |
| `POST` | `/api/world/company/queue` · `/queue/:taskId/transition` · `/bots/:botId/dequeue` | OpenBot 봇별 작업 큐 등록·승인·디큐·일시정지(컨텍스트 보존)·재개·완료·취소 |
| `GET` / `POST` | `/api/world/company/audit` · `/model-switch` | 실행 전 선기록 감사 로그 조회 및 `FallbackRouter` 모델 전환 노트 기록 |
| `GET/POST/DELETE` | `/api/world/company/skills` · `/skills/:id/run` | Aside Skill 저장·완료 작업 추출(`fromTaskId`)·재실행·삭제 |
| `GET` | `/api/world/company/routines` | `harness/brain` 크론/스케줄 읽기 전용 Routine 카드 투영 |
| `GET/POST` | `/api/world/company/handovers` · `/handovers/:id/release` | 로그인/2FA/캡차 핸드오버 요청(`control_requested`) 및 사람 전용 제어 반환(`control_released`) |
| `GET/POST/DELETE` | `/api/world/company/browser-bridges` | 루프백/`stdio:` 외부 브라우저 MCP 레지스트리 (`external_vault_only`) |
| `GET` | `/mobile` · `/mobile-manifest.json` | 승인·핸드오버·음성 응답 전용 경량 모바일 PWA |

---

## 7. 기존 권위 경계 요약 (보존)

- Brain continues to own assignment, execution, permissions, approval, scheduling and persistence.
- Each participant keeps its own memory, credentials, profile, tool permissions and budgets. Share only typed, sanitized, bounded context or artifacts — never raw memory databases, secret keys, or system prompts.
- Human approval remains local to the action-owning harness; a peer's approval never grants wider access.
- Affect/animation is a presentation choice, never proof of subjective consciousness or completed tool execution.
