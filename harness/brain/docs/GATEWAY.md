# Brain Ingress Gateway Specification (Production Major Version)

> 운영 및 서비스 등록·업데이트·삭제: [게이트웨이 운영 가이드](GATEWAY_OPERATIONS.ko.md) / [English](GATEWAY_OPERATIONS.md).

---
- **문서 버전**: 2.1.0 (Multi-Gateway & Webhook Ingress)
- **대상 레이어**: `src/server/` (REST/SSE Web Server & Dashboard) & `src/gateway/` (`telegram.ts`, `slack.ts`, `discord.ts`, `media-handler.ts`, `progress-updater.ts`)
- **상위 연계**: [`docs/APP.md`](./APP.md) & [`docs/HARNESS.md`](./HARNESS.md)
- **핵심 목표**: 외부 클라이언트(Web, Mobile, 3rd-party)와 에이전트 시스템 간의 단일 진입점, 멀티 프로토콜(REST/SSE/WebSocket/Webhooks) 변환, 인증/인가(RBAC & HMAC), 멀티 메신저(**Telegram / Slack / Discord**) 세션 격리 및 승인 워크플로우 연동
---


## Command registry and Action Deck

Telegram/Discord 명령 메뉴 및 /help는 동일한 [커맨드 레지스트리](COMMAND_REGISTRY.md)를 조회한다. 명령 등록/해제 시 메뉴가 debounce되어 동기화되고 권한은 기존 Gateway RBAC와 실제 [Action Deck](ACTION_DECK_ARCHITECTURE.md) binding으로 독립 검증한다. Slack은 앱 설정의 slash ingress를 사용한다. 초기 액션 및 메신저 바인딩은 호스트의 `brain deck setup`으로 설정하며, 메신저 쪽은 `/deck`으로 승인된 버튼만 조회·실행한다. 한국어/영어 안내는 요청별 locale을 이용하고 명령/handler/오류 코드는 유지한다.

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

Brain Gateway는 시스템의 **외부 접점(Ingress Perimeter)**을 총괄하는 관문입니다.  
하네스와 에이전트 코어는 외부 네트워크 환경(HTTP 헤더, 쿠키, 소켓 단선, 텔레그램 API 스펙)을 전혀 알지 못하도록 완전히 격리하며, 게이트웨이가 프로토콜 정규화(Protocol Normalization)와 인증을 전담합니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        External Clients & Bots                         │
│   ┌──────────────┐   ┌──────────────┐   ┌────────────────────────────┐ │
│   │ Web App / SPA│   │ REST API Call│   │ Telegram / Slack Approver  │ │
│   └──────┬───────┘   └──────┬───────┘   └─────────────┬──────────────┘ │
└──────────┼──────────────────┼─────────────────────────┼────────────────┘
           │ WebSocket/SSE    │ HTTP POST               │ Webhook
           ▼                  ▼                         ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        BRAIN INGRESS GATEWAY                           │
│ ────────────────────────────────────────────────────────────────────── │
│  • Security Perimeter: API Key / JWT Authentication / CORS             │
│  • Rate Limiter & Concurrency Throttling (IP/Token 기반)               │
│  • Protocol Router: SSE Streamer, WebSocket Duplex, Webhook Dispatcher │
│  • HITL Approval Dispatcher (Telegram 봇 & Web Push 승인 중계)         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ normalized AppRequest
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   Brain Application Orchestrator                       │
│                      (Session & Profile Binding)                       │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 엔드포인트 명세 (API Specifications)

### 2.1 1) 대화 및 스트리밍 엔드포인트
- **`POST /v1/chat/completions`** (OpenAI 호환 표준 스트리밍 규격)
  - Headers: `Authorization: Bearer <api-key>`, `Accept: text/event-stream`
  - Body:
    ```json
    {
      "sessionId": "sess-user-01",
      "model": "brain:developer",
      "messages": [{ "role": "user", "content": "auth.ts 리팩토링해줘" }],
      "stream": true
    }
    ```
  - Response (SSE): OpenAI 호환 `data: {...}` 청크 및 `data: [DONE]` 종결자. CLI·Web Cockpit 전용 진행/승인 이벤트와 동일한 포맷으로 가정하지 않습니다.

