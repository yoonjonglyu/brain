# Brain Multi-Interface (Web, CLI, API) Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Multi-Channel Interface Architecture)
- **대상 레이어**: `interfaces/` (CLI, Web, API Adapters)
- **상위 연계**: [`docs/APP.md`](./APP.md) & [`docs/GATEWAY.md`](./GATEWAY.md) & [`docs/HARNESS.md`](./HARNESS.md)
- **핵심 목표**: CLI 터미널, 모던 Web UI, 표준 REST/WS API의 구체적 인터랙션 플로우, 컴포넌트 계층, 실시간 스트리밍 렌더링 및 HITL 승인 UX 규격화
---

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

Brain 인터페이스 계층은 **"동일한 두뇌, 다양한 얼굴(One Brain, Diverse Faces)"**을 원칙으로 합니다.

에이전트가 수행하는 복잡한 다단계 자율 추론과 도구 호출 결과는 인터페이스의 물리적 제약(터미널 화면, 웹 브라우저, 기계 간 API)에 맞추어 **가장 직관적이고 표준적인 UX**로 변환되어 전달됩니다.

```
                               ┌────────────────────────────────┐
                               │   Brain Harness & App Engine   │
                               └───────────────┬────────────────┘
                                               │
                        ┌──────────────────────┴──────────────────────┐
                        ▼                                             ▼
          [Streaming Text & Event Stream]               [HITL Interrupt Signal]
                        │                                             │
      ┌─────────────────┼─────────────────┐                           │
      ▼                 ▼                 ▼                           ▼
[CLI Terminal]     [Web Client]     [REST/WS API]               [Interaction Broker]
 • ANSI TTY         • React / SPA    • SSE & WebSocket           • CLI Prompt (Y/n)
 • Thinking Accord  • Diff Viewer    • OpenAI-compatible         • Web Modal Popup
 • Stdout Flush     • Approval Modal • JSON EventStream          • API Approval Event
```

---

## 2. CLI Terminal Interface 세부 설계 (`interfaces/cli/`)

CLI 인터페이스는 로컬 개발자가 터미널 환경에서 가장 직관적이고 빠르게 에이전트를 구동할 수 있도록 설계된 인터랙티브 콘솔 앱입니다.

### 2.1 터미널 렌더링 라이프사이클
1. **Prompt Entry**: `>` 프롬프트 표시 및 사용자 입력 대기 (멀티라인 입력 `"""` 지원, 로컬 파일 드래그앤드롭 지원).
2. **Thinking Phase**: `<thinking>` 태그 진입 시 회색 딤드(Dimmed) 텍스트로 회전 스피너(Spinner: `⠋ Thinking...`)를 표시하며 백그라운드 추론 상태 시각화.
3. **Tool Execution Phase**: 도구 호출 시 박스 스타일 카드 출력:
   ```text
   ┌─ 🛠️ Tool Invocation: file.readFileAsync ──────────────┐
   │ Path: src/auth.ts                                     │
   │ Status: Running... (12ms)                             │
   └───────────────────────────────────────────────────────┘
   ```
4. **Final Response Phase**: 마크다운 신택스 하이라이팅이 적용된 텍스트 스트리밍 출력.

### 2.2 터미널 키보드 인터럽트 제어
- **`Ctrl+C` (Single Press)**: 현재 모델 스트리밍 또는 도구 실행 즉시 취소(`AbortController.abort()`).
- **`Ctrl+C` (Double Press)**: CLI 세션 즉시 완전 종료.
- **`Ctrl+L`**: 터미널 화면 클리어 (세션 히스토리는 유지).

### 2.3 CLI 전용 HITL 승인 인터랙션 (Interactive Prompt)
Tier 4 고위험 도구 실행 감지 시 콘솔 입력을 일시 정지하고 경고 프롬프트를 출력합니다:
```text
⚠️  [SECURITY WARNING] High-Risk Action Detected (Tier 4)
도구: file.deleteFileAsync
대상: src/legacy/auth-v1.ts
위험: 복구 불가능한 영구 파일 삭제

작업을 승인하시겠습니까? (y/N): 
```
- `y` / `yes` 입력 시: 하네스에 승인 신호 전달 후 파일 삭제 진행.
- `n` / `Enter` (기본값) / 30초 무응답: 거절 신호 전달 및 피드백 주입.

---

