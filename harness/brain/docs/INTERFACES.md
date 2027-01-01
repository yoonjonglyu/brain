# Brain Multi-Interface (Web, CLI, API) Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Multi-Channel Interface Architecture)
- **대상 레이어**: `src/cli/`, `apps/cockpit/`, `apps/api/`, `apps/gateway/` (CLI, Web SPA, Composable REST/SSE/WS API & Messenger Gateway)
- **상위 연계**: [`docs/APP.md`](./APP.md) & [`docs/GATEWAY.md`](./GATEWAY.md) & [`docs/HARNESS.md`](./HARNESS.md)
- **핵심 목표**: CLI 터미널, 모던 Web UI, 표준 REST/WS API의 구체적 인터랙션 플로우, 컴포넌트 계층, 실시간 스트리밍 렌더링 및 HITL 승인 UX 규격화
---

명령의 등록·도움말·메신저 메뉴 조합은 [COMMAND_REGISTRY.md](COMMAND_REGISTRY.md)를 따른다.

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
 • ANSI TTY         • Browser SPA    • SSE & WebSocket           • CLI Approval Commands
 • Thinking Accord  • Diff Viewer    • OpenAI-compatible         • Web Modal Popup
 • Stdout Flush     • Approval Modal • JSON EventStream          • API Approval Event
```

---

## 2. CLI Terminal Interface 세부 설계 (`src/cli/`)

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
- 현재 CLI는 대화형 readline 입력과 명시적인 `exit` 종료를 제공합니다. 단일/이중 Ctrl+C를 서로 다른 실행 중단 동작으로 매핑하는 전용 훅은 구현되어 있지 않습니다.
- 활성 세션 실행 취소는 런타임 AbortSignal과 [게이트웨이 중단 기능](GATEWAY.md)을 참조하십시오.

### 2.3 CLI 전용 HITL 승인 인터랙션 (Interactive Prompt)
Tier 4 고위험 도구 실행 감지 시 콘솔에 HITL 승인 배너와 대기 중인 작업을 표시합니다:
```text
⚠️  [SECURITY WARNING] High-Risk Action Detected (Tier 4)
도구: file.deleteFileAsync
대상: src/legacy/auth-v1.ts
위험: 복구 불가능한 영구 파일 삭제

