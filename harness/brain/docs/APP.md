# Brain Application & Multi-Interface Framework Specification

---
- **문서 버전**: 2.0.0 (Enterprise Multi-Interface Architecture)
- **대상 계층**: `src/core/` (Core Orchestration & Runner), `src/cli/`, `src/server/`
- **선행 기반**: [`docs/HARNESS.md`](./HARNESS.md) (Core Execution Harness Engine)
- **핵심 목표**: 하네스 기반의 플러그형 에이전트 프로파일(Persona + Skills + Prompts) 조합 및 다중 채널(CLI, Web, API, Headless SDK) 유연 서빙
---

## 1. 개요 및 설계 철학 (Overview & Foundational Paradigm)

### 1.1 플랫폼의 정의
**Brain Application Framework**는 하네스(Harness)라는 강력한 실행·보안·컨텍스트 통제 엔진 위에 위치하는 **상위 조합 및 서빙 플랫폼(Composition & Serving Platform)**입니다.

하네스가 "단일 턴 추론과 도구 실행을 안전하게 통제하는 저수준 엔진"이라면, 애플리케이션 프레임워크는 다음을 수행합니다:
1. **역할(Persona), 스킬(Skills), 프롬프트(Templates), 가드레일(Guards)**을 레고 블록처럼 유연하게 패키징
2. 에이전트의 성격을 **전문가(Specialist), 캐릭터 챗(Character/Companion), 단순 유틸리티(Headless Tool)** 등 다목적으로 전환
3. 완성된 에이전트를 **CLI, Web UI, REST/WebSocket API, Node.js SDK** 등 어떤 접점(Interface)으로도 무봉합(Seamless)하게 제공

```
┌────────────────────────────────────────────────────────────────────────┐
│                   Multi-Channel Interface Layer                        │
│   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌─────────┐ │
│   │ CLI Terminal │   │  Web App UI  │   │ REST/WS API  │   │ SDK/Lib │ │
│   └──────┬───────┘   └──────┬───────┘   └──────┬───────┘   └────┬────┘ │
└──────────┼──────────────────┼──────────────────┼────────────────┼──────┘
           ▼                  ▼                  ▼                ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   Brain Application Orchestrator                       │
│ ────────────────────────────────────────────────────────────────────── │
│  • Agent Profile Registry (선언적 에이전트 정의)                        │
│  • Session & Multi-Turn State Manager                                  │
│  • Channel Protocol Normalizer (SSE, WebSocket, TTY 변환)              │
│  • Human-In-The-Loop (HITL) UI Interaction Broker                      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ profile.bind(session)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     Declarative Agent Profile                          │
│   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌─────────┐ │
│   │   Persona    │ + │  Skillbook   │ + │   Prompts    │ + │ Guards  │ │
│   │ (Tone/Rules) │   │ (Tool Manifest)  │ (Templates)  │   │(Safety) │ │
│   └──────────────┘   └──────────────┘   └──────────────┘   └─────────┘ │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ harness.execute(context)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                       BRAIN HARNESS CORE                               │
│              (10-Stage FSM, Zero-Trust, Token Compaction)              │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 선언적 에이전트 프로파일 규격 (Declarative Agent Profile)

에이전트는 하드코딩되지 않으며, 하나의 독립된 **선언적 매니페스트(`AgentProfile`)**로 정의됩니다.

### 2.1 에이전트 3대 아키타입 (Archetypes)

| 아키타입 | 대상 시나리오 | 프로토콜 형태 | 도구(Skills) | 반복 제어 (Loop) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Specialist (전문가)** | 코딩, 시스템 아키텍트, 보안 감사, 기획자 | 엄격한 XML (`<agent_response>`) | 파일, 쉘, 웹, Git 등 완전 인가 | 자율 다단계 ReAct (`MAX_ITERATIONS = 20`) |
| **2. Companion (캐릭터 챗)** | 페르소나 대화, 스토리텔러, 상담사 | 순수 자연어 / Markdown 또는 이모지 액션 | 도구 없음 (또는 감정/기억 조회 도구만 한정) | 단일 턴 즉시 대화 (`MAX_ITERATIONS = 1`) |
| **3. Utility (단순 도구)** | 번역기, 요약기, 포맷 파서, 코드 린터 | 구조화된 JSON 또는 순수 텍스트 | 없음 | 단일 턴 즉시 반환 (`MAX_ITERATIONS = 1`) |

### 2.2 Profile Manifest Schema (`profile.json`)
```json
{
  "profileId": "senior-fullstack-coder",
  "name": "시니어 풀스택 개발자",
  "version": "2.0.0",
  "archetype": "specialist",
  "description": "TypeScript/Node.js 아키텍처 설계 및 안전한 파일 수정 전문가",

  "persona": {
    "roleId": "coder",
    "tone": "concise, technical, defensive",
    "language": "ko",
    "instruction": "너는 엔터프라이즈 환경의 시니어 아키텍트다. 항상 방어적 프로그래밍을 준수하고 기존 코드를 훼손하지 마라."
  },

  "capabilities": {
    "skills": ["file", "shell", "git"],
    "toolRiskPolicy": {
      "file.deleteFileAsync": "require_approval",
      "shell.executeCommandAsync": "require_approval",
      "file.readFileAsync": "auto_approve"
    }
  },

  "prompts": {
    "systemProtocol": "brain-agent-xml-v2",
    "templates": ["code-generation", "code-edit", "make-plan"],
    "defaultTemplate": "code-edit"
  },

  "guards": ["safety", "coding"],

  "runtime": {
    "maxIterations": 20,
    "temperature": 0.2,
    "preferredModel": "gemini-1.5-pro",
    "fallbackModel": "gemini-1.5-flash",
    "streamEnabled": true
  }
}
```

---

## 3. 다중 채널 인터페이스 어댑터 (Multi-Channel Adapters)

동일한 하네스 코어와 에이전트 프로파일을 두고, 어댑터(Adapter)만 교체하여 어떤 환경에서도 동작하도록 설계합니다.

```
                  ┌───────────────────────────────┐
                  │    Core Engine & Harness      │
                  └──────────────┬────────────────┘
                                 │
     ┌───────────────────────────┼───────────────────────────┐
     ▼                           ▼                           ▼