### 2.2 2) 세션 제어 엔드포인트
- **`GET /v1/sessions`**: 세션 요약 목록.
- **`POST /v1/sessions/:id/switch`**: 해당 세션 프로파일 변경.
- **`GET /v1/sessions/:id`**: 세션 히스토리, 활성 모델, 현재 프로파일, 실행 원장 및 승인 대기 상태 조회.
- **`DELETE /v1/sessions/:id`**: 세션 삭제.
- **`GET /v1/health`**: 서버 기본 표시 언어 `locale` 포함.
- **`POST /v1/sessions/:id/chat`**, **`POST /v1/sessions/:id/chat/stream`**: 선택적 `locale: "en" | "ko"`는 해당 요청의 표시 언어만 지정합니다. 세션 선호나 모델 응답 언어를 바꾸지 않습니다. 스트림 이벤트는 `progress`, `done`, `error`입니다.

### 2.3 3) 인간 개입(HITL) 승인 엔드포인트
- **`POST /v1/sessions/:id/approve`**
  - Body: `{ "interruptId": "int-1234", "approved": true, "feedback": "사용자 승인 완료", "scope": "once", "locale": "ko" }`
  - 게이트웨이가 하네스의 `runner.resume(session, interruptId, approved, feedback, scope)` 메서드로 즉시 신호 전달.

### 2.4 4) 도구 생태계 엔드포인트
- **`GET /v1/skills`**: 현재 시스템에 로드된 13대 내장 도구 모듈(`clarify`, `cron`, `editor`, `file`, `git`, `memory`, `self`, `shell`, `skill`, `system`, `task`, `voice`, `web`) 및 동적으로 등록된 플러그인·MCP 도구의 메타데이터 반환. 서버 연결·필터·리소스/프롬프트 사용은 [MCP 운영 가이드](MCP.md) 참고.

### 2.5 5) Google Research Harness² 재귀 하네싱 엔드포인트
- **`GET /v1/harness2/status`**: 8대 수정 가능 컴포넌트(c1..c8) 및 도메인 라이브러리 상태 반환.
- **`GET /v1/harness2/domains`**: 실증 경험이 축적된 도메인 라이브러리 목록 반환.
- **`GET /v1/harness2/guidance?domain=<name>`**: 특정 도메인의 실증 성공 패턴 및 교훈 목록 반환.
- **`POST /v1/harness2/reflect`**: 새로운 작업 결과 및 도메인 교훈 영속화.

### 2.6 6) 24/7 비서 및 자율 프로젝트 오케스트레이션 엔드포인트
- **`GET /v1/assistant/status`**: 24시간 백그라운드 워커 가동 상태 및 큐 통계 반환.
- **`GET /v1/assistant/tasks`**: 큐에 등록된 태스크 목록(pending/running/completed/failed) 반환.
- **`POST /v1/assistant/tasks`**: 신규 백그라운드 태스크 등록.
- **`GET /v1/assistant/briefings`**: 비서 완료 브리핑 원장 반환.
- **`POST /v1/projects/decompose`**: 장기 목표(Goal)를 5단계 자율 마일스톤 태스크로 분해하여 큐에 자동 등록.

### 2.7 7) 게이트웨이 · 웹훅 · 체크포인트 · 비용 API
- **`GET /v1/gateway/status`**: 업타임, 활성 모델, 프로파일, 도구 수, 비서 워커 상태 통합 반환.
- **`POST /v1/hooks/:hookId`**: HMAC-SHA256(`X-Hub-Signature-256` 또는 `X-Brain-Webhook-Secret`) 검증 후 비서 작업 큐에 자동 등록하는 인바운드 웹훅 트리거.
- **`GET /v1/hooks`**, **`POST /v1/hooks`**, **`DELETE /v1/hooks/:hookId`**: 웹훅 등록/조회/삭제 관리 API.
- **`GET /v1/checkpoints`**, **`GET /v1/checkpoints/:id/diff`**, **`POST /v1/checkpoints/rollback`**: 섀도우 깃 체크포인트 Diff 미리보기 및 롤백.
- **`GET /v1/budget`**: 일일/월간 API 비용 원장(`budget.db`) 및 예산 한도 조회.

