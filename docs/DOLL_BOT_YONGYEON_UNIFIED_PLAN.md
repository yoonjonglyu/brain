# Doll · Bot · 용연 통합 및 모바일 커맨더 설계서

> **Status**: **Implemented (Phase 1–4 Complete)** — 브리지·모바일 커맨더·오피스 투영·보안/계약 고정 완료 (실제 React 전환은 [REACT_ASHARYU_MIGRATION_PLAN.md](./REACT_ASHARYU_MIGRATION_PLAN.md) 참조)  
> **Scope**: `harness/brain/src/modules/dolls/*` · `apps/api/src/routes/doll-routes.ts` · `apps/gateway/*` · `apps/yongyeon/*`  
> **Related Docs**: [Dolls Architecture](../harness/brain/docs/DOLLS_ARCHITECTURE.md) · [Doll Embodiment](../harness/brain/docs/DOLL_EMBODIMENT.md) · [용연 v2 도메인 분리 설계](./YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [용연 버추얼 오피스/컴퍼니](./YONGYEON_VIRTUAL_OFFICE.md) · [i18n 아키텍처](./I18N_ARCHITECTURE.md) · [전체 문서 허브](./README.md)

---

## 1. 개요 및 불변 원칙 (Authority & Local-First Invariants)

Brain의 **Doll 자아 코어**, **Bot 운영 계층**, **용연(Yongyeon) 3D/2D 월드·오피스**는 각각 독립적으로 성숙해 왔으나, 세 축 사이의 데이터·음성·모바일 지시 연결이 아직 얇습니다. 특히 현재 용연 모바일 화면(`/mobile`)은 **승인/핸드오버 리모컨** 수준에 머물러 있어, **Openbot처럼 모바일에서 실시간 브리핑을 받아보며 각 봇에게 바로 작업을 지시·중단하는 경험**을 제공하지 못합니다.

본 설계서는 **기존 단일 하네스 경계를 깨지 않고** 세 축을 하나로 잇고, **데스크톱 3D/2D 오피스와 모바일 커맨더가 동일한 계약(JSON/SSE) 위에서 동작**하도록 정리합니다.

### 불변 설계 원칙
1. **단일 실행 권한 (`harness/brain`)**: 작업 실행·권한·HITL 승인·토큰 예산은 오직 Brain이 소유합니다. 용연은 별도의 우회 실행 엔진이나 스케줄러를 만들지 않습니다.
2. **정직한 출처 표기 (`provenance` / `worldLocal`)**: 용연에 표시되는 모든 엔티티·브리핑 카드는 출처(`'brain-bot-role' | 'brain-session' | 'brain-profile' | 'world-local'`)와 실시간 연결 상태를 명시합니다. 오프라인일 때 가짜로 "작업 중"인 것처럼 꾸미지 않습니다.
3. **유휴 LLM 0 토큰 (`0 tokens when idle`)**: 브리지 동기화, SSE 브리핑 투영, 3D/2D 아바타 이동·연출, 큐 상태 전환은 결정론적 처리로 수행하며 유휴 상태에서 모델 API를 호출하지 않습니다.
4. **React + 디자인 시스템 이관 대비 계약 고정**: 추후 웹 UI가 React 및 `asharyu-design-react`로 전환될 수 있으므로, 도메인 상태·브리핑·지시·음성·컴패니언의 **JSON/SSE API 계약**을 프레젠테이션 레이어와 완전히 분리합니다.

---

## 2. 현재 단절 진단 (As-Is Audit)

### 2.1 Backend ↔ Yongyeon 브리지 단절

| 영역 | 이미 구현된 자산 (Brain / API) | 현재 용연(`apps/yongyeon`) 연결 상태 | 단절 영향 |
| :--- | :--- | :--- | :--- |
| **BotRole / 바인딩 / 예산 / 헬스** | [doll-routes.ts](../apps/api/src/routes/doll-routes.ts) — `GET/POST /v1/dolls/roles`, `GET/POST /v1/dolls/bindings`, `GET /v1/dolls/connections/health`, `GET /v1/dolls/budgets` ([modules/dolls/](../harness/brain/src/modules/dolls/)) | [brain-bridge.js](../apps/yongyeon/src/bridge/brain-bridge.js)가 `/v1/dashboard/overview`와 `/v1/dolls/status` **2개만** 조회 | 실제 등록된 팀/공개 봇, 예산 소진율, 연결 헬스가 용연 2D/3D 오피스에 보이지 않음 |
| **Proactive / Outbox / Audit** | `GET /v1/dolls/proactive/outbox`, `POST /v1/dolls/proactive/outbox/reconcile`, `GET /v1/dolls/proactive/audit` | 미구독 | 아리아·봇의 능동 브리핑/알림 내역이 용연 피드 및 모바일에 투영되지 않음 |
| **Companion 모드** | `GET/PUT /v1/dolls/companion`, `GET /v1/dolls/companion/memory-drawer`, `GET /v1/dolls/companion/live-instruction` | `mobile.html`이 용연 포트(`:3299`)에서 `/v1/dolls/companion` 직접 호출 | 프록시 미연결 시 404 → Companion 바가 조용히 숨겨짐 |
| **통합 음성(TTS)** | [system-routes.ts](../apps/api/src/routes/system-routes.ts) — `GET /v1/voice/status`, `POST /v1/voice/tts` | [live-voice.js](../apps/yongyeon/src/server/routes/live-voice.js)가 자체 [tts-engine.js](../apps/yongyeon/src/voice/tts-engine.js)만 호출; `mobile.html`은 `browser:local` 하드코딩 | Brain과 용연/모바일의 음성 프로바이더·실패 폴백 정책이 이중화·단절 |
| **운영 보안 / 스타일 자산** | — | `yongyeon.db`의 평문 `passport_privkey_pem`, [hud.css](../apps/yongyeon/src/renderers/web-play/styles/hud.css)(1,115줄), 잔여 하드코딩 i18n 문자열 | 운영 리스크 및 모바일/컴포넌트 유지보수 비용 증가 |

### 2.2 용연 모바일 컴퍼니(`/mobile`)의 5가지 한계

현재 [mobile.html](../apps/yongyeon/src/renderers/web-play/mobile.html)(417줄)은 아래 구조 때문에 **Openbot형 실시간 브리핑·지시 앱**으로 쓰기 어렵습니다.

1. **실시간 브리핑 스트림 부재**: 화면이 `브라우저 핸드오버` + `승인 대기 큐 & 게이트` 리모컨 중심입니다. 어떤 봇이 지금 무엇을 시작했고, 어느 단계를 진행 중이며, 무엇을 완료/실패했는지(작업·하트비트·프로액티브 타임라인)를 보는 피드가 없습니다.
2. **봇 지정 작업 지시(Dispatch) 부재**: 하단 입력창(`#voice-form`)은 무조건 `/api/world/chat`만 호출하고 결과를 `#voice-reply` **1줄 텍스트로 덮어씁니다**. 대상 봇 선택, `task`/`chat` 모드 구분, 멀티턴 대화/작업 스레드, 진행 스텝 추적, 실행 중단/재시도가 불가능합니다.
3. **깨진 Companion 연동**: `/mobile`이 용연 오리진(`:3299`)에 대해 `/v1/dolls/companion`을 직접 `fetch`하므로, Brain API(`:3199`)가 분리된 기본 구성에서는 404가 나며 Companion 바가 `display: none`으로 사라집니다.
4. **음성(TTS) 단절**: 제출 후 `mobileSpeech.speak(r.reply, { voice: 'browser:local', lang: getLang() })`가 고정되어 있어 Brain에 설정된 Neural/Gemini TTS나 음성 상태 진단을 전혀 활용하지 못합니다.
5. **로컬 바인딩 한계**: 용연 서버는 기본적으로 `127.0.0.1:3299` 로컬 루프백 전용입니다. 외출 중 모바일에서 실시간 브리핑을 받고 지시하려면 **24/7 메신저 게이트웨이(`apps/gateway`) 연동** 또는 **인증된 프라이빗 터널(LAN/Tailscale 등)** 경로가 반드시 함께 설계되어야 합니다.

---

## 3. 목표 아키텍처 — 4대 통합 축 (To-Be)

```mermaid
flowchart LR
  subgraph Brain["harness/brain + apps/api (:3199)"]
    Dolls["Dolls Core (dolls.db)"]
    Roles["BotRole / Bindings / Budget"]
    Proactive["Heartbeat & Proactive Outbox"]
    Voice["Unified Voice (/v1/voice/*)"]
    Sessions["Agent Sessions & HITL"]
  end

  subgraph Gateway["apps/gateway (24/7 Messenger)"]
    TG["Telegram / Discord Push + Inline Actions"]
  end

  subgraph Yongyeon["apps/yongyeon (:3299)"]
    Bridge["Extended BrainBridge + SSE Sync"]
    MobileAPI["/api/mobile/* Unified Contract"]
    Office["Office Projection (3D/2D + Doll Choreography)"]
    MobilePWA["/mobile PWA (3-Tab Commander)"]
  end

  Dolls --> Bridge
  Roles --> Bridge
  Proactive --> Bridge
  Voice --> Bridge
  Sessions --> TG
  Proactive --> TG
  Bridge --> Office
  Bridge --> MobileAPI
  MobileAPI --> MobilePWA
  TG <-->|"External Mobile (Push / Dispatch)"| User(("User Mobile"))
  MobilePWA <-->|"LAN / Authenticated Tunnel"| User
```

### 축 1: BotRole ↔ 용연 브리지 통합
- [brain-bridge.js](../apps/yongyeon/src/bridge/brain-bridge.js) 확장:
  - 기존 `/v1/dashboard/overview`, `/v1/dolls/status`에 더해 아래 스냅샷을 병렬 동기화(실패 시 엔드포인트별 부분 폴백, 오프라인 시 `local-db-mirror` 또는 `unknown` 유지):
    - `GET /v1/dolls/roles` → 팀/공개 `BotRole` 목록, `status`, `allowedTools`, `audienceKind`
    - `GET /v1/dolls/bindings` · `GET /v1/dolls/connections/health` → 봇별 연결 상태
    - `GET /v1/dolls/budgets` → 일일 실행/토큰 사용량 및 한도
    - `GET /v1/dolls/proactive/outbox` → 능동 브리핑/알림 대기·전송 이력
    - `GET /v1/dolls/companion` → 컴패니언 활성 여부 및 `incognitoDefault`
  - **정규화 모듈 분리**: 기존 [doll-normalizer.js](../apps/yongyeon/src/bridge/doll-normalizer.js) 패턴을 따라 `bot-role-normalizer.js`(가칭)에서 비밀 정보/토큰/로컬 절대 경로를 제거한 정적 스키마로 변환합니다.
  - **SSE 증분 반영**: `/v1/events/stream`에서 `doll_activity`, `agent_activity`, `bot_proactive`, `bot_budget` 이벤트를 구독해 내부 `event-bus.js`로 전달하고, 유휴 폴링 비용을 낮춥니다.
  - **오피스 투영 (`office-projection.js`)**: `BotRole`을 `provenance: 'brain-bot-role'` 엔티티로 투영하여 기존 `world-local` 크루와 명확히 구분합니다.

### 축 2: Doll 실시간 연출 & Brain 통합 음성 브리지
- **음성 브리지 통일 (`apps/yongyeon/src/server/routes/live-voice.js`)**:
  - `GET /api/voice/status`: `brain-api` 연결 시 Brain `GET /v1/voice/status` 결과를 우선 반환하고(출처 `providerSource: 'brain-api' | 'yongyeon-local'` 표기), 미연결 시 기존 `tts-engine.js` 상태로 폴백합니다.
  - `POST /api/voice/tts`: `brain-api` 연결 시 Brain `POST /v1/voice/tts`에 위임하고, 실패하거나 오프라인일 때만 용연 로컬 `tts-engine.js` → 브라우저 `browser:local` 순으로 폴백합니다.
  - 모바일과 라이브 스튜디오가 **동일한 `/api/voice/tts` 계약**을 사용하도록 통일합니다(`browser:local` 하드코딩 제거).
- **Doll 이벤트 연출 강화 (`apps/yongyeon/src/embodiment/*`)**:
  - 하트비트 결과, `recentJournal`, `proactive/outbox` 신규 브리핑, `companion` ON/OFF/incognito 상태를 아리아의 3D/2D 구역 이동(`nest` / `pond` / `observatory` / `craft`), 표정·모션 클립, 짧은 말풍선 알림으로 투영합니다.
  - `incognito`가 활성인 대화는 저널·메모리·모바일 브리핑 아카이브에 남기지 않도록 단일 가드 플래그로 관통시킵니다.

### 축 3: Openbot형 모바일 실시간 브리핑 & 지시 허브 (Dual-Channel)

외부 이동 환경과 실내/프라이빗 네트워크 환경 모두에서 끊김 없이 동작하도록 **이중 채널(Dual-Channel)**로 설계합니다.

#### 채널 A — 24/7 외부 Push & 빠른 지시 (`apps/gateway`: Telegram / Discord)
- **실시간 브리핑 푸시**: 작업 시작, 핵심 마일스톤, 완료/실패, HITL 승인 대기, 브라우저 핸드오버 요청, 아리아 하트비트 요약을 **단일 포맷 카드**로 푸시합니다. (단, 컴패니언 `quiet`/`milestone` 정책과 기존 방해금지/예산 제한 준수.)
- **봇 지정 지시 & 인라인 제어**:
  - 예: `/bot list`, `/bot send <botId> <지시>`, 또는 빠른 인라인 버튼(`승인`, `거절`, `중단`, `재시도`, `브리핑 요약`).
  - 용연 서버가 꺼져 있어도 `apps/gateway`가 `harness/brain`에 직접 연결되어 있으므로 외부에서 항상 작동합니다.

#### 채널 B — `/mobile` PWA 3탭 커맨더 리디자인 (LAN / Tailscale 등 인증 프라이빗 접속)

| 탭 | 핵심 역할 | 주요 컴포넌트 |
| :--- | :--- | :--- |
| **① 브리핑 (`Live Briefing Feed`)** | 지금 무슨 일이 일어나는지 한눈에 확인 | 실시간 타임라인(작업 시작/진행/완료/실패 · 아리아 하트비트 · 프로액티브 보고 · 봇별 예산 바 · 연결 헬스 배지), 봇/출처 필터, 음성 브리핑 "읽어주기" 버튼 |
| **② 지시/대화 (`Command & Voice Dispatch`)** | Openbot형 즉시 지시 & 멀티턴 대화 | 대상 봇 선택 칩(`Aria` / 각 `BotRole` / 오피스 크루), 모드 토글(`작업 큐(task)` vs `대화(chat)`), `incognito` 토글, STT 마이크 입력, 멀티턴 타임라인(진행 스텝 · 결과 · 중단/재시도 버튼), Brain 통합 TTS 자동 재생 옵션 |
| **③ 승인/핸드오버 (`Action Center`)** | 사용자 개입이 필요한 항목만 집중 처리 | 브라우저 핸드오버(로그인/2FA/캡차) 요청·해제, 컴퍼니 승인 대기 큐(`needs_approval`), 월드 승인 게이트(`needs_input`), 일괄 상태 배지 |

#### 신규 모바일 통합 API 계약 (UI-독립, React 이관 그대로 재사용)

```mermaid
sequenceDiagram
  participant M as "/mobile PWA (또는 향후 React Mobile)"
  participant Y as "Yongyeon Server (/api/mobile/*)"
  participant B as "Brain API (/v1/*)"

  M->>Y: GET /api/mobile/briefing?limit=40&botId=...
  Y-->>M: { bots[], events[], budgets[], activeTasks[], companion, bridgeMode }
  M->>Y: EventSource('/api/events?scope=mobile')
  M->>Y: POST /api/mobile/dispatch { targetId, mode: 'task'|'chat', text, incognito? }
  alt mode === 'task'
    Y->>B: Brain 세션/큐 또는 Yongyeon Company Queue 등록
  else mode === 'chat'
    Y->>B: 대상 Doll/Bot 대화 세션 호출
  end
  Y-->>M: { ok, itemId, targetId, status, reply? }
  B-->>Y: SSE (agent_activity / doll_activity / bot_proactive)
  Y-->>M: SSE mobile.briefing_event (실시간 타임라인 갱신)
```

| 메서드 | 경로 | 역할 | 비고 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/mobile/briefing` | 봇 상태·예산·진행 작업·하트비트·프로액티브·승인 카운트 통합 스냅샷 | `?botId=`, `?limit=`, `?source=` 필터 지원 |
| `POST` | `/api/mobile/dispatch` | 대상 봇(`aria` 또는 `BotRole`/오피스 봇)에 `task` 또는 `chat` 지시 전달 | `incognito` 지원, 응답에 `correlationId`·`taskId` 포함 |
| `POST` | `/api/mobile/dispatch/:id/cancel` | 진행 중인 모바일 지시/작업 중단 요청 | Brain 권한 검증 경유 |
| `GET` / `PUT` | `/api/mobile/companion` | Brain `/v1/dolls/companion`의 안전한 브리지 프록시 | 기존 `mobile.html`의 깨진 `/v1/dolls/companion` 직호출 대체 |
| `GET` | `/api/events?scope=mobile` | 모바일 전용 통합 SSE 스트림 | `briefing_event`, `company`, `handover`, `companion`, `voice_status` 이벤트 |

> **보안 원칙 (원격 PWA 접속 시)**: 현재 용연 서버는 `127.0.0.1` 루프백 전용입니다. LAN/Tailscale/리버스 프록시를 통한 원격 PWA 접속을 열 경우 **반드시 토큰/패스워드 기반 인증 + Origin 검증 + 최소 권한 스코프**를 선행 적용하고, 무인증 상태로 `0.0.0.0`에 노출하지 않습니다.

### 축 4: 운영 보안·품질 정리 & React 이관 대비 계약 고정
- **`yongyeon.db` 평문 `passport_privkey_pem` 보호**: OS 키체인/시크릿 저장소 또는 `.env` 마스터 키 기반 AES-GCM 암호화 저장(또는 파일 권한 제한 + 마이그레이션) 전략을 적용하고, 평문 노출 여부를 `doctor` 점검 항목에 포함합니다.
- **`hud.css` (1,115줄) 모듈 분리**: `hud-layout.css`, `hud-panels.css`, `hud-mobile.css` 등으로 `< 1,000` 물리 줄 기준을 만족하도록 분할합니다.
- **i18n 잔여 하드코딩 축소**: 신규 `/api/mobile/*` 및 `/mobile` 3탭은 처음부터 `apps/yongyeon/src/i18n/data/*.json` Pure JSON EN/KO 키로만 작성하고 `audit:i18n --strict` 게이트를 유지합니다.
- **계약 문서화**: `/api/mobile/*`, `/api/world/office`, `/api/voice/*`의 TypeScript/JSDoc 응답 스키마를 고정하여 향후 React + `asharyu-design-react` 모바일/데스크톱 UI에서 백엔드 수정 없이 즉시 교체 가능하도록 합니다.

---

## 4. 단계별 실행 로드맵 (Phase 1 ~ Phase 4)

| Phase | 목표 | 주요 대상 파일 (예상) | 검증 테스트 & 완료 기준 (DoD) |
| :--- | :--- | :--- | :--- |
| **Phase 1: 브리지 & 통합 API** | `BotRole`·예산·헬스·프로액티브·Companion·통합 TTS 브리지 및 `/api/mobile/*` 계약 구축 | `apps/yongyeon/src/bridge/{brain-bridge,bot-role-normalizer}.js`, `apps/yongyeon/src/server/routes/{live-voice,mobile}.js`, `apps/yongyeon/src/server/http-server.js` | 브리지 오프라인/부분 실패 폴백 테스트, `/api/mobile/briefing`·`dispatch`·`companion` 계약 테스트, `/api/voice/tts` 위임/폴백 테스트, 비밀/경로 비노출 검증 |
| **Phase 2: Openbot형 모바일 커맨더 & Gateway Push** | `/mobile` PWA 3탭 리디자인 + Gateway(Telegram/Discord) 실시간 브리핑 푸시 및 봇 지정 지시 | `apps/yongyeon/src/renderers/web-play/mobile.html`, `apps/yongyeon/src/i18n/data/*`, `apps/gateway/src/*` | 모바일 375px 뷰포트에서 브리핑 스트림·봇 선택 지시·중단·핸드오버·Companion ON/OFF·통합 TTS 재생 E2E, `audit:i18n --strict` PASS, Gateway 브리핑 푸시/중복 방지 테스트 |
| **Phase 3: 용연 3D/2D 오피스 `BotRole` 투영 & Doll 연출** | 실제 `BotRole`을 2D/3D 로스터·구역·협업 빔에 실시간 반영하고 하트비트/저널/프로액티브 연출 강화 | `apps/yongyeon/src/embodiment/{office-projection,mapper,choreography}.js`, `apps/yongyeon/src/renderers/ui/{hideout-panel,feed-panel}.js` | `provenance: 'brain-bot-role'` 정직 표기, 오프라인 시 가짜 "작업 중" 0건, 유휴 LLM 호출 0건, 기존 `apps/yongyeon/tests/*` 전체 PASS |
| **Phase 4: 보안 · 품질 하드닝 & React 이관 준비** | `passport_privkey_pem` 보호, `hud.css` `< 1,000`줄 분리, i18n 잔여 하드코딩 축소, API 스키마 확정 | `apps/yongyeon/src/peers/*`, `apps/yongyeon/src/renderers/web-play/styles/hud*.css`, `docs/DOLL_BOT_YONGYEON_UNIFIED_PLAN.md` | 암호화 키 마이그레이션/복구 테스트, 모든 수기 파일 `< 1,000` 물리 줄, `audit:i18n --strict` PASS, `architecture-fitness` `sccCount=0` |

### 구현 기록 (Phase 1–4 완료)

| Phase | 상태 | 핵심 산출물 |
| :--- | :--- | :--- |
| **Phase 1** | 완료 (`43951f0c`) | `bot-role-normalizer.js`, 확장 `brain-bridge.js`, Brain `/v1/voice/*` 통합 TTS 위임(`live-voice.js`), `/api/mobile/*` (`routes/mobile.js`), `scope=mobile` SSE |
| **Phase 2** | 완료 (`e35639ad`) | 3탭 `/mobile` PWA 커맨더(`mobile-app.js`, `mobile.html`), Gateway `/bot [list\|briefing\|send]` (`bot-briefing-adapter.ts`, RBAC + 격리 세션), EN/KO i18n |
| **Phase 3** | 완료 (`0bb1835c`) | `brain-bot-role` 2D/3D 오피스 투영(`mapper.js`, `office-projection.js`, `domains/work/index.js`), 오프라인 `offline` 정합, 결정론적 Doll 이벤트 연출(`choreography.js`, `bridge-lifecycle.js`), `office-botrole-p3.test.mjs` |
| **Phase 4** | 완료 | `brain doctor` 용연 `passport_privkey_pem` 평문 키 점검 및 `--fix` 격리(`doctor.ts`, `doctor-passport-check.test.ts`), `hud.css` → `hud.css`(533줄) + `hud-collab-mods.css`(584줄) 분리, 타입 계약 고정(`apps/yongyeon/src/contracts/api-contracts.d.ts`), `asharyu-design-react` 기반 통합 전환 설계서([REACT_ASHARYU_MIGRATION_PLAN.md](./REACT_ASHARYU_MIGRATION_PLAN.md)) |

---

## 5. 검토 및 결정 요청 항목 (Open Decisions)

구현에 들어가기 전에 아래 3가지 방향을 확정해 주세요.

1. **모바일 원격 접속 방식**
   - **(A, 권장)** 1차로 **Telegram/Discord 실시간 브리핑 Push + LAN `/mobile` PWA**로 즉시 실사용 가능하게 열고, 외부 PWA 원격 접속(Tailscale/인증 터널)은 토큰 인증 설계 후 추가
   - **(B)** 처음부터 `/mobile` 원격 인증(Bearer/세션 토큰 + Origin 가드)까지 Phase 1–2에 포함
2. **`/mobile` 지시(`dispatch`) 실행 범위**
   - **(A, 권장)** `chat`(아리아/봇 대화) + `task`(Yongyeon 컴퍼니 큐 및 Brain 등록 세션 작업 위임·취소) 모두 지원
   - **(B)** 초기에는 용연 컴퍼니 큐(`company_queue`) + 아리아 대화만 연결하고 Brain 세션 직접 실행은 후속 단계로 분리
3. **착수 우선순위**
   - **(A, 권장)** **Phase 1 → Phase 2** (모바일 브리핑/지시 허브 & 깨진 Companion·TTS 통합 우선)
   - **(B)** **Phase 1 → Phase 3** (데스크톱 3D/2D 오피스 `BotRole` 투영 & Doll 연출 우선)