[CLI Adapter]              [HTTP/WS API]              [Web Adapter]
 • Readline / Inquirer      • Express / Fastify        • React / Vue
 • ANSI Styling             • SSE (EventStream)        • Chat Bubble
 • Local Hotkeys (Ctrl+C)   • REST / Open-API          • HITL Approve Modal
 • Direct Stdout Stream     • WebSocket Duplex         • Markdown Renderer
```

### 3.1 1) CLI Adapter (`interfaces/cli/`)
- **역할**: 터미널 환경에서 개발자와 직접 대화하는 고성능 터미널 앱.
- **주요 기능**:
  - `Ink` 또는 ANSI 터미널 기반의 풍부한 UI (스피너, 진행률 바, 마크다운 렌더링).
  - `<thinking>` 태그 수신 시 회색 딤드(Dimmed) 텍스트 또는 접이식(Accordion) 표시.
  - Tier 4 고위험 작업 발생 시 터미널 상에서 `[Y/n]` 대화형 승인 프롬프트 즉시 출력.
  - 로컬 파일 실시간 드래그앤드롭 및 경로 자동 완성.

### 3.2 2) REST / SSE & WebSocket API Adapter (`interfaces/api/`)
- **역할**: 백엔드 서비스, 슬랙 봇, 외부 마이크로서비스 연동 게이트웨이.
- **엔드포인트 명세**:
  - `POST /v1/chat/completions`: 표준 스트리밍 엔드포인트 (SSE 표준 지원).
  - `POST /v1/sessions`: 세션 생성 및 초기 프로파일 바인딩.
  - `POST /v1/sessions/:id/approve`: HITL 인터럽트 작업에 대한 승인/거절 콜백.
  - `WS /v1/sessions/:id/stream`: 양방향 실시간 대화 및 중간 인터럽트 제어.

### 3.3 3) Web UI Adapter (`interfaces/web/`)
- **역할**: 일반 사용자 및 비개발자를 위한 웹 기반 대화형 인터페이스.
- **주요 기능**:
  - 채팅 버블 UI + 코드 하이라이팅 + 인라인 Diff 뷰어.
  - HITL 위험 작업 시 승인/거절 모달 팝업 및 보안 영향도 요약 카드 렌더링.
  - 프로파일 셀렉터 (전문가 코더 $\leftrightarrow$ 일본어 회화 튜터 $\leftrightarrow$ 보고서 작성기 원클릭 전환).

### 3.4 4) Embedded Headless SDK (`interfaces/sdk/`)
- **역할**: 다른 Node.js 라이브러리나 서버리스 함수에서 에이전트를 모듈로 호출.
```javascript
const { Brain } = require('@brain/core');