### 2.8 8) 실시간 멀티모달 라이브 스트리밍 API (Web Cockpit Live Studio)
- **`GET /v1/live/sessions`**: Gemini Live 설정 여부(`geminiConfigured`), 기본 모델 및 활성 라이브 세션 목록 조회.
- **`POST /v1/live/sessions`**: 양방향 Gemini Live 세션 생성 (`{ model?, modalities?: ['AUDIO' | 'TEXT'], systemInstruction? }`).
- **`GET /v1/live/sessions/:id/stream`**: SSE 다운스트림 (`connected`, `ready`, `text`, `audio` 24kHz PCM16, `transcript`, `interrupted`, `turnComplete`, `error`, `closed`).
- **`POST /v1/live/sessions/:id/media`**: 실시간 업스트림 청크 주입 (`kind: 'audio'` 16kHz PCM16 | `'video'` 1fps JPEG | `'text'`).
- **`DELETE /v1/live/sessions/:id`**: 라이브 세션 종료 및 리소스 정리 (전역/원격 킬스위치와도 연동됨). 상세 구조는 [Live Voice Architecture](LIVE_VOICE_CONTROL_ARCHITECTURE.md) 참고.

---

## 4. 메신저 연동 및 승인 워크플로우 (Telegram · Slack · Discord Gateway)

