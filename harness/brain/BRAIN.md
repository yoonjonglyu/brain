<div align="center">
  <img src="assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="112" />
</div>

# 🧠 BRAIN — Personal AGI Harness & Autonomous Doll Runtime Specification

> **Brain**은 내 PC와 메신저(CLI · 웹 콕핏 · Telegram/Slack/Discord)에 상시 상주하며, 장기 기억·멀티 페르소나·24/7 자율 비서·안전한 도구 실행을 하나로 결합한 **로컬 퍼스트 퍼스널 AGI (J.A.R.V.I.S.) 하네스**입니다.
> 엄격한 XML 네이티브 통신 규약(Brain XML Protocol v2.3.0), 병렬 도구 호출, 실시간 사고 스트리밍(`<thinking>`), 무압축 불변 가드레일, 모델 기반 유동 컴팩션, 스마트 HITL(`Manual` / `Auto` / `Turbo` + Hardline Blocklist), 선택적 장착 자아 **`Dolls` (`Aria · 청룡`)** 및 멀티 모델 라우팅을 제공합니다.

> **v2.2.0 / Protocol v2.3.0 (2026-12 Current Baseline)**: `harness/brain` 코어는 순수 런타임 파사드(`ryuis-brain/runtime`, `383` 순수 TS 파일, `0` JS shim)로 정제되었으며 HTTP/OpenAI/선택형 SaaS API(`apps/api`), 24/7 메신저·IPC 게이트웨이(`apps/gateway`), 웹 콕핏(`apps/cockpit`), 실시간 라이브 스트리밍(`apps/live-control`), 3D 성역(`apps/yongyeon` **v0.2.0**)이 독립 워크스페이스 앱으로 분리되었습니다. 기억·상태 2단계 다이어트(`CacheManager`/`<knowledge_cache>` 폐기, `/memory ingest|chronicle` 통합), 동적 Key-Value 기반 **Core Cognitive Methodology Kernel v1**(`src/core/methodology/`, `CompletionGate`, 통각/고유수용감각/도메인 교훈 폐루프), **모듈형 React-ready i18n Phase 0–4**(CI `audit:i18n` 래칫), **13대 내장 원자적 도구**(`self` `methodology` 스코프, `memory.learnSignalAsync`/`listSignalsAsync`, `system.getHostResourcesAsync` 포함)가 탑재되어 있으며 코어 `110` · 앱 `27` · 용연 `124` · Golden Eval `30/30` 기준선을 통과했습니다. *(방법론 Phase 4+ — 상황-분기형 워크 메모리 그래프 + 전용 판단 모델 연동 — 는 [`docs/COGNITIVE_METHODOLOGY.md`](docs/COGNITIVE_METHODOLOGY.md) 6절 로드맵 참조)*

> **v2.0.10 / Protocol v2.3.0**: 이전 릴리스 기록은 아래에 보존합니다. MCP·i18n·적응형 BASIC·관찰 기반 데스크톱·Doll·Live Studio·공식 플러그인 배포 개선 사항은 변경 이력을 참조하십시오. [CHANGELOG](CHANGELOG.md).

> **[2026-12 Production Release v2.0.9 / Protocol v2.3.0]**:
> - **Parallel Tool Calling**: 단일 턴 내 다중 `<tool_call>` 배치 실행 지원 (독립적 읽기 도구만 병렬 실행하고, 변경·미확인 효과는 순차 실행하여 경합을 방지).
> - **Transparent Thinking**: 중간 진행 상황과 계획을 `<thinking>` 태그로 분리하여 CLI/UI 및 메신저에 실시간 브로드캐스팅.
> - **Single-Shot Directory Overview**: `file.inspectDirectoryOverview`를 통한 프로젝트 트리 및 핵심 파일 프리뷰 원샷 분석.
> - **Dynamic Workspace Binding**: `-C` / `--workspace` CLI 플래그 및 `/cd`, `/pwd`, `/workspace` 슬래시 커맨드로 자유로운 멀티 프로젝트 전환.
> - **Uncompressed Coding & Archiving Guardrails**: 시스템 프롬프트 원문 보존, 프로젝트 루트 `BRAIN.md` 지속 아카이빙, Git 커밋 규율, TDD 워크플로우 강제.
> - **Smart HITL & Resilient Routing (v2.0.3)**: 4선택지 승인(`once`/`session`/`always`/`reject`), `/yolo` 모드, 절대 우회 불가 Hardline Blocklist, 429 회피 폴백 체인 탑재.
> - **Character & Profile Studio (v2.0.4)**: AI 한 줄 캐릭터 생성(`/profile forge`, `POST /v1/profiles/generate`), SillyTavern/RisuAI Character Card v2 가져오기/내보내기, 웹 콕핏 풀 페르소나 에디터 및 즉시 첫 인사 시작 지원.
> - **Remote Desktop Hardening, Windowless Gateway & Security Audit (v2.0.5)**: `DesktopSessionProbe` Session 0 감지, `AppCatalog`(`findAppsAsync`/`openAppAsync`), `/desktop snap` + Telegram `sendPhoto`, 창 없는 `wscript.exe` Interactive Logon Task(`Priority=4`), `SSRF Guard`, `src/infra/defaults.ts` SSOT 및 P0/P1 전수 감사 반영.
> - **Safe Closed-Loop RSI-1~4, Stateless Crons & Mission Control Web Cockpit (v2.0.6)**: Tier 0–3 불변/가변 경계(`SelfBoundaryGuard`), 12번째 아토믹 도구 `self`, Worktree 격리 수술 + Watchdog 롤백 + Tier 2 `~/.brain/` 오버레이 정합성(`/rsi`), 절전 복귀·Stateless·실시간 날짜 주입 크론 엔진, 중앙 스토어·SSE 텔레메트리·Mission Control·RSI Console·Live Inspector·`Ctrl+K` 팔레트 탑재 웹 콕핏.
> - **Dolls Autonomous Identity (`Aria · 청룡 소녀`) & E2E Production Hardening (v2.0.7)**: 단일 하네스 장착형 정체성(`docs/DOLLS_ARCHITECTURE.md`, `/doll`, 웹 `#/dolls` 뷰, `assets/dolls/aria-logo.png` + `aria-logo.svg` 폴백), `isDollToolAllowed()` fail-closed Heartbeat 샌드박스 + 경량 `chat` 실행(`~86%` 토큰 절감), 30분 영구 오류 격리·동적 동일 벤더/Ollama 폴백, 슬래시 플래그 포워딩 + `/sandbox test` 원문 보존, 중첩 XML `<args>` 가드레일 보강, 포커스·앵커 보존 `/compact`, 텔레그램 직렬 큐·Safe HTML·메뉴 동기화(**75개 헤르메틱 테스트 스위트**).
> - **Aria SD Visual Companion, AI Service API, Vendor Sync & Runtime Diagnostics (v2.0.8)**: 7종 투명 512px 아리아 SD 스티커 팩(`assets/dolls/stickers/`, `src/server/web/stickers/`), 0-토큰 표정 매핑 + 일상/턴간 쿨다운 정책(`expressive`/`milestone`/`quiet`, `/doll density`, Telegram `sendSticker`, SSE `agent_activity`), OpenAI 호환 비즈니스 AI 서비스 API(`POST /v1/chat/completions` · `/v1/images/generations`) + `TtlLruCache`, 프로토콜 기반 동적 모델 라우팅 · `/model sync` 벤더 카탈로그 동기화, 스킬·플러그인/MCP 거버넌스, RSI 런타임 로그(`app_*.ndjson`/`gateway-error.log`)·아키텍처 인트로스펙션 및 `CircuitBreaker` 503 지수 백오프.
> - **Backup/Migration, Self-Awareness, Selectable Storage Paths, Runtime Hygiene & Provider-Agnostic Onboarding (v2.0.9)**: 단일 `.tar.gz` 백업/검증/이관 복원/스코프 리셋/안전 제거(`src/infra/backup/`, CLI 전용 `restore`/`reset`/`uninstall`), `SelfConfigRegistry` + `settings.json` 영구 오버레이 + `self` 전 운영 프로필 개방 + 최신 문서 독해(`readHarnessDocAsync`), `BRAIN_DATA_DIR` 테스트 모드 분리 및 설치/온보딩 경로 선택(`install.ps1`/`install.sh`/`brain init`/`/setup 9`), 빌드 스탬프 기반 구 빌드 게이트웨이 감지 · `/update plan` · `doctor --fix` 스크래치 TTL 회수기 · Telegram IPv4 우선 지터 백오프, 테이블 기반 `schemaVersion` 마이그레이션(`anthropic` 네이티브 엔드포인트/`providerDefaults`) 및 프로바이더 중립 기본 모델 자동 매칭(`auto`), `/skills list-modified` (**78개 헤르메틱 테스트 스위트**).

---

