# 🧠 BRAIN Harness Project Architecture & Technical Specification

> **Brain Harness**는 LLM(대형 언어 모델)의 자율 추론과 외부 도구(Tool) 실행을 제어·통제하는 **에이전트 하네스(Agent Harness) 프레임워크**입니다.  
> 엄격한 XML 기반 통신 규약(Brain Agent XML Protocol v2.3.0), 다중/병렬 도구 호출(Parallel Tool Calling), 실시간 추론 스트리밍(`<thinking>`), 다계층 가드레일(Guardrails), 피드백 자가 교정 루프, 모듈식 스킬북, 멀티 모델 프로바이더, 그리고 Telegram/IPC 기반의 배포 게이트웨이를 제공합니다.

> **[2026-11 Production Release v2.3.0]**: 
> - **Parallel Tool Calling**: 단일 턴 내 다중 `<tool_call>` 배치 실행 지원 (`Promise.all` 동시성 확보 및 턴 고갈 방지).
> - **Transparent Thinking**: 중간 진행 상황과 계획을 `<thinking>` 태그로 분리하여 CLI/UI 스피너에 실시간 브로드캐스팅.
> - **Single-Shot Directory Overview**: `file.inspectDirectoryOverview`를 통한 프로젝트 트리 및 핵심 파일 프리뷰 원샷 분석.
> - **Dynamic Workspace Binding**: Hermes 표준 CWD 격리 해제, `-C` / `--workspace` CLI 플래그 및 `/cd`, `/pwd`, `/workspace` 슬래시 커맨드 탑재.
> - **Coding & Archiving Guardrails**: 프로젝트 분석 시 루트 `BRAIN.md` 지속 아카이빙 의무화, Git 커밋 규율, TDD 워크플로우 명시.
> - **Resilient Model Routing**: Quota Exhaustion(429) 회피 및 안정적 Fallback 체인 구축, Shell Polling 서킷 브레이커 탑재.

---