/approve [once|session|always]  |  /reject [reason]
```
- 사용자 승인 범위를 명시하거나 `/reject`로 거절합니다. 기본 readline 입력에 Y/N 전용 승인 및 30초 자동 거절 규칙이 구현되어 있다고 가정하지 마십시오.

### 2.4 CLI 슬래시 커맨드 생태계
- `[<model> | <profile>]: Brain > ` 프롬프트 실시간 동적 표시.
- `/skills`: 13개 내장 도구군과 로드된 동적 도구/스킬 카탈로그를 조회합니다.
- `/goal <설명>`: 장기 자율 프로젝트를 5단계 마일스톤으로 분해하여 24/7 비서 큐에 자동 등록.
- `/tasks`: 24시간 비서 워커 가동 상태 및 태스크 큐 현황 조회.
- `/task <제목> | <내용>`: 백그라운드 태스크 수동 등록.
- `/briefing`: 최근 비서 업무 완료 브리핑 목록 조회.
- `/memory [atoms|policy|timeline|probe|snapshot|domains|guidance|reflect]`: LTM, `MemoryAtoms`, `memoryPolicy`, 크로스 채널 타임라인, 백업 및 `DomainLibrary` 도메인 교훈 조회·기록.
- `/profile [list|<id>]`: 에이전트 프로파일 전환.
- `/model [list|help|sync|endpoint|<id>]`: 활성 LLM 모델 조회·변경, 실시간 벤더 카탈로그 동기화 및 엔드포인트 관리.
- `/status`: 현재 세션, 메모리, 토큰 상태, **실시간 토큰 미터(`Token Meter:`)**, 통각 피로 및 호스트 자원 요약 출력.
- `/receipt [last|session [n]|call <id>|--json]`: 검증 가능한 실행 영수증, 정책 경계 결정, 변경 파일 및 재시도 체인 조회 (별칭: `/receipts`).
- `/identity [issue|list [--all]|bind <id>|unbind|revoke <id>]`: 스코프 제한 단기·개별 폐기형 Agent Identity 발급 및 세션 바인딩 (별칭: `/id`).
- `/doctor [--fix|--lock-integrity|--verify-integrity]`: 필수·선택 런타임, SQLite, API 및 SHA-256 무결성 락파일 점검.
- `/desktop [status|resources|snap|windows|focus|allow|hotkey|type|stop|resume|help]`: 원격 데스크톱 조종석 및 **컴퓨터 자원 모니터**(`resources`: CPU %, RAM, Brain RSS/Heap/WAL, 디스크 볼륨, 선택적 NVIDIA GPU/VRAM/온도, Top 5 RAM/CPU 프로세스).
- `/mcp catalog|install|list|tools|ping`: [외부 MCP 서버 연결 및 진단](MCP.md).
- `/locale en|ko|auto` 및 `/locale response en|ko|auto`: [표시·응답 언어의 독립 설정](I18N.md).
- `/approve [once|session|always]` & `/reject [사유]`: Tier 4 HITL 인터럽트 승인/거절.

---

## 3. Web UI Client 세부 설계 (`apps/cockpit/public/`)

Web UI는 일반 사용자 및 협업 환경을 위한 모던 SPA(Single Page Application) 대시보드 인터페이스입니다.

### 3.1 컴포넌트 계층 트리 (Component Hierarchy)
```
<AppLayout>
├── <TopHeader>
│   ├── <BrandLogo> (Brain Agent v2.0 배지)
│   ├── <ProfileSelector> (developer, game-developer, chat, reviewer)
│   ├── <ModelSelector> (gemini-3.8-flash, gemma4-26b)
│   ├── <HeaderButtons>
│   │   ├── <BtnSkillsModal> (🛠️ 도구 및 스킬 카탈로그 모달)
│   │   ├── <BtnTasksModal> (📋 24/7 비서 업무 큐 및 브리핑 모달)
│   │   └── <BtnHarness2Modal> (🧠 Harness² 도메인 라이브러리 모달)
│   ├── <SessionBadge> & <LiveTokenBadge> (실시간 누적 토큰 계량)
│   └── <ResetButton>
├── <MainChatWorkspace>
│   ├── <WelcomeCard>
│   │   └── <QuickTags> (/goal 3D 블렌더 착수, /skills, /tasks, /memory domains)
│   └── <MessageStream>
│       ├── <UserBubble>
│       └── <AgentBubble>
│           ├── <ThinkingAccordion> (사고 과정 접기/펼치기)
│           ├── <ToolInvocationCard> (도구 호출 파라미터 및 실행 상태)
│           └── <MessageMetaTags> (API Calls, 토큰 사용량)
├── <FloatingPromptDock>
│   └── <UserInputTextarea> & <BtnSend> (슬래시 커맨드 자동 인터셉션)
└── <Modals>
    ├── <HITLApprovalModal> (Tier 4 고위험 작업 승인/거절 팝업)
    ├── <SkillsCatalogModal> (7대 스킬 상세 액션 카드 그리드)
    ├── <AssistantTasksModal> (24/7 비서 태스크 큐 및 브리핑 원장)
    ├── <Harness2Modal> (8대 컴포넌트 및 도메인 지식 라이브러리)
    └── <ResourceMonitor> (`resource-monitor.js`: Mission Control `#ov-resources-card` + Remote Desktop `#desk-resource-strip`, `GET /v1/dashboard/resources`, `GET /v1/desktop/resources`, `GET /v1/dashboard/receipts`)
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