## 📑 목차
1. [프로젝트 개요 (Overview)](#1-프로젝트-개요-overview)
2. [전체 시스템 아키텍처 (Architecture Diagram)](#2-전체-시스템-아키텍처-architecture-diagram)
3. [핵심 모듈 상세 분석 (Component Deep Dive)](#3-핵심-모듈-상세-분석-component-deep-dive)
   - [3.0 Kernel & Extension Core (`src/kernel/`, `src/plugins/`)](#30-kernel--extension-core-srckernel-srcplugins)
   - [3.0b Command Registry & Domain Handlers (`src/commands/`)](#30b-command-registry--domain-handlers-srccommands)
   - [3.1 Decomposed Engine Pipeline & Runner (`src/core/engine/`, `src/core/execution/`)](#31-decomposed-engine-pipeline--runner-srccoreengine-srccoreexecution)
   - [3.2 Harness Core & Feedback Loop (`src/harness/`)](#32-harness-core--feedback-loop-srcharness)
   - [3.3 Guards & Protocol Validation (`src/guards/`)](#33-guards--protocol-validation-srcguards)
   - [3.4 PromptBook & Templates (`src/prompts/`)](#34-promptbook--templates-srcprompts)
   - [3.5 Unified Profile Architecture (`config/profiles/`, `src/core/skills/orchestrator.ts`)](#35-unified-profile-architecture-configprofiles--srccoreskillsorchestratorts)
   - [3.6 Agent-Tools System & Middleware Pipeline (`src/agent-tools/`, `src/core/middleware/`)](#36-agent-tools-system--middleware-pipeline-srcagent-tools-srccoremiddleware)
   - [3.7 Resilient Model Management Subsystems (`src/models/`, `config/models.json`)](#37-resilient-model-management-subsystems-srcmodels--configmodelsjson)
   - [3.8 State Management & SQLite WAL Multi-Process Concurrency Engines (`src/infra/state/`, `src/core/memory/`)](#38-state-management--sqlite-wal-multi-process-concurrency-engines-srcinfrastate-srccorememory)
   - [3.9 24/7 Autonomous Secretary, TaskStore & CronScheduler (`src/modules/tasks/`)](#39-247-autonomous-secretary-taskstore--cronscheduler-srcmodulestasks)
   - [3.10 Ingress Gateway & Daemon System (`src/gateway/`, `bin/brain-gateway.js`)](#310-ingress-gateway--daemon-system-srcgateway-binbrain-gatewayjs)
   - [3.11 CLI & UI Interface (`src/cli/`, `src/server/`)](#311-cli--ui-interface-srccli-srcserver)
   - [3.12 Type System (`src/types/`)](#312-type-system-srctypes)
   - [3.13 Centralized Paths & Atomic File I/O (`src/infra/paths.ts`, `src/infra/fs-utils.ts`)](#313-centralized-paths--atomic-file-io-srcinfrapathsts-srcinfrafs-utilsts)
   - [3.14 Structural Singletons & Service Container (`src/kernel/container.ts`)](#314-structural-singletons--service-container-srckernelcontainerts)
   - [3.15 Pluggable Virtual Sandbox Isolation Engine (`src/core/sandbox/`)](#315-pluggable-virtual-sandbox-isolation-engine-srccoresandbox) ← NEW
   - [3.16 Google Research Harness² Dual Recursion Subsystem (`src/core/memory/domain-library.ts`, `src/harness/harness2/`)](#316-google-research-harness²-dual-recursion-subsystem) ← NEW
   - [3.17 Elastic Context Engine & 4-Stage Progressive Compaction (`src/core/context/`)](#317-elastic-context-engine--4-stage-progressive-compaction-srccorecontext) ← NEW
   - [3.18 Automated Bootstrap & Environment Diagnostics (`src/infra/bootstrap.ts`, `src/commands/doctor.ts`)](#318-automated-bootstrap--environment-diagnostics-srcinfrabootstrapts-srccommandsdoctorts) ← NEW
   - [3.19 Standalone CLI Binaries & Deployment Entrypoints (`bin/brain.js`, `bin/brain-gateway.js`, `index.js`)](#319-standalone-cli-binaries--deployment-entrypoints-binbrainjs-binbrain-gatewayjs-indexjs) ← NEW
   - [3.21 Self-Update & Safe Home Synchronization (`src/infra/updater.ts`, `src/commands/update.ts`)](#321-self-update--safe-home-synchronization-srcinfraupdaterts-srccommandsupdatets) ← NEW
   - [3.22 App-Agnostic Remote Desktop & Computer Use (`src/modules/desktop/`, `src/server/routes/desktop-routes.ts`)](#322-app-agnostic-remote-desktop--computer-use-srcmodulesdesktop-srcserverroutesdesktop-routests) ← NEW
   - [3.23 Single-Harness Dolls Autonomous Identity (`src/modules/dolls/`, `src/commands/doll.ts`)](#323-single-harness-dolls-autonomous-identity-srcmodulesdolls-srccommandsdollts) ← NEW
   - [3.24 Backup, Migration, Scoped Reset & Safe Uninstall (`src/infra/backup/`, `src/commands/backup.ts`, `src/cli/data-cli.ts`)](#324-backup-migration-scoped-reset--safe-uninstall-srcinfrabackup-srccommandsbackupts-srcclidata-clits) ← NEW
4. [Brain Agent XML Protocol v2.3.0 규격 및 100% XML 송수신 아키텍처](#4-brain-agent-xml-protocol-v230-규격-및-100-xml-송수신-아키텍처)
5. [엔드-투-엔드 실행 흐름 (Execution Lifecycle)](#5-엔드-투-엔드-실행-흐름-execution-lifecycle)
6. [프로젝트의 강점 및 설계적 가치 (Strengths)](#6-프로젝트의-강점-및-설계적-가치-strengths)
7. [개선 과제 및 고도화 로드맵 (Improvements & Roadmap)](#7-개선-과제-및-고도화-로드맵-improvements--roadmap)
8. [배포 및 다중 환경 설치 가이드 (Multi-Environment Deployment)](#8-배포-및-다중-환경-설치-가이드-multi-environment-deployment)

---

## 1. 프로젝트 개요 (Overview)

| 항목 | 세부 내용 |
| :--- | :--- |
| **프로젝트명** | `brain` (Brain Harness System) |
| **버전** | 2.2.0 (Composable Apps Extraction, Tier 2 Memory Diet, Cognitive Methodology Kernel v1, Modular i18n Phase 0–4, Yongyeon v0.2.0) |
| **런타임 / 언어** | Node.js >= 22.12.0, TypeScript, Fast-XML-Parser, Zod, better-sqlite3 |
| **지원 모델** | Google GenAI (Gemma 4 31B, Gemini 3.1 Flash Lite, Gemma 4 26B), NVIDIA NIM (GLM 5.2, DeepSeek V4 Pro) 등 |
| **핵심 목적** | LLM 에이전트의 환각 및 규격 이탈 방지, 가드레일 기반 피드백 자가 교정, 안전한 로컬 스킬 실행, 텔레그램 승인 기반 CI/CD 게이트웨이 제공 |

### 1.1 Non-Negotiable Architectural Invariants (절대 불변 원칙)
> 아래 원칙들은 문서 선언에 그치지 않고 [tests/core/invariants.test.ts](tests/core/invariants.test.ts)와 코어 타입 계약에서 실제 `config/models.json`·`config/profiles/*.json`·`config/guards/*.md`·엔진 경계를 통해 검증됩니다.

1. **System Prompt 불변성 (No System Compression)**: `<system>`(프로토콜 + `agent.md`/`coding.md` 등 가드레일 + 정적 역할 정의)은 `compactMode`를 포함한 어떤 모델 설정에서도 압축·치환되지 않고 원문 그대로 유지되며, `iteration 0 === iteration N` 바이트 동일성을 보장합니다(Prefix Caching + 행동 일관성). 런타임 가변 장면(`<current_scene>`)이나 동적 컨텍스트는 `<user_request>`에만 배치하며, 압축은 `<user_request>`의 가변 데이터(과거 툴 출력/오래된 턴)에만 적용합니다.
2. **User Input 무손실 & 모델 기반 유동 컴팩션**: L1~L4 어떤 컴팩션 단계가 발동해도 현재 요청 및 최근 사용자 `<user>` 입력 원문은 절대 삭제되지 않으며, 소프트 예산과 L1~L4 임계치는 하드코딩 상수가 아니라 모델의 `contextWindow`/`tpmLimit`/`capacityClass`에 따라 동적으로 산출됩니다.
3. **Pull-First 스킬 경계**: 명시적 호출이나 `skill.getSkillAsync` hydration 없이는 `code-edit` 등의 스킬 본문을 프롬프트에 강제 주입하지 않고 `<pull_catalog>` 내 `<skills>` 인덱스만 노출합니다.
4. **세션 히스토리 무오염 & 직렬 실행**: HITL 중단 프롬프트(`⏸️ [HITL Approval Required]`)와 승인 피드백(`once`/`session`/`always`)은 `session.history`에 기록하지 않으며, 동일 세션의 `run()`/`resume()`은 재진입 안전 락으로 직렬 실행됩니다.
5. **보안 정책 단일 진실원(SSOT) & Hardline Blocklist**: `shell-guard`와 `approval-grants`의 읽기 전용·파이프·위험 명령 판정은 모순 없이 일치해야 하며, 치명적 명령(`rm -rf /`, `curl | bash`, `shutdown` 등)은 `turbo`(`/yolo`) 모드나 무인 크론에서도 절대 우회할 수 없습니다.
6. **내부 순수 객체(JSON) / LLM I/O 경계 전용 XML 분리 (Wire-Boundary XML Only)**: 시스템 내부(엔진 루프·디스패처·히스토리·컴팩터·러너·크로니클·방법론 커널)에서는 오직 타입이 지정된 순수 객체/DTO(`TurnInput`/`TurnFeedbackPayload`, `ConversationHistoryItem.toolMeta`/`summaryMeta`, `ChronicleSnapshot`, `MethodologyDirectiveDto`, `FactLedgerSnapshot`)로만 데이터를 보관·전달·가공하며 XML 문자열을 생성하거나 정규식으로 파싱하지 않습니다. XML 직렬화는 오직 LLM 송신 경계(`PromptBook.compose()` + `protocol/renderers.ts` + `protocol/builder.ts`)에서만, XML 역직렬화는 LLM 수신 경계(`protocol/parser.ts`)에서만 수행합니다.

> **코어 아키텍처 기준 문서**: 인체 생리·뇌 해부학 1:1 대응표, 미구현 예정 슬롯, 계통 간 경계면(Membrane/Junction) 규격, 그리고 **통합 복잡 영역(Zone A) vs 단일 기능 영역(Zone B)**의 칼같은 복잡성 경계 규율은 [docs/CORE_ARCHITECTURE.md](docs/CORE_ARCHITECTURE.md)를 단일 진실원으로 따릅니다.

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

    subgraph Core_Execution ["코어 실행 & 파이프라인 레이어 (src/core/, src/modules/)"]
        CmdRegistry --> CoreRunner["src/core/engine/runner.ts"]
        CoreRunner --> AgentLoop["src/core/engine/agent-loop.ts"]
        AgentLoop --> PlanCoordinator["src/core/engine/plan-coordinator.ts"]
        AgentLoop --> ResponseDispatcher["src/core/engine/response-dispatcher.ts"]
        CoreRunner --> CoreEngine["src/core/engine/engine.ts (Facade)"]

        CoreEngine --> ContextBudget["src/core/context/budget.ts & src/core/budget/cost-ledger.ts"]
        CoreEngine --> MemorySub["src/core/memory/ (LTM, domain-library, artifact)"]
        CoreEngine --> SkillsSub["src/core/skills/ & src/plugins/mcp/"]
        CoreEngine --> TasksSub["src/modules/tasks/, recipes/, webhooks/"]
        DollsSub["src/modules/dolls/ (Aria Mounted Doll, Zero Core Coupling)"] -.->|Optional Hook| TasksSub
    end

    subgraph Harness_Layer ["하네스 통제 & 회복 레이어 (src/harness/, src/models/)"]
        AgentLoop --> HarnessCore["src/harness/index.ts (HarnessCore)"]
        HarnessCore --> PromptBook["src/prompts/ (PromptBook)"]
        DollsSub -.->|<= 280 tok| PromptBook
        EventBus -.->|turn:completed| DollsSub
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
  - `src/commands/system.ts`: 시스템 제어 커맨드 (`/setup` 1~8 포함, `/config`, `/env`, `/clear`, `/help`).
  - `src/commands/model.ts`: AI 모델, 3단계 파이프라인, 엔드포인트 CRUD 및 실시간 벤더 동기화 커맨드 (`/key`, `/model`, `/model sync`, `/model endpoint`, `/preset`).
  - `src/commands/session.ts`: 세션, 프로파일, 플랜 및 체크포인트 커맨드 (`/profile`, `/switch`, `/status`, `/plan`, `/rewind` / `/undo diff`, `/session`).
  - `src/commands/approval.ts`: HITL 승인 및 모드 제어 커맨드 (`/approve`, `/reject`, `/yolo`).
  - `src/commands/task.ts`: 24/7 태스크 및 크론 커맨드 (`/tasks`, `/task`, `/briefing`, `/cron`, `/goal`, `/project`).
  - `src/commands/worktree.ts`: 격리 Git Worktree 및 멀티 프로파일 협업 커맨드 (`/worktree`, `/council`).
  - `src/commands/memory.ts`: 장기 기억, 지식 흡수 및 연대기 커맨드 (`/memory`, `/memories`, `/remember`, `/forget`, `/ingest`, `/chronicle`).
  - `src/commands/skill.ts`: 스킬 에코시스템 커맨드 (`/skills`, `/skill-install`, `/skill-uninstall`).
  - `src/commands/gateway.ts`, `src/commands/desktop.ts`, `src/commands/update.ts`, `src/commands/backup.ts`: 게이트웨이·원격 데스크톱·자가 업데이트·백업 커맨드 (`/logs`, `/data`, `/harness2`, `/gate`, `/desktop`, `/update`, `/backup`).
  - `src/commands/budget.ts`, `src/commands/mcp.ts`, `src/commands/recipe.ts`, `src/commands/doll.ts`, `src/commands/rsi.ts`, `src/commands/sandbox.ts`: 비용 원장(`/budget`), 표준 MCP 클라이언트(`/mcp`), 원클릭 자동화 레시피(`/recipe`), 단일 하네스 자아(`/doll`), 폐루프 자가개선(`/rsi`), 가상 샌드박스(`/sandbox`).

---

### 3.1 Decomposed Engine Pipeline & Runner (`src/core/engine/`)
* **`src/core/engine/engine.ts` (`BrainEngine` Facade)**:
  - 1,093라인 모놀리스에서 500여 라인의 순수 퍼사드(Facade)로 슬림화되어 하위 호환성을 100% 유지.
  - `getInstance()` 구조적 싱글톤 지원.
* **`src/core/engine/agent-loop.ts` (`AgentLoop`)**:
  - Reasoning $\rightarrow$ Action $\rightarrow$ Observation 반복 루프 및 모델 escalation, 안전 거절 소프트 랜딩 조율.
* **`src/core/engine/plan-coordinator.ts` (`PlanCoordinator`)**:
  - 3단계 자율 기획(Make-Plan) 생성 및 순차 단계별 자율 실행 전담.
* **`src/core/engine/response-dispatcher.ts` (`ResponseDispatcher`)**:
  - 단일 책임 원칙(SRP)에 입각하여 `tool_call`, `partial_response`, `final_response`, `error_response` 결과 디스패치 전담.

---

### 3.2 Harness Core & Feedback Loop (`src/harness/`)
* **`src/harness/index.ts` (`HarnessCore`)**:
  - 시스템의 핵심 통제 파이프라인이자 10단계 상태 머신(10-Stage FSM)의 관리자.
  - **동적 프롬프트 조립**: `promptBook.compose()`를 호출하여 `Role + Guards + Skills + Template + UserInput`을 통합 조립.
  - **자가 교정 피드백 루프 (Self-Correction Loop)**:
    1. `modelManager.generate()`를 통해 모델 출력 획득.
    2. `outputInterceptor.intercept()`로 보안 검사, XML 스키마 적합성 및 방향성 검증.
    3. 규격 위반 시 즉시 에러를 사용자에게 노출하지 않고, 위반 원인(`breachReason`)과 이전 출력본을 담은 피드백 프롬프트(`_composeFeedbackPrompt`)를 동적으로 조립하여 모델에 재전송(최대 `max_retry_count` 회, 기본 3회).
    4. 재시도 간 백오프(`backoff_delay_ms`)를 적용하고, 한계 초과 시 안전하게 서킷 브레이킹(Circuit Break) 발생.

---

### 3.3 Guards & Protocol Validation (`src/guards/`)
* **`src/guards/agent-schema.ts`**:
  - Zod 기반의 Brain Agent XML Protocol v2.3.0 정식 검증기.
  - `fast-xml-parser`를 1차로 사용하고, 파싱 실패 시 정규식 기반 폴백(`parseAgentXmlFallback`) 제공.
  - 단방향 규칙 강제: 모델은 결코 `<tool_result>`를 생성할 수 없으며, 엔진은 `<tool_call>`을 발신하지 않음.
  - `<tool_result>` 내에 컨텍스트 압축을 위한 `summary` 필수 필드 강제.
* **`src/guards/output-interceptor.ts` (`OutputInterceptor`)**:
  - 1단계: **글로벌 보안 검사** (`config/harness-policy.json` 기반 `rm -rf`, `chmod 777`, 탈옥 키워드 등 차단; 자연어 산문 `<final_response>`/`<thinking>` 오탐을 배제하고 실행 `<tool_call>` 페이로드에만 엄격 적용).
  - 2단계: **XML 스키마 & 방향성 검증** (`_checkXmlSchema`, Zod schema 매핑, 병렬 호출 검증).
  - 3단계: **역할별 포맷 & 허용목록 검증** (`require_xml_format`, `enforce_tags`, `require_json_format`, 빈 `skills: []` 프로파일 도구 차단, `bin:git`/`bin:node` allowlist 강제).
* **`src/guards/path-guard.ts` (`PathGuard`)**:
  - 동적 CWD 바인딩 샌드박스: 작업 영역(`session.context.cwd` / `-C` 워크스페이스) 내부 경로 접근만 허용하며, `AsyncLocalStorage` 기반 요청별 CWD 격리로 동시 실행 경쟁 상태를 원천 차단.
  - OS 민감 디렉터리(`/etc`, `/var`, `C:\Windows`, `.ssh`, `.gnupg`, `.git/credentials` 등) 접근 및 `sysBase` 경계 우회 차단.
  - 널바이트 인젝션 방어, 절대 경로 내 lexical `..` 탈출 차단, Windows/POSIX 경로 정규화 및 심볼릭 링크 상위 조상(ancestor) 탈출(`fs.realpathSync`) 검사.
* **`src/guards/ssrf-guard.ts` (`SSRF Guard`)**:
  - 무의존성 `assertSafePublicUrl` 및 `safeFetch`를 통해 `web` 페치 및 원격 요청에서 사설망, 루프백, 링크-로컬, CGNAT, IPv6-mapped 주소를 DNS 해석 및 리다이렉트 홉 전 단계에서 차단.
* **`src/guards/hitl.ts` & `src/guards/approval-grants.ts` (`HitlBroker` & `ApprovalGrantManager`)**:
  - 4단계 리스크 티어링(Tier 1 Safe Read ~ Tier 4 Destructive Action), `manual` / `auto` / `turbo`(`/yolo`) 승인 모드, 웹/CLI `[once | session | always | reject]` 4선택지 및 메신저(Telegram·Slack·Discord) `[Once | Session | Reject]` 3버튼 승인 범위(콜백 RBAC 검증 포함) 지원.
  - 치명적 명령(`rm -rf /`, `curl | bash`, `shutdown` 등)에 대한 **절대 우회 불가 Hardline Blocklist**를 `response-dispatcher`, `shell` 도구, `script-runner` 전 경로에 SSOT로 적용.
  - 사용자 승인 시 세션·영속 그랜트(`approval_grants.json`)를 학습해 안전/파이프 명령 반복 승인 피로도를 제거하고, `/approve list|revoke|clear` 및 `/v1/approvals/*` API로 관리.
  - 무인 스케줄 크론잡 및 백그라운드 비서 태스크(`unattended`/`unattendedCron`)는 대화형 HITL 동결을 우회하되 Hardline Blocklist·`PathGuard`·`OutputInterceptor`는 동일하게 강제.

---

### 3.4 PromptBook & Templates (`src/prompts/`)
* **`src/prompts/index.ts` (`PromptBook`)**:
  - LLM 컨텍스트 최적화를 위해 `<SYSTEM>`과 `<USER>` 영역을 명확히 분리:
    - `<SYSTEM>`: `<GUARDRAILS>` + `<ROLE>` + `<SKILL LIBRARY>`
    - `<USER>`: `<TEMPLATE>` + `<USER INPUT>`
  - 현재 활성화된 역할(`role.skills`)에 포함된 스킬들의 Manifest만 필터링하여 시스템 프롬프트에 자동 주입.
* **`src/prompts/templates/`**:
  - `code-generation.txt`: 코드 생성 기본 지침.
  - `code-edit.txt`: 코드 수정 및 패치 지침.
  - `make-plan.txt`: 다단계 태스크 해결을 위한 단계별 플랜 수립 XML 템플릿.

---

### 3.5 Unified Profile Architecture (`config/profiles/` & `src/core/skills/orchestrator.ts`)
* **단일 선언적 원천 프로파일 체계 (`config/profiles/`)**:
  - 기존의 분산된 `Role` 개념을 `Profile`로 완전 통합하여 `config/profiles/`를 단일 선언적 원천으로 승격.
  - 내장 프로파일: `developer`, `architect`, `reviewer`, `chat`, `game-developer` 및 캐릭터 프로파일(`character-elena`, `character-nova`, `character-bori`).
  - 각 프로파일 JSON은 페르소나 지시문(`instruction`, `context`, `constraints`, `traits`, `character`)과 역량 도구셋(`tools`, `skills`, `standardSkills`, `defaultSkill`, `guards`, `runtime`)을 완전히 캡슐화.
* **사용자 커스텀 프로파일 CRUD 및 Character Studio (`~/.brain/profiles/`, `src/modules/character/character-forge.ts`)**:
  - 내장 프로파일 외에도 사용자가 생성·복제·가져오기한 커스텀 프로파일(`~/.brain/profiles/*.json`, `isUserCustom: true`)을 자동 감지·로드하며, 테스트 실행 시에는 샌드박스 경로(`PATHS.data/user-profiles`)로 격리.
  - **AI Character Forge (`/profile forge`, `POST /v1/profiles/generate`)**: 한 줄 컨셉만으로 세계관·시나리오·첫 인사·대화 예시·말투·제약·temperature까지 완성된 캐릭터 프로파일 자동 생성.
  - **Character Card v2 호환 (`/profile export`, `POST /v1/profiles/import`, `GET /v1/profiles/:id`)**: Brain 네이티브 JSON 및 SillyTavern/RisuAI `chara_card_v2` 카드 가져오기/내보내기 및 웹 콕핏 풀 페르소나 에디터 지원.
* **`ProfileOrchestrator` (`src/core/skills/orchestrator.ts`)**:
  - 프로파일 디스커버리, 런타임 캐싱, CRUD(`saveProfile`, `cloneProfile`, `deleteProfile`), 세션 바인딩 및 동적 전환(Dynamic Switching)을 총괄.
  - 레거시 롤 별칭(`coder` ➔ `developer`, `manager` ➔ `architect`, `tester` ➔ `reviewer`)을 런타임에서 안전하게 해석.

---

### 3.6 Agent-Tools System & Middleware Pipeline (`src/agent-tools/`, `src/core/middleware/`)
* **`src/agent-tools/index.ts`**:
  - 동적 도구 디스커버리 및 실행기.
  - `src/agent-tools/` 내의 도구 폴더를 스캔하여 구현 파일(`index.ts`)과 도구 명세 선언 파일(`skill.json`)을 병합 등록.
* **13대 내장 원자적 도구**:
  - **`file`**: `inspectDirectoryOverview` (단일 턴 디렉터리 트리 및 파일 프리뷰 원샷 조회), `readFileAsync`, `readImageAsync`, `writeFileAsync`, `appendFileAsync`, `deleteFileAsync`, `fileExistsAsync`, `readDirAsync`, `createDirAsync`, `deleteDirAsync`, `statAsync`, `copyFileAsync`, `moveFileAsync`, `findFilesAsync`.
  - **`shell`**: `executeCommandAsync`, `executeCommand`, `getCwdAsync`, `setCwdAsync` (동적 CWD 제어, 백그라운드 프로세스, 타임아웃, 프로세스 트리 종료).
  - **`editor`**: `grepSearchAsync`, `replaceInFileAsync`, `replaceLinesAsync`, `executeSnippetAsync`, `writeScratchAsync`, `runScratchScriptAsync`, `cleanScratchAsync`.
  - **`git`**: `getStatusAsync`, `commitAsync` (`--no-gpg-sign` 비대화형 원자적 커밋), `getDiffAsync`, `getLogAsync`, `createBranchAsync`.
  - **`web`**: `searchWebAsync`, `fetchUrlContentAsync`, `downloadFileAsync` (실시간 검색 및 SSRF 보호 웹 스크래핑).
  - Desktop: inspect the intended foreground, cross-check mark name/type and screenshot, pass expectedName where known; use normalized capture coordinates, not pixels. After input, change_observed is evidence of change only, not proof of the intended outcome. Re-inspect any uncertain result; never blindly retry.
  - **`system`**: `getDiagnosticsAsync`, `getHostResourcesAsync` (실시간 CPU/RAM/디스크/GPU/Top 프로세스 및 고유수용감각 압박 권고), `checkPortAsync`, `checkDependenciesAsync`, `captureScreenAsync`, `inspectDesktopAsync`, `listWindowsAsync`, `focusWindowAsync`, `clickElementAsync`, `mouseMoveAsync`, `mouseClickAsync`, `mouseDragAsync`, `mouseScrollAsync`, `typeKeysAsync`, `sendHotkeyAsync`, `findAppsAsync`, `openAppAsync`, `getStorageUsageAsync`, `queryLogsAsync`, `cleanupLogsAsync`, `generateImageAsync`.
  - **`memory`**: `rememberAsync`, `recallAsync`, `recallDomainGuidanceAsync`, `searchHistoryAsync`, `updateFocusAsync`, `updateRelationalAsync`, `recordChronicleAsync`, `recallChronicleAsync`, `upsertAtomAsync`, `resolveAtomAsync`, `configurePolicyAsync`, `ingestKnowledgeAsync`, `learnSignalAsync` (동적 Key-Value 시그널 등록), `listSignalsAsync` (동적 Key-Value 카테고리/엔트리 조회), `forgetAsync`, `listAsync`.
  - **`self`**: `inspectSelfAsync` (`all|cron|gateway|eval|incidents|boundary|architecture|models|config|security|capabilities|doll|storage|methodology`), `describeCapabilitiesAsync`, `readHarnessDocAsync`, `getSettingAsync`, `applySettingAsync`, `revertSettingAsync`, `checkBoundaryAsync`, `proposePatchAsync`, `listProposalsAsync`, `rejectProposalAsync`, `promoteProposalAsync`, `listDiagnosesAsync`, `migrateStateAsync`.
  - **`voice`**: `speakAsync`, `listenOnceAsync`, `triggerKillSwitchAsync`, `transcribeAudioFileAsync`, `analyzeVideoFileAsync`, `synthesizeAudioFileAsync`, `getVoiceStatusAsync`.
  - **`cron`**: `scheduleCronAsync`, `listCronJobsAsync`, `updateCronJobAsync`, `removeCronJobAsync`, `triggerCronJobAsync`, `pauseCronJobAsync`, `resumeCronJobAsync` (24/7 스케줄러 제어).
  - **`task`**: `enqueueTaskAsync`, `listTasksAsync`, `getTaskAsync`, `cancelTaskAsync`, `deleteTaskAsync`, `clearTasksAsync` (24/7 비서 작업 큐).
  - **`skill`**: `createSkillAsync`, `updateSkillAsync`, `patchSkillAsync`, `getSkillAsync`, `listSkillsAsync`, `validateSkillAsync`, `hydrateToolsAsync`, `installSkillAsync`, `removeSkillAsync`, `writeSkillScriptAsync`, `writeSkillReferenceAsync`, `readSkillReferenceAsync`, `deleteSkillAssetAsync`, `runSkillScriptAsync`.
  - **`clarify`**: `askClarificationAsync`, `askQuestionAsync` (모호한 요구사항 명료화 질의 및 대화형 응답 수집).
* **미들웨어 파이프라인 (`src/core/middleware/`)**:
  - `ToolPipeline`: 도구 실행 전후 인터셉터, 인자 정규화, 실행 시간 측정 및 보안 감사 로그 자동 기록.
* **표준 JSON Schema**:
  - 각 도구는 `skill.json`을 도구 구현체와 함께 위치(Co-location)시켜 파라미터 타입, 필수값, 리스크 티어(`riskTier`)를 선언.
* **하위 호환성 브릿지**:
  - `src/skillbook.ts`를 제공하여 레거시 `require('../skillbook')` 호출과 100% 호환.

---

### 3.7 Resilient Model Management Subsystems (`src/models/`, `config/models.json`)
* **`src/models/index.ts` (`ModelManager` Facade)**:
  - 설정 파일 기반(`config/models.json`)의 멀티 LLM 공급자 추상화 및 `getInstance()` 구조적 싱글톤 지원.
  - 서킷 브레이킹, TPM 속도 제어, 폴백 체인 처리를 전담 하위 클래스에 위임하여 높은 유지보수성과 단일 책임 원칙(SRP) 준수.
* **`src/models/circuit-breaker.ts` (`CircuitBreaker`)**:
  - 모델별 오류 발생 횟수 추적, 쿨다운 타이머, Half-Open 복구 상태 머신 캡슐화.
* **`src/models/tpm-pacer.ts` (`TpmPacer`)**:
  - 60초 슬라이딩 윈도우 기반 실시간 분당 토큰 소비율(TPM) 추적 및 초과 시 조기 대기/서킷 제어로 429 Quota Exhaustion 원천 차단.
* **`src/models/fallback-router.ts` (`FallbackRouter`)**:
  - Gemini ➔ Gemma ➔ NVIDIA NIM ➔ OpenRouter 간 다단계 폴백 체인 조정 및 회복 가능 오류(429, 503, 모델 과부하) 자동 우회. `isModelAvailable` 훅으로 `vendorStatus === 'deprecated'` 모델 자동 스킵.
* **`src/models/vendor-sync.ts` (`VendorDiscoveryRegistry`)**:
  - 모델명 하드코딩 없이 `google`, `openrouter`, `anthropic`, `ollama`, `openai-compatible`(NVIDIA/커스텀 포함) 프로토콜 어댑터로 실시간 모델 목록·스펙 조회.
  - `origin: 'custom'`, `userOverrides`, `default`/`stages`/`specialized`를 비파괴 보존하며, `/model sync`·`brain model sync`·`POST /v1/models/sync` 및 `/model endpoint` CRUD 지원.
* **`src/models/routing-profiles.ts` & `src/models/task-classifier.ts`**:
  - 정적 프리셋 하드코딩 없이 가용 모델 스펙(`tier`, `pricing`, `contextWindow`, `supportsVision`) 기반으로 `balanced`/`economy`/`flagship`/`local` 전략과 4역할(`strong`/`work`/`fast`/`vision`) 동적 계산(`/model routing`, `/model auto`).
  - `SPECIALIZED_TASK_CRITERIA` 5슬롯(`image`, `coding`, `reasoning`, `fast`, `blender`) 명시 기준 및 `routing.autoSpecialized` 토글(`/model routing auto on|off`) 제공.
* **`config/models.json`**:
  - `default`: 기본 모델 ID (`gemma-4-26b`)
  - `routing`: 동적 라우팅 전략(`balanced`) 및 `autoSpecialized` 토글
  - `stages`: 단계별 모델 매핑 (`planner`, `worker`, `verifier`)
  - `specialized`: 작업 특화 라우팅 (`image`, `coding`, `reasoning`, `fast`, `blender`)
  - `endpoints`: Google GenAI, OpenRouter, OpenAI, NVIDIA NIM, Ollama API 설정
* **어댑터 구조 (`src/models/providers/`)**:
  - `google.ts`: 최신 `@google/genai` SDK 사용, Vertex AI 및 일반 API Key 모드 지원.
  - `openai.ts`: OpenAI 및 호환 규격(OpenRouter, NVIDIA NIM, Ollama) 엔드포인트 연동.

---

### 3.8 State Management & SQLite WAL Multi-Process Concurrency Engines (`src/infra/state/`, `src/core/memory/`)
* **세션 스토어 & TTL+LRU 캐시 (`src/infra/state/`, `src/infra/cache/`)**:
  - SQLite WAL 영속 세션 데이터베이스(`data/sessions.db`) 기반 저장 및 레거시 JSON/필드(`context_layer`/`taskContext`) 1회 자동 마이그레이션 지원.
  - 경량 인덱싱 메타 컬럼(`channel`, `tenant_id`, `active_model`, `turn_count`, `total_tokens`, `total_api_calls`, `last_input`) 기반 `listSessionSummaries()`로 전체 히스토리 파싱 없이 세션 목록·테넌트 필터 조회 (`GET /v1/sessions`).
  - `TtlLruCache` 기반 **Session Hot LRU 캐시**(64개/60s, 스냅샷 `cloneDeep` 격리)와 **`apiResponseCache`**(`/v1/chat/completions` `direct` 모드 테넌트 격리 응답 캐시 + `GET/DELETE /v1/system/cache`), 서버 종료 시 `flushPending()` 안전 플러시 보장.
* **전용 SQLite WAL 동시성 엔진 (`better-sqlite3`)**:
  - **`tasks.db` (`TaskStore`)**: 24/7 비서 백그라운드 태스크 큐 및 브리핑 트랜잭션 관리.
  - **`profiles.db` (`ProfileMemoryEngine`, `UnifiedTimelineStore`)**: 프로파일별 에피소드 기억, 현재 집중 분야(Current Focus), 관계 친밀도(Relational Affinity), `memory_atoms` (FTS5), `memory_atom_vectors` (Float32 RRF), 및 크로스 채널 연속성 `timeline_events` 영속화. `PreTurnMemoryRouter`가 페르소나/참여형 프로파일의 턴 전 자동 회상을 수행하며(개발자 프로파일 Pull-First 유지), `CognitiveExtractor v2`(`cognitive-extractor.ts`) 및 `ProactiveSynthesizer`(`proactive-synthesizer.ts`)와 연동.
  - **`chronicle.db` (`AgentChronicle`)**: 에이전트의 사고 과정, 도구 호출, 관찰 결과 및 의사결정을 타임스탬프 순으로 기록하는 불변 감사 저널.
  - **`domain_library.db` (`DomainLibrary`)**: Google Harness² 기반의 과거 실패 및 성공 경험에서 추출된 도메인 규칙 및 교훈 저장.
  - **`gates.db` (`GateStore`)**: CI/CD 배포 게이트 승인 대기 상태, 승인 토큰, 변경 감사 로그 영구 보관.
  - **`budget.db` (`CostLedger`)**: 모델별 토큰 비용 원장 및 일/월 하드 예산 상한 관리.
  - **`audit.db` (`AuditLogger`)**: 게이트웨이 RBAC·HITL·웹훅 불변 감사 로그 영속화.
  - **`webhooks.db` (`WebhookStore`)**: 인바운드 웹훅 트리거 및 HMAC-SHA256 시크릿 관리.
  - **`tool_executions.db` (`ToolExecutionJournal`)**: 도구 실행 신원(`tool_call_id`), SHA-256 재시도 체인, `exit_code`, `touched_files`, HITL 연계 및 `CompletionGate` 검증 증거 SSOT.
  - **`agent_identities.db` (`AgentIdentityStore`)**: 단기·최소 권한 위임 신원(`bid_`) 해시 저장 및 개별 폐기.
  - **`semantic_dictionary.db` (`IntentDictionary`)**: 스킬·도메인·대화형·인지 방법론(`methodology_archetype`, `methodology_verification`) 동적 Key-Value 매칭 및 런타임 학습 사전.
  - **`dolls.db` (`DollStore`)**: 선택적 장착 자율 자아(`Aria`) 영속 저장소 (미장착 시 비용 0).
  - **동시성 및 WAL 크기 제어 (`src/infra/sqlite.ts`)**: WAL(Write-Ahead Logging) 모드로 다중 프로세스(CLI, API 서버, 게이트웨이 데몬) 동시 읽기/쓰기를 지원하며, `wal_autocheckpoint = 200` 및 종료 시 `wal_checkpoint(TRUNCATE)`로 `-wal` 파일 비대화를 자동 방지.
  - **캐시 단일화**: 레거시 `CacheManager`(`<knowledge_cache>`)는 폐기·제거되었으며, 작업 상태는 `context.layer` + `FactLedger` 2각으로 유지하고 런타임 캐시는 `TtlLruCache` / `apiResponseCache`만 사용.

---

### 3.9 24/7 Autonomous Secretary, TaskStore, CronScheduler, Webhooks & Recipes (`src/modules/`)
* **`src/modules/tasks/assistant.ts` (`AssistantEngine` Facade)**:
  - 24시간 자율 비서 엔진: 백그라운드 워커 타이머, HITL 승인 중재, 다중 채널(Telegram, Slack, Discord, 웹훅) 결과 발송.
  - 독립 실행 컨텍스트 격리(`assistant-{taskId}`)를 통해 메인 대화 세션 오염 원천 방지.
  - `getInstance()` 구조적 싱글톤 지원.
* **`src/modules/tasks/task-store.ts` (`TaskStore`)**:
  - SQLite WAL 기반 고성능 멀티 프로세스 동시성 태스크 큐 엔진.
* **`src/modules/tasks/cron-scheduler.ts` (`CronScheduler`)**:
  - 영속 크론잡 스케줄링, 서킷 브레이커, 일시중지/재개 및 절전 모드 복귀 시 `rescheduleMissedCrons` catch-up 복구 전담.
* **`src/modules/tasks/project-orchestrator.ts` (`ProjectOrchestrator`)**:
  - 고차원 프로젝트 목표를 아키텍처 기획 ➔ 에셋 파이프라인 ➔ 코어 구현 ➔ 테스트 검증 ➔ Git 커밋 등 단계별 마일스톤으로 자동 분해하여 비서 큐에 일괄 인큐.
* **`src/modules/webhooks/` & `src/modules/recipes/`**:
  - HMAC-SHA256 인바운드 웹훅 트리거(`POST /v1/hooks/:hookId`) 및 원클릭 실무 자동화 레시피(`/recipe`).

---

### 3.10 Ingress Gateway & Daemon System (`src/gateway/`, `bin/brain-gateway.js`)
* **`src/gateway.ts` & `src/gateway/index.ts` (`HarnessGateway`)**:
  - 24/7 원격 제어 백그라운드 데몬 및 멀티 메신저/배포 게이트 중계기.
  - **멀티 플랫폼 프로바이더 & 패리티**: `TelegramBotProvider`, `SlackBotProvider` (Socket Mode + Block Kit), `DiscordBotProvider` (Gateway WS v10 + Action Rows) 전반에 채널/스레드 단위 세션 격리, 이벤트 중복 제거(dedup), 멀티모달 첨부(`media-handler.ts`), 디바운스 실시간 진행률 편집(`progress-updater.ts`), 3버튼 HITL 범위(`[Once / Session / Reject]`) + 콜백 RBAC 검증, Telegram `sendPhoto` (`/desktop snap`) 및 대화형 설정 마법사(`brain gateway setup` / `/setup 8`) 통합 제공.
* **크로스 플랫폼 IPC 서버 지원 (`src/infra/defaults.ts` SSOT)**:
  - Windows: Named Pipe (`\\.\pipe\harness-gateway-sock`)
  - Linux/POSIX: Unix Domain Socket (`data/gateway/gateway.sock`)
* **`src/gateway/gateStore.ts` (`GateStore`)**:
  - 배포 게이트 상태 SQLite(`gates.db`) 저장 및 변경 감사 로그 영구 보관.
* **데몬 실행 및 Windows Interactive Logon Task (`scripts/run_gateway.js`)**:
  - Windows에서는 `brain gateway startup`으로 `wscript.exe` + VBScript 숨김 러너를 통해 창 없는 **Interactive Logon Task**(`BrainHarnessGatewayInteractive`, `Priority=4` 일반 우선순위)로 Session 1에 자동 기동되어 콜드 부팅 직후부터 원격 데스크톱 GUI 제어 및 네이티브 UTF-8 로깅을 안정적으로 수행.
  - Linux/macOS는 `bin/brain-gateway.js` 바이너리 및 `scripts/brain-gateway.service` systemd 유닛 연동.

---

### 3.11 CLI & UI Interface (`src/cli/`, `src/server/`)
* **`src/cli/main.ts`**:
  - 대화형 REPL 및 일회성 원샷 실행(`brain "<prompt>"` / `brain -p "<prompt>"`).
  - CWD 지정 플래그(`-C` / `--workspace`), 버전(`-v`), 도움말(`-h`) 파싱.
* **`src/cli/ui.ts`**:
  - ANSI 색상 기반 실시간 스피너, `<thinking>` 스트리밍 브로드캐스팅, 도구 실행 결과 포맷터.
* **`src/commands/`**:
  - 도메인 커맨드 핸들러 (`system`, `model`, `session`, `approval`, `task`, `worktree`, `memory`, `skill`, `gateway`, `desktop`, `update`, `doctor`, `budget`, `mcp`, `recipe`).
* **`src/server/server.ts` & `src/server/web/` (`src/infra/defaults.ts` SSOT)**:
  - 다크 글래스모피즘 Web SPA 대시보드 및 REST API / SSE 스트리밍 게이트웨이 (`http://localhost:3199`), 401 single-flight 인증 프롬프트, 인증 토큰 기반 아바타 Blob 페치, `escapeHtml` XSS 방어 탑재.

---

### 3.12 Type System (`types/`)
* **루트 전용 타입 정의 레이어 (`types/`)**:
  - `src/` 외부 루트 디렉터리에 위치하여 소스 빌드 산출물과 완전 격리.
  - `types/session.d.ts`: 세션, 컨텍스트 레이어, 워킹 메모리, 히스토리 DTO 정의.
  - `types/harness.d.ts`: Harness² 8대 컴포넌트(c1..c8) 및 프로파일 인터페이스.
  - `types/protocol.d.ts`: XML 프로토콜 v2.3.0 요청/응답 스키마.
  - `types/skill.d.ts`: 표준 스킬 및 메타데이터 타입 규격.
  - `types/index.d.ts`: 통합 re-export 진입점. `tsconfig.json` path mapping(`"types": ["types/index.d.ts"]`)을 통해 전체 모듈에서 `from 'types'`로 단일 참조.

---

### 3.13 Centralized Paths & Atomic File I/O (`src/infra/paths.ts`, `src/infra/fs-utils.ts`)
* **`src/infra/paths.ts` (`PATHS`)**:
  - `PACKAGE_ROOT`와 `USER_HOME`(`~/.brain` 또는 `%USERPROFILE%\.brain`)을 분리하여 읽기 전용 npm 글로벌 설치 및 컨테이너 배포 환경 완벽 지원.
  - 동적 `getDataRoot()`: 프로덕션에서는 `~/.brain/data`, 개발 저장소에서는 `./data`, 테스트 시 격리 샌드박스 경로 반환.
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

### 3.15 Pluggable Virtual Sandbox Isolation Engine (`src/core/sandbox/`)
* **`SandboxManager` (`src/core/sandbox/sandbox-manager.ts`)**:
  - 멀티 드라이버 수명주기 조정자. 환경 설정 및 정책에 따라 최적의 샌드박스 드라이버를 선택하고, 컨테이너 부재 시 호스트 격리 드라이버로 자동 폴백.
* **`EnvSanitizer` (`src/core/sandbox/env-sanitizer.ts`)**:
  - 격리된 실행 환경으로 호스트의 민감 API 키(`GEMINI_API_KEY`, `OPENAI_API_KEY` 등)나 자격증명이 누출되지 않도록 환경 변수를 동적으로 정제(Sanitization).
* **`HostJailDriver` (`src/core/sandbox/drivers/host-jail.ts`)**:
  - 외부 의존성 없는 순수 Node.js 기반 CWD 경계 격리 드라이버. 실행 타임아웃 강제 및 크로스 플랫폼 PID 그룹 프로세스 트리 완전 종료(`tree-kill`) 보증.
* **`DockerSandboxDriver` (`src/core/sandbox/drivers/docker-sandbox.ts`)**:
  - Docker 컨테이너를 활용한 OS 수준의 파일시스템 및 네트워크 완전 차단(`--network none`, 메모리/CPU 쿼터 제한) 샌드박스.

---

### 3.16 Google Research Harness² Dual Recursion Subsystem
* **Task-Level Recursion (PPC 루프 - `src/core/engine/harness2-loop.ts`, `src/core/engine/harness2-spec.ts`)**:
  - Propose(제안) ➔ Probe(탐침) ➔ Compose(합성) 파이프라인을 통해 단일 태스크의 실행 하네스 컴포넌트(c1..c8)를 대조·정제.
  - `runWithAbortTimeout()` 기반의 타임아웃 즉시 취소 및 Omitted-is-Inherited 규칙을 통한 선조 하네스 차분 상속.
* **Harnessing-Level Recursion (도메인 지식 축적 - `src/core/memory/domain-library.ts`)**:
  - 실증 경험 성찰자(Experience Reflector)를 통해 도구 실행 및 실패 사례에서 일반화된 도메인 규칙을 도출(단순 대화 Q&A 노이즈 필터링 및 단일 비동기 LLM 반성 경로).
  - SQLite WAL 기반 `domain_library.db`에 영구 보존하여 Pull-First 인덱스(`<pull_catalog><memory>`) 또는 명시적 인젝션으로 활용.

---

### 3.17 4-Plane Context Architecture, Pull-First Hydration & 4-Stage Compaction (`src/core/context/`)
* **4-Plane 컨텍스트 분해 및 접두사 캐시 불변성**:
  - **불변 `<system>` 접두사**: 프로토콜·가드레일·정적 역할 정의만 유지해 턴 간 프롬프트 캐시 적중률 극대화 (가변 장면은 `<user_request><current_scene>`으로 분리).
  - **Plane 1 (Verified State Ledger - `fact-ledger.ts`)**: 도구 실행으로 확인된 엔티티·상태(`id`, `status`, `recentActions`)를 `<verified_state>` SSOT로 결정론적 유지(HITL 승인 재개 경로 포함).
  - **Plane 2 (Pull-First 카탈로그 & 동적 하이드레이션)**: 초기 턴에는 `<pull_catalog>`(`tools`/`skills`/`memory`) 통합 경량 인덱스만 노출하고, LLM이 필요 시 `READONLY_PULL_TOOLS`(`skill.hydrateToolsAsync`, `skill.getSkillAsync`, `memory.recallAsync` 등)로 직접 하이드레이션하여 턴당 토큰 소모 절감.
  - **Plane 3 & 4 (5-Slot 거버넌스 & Soft-Budget)**: `SlotInspector` 기반 5개 슬롯 할당 및 4단계 점진적 컴팩션(`compactor.ts`).
* **의도 기반 3단계 컨텍스트 티어링**:
  - **Tier 0 (Micro)**: 인사, 단순 질의 시 도구 스키마를 비워 초고속 저비용 응답 생성 (`<system>` 가드레일 원문은 항상 유지).
  - **Tier 1 (Focused)**: 특정 파일 읽기/수정 시 필요한 도구만 선택 주입.
  - **Tier 2 (Agentic)**: 다단계 기획, 복합 프로젝트 자율 개발 시 전체 역량 활성화.
* **모델 기반 유동 Soft-Budget 거버넌스 (`SlotInspector.resolveSoftBudget`)**:
  - 고정 3,500 토큰 대신 각 모델의 실제 `contextWindow`·`tpmLimit`·`capacityClass`에서 동적으로 예산을 산출 (예: `gemma-4-26b` 16K TPM → `7,200` 토큰, Flagship 262K 모델 → 최대 `32,000` 토큰).
* **모델 용량 연동 4단계 점진적 컴팩션 엔진 (`src/core/context/budget/compactor.ts`)**:
  - **L1 (Delta Offloading)**: 모델 용량에 따른 임계 길이(`300 / 700 / 1400`) 초과 과거 도구 결과를 해시 참조로 오프로딩.
  - **L2 (Micro-Summarization)**: 모델 용량별 보존 턴(`3 / 4 / 6`)을 제외한 오래된 턴을 핵심 요약으로 축약 (`runWithAbortTimeout` 적용).
  - **L3 (Cache Eviction & Dynamic LTM Cap)**: 지식 캐시 LRU 정리 및 `targetBudget` 비례 LTM 상한 적용.
  - **L4 (Emergency Compaction)**: 토큰 임계 초과 시 비대한 출력과 오래된 턴만 정리하되, **최근 사용자 `<user>` 입력 원문(`1~2턴`)은 절대 삭제하지 않고 보존**.

---

### 3.18 Automated Bootstrap & Environment Diagnostics (`src/infra/bootstrap.ts`, `src/commands/doctor.ts`)
* **`ensureBrainHomeInitialized()` (`src/infra/bootstrap.ts`)**:
  - 최초 실행 시 `~/.brain/` 디렉터리 트리(`config/`, `profiles/`, `skills/`, `data/`, `sessions/`, `tasks/`, `logs/`)를 자동 생성하고 기본 정책(`harness-policy.json`), 프로파일, `.env` 템플릿 복사.
* **`brain doctor` (`src/commands/doctor.ts`)**:
  - Node.js 런타임 버전, OS/Arch, SQLite `better-sqlite3` 네이티브 애드온 무결성, 디렉터리 쓰기 권한, 각 벤더별 API 키 상태, 모델 파이프라인, 텔레그램 게이트웨이 연동 상태를 한눈에 검증하는 진단 리포트 생성.

---

### 3.19 Standalone CLI Binaries & Deployment Entrypoints (`bin/brain.js`, `bin/brain-gateway.js`, `index.js`)
* **`bin/brain.js`**:
  - Shebang(`#!/usr/bin/env node`) 탑재.
  - 빌드된 네이티브 산출물(`dist/src/main.js`) 존재 시 순수 Node.js로 즉시 기동하며, 소스 개발 환경에서는 내장된 `tsx`로 자동 폴백.
  - 대화형 REPL, CWD 지정(`-C`), 원샷 프롬프트 실행(`brain "<prompt>"`), 웹 서버 구동(`brain serve`), 진단(`brain doctor`) 일괄 지원.
* **`bin/brain-gateway.js`**:
  - 텔레그램 백그라운드 게이트웨이 데몬 전용 전역 실행 진입점.
* **`index.js`**:
  - 외부 npm 라이브러리로써 Brain을 임베딩하거나 서브모듈로 활용할 수 있는 표준 진입점.

---

### 3.20 Production AI Agent Backend Subsystem (`src/server/agent-backend/`)
Brain Harness를 멀티테넌트 B2B/B2C SaaS형 프로덕션 에이전트 백엔드 서버로 즉시 구동할 수 있도록 설계된 모듈형 엔터프라이즈 하위 시스템입니다:
* **멀티 테넌시 및 인증/보안 거버넌스 (`src/server/agent-backend/tenant/`)**:
  - **`TenantStore`**: `data/backend/tenants.db` (SQLite WAL) 기반 테넌트 등록, API 키(`bk_live_...`) 안전 발급(SHA-256 단방향 암호화 해싱 저장), 분당 요청 수(RPM) 슬라이딩 윈도우 레이트 리미팅, 테넌트별 월간 토큰 쿼터 추적.
  - **`AuthMiddleware`**: `Authorization: Bearer <token>`, `X-API-Key` 통합 인증(`BRAIN_SERVER_TOKEN` / 테넌트 API 키 `bk_live_*`) 및 REST `/v1/agent/*` · WS `/v1/agent/ws` 테넌트 소유권(IDOR) 격리 강제(임의 `X-Tenant-ID` 무인증 우회 차단). `BRAIN_REQUIRE_AUTH` 및 `BRAIN_SERVER_TOKEN`이 모두 미설정된 순수 로컬 개발 환경에서만 기본 시스템 테넌트로 매핑.
* **내구성 비동기 작업 큐 및 워커 풀 (`src/server/agent-backend/queue/`)**:
  - **`JobStore`**: `data/backend/agent_jobs.db` (SQLite WAL) 기반 비동기 에이전트 작업(`AgentJob`) 상태 영속화 (`queued` $\rightarrow$ `running` $\rightarrow$ `awaiting_approval` $\rightarrow$ `completed` / `failed` / `cancelled`).
  - **`JobQueue`**: 이벤트 기반 인메모리 Pub/Sub 및 영속 스토어 통합 큐.
  - **`JobWorkerPool`**: 설정 가능한 최대 동시성(기본 5개 동시 실행) 워커 풀. `BrainRunner`를 통해 에이전트 루프를 백그라운드 구동하며, 실시간 사고 과정(`thinking`), 도구 호출(`tool_call`), 결과(`tool_result`)를 실시간 이벤트로 스트리밍. Tier 4 고위험 작업 발생 시 상태를 `awaiting_approval`로 전이하고 세션을 안전하게 동결.
* **분산 관측성 및 텔레메트리 트레이싱 (`src/server/agent-backend/telemetry/`)**:
  - **`AgentTracer`**: `data/backend/traces.db` (SQLite WAL) 기반 분산 트레이스 및 스팬(`Span`) 계층 기록 (LLM 생성, 도구 실행, 샌드박스, 컨텍스트 축약). 소요 시간(ms), 입출력 토큰, 추정 비용(USD)을 정밀 산출하며 **Langfuse Ingestion** 및 **OpenTelemetry** 표준 규격 내보내기 지원.
* **무의존성 양방향 WebSocket 게이트웨이 (`src/server/agent-backend/websocket/`)**:
  - **`AgentWebSocketGateway`**: 외부 무거운 npm 라이브러리(`ws` 등) 없이 순수 Node.js 내장 모듈(`crypto`, `net`)만으로 구현된 RFC 6455 웹소켓 서버 (`/v1/agent/ws` / `/ws`). 실시간 양방향 프롬프트 제출, 사고 스트림 수신, HITL 원클릭 승인/거절 지원.
* **클라우드/원격 샌드박스 드라이버 (`src/core/sandbox/drivers/cloud-driver.ts`)**:
  - E2B, Modal, Firecracker 등 원격 마이크로VM 또는 웹훅 기반 컨테이너 샌드박스를 연동할 수 있는 표준 플러그형 드라이버.
* **엔드포인트 연동 (`/v1/agent/*`)**:
  - `POST /v1/agent/jobs`, `GET /v1/agent/jobs/:id/events` (SSE 스트림), `POST /v1/agent/jobs/:id/approve`, `GET /v1/agent/traces`, `GET /v1/agent/tenants` 등 완전한 비동기 REST API 제공.
* **상세 아키텍처 및 클라이언트 통합 가이드**:
  - [`docs/AGENT_BACKEND.md`](./docs/AGENT_BACKEND.md)에 상세 명세, 데이터 모델 및 cURL/TypeScript/Python 클라이언트 예제 완비.

---

### 3.21 Self-Update & Safe Home Synchronization (`src/infra/updater.ts`, `src/commands/update.ts`)
Brain은 로컬 소스 체크아웃(`git`), npm 전역 패키지(`npm-global`), Git URL 전역 설치(`git-global`) 환경을 자동 감지해 무중단으로 업데이트를 확인하고 적용하는 자가 업데이트 엔진(`BrainUpdater`)을 제공합니다:
* **12시간 캐시 기반 비동기 업데이트 알림 (`src/infra/updater.ts`, `src/cli/main.ts`)**:
  - REPL 시작 시 캐시(`data/update-check.json`)를 0ms 동기 조회해 새 버전이 감지된 경우에만 안내를 출력하고, 백그라운드에서 비동기로 12시간 TTL 캐시를 갱신합니다(`BRAIN_DISABLE_UPDATE_CHECK=1`로 비활성화 가능).
* **안전한 `~/.brain` 비파괴 병합 (`syncUserHomeAssets`)**:
  - 업데이트 적용 시 또는 `/update sync` 실행 시 패키지의 `models.json`, `harness-policy.json`, 기본 프로파일(`config/profiles/*.json`)의 신규 항목을 `~/.brain`에 병합합니다.
  - 기존 파일 수정 전 `.bak` 백업을 생성하며, `isUserCustom: true` 커스텀 프로파일·사용자 기본 모델 설정·`.env` 비밀키는 보존합니다.
* **CLI 및 Web Cockpit 제어 (`src/commands/update.ts`, `src/server/routes/system-routes.ts`)**:
  - CLI: `brain update [check|apply|sync]` 및 대화형 `/update [check|apply|sync] [--stash] [--no-sync] [--overwrite-builtins] [--restart-gateway] [--dry-run]`, `brain doctor` 버전/모드 표시.
  - REST API & 웹 UI: `GET /v1/system/update`, `POST /v1/system/update/check`, `POST /v1/system/update/sync`, `POST /v1/system/update/apply` 및 사이드바 버전 배지·상단 업데이트 알림 배너·환경설정 모달 제어 패널 제공.

---

### 3.22 App-Agnostic Remote Desktop & Computer Use (`src/modules/desktop/`, `src/server/routes/desktop-routes.ts`)
특정 앱이나 IDE에 종속되지 않고 운영체제 GUI 전체(Antigravity, VS Code, Photoshop, 브라우저 등)를 모바일/웹 및 자율 에이전트 루프가 안전하게 보고 제어하는 통합 Computer Use 아키텍처입니다:
* **멀티모달 VLM 비전 파이프라인 (`src/models/providers/*`, `src/harness/index.ts`, `src/core/engine/*`)**:
  - `ProviderImageInput` 기반으로 OpenAI-Compatible(`image_url`), Google GenAI(`inlineData`), Anthropic Messages(`image` base64 블록)에 스크린샷 이미지를 직접 전달합니다.
  - `ResponseDispatcher.extractAndStripVisionImages`가 툴 결과의 `_visionImage`를 추출해 `AgentLoop`의 다음 추론 턴에 **최근 2프레임(Image Observation Decay)** 만 첨부하고, XML/DB에는 base64 원문을 남기지 않아 컨텍스트 폭발을 방지합니다.
* **상주 Win32/UIA 브리지 및 정규화 드라이버 (`src/modules/desktop/desktop-driver.ts`)**:
  - Windows Per-Monitor V2 DPI 인식 + 다중 모니터 가상 화면 지원 C#(`BrainDesktopBridge`) 상주 프로세스를 숨김 파이프 JSON-Lines로 구동해 매 호출 PowerShell 재기동 지연을 제거합니다.
  - 해상도·배율 독립적인 `0..1000` 정규화 좌표계, **Windows UI Automation(UIA)** 트리 추출, **Set-of-Mark(`[id]`)** 배지·격자 오버레이 렌더링, Win32 `SendInput` **UTF-16 Unicode(한글/이모지) 직접 타이핑** 및 부드러운 드래그·휠·단축키를 지원합니다.
* **안전 가드레일 (`src/modules/desktop/computer-use-guard.ts`)**:
  - **1탭 긴급 정지(Kill-Switch)**, **Window Scope Lock (`allowApps`)**, 비밀번호 관리자/결제/UAC **민감 창 차단**, 위험 단축키(`Ctrl+Alt+Del`, `Alt+F4`, `Win+L`) 차단, **사용자 마우스 점프(Human Takeover) 자동 일시정지**를 단일 정책으로 강제합니다.
* **세션 가시성 점검 & 검증된 앱 카탈로그 (`session-probe.ts`, `app-catalog.ts`)**:
  - `DesktopSessionProbe`가 비대화형 Windows Session 0 실행 여부를 사전 탐지해 GUI 캡처/입력 실패 전에 즉시 복구 가이드를 제시하며, `AppCatalog` + `system.findAppsAsync` / `system.openAppAsync`가 시작 메뉴 `.lnk`, Registry App Paths, UWP 앱, `PATH` 기반 앱 탐색·실행 및 창 표시 검증을 수행.
* **모바일 웹 원격 조종석 · Telegram `/desktop snap` & 터널 탐지 (`src/server/web/remote-desktop.js`, `src/commands/desktop.ts`)**:
  - `/v1/desktop/*` REST API(Bearer 인증), LAN/Tailscale/Cloudflare Tunnel 주소 탐지(`remote-tunnel.ts`), `/desktop snap` 및 Telegram `sendPhoto` 이미지 직접 전송, `/desktop` (`/cu`, `/remote`) CLI 제어, 모바일 터치 리플·클릭/우클릭/더블클릭/드래그/스크롤·유니코드 입력·단축키 바·`🛑 STOP` 버튼을 제공합니다.

---

### 3.23 Single-Harness Dolls Autonomous Identity (`src/modules/dolls/`, `src/commands/doll.ts`)
기존 직무 프로파일(`developer` 등)이나 일회성 역할극 마스크(`character-*`)와 직교하는 **단일 하네스 장착형 자율 자아(`Aria · 청룡`)** 서브시스템입니다 ([`docs/DOLLS_ARCHITECTURE.md`](./docs/DOLLS_ARCHITECTURE.md)):
* **Zero Core Coupling (미장착 시 비용 0)**: `dolls.db` 미초기화·비활성 상태에서 `0 tokens` · `0 DB writes`를 유지하며 `PromptBook`의 선택적 `IdentityProvider` 훅 1개와 `AssistantEngine` 비동기 훅으로만 연결됩니다.
* **결정론적 정체성 컴파일 (`identity-compiler.ts`)**: `dolls.db`의 게놈·내적 상태·신념 원자를 프로파일 강도(`low`/`medium`/`full`)에 맞춰 **`<= 280 tokens`** 상한의 `<doll_identity>` XML로 직렬화합니다(`character-*` 페르소나 세션에서는 주입 배제).
* **Fail-Closed 자율 Heartbeat & 유계 진화 (`heartbeat-engine.ts`, `evolution-engine.ts`)**: `curiosity`/`care`/`craft`/`order` 4종 플러그형 드라이브가 `isDollToolAllowed()` (`dollAllowedTools` 화이트리스트), 경량 `chat` 프로파일(`maxIterations: 4`, 틱당 ~`2.5K` tok), Doll 격리 워크스페이스, Quiet Hours 정책 아래 자율 실행하며, `|delta| <= 0.03` 유계 드리프트 · `evidenceCount >= 3` 신념 승격 · HITL Anchor 잠금 · 스냅샷 롤백을 지원합니다.
* **비주얼·인터페이스 통합**: 승인된 청룡 엠블럼(`assets/dolls/aria-logo.png` → `src/server/web/aria-logo.png` + `aria-logo.svg` 폴백)을 웹 콕핏 파비콘 및 `#/dolls` 뷰에 적용했고, `/doll help|init|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel`과 `/v1/dolls/*` REST 및 `doll_activity` SSE를 제공합니다.

### 3.24 Backup, Migration, Scoped Reset & Safe Uninstall (`src/infra/backup/`, `src/commands/backup.ts`, `src/cli/data-cli.ts`)
외부 npm 의존성 없이 OS 내장 `tar`와 `better-sqlite3` 온라인 스냅샷(`srcDb.backup()`)을 결합한 단일 `.tar.gz` 데이터 수명주기 관리 서브시스템입니다:
* **보안 정책 & 단일 진실원 (`scope-catalog.ts`)**: `BACKUP_SCOPE_CATALOG` (`config`, `skills`, `dolls`, `memory`, `tasks`, `history`, `workspace`) SSOT와 `isForbiddenBackupPath()`를 통해 `.env*`, `*.token`, `*.pid`, `*-wal`, `*-shm`, `*.key`, `*.pem`, `..`, 절대 경로를 백업에서 항상 제외하고 해제 시 Zip-Slip을 차단합니다.
* **무결성 검증 & 교차 PC 이전 (`sqlite-snapshot.ts`, `archive-service.ts`, `restore-service.ts`)**: SHA-256 체크섬 및 `PRAGMA integrity_check` 검증, `dryRun`, 자동 `pre-restore-*.tar.gz` 안전 백업, WAL/SHM 정리 후 원자적 교체, JSON 이스케이프 홈 경로 재매핑(`--remap-paths`)을 제공합니다.
* **스코프 초기화 & 안전 제거 (`uninstall-service.ts`)**: `resetBrainScope()`(`--backup`, `--dry-run`)와 `uninstallBrain()`(게이트웨이 중지 및 등록된 스케줄 작업 제거, 기본값으로 `~/.brain` 보존, `--purge-data` + `DELETE` 확인 시에만 영구 삭제)을 제공합니다.
* **권한 분리 인터페이스**: 파괴적 작업(`restore`, `reset`, `uninstall`)은 로컬 **CLI 전용**(`brain backup restore`, `brain data reset`, `brain uninstall`)으로 제한하고, 슬래시(`/backup`)·Telegram·REST(`GET /v1/system/storage`, `GET /v1/system/backups`, `POST /v1/system/backup`, `POST /v1/system/backup/verify`)는 안전한 작업만 노출합니다.

---

## 4. Brain Agent XML Protocol v2.3.0 규격 및 100% XML 송수신 아키텍처

Brain Harness는 모든 상호작용(시스템 프롬프트, 도구 선언, 유저 요청, 피드백, 자가 교정, 계획 수립)을 **100% 순수 XML 규격**으로 통제합니다.

### 4.1 루트 태그 및 통합 구조 (Protocol v2.3.0)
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

  <!-- 2. 실시간 사용자 브로드캐스팅 추론 (CLI/UI 스피너에 실시간 스트리밍됨) -->
  <thinking>
    1번 파일을 파악했습니다. 다음으로 package.json과 tsconfig.json을 병렬로 읽어 의존성과 빌드 타겟을 동시에 분석하겠습니다.
  </thinking>

  <!-- 3. 액션 (다음 중 1가지 유형 선택) -->

  <!-- Case A: 단일 또는 다중 병렬 도구 실행 요청 (Model -> Engine, Parallel Tool Calling) -->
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

  <!-- Case B: 도구 실행 결과 (Engine -> Model Only, 배치 피드백) -->
  <tool_result>
    <request_id>req-001</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output><![CDATA[{"name": "brain", "version": "2.0.0"}]]></output>
    <summary>package.json 읽기 완료</summary>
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

---

### 4.2 불변 시스템 프롬프트 & 동적 `<user_request>` / `<skill_library>` XML 규격
`PromptBook`은 Prefix Caching과 행동 일관성을 위해 **불변 영역(`<system>`)**과 **동적 컨텍스트 영역(`<user_request>`)**을 엄격히 분리해 XML로 조립합니다:
```xml
<system>
  <protocol version="2.3.0">Brain Agent XML Protocol</protocol>
  <guardrails>
    [SECURITY MANDATE] ...
  </guardrails>
  <role>
    <name>Fullstack Developer Agent</name>
    <instruction>You are a senior enterprise software engineer...</instruction>
    <context>Focus on security best practices...</context>
  </role>
</system>
```

동적 도구 스펙(`<skill_library>`), 통합 Pull-First 카탈로그(`<pull_catalog>`), 동적 지시(`<directives>`), 기억·장면(`<memory_context>`), 세션 작업 상태(`<session_state>`)는 매 턴마다 `<user_request>` 내부에만 안전하게 조합됩니다(비어 있는 그룹은 생략, 가변 `<runtime_environment>`는 `<user_input>` 직전 배치):
```xml
<user_request>
  <skill_library>
    <skill name="file" desc="Safe asynchronous file system operations">
      <fn name="readFileAsync" params="(filePath*:str, startLine:num, endLine:num)" desc="Read file content..." />
    </skill>
  </skill_library>
  <pull_catalog>
    <tools via="skill.hydrateToolsAsync(names)">cron, git, memory, web</tools>
    <skills via="skill.getSkillAsync(name)">
      <s name="code-edit">Analyze, patch, refactor...</s>
    </skills>
    <memory via="memory.recallAsync(query, scope), ..." domains="general, coding" sections="User Preferences" chronicle="12" />
  </pull_catalog>
  <session_state>
    <context_layer>
      <chat_summary>프로젝트 빌드 분석 중</chat_summary>
      <working_memory>
        <item>Goal: TypeScript 마이그레이션</item>
      </working_memory>
    </context_layer>
  </session_state>
  <conversation_history>
    <turn index="1">
      <user><![CDATA[auth.js 파일 확인해줘]]></user>
      <assistant><![CDATA[파일 분석 결과입니다...]]></assistant>
    </turn>
  </conversation_history>
  <runtime_environment now="2026-12-27 03:00" tz="Asia/Seoul" session="default-session" channel="cli" workspace_root="..." />
  <user_input>
    <![CDATA[src/auth/service.js 파일 읽어서 단위 테스트 작성해줘]]>
  </user_input>
</user_request>
```

### 4.4 에이전트 다중 병렬 도구 호출 규격 (Parallel Tool Calling & Thinking)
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

### 4.5 엔진 $\rightarrow$ 모델 피드백 루프 (Turn 2, 배치 결과 집약)
엔진은 검증된 독립적 읽기 도구의 결과를 `Promise.all`로 취합합니다. 쓰기 또는 효과 미확인 도구가 포함되면 선언 순서에 따라 실행하고, 두 경우 모두 단일 배치 피드백을 모델에 전달합니다:
```xml
<agent_response>
  <tool_result>
    <request_id>req-001</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output><![CDATA[{"name": "brain", "version": "2.0.0"}]]></output>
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

### 4.6 하네스 인터셉션 & 자가 교정 XML 피드백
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
   - `<final_response>` 검출 시: 최종 결과 반환 및 SQLite WAL 세션 스토어(`data/sessions.db`) 저장.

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

## 7. 최근 고도화 요약 & 향후 로드맵 (Roadmap)

### 7.0 v2.0.9 백업·이관 · 자가인식 · 경로 선택 · 런타임 위생 · 프로바이더 중립 온보딩 (완료)
* **단일 `.tar.gz` 백업/검증/이관/안전 제거 (`src/infra/backup/`, `/backup`, `brain backup|data|uninstall`)**: `.env`/시크릿 상시 제외, SQLite 온라인 스냅샷, SHA-256 + `PRAGMA integrity_check`, CLI 전용 복원/리셋/제거.
* **하네스 자가인식 & 영구 설정 제어 (`SelfConfigRegistry`, `settings.json`, `skills/brain-self-guide/`)**: 전 운영 프로필 `self` 개방, 동적 HITL/YOLO 위험 티어, `audit.db` 감사 + 1스텝 롤백, 최신 문서 allowlist 독해.
* **경로 분리 · 런타임 위생 · 프로바이더 중립화**: `BRAIN_DATA_DIR` 테스트 모드 분리 및 `install.ps1`/`install.sh`/`brain init`/`/setup 9` 경로 선택, `buildStamp` 기반 구 빌드 게이트웨이 감지 · `/update plan` · `doctor --fix` 스크래치 24h TTL 회수기 · Telegram IPv4 우선 지터 백오프, 테이블 기반 `schemaVersion` 마이그레이션 + `"auto"` 프로바이더 자동 매칭(`openrouter`/`openai`/`anthropic`/`google`/`nvidia`/`ollama`), `/skills list-modified`, **78개 헤르메틱 테스트 스위트**.

### 7.1 v2.0.6 안전 폐루프 RSI · Stateless 크론 · Mission Control 웹 콕핏 (완료)
* **안전 폐루프 자가개선 RSI-1~4 (`docs/RSI_ARCHITECTURE.md`, `src/modules/rsi/`, `src/agent-tools/self/`)**: Tier 0–3 불변/가변 경계(`config/rsi-boundary.json` + `SelfBoundaryGuard`), 12번째 내장 도구 `self`, Worktree 격리 제안 및 검증 게이트(`/rsi`), HITL/비회귀 승격 + `GatewayWatchdog` 자동 롤백, `RsiStateMigrator` WAL 백업 마이그레이션, Tier 2 `~/.brain/` 오버레이 분리 및 `RsiUpdateReconciler` 업스트림 정합성 조정.
* **절전 복귀 · Stateless 크론 & Mission Control 웹 콕핏**: 크론 `catchUpPolicy: 'run_once'` 기본화 + 절전 복귀 시계 점프 복구 + 반복 크론 기본 Stateless 실행 + `<runtime_environment>` 시각/타임존 주입; `BrainStore` 중앙 상태관리 + SSE `/v1/events/stream` + Mission Control Bento 뷰(모델 서킷 브레이커, SVG 예산 게이지, 크론 카운트다운) + `RSI Console` + 우측 `Live Agent Inspector`(`Ctrl+I`) + 멀티 세션 전환 + `Ctrl+K` 커맨드 팔레트, **59개 헤르메틱 테스트 스위트** 달성.

### 7.2 v2.0.5 안정화 · 보안 · 원격 데스크톱 고도화 (완료)
* **원격 데스크톱 & 창 없는 대화형 게이트웨이**: `DesktopSessionProbe` Session 0 탐지, `AppCatalog`(`findAppsAsync`/`openAppAsync`), `/desktop snap` + Telegram `sendPhoto` 첨부, Telegram/Slack/Discord 3버튼 HITL 범위(`Once`/`Session`/`Reject`) + RBAC·미디어/중복제거/진행률 패리티, `wscript.exe` 기반 창 없는 Interactive Logon Task(`Priority=4`, UTF-8 로그).
* **전수 보안/동시성 감사 & 아키텍처 정리 (P0/P1/P2)**: `SSRF Guard`(`src/guards/ssrf-guard.ts`), API 키 유출 격리, `PathGuard` `AsyncLocalStorage` 및 심볼릭 조상/lexical `..` 방어, 산문 제외 `OutputInterceptor`, `/v1/agent/*`·WS 통합 인증 및 IDOR 방어, `src/infra/defaults.ts` SSOT, 웹 UI 401 single-flight·XSS 방어 및 **54개 헤르메틱 테스트 스위트** 달성.

### 7.3 v2.0.4 확장 아키텍처 (완료)
* **Dot + GrokBot + Orca 모듈 이식**: SQLite WAL `memory_atoms` + FTS5/Vector RRF 하이브리드 검색, `slotKey` 모순 갱신 체인, `MemoryPolicy`, `<temporal>`·`<behavior_gate>`·`<open_commitment>` 동적 주입, `ProactiveSensorHub` 컴패니언 안부 센서.
* **협업 · 지식 흡수 · 캐릭터 카드**: 멀티 프로파일 라운드테이블 `/council` (Architect→Developer Worktree→Reviewer), `.brain/inbox` 지식 자동 흡수 `/ingest`, Character Card v2/v3 PNG 청크 파서 + 아바타 서빙, Web Cockpit 2-Column 셸 + 감정/친밀도 바 + Web Speech 음성 모드.

### 7.4 향후 차세대 고도화 로드맵 (v2.1.0+)
* **음성 인식 기반 조작 고도화 (Skydive 스타일 라이브 보이스 오퍼레이션)**: STT/TTS 실시간 음성 루프, 핸즈프리 작업 지시·승인·피드백 연동.
* **Computer Use 심화**: 데스크톱 화면 인지 정확도, 다단계 GUI 자동화 복원력, 원격 콕핏 조작성 고도화.
* **DOLL 시스템 개선**: 자율 정체성 상호작용 심화, 컨텍스트/기억 연속성 및 피드백 품질 향상.
* **실시간 토큰 스트리밍 멀티 턴 `/council` SSE 브로드캐스트**: 웹 대시보드 내 라운드테이블 토론 실시간 관전 뷰.
* **로컬 경량 ONNX/Ollama 임베딩 자동 온보딩**: `brain doctor` 내 임베딩 모델 상태 점검 및 백필 CLI(`/memory reindex`).

---

## 8. 배포 및 다중 환경 설치 가이드 (Multi-Environment Deployment)

Brain은 어떤 OS(Linux/macOS/Windows), 컨테이너(Docker), 또는 개인 서버에서도 단 한 줄의 명령어로 설치하고 전역 바이너리(`brain`, `brain-gateway`)로 24/7 퍼스널 AGI 런타임을 즉시 가동할 수 있는 포터블 배포 체계를 지원합니다.

### 8.1 핵심 배포 아키텍처 원칙 (Portability Principles)
1. **패키지 루트와 사용자 홈 격리 (`PACKAGE_ROOT` vs `USER_HOME`)**:
   - 패키지 바이너리가 전역 npm 디렉터리(`/usr/local/lib/node_modules/brain`)나 읽기 전용 컨테이너 레이어에 설치되어도, 모든 가변 데이터(세션, 장기기억 SQLite DB, 태스크 큐, 환경설정, 로그)는 사용자 홈 디렉터리(`~/.brain` 또는 `%USERPROFILE%\.brain`)에 안전하게 저장됩니다.
   - 개발 저장소에서 실행하더라도 운영 데이터 경로는 `BRAIN_DATA_DIR` 우선, 그렇지 않으면 `BRAIN_HOME/data`(기본 `~/.brain/data`)입니다. 개발 저장소에서도 자동으로 `./data`에 쓰지 않습니다. 테스트는 별도 샌드박스를 사용합니다.
2. **최초 실행 시 자동 온보딩 부트스트랩 (`ensureBrainHomeInitialized`)**:
   - `brain` 명령어가 처음 실행될 때 `~/.brain/` 트리가 없으면 필요한 디렉터리(`config/`, `profiles/`, `skills/`, `data/`, `sessions/`, `tasks/`, `logs/`)를 자동 생성하고 기본 정책(`harness-policy.json`), 모델 프로필, `.env` 템플릿을 복사합니다.
3. **듀얼 런타임 엔트리포인트 (`bin/brain.js` & `dist/`)**:
   - `pnpm run build`를 통해 빌드된 `dist/` 산출물이 존재하면 초고속 네이티브 Node.js로 실행되며, 소스 개발 환경에서는 내장된 `tsx`를 통해 즉시 TypeScript를 컴파일하여 실행합니다.

---

### 8.2 원클릭 자동 설치 (One-Line Installers)

#### Linux / macOS / WSL (curl or bash)
```bash
# 로컬 소스 또는 원격 저장소에서 설치
curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash

# 또는 소스 디렉터리에서 직접 실행
./install.sh
```

#### Windows (PowerShell)
```powershell
# PowerShell 관리자/일반 터미널에서 실행
irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex

# 또는 로컬 저장소에서 실행
.\install.ps1
```

---

### 8.3 CLI 명령어 및 사용법 (Command Line Interface)

글로벌로 설치된 후 어디서든 터미널에서 `brain` 및 `brain-gateway`를 실행할 수 있습니다:

```bash
# 0. 대화형 4단계 .env 환경변수 및 API 키 온보딩 마법사 (권장)
brain init
brain env list
brain env set GEMINI_API_KEY <YOUR_GEMINI_API_KEY>

# 1. 시스템 환경 및 API 키 자가 진단
brain doctor

# 2. 대화형 인터랙티브 CLI 실행
brain

# 3. 특정 작업 디렉터리를 지정하여 대화형 세션 시작
brain -C /path/to/project

# 4. 일회성 프롬프트 직접 실행 (One-shot Execution)
brain "현재 디렉터리의 git 상태를 분석하고 요약해줘"
brain -p "이 프로젝트의 버그를 찾아줘"

# 5. 웹 대시보드 UI 서버 실행 (기본 포트: 3199)
brain serve 3199

# 6. 백그라운드 메신저 게이트웨이 시작/상태/종료 (Windows Interactive Logon Task: 창 없는 wscript.exe / Priority=4 지원)
brain gateway startup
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

# 웹 서버 모드로 실행 (포트 3199 바인딩)
docker run -d --name brain-web -p 3199:3199 -v ~/.brain:/home/brain/.brain brain-agent:latest brain serve 3199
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

*문서 최종 갱신: 2026-12-30*
*규격 버전: Brain Agent v2.2.0 / Protocol v2.3.0 (Extracted Workspace Apps, Tier 2 Memory Diet, Cognitive Methodology Kernel v1, Modular i18n, Yongyeon v0.2.0)*

## v2.0.10 안정성 보완

- `skill.hydrateToolsAsync`는 네임스페이스 또는 정식 함수명 단위의 스키마 로딩만 담당합니다. 프로파일 실행 권한은 별도 정책으로 검증하고 미사용 도구는 사용자 턴 2회 뒤 메타데이터와 함께 만료합니다.
- HITL 승인 시 SQLite 트랜잭션으로 실행 시작 상태를 먼저 기록합니다. 결과가 확인되지 않은 실행을 자동으로 반복하지 않으며 현재 인터럽트 ID와 실행 단계를 비교한 뒤 제거합니다.
- RSI 숫자 단축 명령(`/rsi 1 --full`)은 `show`로 정규화합니다. 상세 동작은 `docs/ELASTIC_CONTEXT.md`, `docs/GUARDS.md`, `docs/STATE.md`를 참고하십시오.

### BASIC adaptive execution

Preserve the original user objective. Adaptive BASIC uses existing planner/verifier assignments on evidence (complex entry, fresh vision, uncertain desktop outcome, high-risk completion or repeated no progress), at most four decisions per segment, never a separate inference call. It does not grant permission or replace explicit model pins/PLAN/Doll policy. Desktop input dispatch is not task completion: obtain fresh external evidence before repeating uncertain input, and report unresolved outcomes.

### Yongyeon (龍淵) & 10 Official Bundled Plugins

`ryuis-brain` bundles 10 official zero-dependency plugins (including `yongyeon-bridge`, tool `yongyeon_world`) under `dist/bundled-plugins/` and the optional **Yongyeon (`apps/yongyeon`)** headless world model & first-person 3D ink-wash sanctuary under `dist/bundled-apps/yongyeon/`. Launch it independently with `brain yongyeon` (default `serve` at `http://127.0.0.1:3299`) and install the bridge explicitly via `/plugin install yongyeon-bridge` (**Zero Core Pollution** when unused).

### Current source reference / 현재 소스 기준

See [CORE_ARCHITECTURE](docs/CORE_ARCHITECTURE.md), [COGNITIVE_METHODOLOGY](docs/COGNITIVE_METHODOLOGY.md) (incl. Phase 4+ working-memory branching & judgment-model roadmap), [MEMORY_AND_METHODOLOGY_TAXONOMY](docs/MEMORY_AND_METHODOLOGY_TAXONOMY.md), [2.0.10 changelog](CHANGELOG.md), [model routing](docs/MODELS.md), [configuration](docs/CONFIG.md), [desktop/gateway](docs/GATEWAY.md), [voice implementation and prototype limits](docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md), [profile seeds](docs/ROLES.md), and [official plugins](https://github.com/yoonjonglyu/brain/blob/main/plugins/README.md). The adaptive context policy is a separate [proposal](docs/ADAPTIVE_CONTEXT_POLICY.md).