## 3. Web UI Client 세부 설계 (`interfaces/web/`)

Web UI는 일반 사용자 및 협업 환경을 위한 모던 SPA(Single Page Application) 인터페이스입니다.

### 3.1 컴포넌트 계층 트리 (Component Hierarchy)
```
<AppLayout>
├── <Sidebar>
│   ├── <SessionList> (과거 대화 세션 목록, 삭제/이름변경)
│   └── <ProfileSelector> (전문가 코더 ↔ 캐릭터 챗 ↔ 유틸리티 전환 드롭다운)
├── <MainChatContainer>
│   ├── <ChatHeader> (현재 프로파일 배지, 사용 중인 모델, 토큰/비용 게이지)
│   ├── <MessageList>
│   │   ├── <UserBubble> (사용자 질문)
│   │   └── <AssistantBubble>
│   │       ├── <ThinkingAccordion> (접이식 모델 내부 추론 뷰어)
│   │       ├── <ToolExecutionCard> (도구 파라미터, 실행 시간, 성공/실패 배지)
│   │       │   └── <CodeDiffViewer> (파일 수정 전/후 인라인 Diff 렌더링)
│   │       └── <MarkdownRenderer> (수식, 코드 블록 복사 버튼 포함)
│   └── <InputArea>
│       ├── <PromptTextarea> (자동 줄바꿈 텍스트 입력창)
│       └── <ActionBar> (파일 첨부, 플랜 모드 토글, 전송/중단 버튼)
└── <HITLApprovalModal> (Tier 4 작업 감지 시 활성화되는 승인 팝업)
```

### 3.2 Web HITL 승인 모달 UX 규격
고위험 작업 감지 시 화면 중앙에 보안 승인 모달이 즉시 팝업됩니다:
- **헤더**: `🚨 보안 인가 필요 (Tier 4 Critical Action)`
- **상세 내용**: 수행하려는 명령/파일 경로, 위험 요소 요약 카드.
- **Diff 미리보기**: 삭제 또는 덮어쓰기 대상 코드의 차이점 시각화.
- **버튼**: `[거절하기 (Esc)]` (빨간색 고대비), `[승인하고 계속 (Enter)]` (파란색).

---

## 4. REST & WebSocket API 어댑터 세부 설계 (`interfaces/api/`)

외부 마이크로서비스 및 서드파티 통합을 위한 표준화된 프로토콜 규격입니다.

### 4.1 SSE(Server-Sent Events) 이벤트 타입 매핑
`POST /v1/chat/completions` 스트리밍 연결 시 발생하는 이벤트 시퀀스:

```
[HTTP Connection Established]
  │
  ├─► event: turn_start
  │   data: { "turnIndex": 1, "model": "gemini-1.5-pro", "timestamp": "..." }
  │
  ├─► event: thinking
  │   data: { "delta": "사용자의 버그 리포트를 확인했습니다. src/auth.ts..." }
  │
  ├─► event: tool_call
  │   data: { "skill": "file", "skillName": "readFileAsync", "args": { ... } }
  │
  ├─► event: tool_result
  │   data: { "skill": "file", "success": true, "summary": "파일 읽기 완료" }
  │
  ├─► event: chunk
  │   data: { "delta": "수정이 완료되었습니다. 변경 사항은 다음과 같습니다..." }
  │
  ├─► (옵션) event: interrupted
  │   data: { "interruptId": "int-123", "riskTier": 4, "tool": "deleteFile" }
  │
  └─► event: turn_end
      data: { "finishReason": "stop", "metrics": { "durationMs": 1420, "tokens": 850 } }
```

### 4.2 WebSocket 양방향 통신 프레임 규격 (`WS /v1/sessions/:id/stream`)
- **Client $\rightarrow$ Server**:
  - `{ "type": "USER_INPUT", "text": "...", "profileOverride": "coder" }`
  - `{ "type": "ABORT_STREAM" }`
  - `{ "type": "HITL_DECISION", "interruptId": "int-123", "approved": true }`
- **Server $\rightarrow$ Client**:
  - `{ "type": "STREAM_CHUNK", "channel": "thinking|content", "delta": "..." }`
  - `{ "type": "TOOL_EVENT", "status": "invoking|completed|failed", "payload": { ... } }`
  - `{ "type": "INTERRUPT_REQUIRED", "payload": { ... } }`
