# Brain Ingress Gateway Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Unified API & Protocol Gateway)
- **대상 레이어**: `gateway/`
- **상위 연계**: [`docs/APP.md`](./APP.md) & [`docs/HARNESS.md`](./HARNESS.md)
- **핵심 목표**: 외부 클라이언트(Web, Mobile, 3rd-party)와 에이전트 시스템 간의 단일 진입점, 멀티 프로토콜(REST/SSE/WebSocket/Webhooks) 변환, 인증/인가, 레이트 리미팅, 외부 메신저(Telegram/Slack) 승인 워크플로우 연동
---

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
      "profile": "senior-fullstack-coder",
      "messages": [{ "role": "user", "content": "auth.ts 리팩토링해줘" }],
      "stream": true
    }
    ```
  - Response (SSE):
    - `event: thinking` $\rightarrow$ 모델 내부 사고 청크 전달
    - `event: tool_call` $\rightarrow$ 호출된 도구 정보
    - `event: content` $\rightarrow$ 사용자 최종 응답 토큰 스트림
    - `event: interrupted` $\rightarrow$ Tier 4 작업 승인 대기 이벤트
    - `event: done` $\rightarrow$ 턴 완료 및 메트릭스(토큰, 소요시간)

### 2.2 2) 세션 제어 엔드포인트
- **`POST /v1/sessions`**: 신규 세션 생성 및 프로파일 지정.
- **`GET /v1/sessions/:id`**: 세션 상태, 워킹 메모리, 활성 플랜 조회.
- **`DELETE /v1/sessions/:id`**: 세션 아카이브 및 삭제.

### 2.3 3) 인간 개입(HITL) 승인 엔드포인트
- **`POST /v1/approvals/:interruptId`**
  - Body: `{ "approved": true, "reason": "사용자 승인 완료" }`
  - 게이트웨이가 하네스의 `resume(token, approved)` 메서드로 즉시 신호 전달.

---

## 4. 메신저 연동 승인 워크플로우 (Telegram & Slack Gateway)

터미널이나 웹 화면을 보고 있지 않더라도, 모바일 메신저로 고위험 작업 알림을 수신하고 즉각 승인/거절할 수 있는 게이트웨이 파이프라인입니다.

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