터미널이나 웹 화면을 보고 있지 않더라도, 모바일/데스크톱 메신저로 대화·파일 첨부·원격 화면 스냅샷·진행률 확인 및 고위험 작업 승인을 처리할 수 있는 멀티 게이트웨이 파이프라인입니다:
- **대화형 설정 마법사 & 창 없는 Windows 대화형 태스크**: `brain gateway setup` (또는 `/setup 8`)으로 Telegram / Slack / Discord 토큰 설정 및 라이브 봇 검증을 수행하며, Windows에서는 `brain gateway startup`으로 `wscript.exe` 기반 창 없는 Interactive Logon Task(`Priority=4`, Session 1 GUI 접근 가능)를 등록해 콜드 부팅 시에도 상시 구동됩니다.
- **선택적 내장 HTTP API · Web Cockpit 토글 (기본값: 메신저 봇 전용)**: `brain gateway`는 기본적으로 HTTP 포트를 열지 않고 메신저 봇만 구동합니다. 필요 시 `BRAIN_GATEWAY_API=true` (`gateway.web.enableApi`) 및 `BRAIN_GATEWAY_COCKPIT=true` (`gateway.web.enableCockpit`)를 각각 독립적으로 켜서 같은 프로세스 안에서 외부 REST/OpenAI/웹훅 API나 Web Cockpit(Live Studio 포함)을 함께 열 수 있습니다(포트/호스트는 `BRAIN_GATEWAY_PORT` / `BRAIN_GATEWAY_HOST` 또는 `PORT` 사용).
- **세션 격리**: 기본 채널 단위(`telegram-<chatId>`, `slack-<channelId>`, `discord-<channelId>`) 및 `GATEWAY_SESSION_SCOPE=thread` 기반 스레드 단위 격리를 지원합니다.
- **멀티모달 첨부 · 음성 STT · 영상 분석 · `/desktop snap`**: 채널 첨부(최대 15MB)를 처리하며, 음성은 선택된 로컬 CLI 또는 단일 클라우드 STT 어댑터(Gemini/OpenAI/Groq)로만 전사합니다. 복수 클라우드 키는 명시 선택이 필요하며 실패 시 다른 공급자로 전송하지 않습니다. 영상 분석은 현재 선택적 Gemini 어댑터이며 `BRAIN_VIDEO_PROVIDER=disabled`로 비활성화할 수 있습니다. `voice.transcribeAudioFileAsync` / `voice.analyzeVideoFileAsync`는 직접 요청과 기존 권한 검사를 따릅니다. [공급자 정책](CONFIG.md#per-feature-provider-policy).
- **인라인 원격 중단 (`🛑 중단`)**: Telegram/Slack/Discord 진행률 메시지에 `kill_switch:<sessionId>` 버튼을 부착하며, RBAC 검증 후 `AbortSignal`을 LLM 호출·에이전트 루프·도구 배치·플랜·중첩 자식 세션·MCP 요청·게이트웨이 대기열 및 활성 Live 세션까지 전파합니다.
- **3버튼 HITL 범위 · 발신자 RBAC · 감사 로그 · Doll 패리티**: Telegram/Slack/Discord에서 `[1회 승인 (Once) / 세션 허용 (Session) / 거절 (Reject)]` 3버튼 HITL 승인 범위, Discord 네이티브 슬래시 커맨드 자동 동기화, `src/guards/rbac.ts`(`admin`/`operator`/`viewer`) 검증, `audit.db` 불변 감사 로그(`/logs audit`), 멀티채널 Doll 페르소나 표현([Doll Embodiment](DOLL_EMBODIMENT.md))을 지원합니다.

```
 [Harness: Tier 4 Tool Call Detected]
                  │
                  ▼
 [Gateway: Broadcast HITL Event]
                  │
     ┌────────────┴────────────┐
     ▼                         ▼
[Web Push / SSE]         [Telegram Bot Push]
                         "⚠️ 고위험 작업 승인 요청:
                          도구: file.deleteFileAsync
                          대상: src/legacy.ts
                          [승인 ✅]   [거절 ❌]"
                               │
                 (User clicks [승인 ✅])
                               │
                               ▼
                    [Telegram Webhook Callback]
                               │
                               ▼
               [Gateway calls harness.resume()]
```

---

## 5. 인입 보안 및 레이트 리미팅 (Security & Rate Limiting)

1. **토큰 기반 버킷 알고리즘**:
   - `Client IP` 및 `API Key`별로 분당 최대 요청 수(예: 60 RPM) 및 동시 활성 세션 수(최대 5개) 제한.
2. **페이로드 크기 방어**:
   - `max_body_size = 2MB` 초과 시 게이트웨이 단에서 413 Payload Too Large로 조기 차단.
3. **CORS & Origin 통제**:
   - 화이트리스트에 등록된 프론트엔드 도메인만 웹소켓 및 SSE 접속 인가.

## Current desktop and voice operation (v2.0.10)

- Inspect first with `inspectDesktopAsync`; mark IDs are tied to the latest session-owned observation (20s mark TTL, 60s coordinate observation TTL). Pass `observationId` and `expectedName` to `clickElementAsync` when available. Missing, stale, off-screen, disabled or mismatched targets are blocked; re-inspect after input. Window identity and geometry must still match. Windows eligible single left-clicks use native UIA InvokePattern; only unsupported invocation permits guarded coordinate fallback. Explicit `space: physical` is required for raw screen coordinates; default is normalized 0..1000 capture coordinates.
- Web Cockpit includes the displayed frame ID with pointer input, rejects stale frames and refreshes without auto-retrying. Verification reports `change_observed`, `no_change_observed` or `inconclusive`; dispatch and screen change do not prove the intended task outcome. BASIC can use the configured verifier for evidence interpretation; no blind retry.
- Telegram, Slack and Discord support voice-note/audio transcription through configured `BRAIN_STT_CMD`/`BRAIN_WHISPER_CMD`, and RBAC-checked remote kill-switch controls for active tasks. See [Voice architecture](LIVE_VOICE_CONTROL_ARCHITECTURE.md); Phase 2 live control remains prototype. Cancellation propagates through active runner/plan/child loops and supported model/tool transports, including MCP; queued gateway turns identified before the stop are cancelled. Stop is cooperative, not a rollback of completed effects or a guarantee that every external server/tool terminates immediately. UI and approval/progress/stop messages resolve per-request/session/channel locale; [language settings](I18N.md) are separate from model response preferences.
- A reboot can launch a gateway whose heartbeat commit reflects current Git HEAD but whose compiled bundle is older. Verify actual build artifacts and restart after a build when source has changed; see [Gateway operations](GATEWAY_OPERATIONS.md).