## 📑 목차
1. [프로젝트 개요 (Overview)](#1-프로젝트-개요-overview)
2. [전체 시스템 아키텍처 (Architecture Diagram)](#2-전체-시스템-아키텍처-architecture-diagram)
3. [핵심 모듈 상세 분석 (Component Deep Dive)](#3-핵심-모듈-상세-분석-component-deep-dive)
   - [3.0 Kernel & Extension Core (`src/kernel/`, `src/plugins/`)](#30-kernel--extension-core-srckernel-srcplugins) ← NEW
   - [3.0b Command Registry & Domain Handlers (`src/commands/`)](#30b-command-registry--domain-handlers-srccommands) ← NEW
   - [3.0c Protocol Layer (`protocol/`)](#30c-protocol-layer-protocol)
   - [3.0d Context Manager (`core/context.js`)](#30d-context-manager-corecontextjs)
   - [3.1 Decomposed Engine Pipeline & Runner (`src/core/engine/`, `src/core/execution/`)](#31-decomposed-engine-pipeline--runner-srccoreengine-srccoreexecution) ← REFACTORED
   - [3.2 Harness Core (`harness/`)](#32-harness-core-harness)
   - [3.3 Guards (`guards/`)](#33-guards-guards)
   - [3.4 PromptBook & Templates (`prompts/`)](#34-promptbook--templates-prompts)
   - [3.5 Profile & Unified Role Architecture (`config/profiles/`)](#35-profile--unified-role-architecture-configprofiles--srccoreskillsorchestratorts)
   - [3.6 Agent-Tools System & Middleware Pipeline (`src/agent-tools/`, `src/core/middleware/`)](#36-agent-tools-system-srcagent-tools)
   - [3.7 Resilient Model Management Subsystems (`src/models/`: CircuitBreaker, TpmPacer, FallbackRouter)](#37-model-management-srcmodels--configmodelsjson) ← REFACTORED
   - [3.8 State Management (`src/infra/state/`)](#38-state--cache-management-state-cache)
   - [3.9 24/7 Autonomous Secretary, TaskStore & CronScheduler (`src/core/tasks/`)](#39-gateway--daemon-system-gateway-scripts-deploy) ← REFACTORED
   - [3.10 Gateway & Daemon System (`src/gateway/`)](#310-cli--ui-interface-src)
   - [3.11 CLI & UI Interface (`src/cli/`, `src/server/`)](#311-type-system-types)
   - [3.12 Type System (`types/`)](#312-centralized-paths--atomic-file-io)
   - [3.13 Centralized Paths & File I/O (`src/infra/paths.ts`, `src/infra/fs-utils.ts`)](#312-centralized-paths--atomic-file-io)
   - [3.14 Structural Singletons & Service Container](#314-structural-singletons--service-container-srckernelcontainerts) ← NEW
4. [Brain Agent XML Protocol v2.3.0 규격](#4-brain-agent-xml-protocol-v230-규격)
5. [엔드-투-엔드 실행 흐름 (Execution Lifecycle)](#5-엔드-투-엔드-실행-흐름-execution-lifecycle)
6. [프로젝트의 강점 및 설계적 가치 (Strengths)](#6-프로젝트의-강점-및-설계적-가치-strengths)
7. [개선 과제 및 고도화 로드맵 (Improvements & Roadmap)](#7-개선-과제-및-고도화-로드맵-improvements--roadmap)
8. [배포 및 다중 환경 설치 가이드 (Hermes-Style Deployment)](#8-배포-및-다중-환경-설치-가이드-hermes-style-deployment) ← NEW

---

## 1. 프로젝트 개요 (Overview)

| 항목 | 세부 내용 |
| :--- | :--- |
| **프로젝트명** | `brain` (Brain Harness System) |
| **버전** | 2.0.0 (Protocol v2.3.0 & Hermes Deployment) |
| **런타임 / 언어** | Node.js >= 20.0.0, TypeScript, Fast-XML-Parser, Zod |
| **지원 모델** | Google GenAI (Gemma 4 31B, Gemini 3.1 Flash Lite, Gemma 4 26B), NVIDIA NIM (GLM 5.2, DeepSeek V4 Pro) 등 |
| **핵심 목적** | LLM 에이전트의 환각 및 규격 이탈 방지, 가드레일 기반 피드백 자가 교정, 안전한 로컬 스킬 실행, 텔레그램 승인 기반 CI/CD 게이트웨이 제공 |

---

## 2. 전체 시스템 아키텍처 (Architecture Diagram)

```mermaid
flowchart TD
    User([사용자 / CLI / Web / Telegram / External NPM]) --> Entry[Main Entry / Gateway]

    subgraph Kernel_Layer ["커널 & 확장성 레이어 (src/kernel/, src/plugins/)"]
        Container["src/kernel/container.ts (ServiceContainer)"]
        EventBus["src/kernel/event-bus.ts (EventBus)"]
        PluginLoader["src/plugins/loader.ts (PluginLoader)"]
        Contracts["src/kernel/contracts/ (Lifecycle & Interfaces)"]
    end
    
    subgraph UI_Layer ["인터페이스 & 커맨드 레이어 (src/cli, src/commands, src/server, src/gateway)"]
        Entry --> CLI["src/cli/ (main.ts & cli-handlers.ts)"]
        Entry --> WebServer["src/server/ (server.ts & web/ SPA)"]
        Entry --> GW_Service["src/gateway/ (daemon.ts & providers/)"]
        CLI --> CmdRegistry["src/commands/ (CommandRegistry & Domains)"]
        WebServer --> CmdRegistry
        GW_Service --> CmdRegistry
    end

    subgraph Core_Execution ["코어 실행 & 파이프라인 레이어 (src/core/)"]
        CmdRegistry --> CoreRunner["src/core/execution/runner.ts"]
        CoreRunner --> AgentLoop["src/core/engine/agent-loop.ts"]
        AgentLoop --> PlanCoordinator["src/core/engine/plan-coordinator.ts"]
        AgentLoop --> ResponseDispatcher["src/core/engine/response-dispatcher.ts"]
        CoreRunner --> CoreEngine["src/core/execution/engine.ts (Facade)"]
        
        CoreEngine --> ContextBudget["src/core/context/budget/ (TokenEstimator, SlotInspector)"]
        CoreEngine --> MemorySub["src/core/memory/ (LTM, domain-library, artifact)"]
        CoreEngine --> SkillsSub["src/core/skills/ (loader, installer, orchestrator)"]
        CoreEngine --> TasksSub["src/core/tasks/ (assistant, cron-scheduler, task-store)"]
    end

    subgraph Harness_Layer ["하네스 통제 & 회복 레이어 (src/harness/, src/models/)"]
        AgentLoop --> HarnessCore["src/harness/index.ts (HarnessCore)"]
        HarnessCore --> PromptBook["src/prompts/ (PromptBook)"]
        HarnessCore --> ModelManager["src/models/index.ts (ModelManager Facade)"]
        ModelManager --> CircuitBreaker["src/models/circuit-breaker.ts"]
        ModelManager --> TpmPacer["src/models/tpm-pacer.ts"]
        ModelManager --> FallbackRouter["src/models/fallback-router.ts"]
        HarnessCore --> Interceptor["src/guards/output-interceptor.ts"]
        Interceptor -.->|피드백 재귀 교정 루프| HarnessCore
    end

    subgraph Security_Guard_Layer ["가드레일 & 보안 레이어 (src/guards/ & config/guards/)"]
        Interceptor --> PolicyConfig["config/harness-policy.json"]
        Interceptor --> ZodSchema["src/guards/agent-schema.ts & src/protocol/"]
        Interceptor --> SafetyRules["config/guards/ (safety.md, agent.md, coding.md)"]
    end

    subgraph Execution_Modules ["도구 실행 & 인프라 (src/agent-tools/, src/core/middleware/, src/infra/)"]
        PromptBook --> StandardSkills["skills/ (Standard SKILL.md packages)"]
        PromptBook --> ToolPipeline["src/core/middleware/ (ToolPipeline & Interceptors)"]
        ToolPipeline --> SkillRegistry["src/agent-tools/ (Core Tools: file, shell, etc.)"]
        CoreEngine --> StateMgr["src/infra/state/ (Session Store)"]
        CoreEngine --> CentralPaths["src/infra/paths.ts (Unified Paths)"]
        CoreEngine --> FsUtils["src/infra/fs-utils.ts (Atomic File I/O)"]
    end
```

---

## 3. 핵심 모듈 상세 분석 (Component Deep Dive)

### 3.0 Kernel & Extension Core (`src/kernel/`, `src/plugins/`)
* **`src/kernel/registry.ts` (`Registry<T>`)**:
  - 제네릭 기반의 O(1) 키-값 등록기. 명시적 중복 감지 및 덮어쓰기(`override`) 옵션을 제공하여 플러그인과 도메인 확장의 안전한 등록 지원.
* **`src/kernel/event-bus.ts` (`EventBus`)**:
  - 모듈 간 결합도를 낮추는 이벤트 기반 발행/구독(Pub/Sub) 버스.
  - 시스템 라이프사이클 이벤트(`session:started`, `tool:before_execute`, `tool:after_execute`, `model:switch`, `error`) 디스패치 지원.
* **`src/kernel/container.ts` (`ServiceContainer`)**:
  - 의존성 주입(IoC) 및 인스턴스 라이프사이클 제어 컨테이너.
  - `registerSingleton`, `registerTransient`, `registerInstance` 지원 및 `TOKENS`를 통한 표준 컴포넌트 접근 제공.
* **`src/plugins/loader.ts` (`PluginLoader`)**:
  - 인메모리 플러그인, 로컬 디렉터리 기반 플러그인, 외부 npm 패키지 플러그인(`brain-plugin-*`) 동적 로딩 및 언로드 지원.

---

### 3.0b Command Registry & Domain Handlers (`src/commands/`)
* **`src/commands/registry.ts` (`CommandRegistry`)**:
  - 기존 1,683라인의 모놀리식 if-else 슬래시 커맨드 분기(`slash-commands.ts`)를 선언적 라우팅 레지스트리로 완전 리팩토링.
* **도메인별 분할 핸들러**:
  - `src/commands/system.ts`: 시스템 제어 커맨드 (`/setup`, `/config`, `/clear`, `/help`).
  - `src/commands/model.ts`: AI 모델 및 API 키 커맨드 (`/key`, `/model`, `/preset`).
  - `src/commands/session.ts`: 세션, 프로파일 및 플랜 커맨드 (`/profile`, `/switch`, `/status`, `/plan`, `/scene`, `/persona`).
  - `src/commands/task.ts`: 24/7 태스크 및 크론 커맨드 (`/approve`, `/reject`, `/tasks`, `/task`, `/briefing`, `/cron`, `/goal`, `/project`).
  - `src/commands/memory.ts`: 장기 기억 및 연대기 커맨드 (`/memory`, `/memories`, `/remember`, `/forget`, `/chronicle`).
  - `src/commands/skill.ts`: 스킬 에코시스템 커맨드 (`/skills`, `/skill-install`, `/skill-uninstall`).
  - `src/commands/gateway.ts`: 게이트웨이 및 원격 통신 커맨드 (`/logs`, `/data`, `/harness2`, `/gate`).

---

### 3.1 Decomposed Engine Pipeline & Runner (`src/core/engine/`, `src/core/execution/`)
* **`src/core/execution/engine.ts` (`BrainEngine` Facade)**:
  - 1,093라인 모놀리스에서 500여 라인의 순수 퍼사드(Facade)로 슬림화되어 하위 호환성을 100% 유지.
  - `getInstance()` 구조적 싱글톤 지원.
* **`src/core/engine/agent-loop.ts` (`AgentLoop`)**:
  - Reasoning $\rightarrow$ Action $\rightarrow$ Observation 반복 루프 및 모델 escalation, 안전 거절 소프트 랜딩 조율.
* **`src/core/engine/plan-coordinator.ts` (`PlanCoordinator`)**:
  - 3단계 자율 기획(Make-Plan) 생성 및 순차 단계별 자율 실행 전담.
* **`src/core/engine/response-dispatcher.ts` (`ResponseDispatcher`)**:
  - 단일 책임 원칙(SRP)에 입각하여 `tool_call`, `partial_response`, `final_response`, `error_response` 결과 디스패치 전담.

---

### 3.2 Harness Core & Feedback Loop (`harness/`)
* **`harness/index.js` (`HarnessCore`)**:
  - 시스템의 핵심 통제 파이프라인.
  - **동적 프롬프트 조립**: `promptBook.compose()`를 호출하여 `Role + Guards + Skills + Template + UserInput`을 통합.
  - **자가 교정 피드백 루프 (Self-Correction Loop)**:
    1. `modelManager.generate()`를 통해 모델 출력 획득.
    2. `outputInterceptor.intercept()`로 보안 검사 및 XML 스키마 적합성 검증.
    3. 규격 위반 시 즉시 에러를 사용자에게 노출하지 않고, 위반 원인(`breachReason`)과 이전 출력본을 담은 피드백 프롬프트(`_composeFeedbackPrompt`)를 동적으로 조립하여 모델에 재전송(최대 `max_retry_count` 회, 기본 3회).
    4. 재시도 간 백오프(`backoff_delay_ms`)를 적용하고, 한계 초과 시 안전하게 서킷 브레이킹(Circuit Break) 발생.

---

### 3.3 Guards & Protocol Validation (`guards/`)
* **`guards/agent-schema.js`**:
  - Zod 기반의 Brain Agent XML Protocol v2.0.0 정식 검증기.
  - `fast-xml-parser`를 1차로 사용하고, 파싱 실패 시 정규식 기반 폴백(`parseAgentXmlFallback`) 제공.
  - 단방향 규칙 강제: 모델은 결코 `<tool_result>`를 생성할 수 없으며, 엔진은 `<tool_call>`을 발신하지 않음.
  - `<tool_result>` 내에 컨텍스트 압축을 위한 `summary` 필수 필드 강제.
* **`guards/output-interceptor.js` (`OutputInterceptor`)**:
  - 1단계: **글로벌 보안 검사** (`config/harness-policy.json` 기반 `rm -rf`, `chmod 777`, 탈옥 키워드 등 차단).
  - 2단계: **XML 스키마 & 방향성 검증** (`_checkXmlSchema`, Zod schema 매핑).
  - 3단계: **역할별 포맷 검증** (`require_xml_format`, `enforce_tags`, `require_json_format` 등).
* **`guards/safety.md`**:
  - 프로젝트 루트 외부 파일 조작(Path Traversal `../`) 금지, OS/네트워크 변조 명령어 차단, 환경변수/API 키 노출 방지 등 보안 수칙 정의.

---

### 3.4 PromptBook & Templates (`prompts/`)
* **`prompts/index.js` (`PromptBook`)**:
  - LLM 컨텍스트 최적화를 위해 `<SYSTEM>`과 `<USER>` 영역을 명확히 분리:
    - `<SYSTEM>`: `<GUARDRAILS>` + `<ROLE>` + `<SKILL LIBRARY>`
    - `<USER>`: `<TEMPLATE>` + `<USER INPUT>`
  - 현재 활성화된 역할(`role.skills`)에 포함된 스킬들의 Manifest만 필터링하여 시스템 프롬프트에 자동 주입.
* **`prompts/templates/`**:
  - `code-generation.txt`: 코드 생성 기본 지침.
  - `code-edit.txt`: 코드 수정 및 패치 지침.
  - `make-plan.txt`: 다단계 태스크 해결을 위한 단계별 플랜 수립 XML 템플릿.

---

### 3.5 Unified Profile Architecture (`config/profiles/` & `src/core/skills/orchestrator.ts`)
* **단일 선언적 원천 프로파일 체계 (`config/profiles/`)**:
  - 기존의 분산된 `Role` 개념을 `Profile`로 완전 통합하여 `config/profiles/`를 단일 선언적 원천으로 승격.
  - 제공 프로파일: `developer`, `architect`, `reviewer`, `chat`, `game-developer` 및 캐릭터 프로파일(`character-elena`, `character-nova`, `character-bori`).
  - 각 프로파일 JSON은 페르소나 지시문(`instruction`, `context`, `constraints`, `traits`, `character`)과 역량 도구셋(`tools`, `skills`, `standardSkills`, `defaultSkill`, `guards`, `runtime`)을 완전히 캡슐화.
* **`ProfileOrchestrator` (`src/core/skills/orchestrator.ts`)**:
  - 프로파일 디스커버리, 런타임 캐싱, 세션 바인딩 및 동적 전환(Dynamic Switching)을 총괄.
  - 레거시 롤 별칭(`coder` ➔ `developer`, `manager` ➔ `architect`, `tester` ➔ `reviewer`)을 런타임에서 안전하게 해석.

---

### 3.6 Agent-Tools System (`src/agent-tools/`)
* **`src/agent-tools/index.ts`**:
  - 동적 도구 디스커버리 및 실행기.
  - `src/agent-tools/` 내의 도구 폴더를 스캔하여 구현 파일(`index.ts`)과 도구 명세 선언 파일(`skill.json`)을 병합 등록.
* **내장 원자적 도구**:
  - **`file`**: `readFileAsync`, `writeFileAsync`, `appendFileAsync`, `deleteFileAsync`, `fileExistsAsync` 등 경로 격리 비동기 파일 I/O.
  - **`shell`**: `executeCommandAsync`, `executeCommand` (백그라운드 프로세스, 타임아웃, 비동기 세션 제어).
  - **`editor`**: `grepSearchAsync`, `replaceInFileAsync`, `executeSnippetAsync` (정밀 검색 및 퍼지 코드 패처, 인라인 REPL).
  - **`git`**: `getStatusAsync`, `commitAsync` (`--no-gpg-sign`), `getDiffAsync`, `getLogAsync`, `createBranchAsync`.
  - **`web`**: `searchWebAsync`, `fetchUrlContentAsync`, `downloadFileAsync` (실시간 검색 및 스크래핑).
  - **`system`**: `getDiagnosticsAsync`, `checkPortAsync`, `checkDependenciesAsync` (환경 진단).
* **표준 JSON Schema**:
  - 각 도구는 `skill.json`을 도구 구현체와 함께 위치(Co-location)시켜 파라미터 타입, 필수값, 리스크 티어(`riskTier`)를 선언.
* **하위 호환성 브릿지**:
  - `src/skillbook.ts`를 제공하여 레거시 `require('../skillbook')` 호출과 100% 호환.

---

### 3.7 Resilient Model Management Subsystems (`src/models/` & `config/models.json`)
* **`src/models/index.ts` (`ModelManager` Facade)**:
  - 설정 파일 기반(`config/models.json`)의 멀티 LLM 공급자 추상화 및 `getInstance()` 구조적 싱글톤 지원.
  - 서킷 브레이킹, TPM 속도 제어, 폴백 체인 처리를 전담 하위 클래스에 위임하여 높은 유지보수성과 단일 책임 원칙(SRP) 준수.
* **`src/models/circuit-breaker.ts` (`CircuitBreaker`)**:
  - 모델별 오류 발생 횟수 추적, 쿨다운 타이머, Half-Open 복구 상태 머신 캡슐화.
* **`src/models/tpm-pacer.ts` (`TpmPacer`)**:
  - 60초 슬라이딩 윈도우 기반 실시간 분당 토큰 소비율(TPM) 추적 및 초과 시 조기 대기/서킷 제어로 429 Quota Exhaustion 원천 차단.
* **`src/models/fallback-router.ts` (`FallbackRouter`)**:
  - Gemini ➔ Gemma ➔ NVIDIA NIM ➔ OpenRouter 간 다단계 폴백 체인 조정 및 회복 가능 오류(429, 503, 모델 과부하) 자동 우회.
* **`config/models.json`**:
  - `default`: 기본 모델 ID (`gemma-4-26b`)
  - `stages`: 단계별 모델 매핑 (`planner`, `worker`, `verifier`)
  - `specialized`: 작업 특화 라우팅 (`image`, `coding`, `reasoning`, `fast`, `blender`)
  - `endpoints`: Google GenAI, OpenRouter, OpenAI, NVIDIA NIM, Ollama API 설정
* **어댑터 구조 (`src/models/providers/`)**:
  - `google.ts`: 최신 `@google/genai` SDK 사용, Vertex AI 및 일반 API Key 모드 지원.
  - `openai.ts`: OpenAI 및 호환 규격(OpenRouter, NVIDIA NIM, Ollama) 엔드포인트 연동.

---

### 3.8 State & Cache Management (`state/`, `cache/`)
* **`state/index.js` (`StateManager`)**:
  - 세션 기반 파일 스토리지(`data/sessions/{sessionId}.json`) 및 `getInstance()` 싱글톤 지원.
  - 세션 객체 구조:
    - `sessionId`: 세션 식별자
    - `history`: 사용자 및 AI 상호작용 이력 (최신 3턴 슬라이딩 윈도우 인젝션)
    - `context`: 현재 역할(`currentRole`), 템플릿(`currentTemplate`), 활성 모델(`activeModel`), 플랜 모드 활성화 여부(`activeTask`), 지식 캐시(`taskContext`), 동적 컨텍스트 레이어(`context_layer`)
    - `metadata`: 생성일, 버전, 플랫폼 정보
    - `settings`: `autoSave`, `debugMode`
* **`cache/index.js` (`CacheManager`)**:
  - **JSON 직렬화 안전성 보장**: 순수 `Array`와 plain `Object`를 사용하여 `JSON.stringify` / `JSON.parse` 시 데이터 유실 및 직렬화 손상 원천 차단.
  - **워킹 메모리 자동 동기화 (`updateCacheFromOutput`)**: 모델 출력의 `<task_goal>`, `<discovered_assets>`, `<cache_update asset="...">` 태그를 정규식으로 감지하여 목표, 발견 자산, 처리 완료 자산, 자산별 분석 요약(Findings)을 세션에 실시간 누적.
  - **XML 컨텍스트 주입 (`buildXmlContext`)**: 축적된 지식 캐시를 `<knowledge_cache>` 태그로 변환하여 프롬프트의 `<user_request>`에 동적으로 주입.
  - **라이프사이클 정제 및 전파 방지**:
    - 태스크 완료(`<final_response>`) 시 이전 태스크의 잔여 계획(`active_plan`) 및 워킹 메모리를 초기화하여 다음 턴의 환각 방지.
    - 툴 실행 루프 중 `currentHistory`에는 원본 결과 전체가 아닌 압축 요약(`<tool_observation>`)만 기록하여 컨텍스트 윈도우 폭발 방지.
    - `/clear` 및 `/init` 호출 시 히스토리뿐만 아니라 `context_layer`, `activePlan`, `workingMemory`, `taskContext`를 완전 초기화.

---

### 3.9 24/7 Autonomous Secretary, TaskStore & CronScheduler (`src/core/tasks/`)
* **`src/core/tasks/assistant.ts` (`AssistantEngine` Facade)**:
  - 24시간 자율 비서 엔진: 백그라운드 워커 타이머, HITL 승인 중재, 다중 채널(텔레그램, 웹훅) 결과 발송.
  - `getInstance()` 구조적 싱글톤 지원.
* **`src/core/tasks/task-store.ts` (`TaskStore`)**:
  - SQLite WAL(Write-Ahead Logging) 모드 기반의 고성능 멀티 프로세스 동시성 영속화 엔진.
  - 태스크 큐 및 브리핑 트랜잭션 안전성 보장.
* **`src/core/tasks/cron-scheduler.ts` (`CronScheduler`)**:
  - Hermes 호환 크론잡 스케줄링, 서킷 브레이커, 일시중지/재개 및 절전 모드 복귀 시 `rescheduleMissedCrons` catch-up 복구 전담.

---

### 3.10 Gateway & Daemon System (`gateway/`, `scripts/`, `deploy/`)
* **`gateway/index.js` (`HarnessGateway`)**:
  - **CI/CD 배포 게이트 승인 워크플로우**: 배포 파이프라인의 중단/승인/거절을 Telegram 메신저에서 인라인 버튼으로 직접 처리.
  - **크로스 플랫폼 IPC 서버 지원**:
    - Windows: Named Pipe (`\\.\pipe\harness-gateway-sock`)
    - Linux/POSIX: Unix Domain Socket (`data/gateway/gateway.sock`)
  - **GateStore (`gateway/gateStore.js`)**: 배포 게이트 상태 JSON 저장 및 변경 감사 로그(`data/gateway/approvals/`) 영구 보관.
  - **HarnessClient (`gateway/harnessClient.js`)**: 승인/거절 시 Harness.io REST API를 호출하여 파이프라인 재개.
* **`scripts/run_gateway.js`**:
  - 데몬 프로세스 러너: Windows Service(또는 NSSM), Linux systemd(`brain-harness-gateway.service`)와 상호작용하며 백그라운드 구동, PID 관리, 로그 수집 수행.

---

### 3.11 CLI & UI Interface (`src/cli/`, `src/server/`)
* **`src/cli/main.ts`**:
  - 대화형 CLI 메인 루프 (Readline 기반).
  - 슬래시 명령어(`/`) 감지 및 Runner 핸들러 위임.
* **`src/cli/cli-handlers.ts`**:
  - 선택형 `/setup`, `/key`, `/preset`, `/pipeline`, `/specialize` 등 현대적 CLI 커맨드 및 `/help` 카테고리 매뉴.
* **`src/cli/ui.ts`**:
  - ANSI 색상 기반의 터미널 가독성 향상 헬퍼 (스피너, Thinking 알림, 실행 결과 포맷팅 등).
* **`src/server/server.ts` & `src/server/web/`**:
  - Web UI SPA 대시보드 및 REST API / SSE 스트리밍 게이트웨이 (`http://localhost:3199`).

---

### 3.12 Type System (`types/`)
* **루트 전용 타입 정의 레이어 (`types/`)**:
  - `src/` 외부 루트 디렉터리에 위치하여 소스 빌드 산출물과 완전 격리.
  - `types/session.d.ts`: 세션, 컨텍스트 레이어, 워킹 메모리, 히스토리 DTO 정의.
  - `types/harness.d.ts`: Harness² 8대 컴포넌트(c1..c8) 및 프로파일 인터페이스.
  - `types/protocol.d.ts`: XML 프로토콜 v2.0.0 요청/응답 스키마.
  - `types/skill.d.ts`: 표준 스킬 및 메타데이터 타입 규격.
  - `types/index.d.ts`: 통합 re-export 진입점. `tsconfig.json` path mapping(`"types": ["types/index.d.ts"]`)을 통해 전체 모듈에서 `from 'types'`로 단일 참조.

---

### 3.13 Centralized Paths & Atomic File I/O
* **`src/infra/paths.ts` (`PATHS`)**:
  - 상위 탐색(`findProjectRoot`)으로 패키지 루트를 동적 감지하여 `../../` 상대경로 하드코딩 완전 제거.
  - `.brain`, `data`, `config`, `profiles`, `types`, `skills` 등 시스템 전반의 단일 진실 공급원(Single Source of Truth) 역할.
* **`src/infra/fs-utils.ts`**:
  - Windows 파일 락(`EPERM`) 방어 로직이 내장된 원자적 JSON 쓰기(`writeJsonAtomic`).
  - 안전한 디렉터리 보장(`ensureDir`), 안전한 읽기(`readJson`), JSON 복제/파싱 유틸리티 통합.

---

### 3.14 Structural Singletons & Service Container (`src/kernel/container.ts`)
* **구조적 싱글톤 (`getInstance()`)**:
  - `PathGuard`, `StateManager`, `ModelManager`, `ConfigManager`, `ContextBudgetManager`, `BrainEngine`, `BrainRunner`, `AssistantEngine`, `ServiceContainer`에 일관된 `static getInstance()` 구현.
* **`ServiceContainer` & `TOKENS`**:
  - 중앙 IoC 컨테이너를 통해 테스트 및 런타임 환경에서 인스턴스 모킹 및 생명주기 관리 용이성 극대화.
  - `TOKENS.ModelManager`, `TOKENS.BrainEngine` 등 타입 안전한 토큰 바인딩.

---

## 4. Brain Agent XML Protocol v2.0.0 규격

Brain Harness는 모든 LLM 응답을 **엄격한 XML 스키마**로 통제합니다.

### 루트 태그 및 구조
```xml
<agent_response>
  <!-- 1. 상태 레이어 (선택) -->
  <context_layer>
    <user_answer>사용자 입력</user_answer>
    <chat_summary>대화 요약</chat_summary>
    <working_memory>
      <item>진행 상황 및 블로커</item>
    </working_memory>
    <active_plan>
      <step id="1" done="true">기존 코드 분석</step>
      <step id="2" done="false">테스트 작성</step>
    </active_plan>
  </context_layer>

  <!-- 2. 추론 스크래치패드 (사용자에게 숨김) -->
  <thinking>
    내부 추론 과정 (Chain-of-Thought)
  </thinking>

  <!-- 3. 액션 (다음 중 반드시 1개 선택) -->
  
  <!-- Case A: 도구 실행 요청 (Model -> Engine) -->
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "src/main.js"}</args>
    <request_id>req-12345</request_id>
  </tool_call>

  <!-- Case B: 도구 실행 결과 (Engine -> Model Only) -->
  <tool_result>
    <request_id>req-12345</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output>파일 내용...</output>
    <summary>src/main.js 파일 읽기 완료 (84라인)</summary>
    <tokens_used>0</tokens_used>
    <execution_ms>12</execution_ms>
  </tool_result>

  <!-- Case C: 스트리밍 / 중간 진행 상태 알림 -->
  <partial_response>
    진행 중인 작업 내용 요약
  </partial_response>

  <!-- Case D: 최종 완료 응답 (사용자 노출) -->
  <final_response>
    최종 완료된 결과 및 안내
  </final_response>

  <!-- Case E: 규격 위반 또는 에러 응답 -->
  <error_response>
    <code>SCHEMA_VIOLATION</code>
    <message>필수 태그 누락</message>
    <retry_with>
      <skill>file</skill>
      <skillName>readFileAsync</skillName>
      <args>{"filePath": "..."}</args>
    </retry_with>
  </error_response>
</agent_response>
```

## 4. Brain Agent XML Protocol v2.0.0 규격 및 100% XML 송수신 아키텍처

Brain Harness는 모든 상호작용(시스템 프롬프트, 도구 선언, 유저 요청, 피드백, 자가 교정, 계획 수립)을 **100% 순수 XML 규격**으로 통제합니다.

### 4.1 시스템 및 스킬 라이브러리 XML 규격
`PromptBook`을 통해 모델에게 제공되는 시스템 프롬프트는 도구 스펙까지 완벽하게 XML로 제공됩니다:
```xml
<system>
  <protocol version="2.0.0">Brain Agent XML Protocol</protocol>
  <guardrails>
    [SECURITY MANDATE] ...
  </guardrails>
  <role>
    <name>Expert Coder</name>
    <instruction>You are an expert software engineer...</instruction>
    <context>Focus on security best practices...</context>
  </role>
  <skill_library>
    <skill name="file">
      <description>Safe asynchronous file system operations</description>
      <functions>
        <function name="readFileAsync">
          <description>Read contents of a file</description>
          <parameters>
            <param name="filePath" type="string" required="true">Path to file</param>
          </parameters>
        </function>
      </functions>
    </skill>
  </skill_library>
</system>
```

### 4.2 유저 요청 및 대화 히스토리 XML 규격
```xml
<user_request>
  <template>
    <![CDATA[Analyze the user's requirements and generate the corresponding code.]]>
  </template>
  <context_layer>
    <chat_summary>프로젝트 빌드 분석 중</chat_summary>
    <working_memory>
      <item>Goal: TypeScript 마이그레이션</item>
    </working_memory>
  </context_layer>
  <conversation_history>
    <turn index="1">
      <user><![CDATA[auth.js 파일 확인해줘]]></user>
      <assistant><![CDATA[파일 분석 결과입니다...]]></assistant>
    </turn>
  </conversation_history>
  <user_input>
    <![CDATA[src/auth/service.js 파일 읽어서 단위 테스트 작성해줘]]>
  </user_input>
</user_request>
```

### 4.3 에이전트 응답 및 도구 피드백 규격 (v2.3.0)
v2.3.0부터는 **단일/다중 도구 병렬 호출(Parallel Tool Calling)**과 **실시간 추론 브로드캐스팅(`<thinking>`)**이 기본 탑재되었습니다:

```xml
<agent_response>
  <!-- 1. 실시간 사용자 브로드캐스팅 추론 (CLI/UI 스피너에 실시간 출력됨) -->
  <thinking>
    1번 파일을 파악했습니다. 다음으로 package.json과 tsconfig.json을 병렬로 읽어 의존성과 빌드 타겟을 동시에 분석하겠습니다.
  </thinking>

  <!-- 2. 액션 태그 (단일 또는 다중 tool_call 배치 병렬 실행) -->
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "package.json"}</args>
    <request_id>req-001</request_id>
  </tool_call>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "tsconfig.json"}</args>
    <request_id>req-002</request_id>
  </tool_call>
</agent_response>
```

### 4.4 엔진 $\rightarrow$ 모델 피드백 루프 (Turn 2, 배치 결과 집약)
엔진은 병렬 실행된 모든 도구의 결과를 `Promise.all`로 취합하여 **단 1회의 턴 소비**로 피드백을 전달합니다:
```xml
<agent_response>
  <tool_result>
    <request_id>req-001</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output><![CDATA[{"name": "brain", "version": "2.3.0"}]]></output>
    <summary><![CDATA[Read package.json]]></summary>
  </tool_result>
  <tool_result>
    <request_id>req-002</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output><![CDATA[{"compilerOptions": {"target": "ES2022"}}]]></output>
    <summary><![CDATA[Read tsconfig.json]]></summary>
  </tool_result>
  <instruction>Review the tool_result(s) above and continue with the next &lt;tool_call&gt; (or multiple &lt;tool_call&gt;s) or &lt;final_response&gt;.</instruction>
</agent_response>
```

### 4.5 하네스 인터셉션 & 자가 교정 XML 피드백
가드레일 위반 또는 XML 스키마 파싱 오류 시, 하네스가 모델을 교정하기 위해 전송하는 XML:
```xml
<system_feedback type="harness_interception">
  <status>rejected</status>
  <reason>Schema Violation: At least one action tag required</reason>
  <violated_output><![CDATA[...위반 원본 텍스트...]]></violated_output>
  <instruction>지침을 완벽하게 재확인하고, Brain Agent XML 규격에 맞는 유효한 XML 문서(<agent_response>...</agent_response>)만 다시 답변하십시오.</instruction>
</system_feedback>
```

---

## 5. 엔드-투-엔드 실행 흐름 (Execution Lifecycle)

### [100% XML 에이전트 루프 흐름도]
1. **User Prompt 입력**: CLI / Telegram을 통해 사용자 요청 유입.
2. **Context & XML Request 조립**:
   - 세션 메타데이터(`Role`, `Template`, `context_layer`, 슬라이딩 히스토리 3턴) 결합.
   - `promptBook.compose()`가 `<system>` (가드레일 + 역할 + `<skill_library>`)과 `<user_request>` XML 생성.
3. **HarnessCore 실행**:
   - `modelManager.generate()`로 LLM API 호출.
4. **Guardrail Interceptor 검증**:
   - `outputInterceptor.intercept()`: 쉘 명령어/탈옥 방지 검사 $\rightarrow$ Zod XML 파싱 및 스키마 검증 $\rightarrow$ 방향성 검증(모델은 `tool_result` 불가).
   - **실패 시**: `<system_feedback>` XML을 이전 프롬프트에 인젝션하여 최대 `max_retry_count`회 자가 교정 유도.
5. **Engine Action 분기 & 상태 동기화**:
   - 모델 응답 내 `<context_layer>` 추출 $\rightarrow$ `session.context`에 영구 저장.
   - `<tool_call>` 검출 시: `executeToolCall()` 실행 $\rightarrow$ 안전한 CDATA가 포함된 `<tool_result>` XML 생성 $\rightarrow$ `<agent_response>`로 캡슐화하여 다음 턴 모델에 전달.
   - `<partial_response>` 검출 시: UI 알림 후 `<system_feedback type="partial_acknowledged">`로 연속 추론 유도.
   - `<final_response>` 검출 시: 최종 결과 반환 및 세션 파일(`data/sessions/*.json`) 저장.

---

## 6. 프로젝트의 강점 및 설계적 가치 (Strengths)

1. **설계의 직교성 (Decoupling & Modularity)**:
   - 프로파일(`profiles`), 가드레일(`guards`), 프롬프트 템플릿(`prompts`), 도구(`agent-tools`), 모델(`models`), 세션(`state`), 게이트웨이(`gateway`)가 각각 단일 책임을 가지며 완벽히 격리되어 있습니다.
2. **100% XML-Native 엔드-투-엔드 파이프라인**:
   - 시스템 프롬프트의 도구 정의부터 유저 입력, 플랜 수립, 도구 실행 결과 피드백, 자가 교정 경고까지 전 과정이 규격화된 XML 태그로 송수신되어 환각과 JSON 이스케이프 파싱 문제를 근본적으로 예방합니다.
3. **이중 방어 하네스 구조 (Defense-in-depth Harness)**:
   - 프롬프트 레벨의 선제적 제약뿐 아니라, 출력 인터셉터(`output-interceptor`)와 Zod 스키마를 통한 사후 엄격 검증, 그리고 모델 스스로 잘못을 교정하게 만드는 **피드백 자가 교정(Feedback Loop)**이 탄탄하게 결합되어 있습니다.
4. **실무 지향적 배포 게이트웨이 (DevOps Gateway)**:
   - 텔레그램 메신저 봇 및 IPC(Named Pipe / Unix Socket)를 내장하여 원격에서 승인/반려를 수행할 수 있는 실질적인 CI/CD 제어 하네스를 탑재했습니다.
5. **멀티 벤더 LLM 지원**:
   - 최신 Google GenAI와 NVIDIA NIM을 단일 인터페이스로 묶어 자유롭게 스위칭할 수 있습니다.

---

## 7. 향후 추가 고도화 로드맵 (Roadmap)

### 7.1 자율 에이전트 루프 고도화 (`test/todo.md` 기반)
* **동적 재계획 (Dynamic Re-planning)**: `make-plan` 실행 중 외부 환경 변경이나 도구 실패 시 계획을 실시간으로 수정하는 피드백 스텝 구현.
* **자기 성찰 (Self-Reflection)**: 도구 관찰(`Observation`) 직후 결과가 목표에 부합하는지 자체 평가하는 중간 추론 단계 강화.
* **수렴 감지 (Loop Convergence / Stagnation Detection)**: 동일 도구의 반복 호출 또는 정체 상태를 감지하여 조기 중단하는 회로 구현.

### 7.2 테스트 스위트 확장
* Vitest 또는 Jest를 도입하여 `agent-schema`, `output-interceptor`, `engine`, `skillbook`의 단위/통합 테스트 코드 추가.

---

## 8. 배포 및 다중 환경 설치 가이드 (Hermes-Style Deployment)

Brain Agent는 Hermes 에이전트와 같이 어떤 OS(Linux/macOS/Windows), 컨테이너(Docker), 또는 클라우드 서버에서도 단 한 줄의 명령어로 손쉽게 설치하고 전역 바이너리(`brain`, `brain-gateway`)로 즉시 활용할 수 있는 강력한 배포 체계를 지원합니다.

### 8.1 핵심 배포 아키텍처 원칙 (Portability Principles)
1. **패키지 루트와 사용자 홈 격리 (`PACKAGE_ROOT` vs `USER_HOME`)**:
   - 패키지 바이너리가 전역 npm 디렉터리(`/usr/local/lib/node_modules/brain`)나 읽기 전용 컨테이너 레이어에 설치되어도, 모든 가변 데이터(세션, 장기기억 SQLite DB, 태스크 큐, 환경설정, 로그)는 사용자 홈 디렉터리(`~/.brain` 또는 `%USERPROFILE%\.brain`)에 안전하게 저장됩니다.
   - 단, 개발 저장소 자체에서 소스 코드를 실행할 때는 기존과 동일하게 `./data`를 우선 사용하여 기존 개발 환경 및 32개 격리 테스트 스위트와의 100% 호환성을 보장합니다.
2. **최초 실행 시 자동 온보딩 부트스트랩 (`ensureBrainHomeInitialized`)**:
   - `brain` 명령어가 처음 실행될 때 `~/.brain/` 트리가 없으면 필요한 디렉터리(`config/`, `profiles/`, `skills/`, `data/`, `sessions/`, `tasks/`, `logs/`)를 자동 생성하고 기본 정책(`harness-policy.json`), 모델 프로필, `.env` 템플릿을 복사합니다.
3. **듀얼 런타임 엔트리포인트 (`bin/brain.js` & `dist/`)**:
   - `pnpm run build`를 통해 빌드된 `dist/` 산출물이 존재하면 초고속 네이티브 Node.js로 실행되며, 소스 개발 환경에서는 내장된 `tsx`를 통해 즉시 TypeScript를 컴파일하여 실행합니다.

---

### 8.2 원클릭 자동 설치 (One-Line Installers)

#### Linux / macOS / WSL (curl or bash)
```bash
# 로컬 소스 또는 원격 저장소에서 설치
curl -fsSL https://raw.githubusercontent.com/withc/brain/main/install.sh | bash

# 또는 소스 디렉터리에서 직접 실행
./install.sh
```

#### Windows (PowerShell)
```powershell
# PowerShell 관리자/일반 터미널에서 실행
irm https://raw.githubusercontent.com/withc/brain/main/install.ps1 | iex

# 또는 로컬 저장소에서 실행
.\install.ps1
```

---

### 8.3 CLI 명령어 및 사용법 (Command Line Interface)

글로벌로 설치된 후 어디서든 터미널에서 `brain` 및 `brain-gateway`를 실행할 수 있습니다:

```bash
# 1. 시스템 환경 및 API 키 진단 (Hermes Doctor)
brain doctor

# 2. 대화형 인터랙티브 CLI 실행
brain

# 3. 특정 작업 디렉터리를 지정하여 대화형 세션 시작
brain -C /path/to/project

# 4. 일회성 프롬프트 직접 실행 (One-shot Execution)
brain "현재 디렉터리의 git 상태를 분석하고 요약해줘"
brain -p "이 프로젝트의 버그를 찾아줘"

# 5. 웹 대시보드 UI 서버 실행
brain serve 3000

# 6. 백그라운드 텔레그램 게이트웨이 데몬 시작/종료
brain gateway start
brain gateway status
brain gateway stop

# 7. 버전 및 도움말 확인
brain --version
brain --help
```

---

### 8.4 Docker & Docker Compose 컨테이너 배포

서버 환경이나 격리된 프로덕션 컨테이너 환경에서 실행할 수 있도록 경량화된 다단계 빌드 `Dockerfile`과 `docker-compose.yml`이 제공됩니다.

#### Docker 빌드 및 단독 실행
```bash
# 이미지 빌드
docker build -t brain-agent:latest .

# 인터랙티브 세션 실행
docker run -it --rm -v ~/.brain:/home/brain/.brain brain-agent:latest

# 웹 서버 모드로 실행 (포트 3000 바인딩)
docker run -d --name brain-web -p 3000:3000 -v ~/.brain:/home/brain/.brain brain-agent:latest brain serve 3000
```

#### Docker Compose 다중 서비스 실행
```bash
# 웹 UI와 텔레그램 백그라운드 게이트웨이 동시 실행
docker-compose up -d

# 로그 확인
docker-compose logs -f
```

---

### 8.5 Linux systemd 서비스 등록 (24/7 백그라운드 게이트웨이)

Linux 서버 환경에서 Brain 게이트웨이를 OS 부팅 시 자동 시작되는 백그라운드 데몬으로 구동하려면 제공된 systemd 유닛 파일을 사용합니다:

```bash
# 서비스 유닛 파일 복사
sudo cp scripts/brain-gateway.service /etc/systemd/system/

# 데몬 리로드 및 활성화
sudo systemctl daemon-reload
sudo systemctl enable --now brain-gateway

# 상태 및 로그 확인
sudo systemctl status brain-gateway
journalctl -u brain-gateway -f
```

---

*문서 최종 갱신: 2026-11-06*  
*규격 버전: Brain Agent v2.3.0 (Unified Production Major & Multi-Environment Deployment)*