const agent = await Brain.create({ profile: 'senior-fullstack-coder' });
const response = await agent.run('src/auth.ts 파일의 토큰 만료 로직을 수정해줘');
console.log(response.output);
```

---

## 4. 런타임 프로파일 동적 스위칭 (Dynamic Profile Orchestration)

사용자는 단일 세션 내에서도 대화 맥락을 유지한 채 에이전트의 역할과 모드를 즉각 전환할 수 있습니다.

```
[User Session: sess-9012]
    │
    ├─► Mode 1: Planner (기획자 프로파일)
    │   "전체 마이크로서비스 아키텍처 계획을 세워줘"
    │   - 도구: 없음 (순수 추론 및 active_plan 수립)
    │
    ├─► Mode 2: Coder (코더 프로파일 전환) ──► /switch profile=coder
    │   "1단계 auth 서비스를 실제로 구현해줘"
    │   - 도구: 파일 생성, 쉘 실행, 패키지 설치
    │   - 컨텍스트 유지: Planner가 수립한 active_plan 상속
    │
    └─► Mode 3: Companion (캐릭터/상담 모드 전환) ──► /switch profile=mentor
        "오늘 작업한 코드의 장단점을 친절한 멘토처럼 피드백해줘"
        - 도구: 차단 (친절하고 격려하는 자연어 톤)
```

### 4.1 상태 상속 및 마이그레이션 규칙 (Context Inheritance)
프로파일이 전환되어도 세션의 **핵심 지식 캐시(`knowledge_cache`)**와 **진행 중인 작업 계획(`active_plan`)**은 보존됩니다:
1. `roleId` 및 시스템 프롬프트(페르소나)만 교체.
2. 새 프로파일의 `capabilities.skills`에 따라 도구 라이브러리 인가 목록 동적 재구성.
3. 이전 프로파일에서 도출된 `working_memory`는 유지되어 맥락 연속성 보장.

---

## 5. Human-In-The-Loop (HITL) UI 상호작용 브로커 (Interaction Broker)

하네스가 Tier 4 작업으로 인해 `FROZEN_AWAITING_APPROVAL` 상태로 전환되었을 때, 이를 각 인터페이스의 고유한 UX로 중계하는 브로커 설계입니다.

```
 ┌────────────────────────────────────────────────────────┐
 │            Harness Core (Tier 4 Interrupted)           │
 │       payload: { tool: 'deleteFile', path: '...' }     │
 └───────────────────────────┬────────────────────────────┘
                             │ emit('interrupt', payload)
                             ▼
 ┌────────────────────────────────────────────────────────┐
 │           Channel Interaction Broker (중계기)          │
 └───────┬───────────────────┼────────────────────┬───────┘
         │                   │                    │
         ▼                   ▼                    ▼
  [CLI Adapter]       [REST/SSE API]       [Web Client]
   Interactive         SSE Event:           Real-time Modal:
   Prompt (y/N)        "awaiting_approval"  [승인] [거절]
         │                   │                    │
         └───────────────────┼────────────────────┘
                             │ user decision (Approved/Denied)
                             ▼
 ┌────────────────────────────────────────────────────────┐
 │              harness.resume(token, result)             │
 └────────────────────────────────────────────────────────┘
```

---

## 6. 디렉토리 구조 제안 (Major Architecture Tree)

```
brain/
├── config/                  # 전역 설정 및 보안 정책
│   └── harness-policy.json
├── docs/                    # 아키텍처 및 시스템 사양 문서
│   ├── HARNESS.md           # 하네스 코어 사양서
│   ├── APP.md               # [본 문서] 애플리케이션 & 멀티 인터페이스 사양서
│   └── GUARDS.md            # 가드레일 사양서
├── harness/                 # 하네스 코어 엔진 (10-Stage FSM)
│   ├── index.js             # HarnessCore 인터페이스
│   ├── state-machine.js     # 10단계 상태 머신 전이 제어
│   ├── budgeter.js          # 컨텍스트 버짓 및 4단계 컴팩션
│   └── hitl-broker.js       # 세션 동결 및 재개 인터럽트 관리
├── profiles/                # 선언적 에이전트 프로파일 매니페스트
│   ├── coder/profile.json   # 시니어 개발자 프로파일
│   ├── architect/profile.json # 시스템 설계자 프로파일
│   ├── companion/profile.json # 캐릭터 챗/멘토 프로파일
│   └── utility/profile.json # 단발성 요약/변환 도구 프로파일
├── guards/                  # 보안 가드레일 (safety.md, coding.md, interceptor)
├── skillbook/               # 도구 라이브러리 (file, shell, git 등)
├── interfaces/              # 다중 채널 어댑터 레이어
│   ├── cli/                 # 터미널 TTY 인터페이스
│   ├── api/                 # Express/Fastify REST & SSE/WebSocket 서버
│   └── web/                 # 웹 클라이언트 연동 어댑터
└── core/                    # 세션 및 오케스트레이션 엔진
    ├── session.js           # 세션 라이프사이클 관리
    ├── orchestrator.js      # 프로파일 로딩 및 하네스 바인딩
    └── runner.js            # 최상위 통합 실행기
```