<div align="center">
  <img src="../../assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="96" />
</div>

# Brain System Architecture Specification (v2.0.11)

> **Document Version**: 2.0.11 (historical subsystem overview). For Brain v2.1.0, use [Core Architecture](../CORE_ARCHITECTURE.md), [Architecture Atlas](../CORE_ARCHITECTURE_ATLAS.md), and the [release changelog](../../CHANGELOG.md) for the updated boundaries, fatigue and host telemetry, and provider policy. The [Live Scenario Harness](../LIVE_SCENARIO_HARNESS.md) is a planned specification.
> **Protocol Specification**: Brain Agent XML Protocol v2.3.0  
> **Target Layers**: All Subsystems (`src/core/`, `src/guards/`, `src/infra/`, `src/kernel/`, `src/models/`, `src/modules/`, `src/server/`)  
> **Cross-Reference**: [`README.md`](../../README.md), [`docs/README.md`](../README.md), [`docs/DOLLS_ARCHITECTURE.md`](../DOLLS_ARCHITECTURE.md), [`docs/AGENT_BACKEND.md`](../AGENT_BACKEND.md)

---

## 1. Executive Summary & Core Philosophy

**Brain** is an enterprise-grade autonomous AI agent harness and recursive execution operating system, optionally extensible with a single mounted autonomous Doll identity (**Aria · Azure Dragon**, [`DOLLS_ARCHITECTURE.md`](../DOLLS_ARCHITECTURE.md)) under strict Zero Core Coupling (`0` extra tokens and `0` DB writes when unmounted). Rather than acting as a simple prompt wrapper around Large Language Models (LLMs), Brain provides an execution engine designed for determinism, hermetic isolation, safety guardrails, and autonomous task completion.

```mermaid
graph TD
    classDef client fill:#e1f5fe,stroke:#0288d1,stroke-width:2px;
    classDef server fill:#ede7f6,stroke:#512da8,stroke-width:2px;
    classDef core fill:#e8f5e9,stroke:#388e3c,stroke-width:2px;
    classDef memory fill:#fff3e0,stroke:#f57c00,stroke-width:2px;
    classDef security fill:#ffebee,stroke:#d32f2f,stroke-width:2px;
    classDef infra fill:#eceff1,stroke:#455a64,stroke-width:2px;

    Clients["Client Interfaces<br/>(CLI / Web UI / Gateway / REST API)"]:::client
    Server["Server & Backend Subsystem<br/>(Job Queue / Worker Pool / Auth / WebSocket / SSE)"]:::server
    CoreEngine["Core Execution Engine<br/>(BrainEngine / AgentLoop / PlanCoordinator / Dispatcher)"]:::core
    DollsLayer["Optional Mounted Doll Identity<br/>(Aria · src/modules/dolls/ · Zero Core Coupling)"]:::memory
    MemoryLayer["Memory & Context Layer<br/>(Elastic Budget / Profile / Chronicle / LongTerm)"]:::memory
    Guardrails["Guardrails & Sandbox<br/>(Schema Validator / Path Guard / Shell Guard / Interceptor / Sandbox)"]:::security
    ToolsMesh["Tools & Model Mesh<br/>(Atomic Tools / Middleware Pipeline / Fallback Router / Circuit Breaker)"]:::infra

    Clients --> Server
    Server --> CoreEngine
    CoreEngine -.->|Optional Hook <= 280 tok| DollsLayer
    CoreEngine --> MemoryLayer
    CoreEngine --> Guardrails
    CoreEngine --> ToolsMesh
```

### Core Architecture Tenets
1. **Hermetic Isolation**: Absolute zero host contamination during execution and test runs through sandbox jails and isolated user environments (`~/.brain/`).
2. **Single Source of Truth (SSOT)**: Centralized versioning (`src/infra/version.ts`), port binding (`3199`), and model configurations (`config/models.json`).
3. **Protocol-First XML Streaming**: Eliminates JSON escaping hallucinations with XML tags (`<thought>`, `<plan>`, `<tool_call>`, `<final_response>`) validated by runtime Zod schemas.
4. **Decoupled Microkernel & DI**: Inversion of Control via `ServiceContainer`, `EventBus`, `CommandRegistry`, and `ToolMiddleware` pipelines.
5. **Multi-Layer Resilience Mesh**: Dynamic safety fallback chains, sliding-window TPM pacers, and circuit breakers preventing cascaded API failures.

---

## 2. 7-Layer System Architecture

```mermaid
flowchart TD
    subgraph L1 ["1. Presentation & Gateway Layer"]
        CLI["CLI Interactive Mode (src/cli/)"]
        WEB["Web UI & Dashboard (src/server/web/)"]
        GATEWAY["Multi-Channel Gateway (src/gateway/)"]
        REST["REST API & Native WS (src/server/agent-backend/)"]
    end

    subgraph L2 ["2. Backend Subsystem (Production Server)"]
        AUTH["Tenant & Auth Store (src/server/agent-backend/tenant/)"]
        QUEUE["Job Queue & Worker Pool (src/server/agent-backend/queue/)"]
        TRACE["OpenTelemetry / Langfuse Tracer (src/server/agent-backend/telemetry/)"]
    end

    subgraph L3 ["3. Core Agent Loop & Reasoning Engine"]
        RUNNER["Runner & Slash Dispatcher (src/core/engine/runner.ts)"]
        LOOP["Agent Loop (Harness 2.0) (src/core/engine/agent-loop.ts)"]
        PLAN["Plan Coordinator (src/core/engine/plan-coordinator.ts)"]
        DISPATCH["Response Dispatcher (src/core/engine/response-dispatcher.ts)"]
    end

    subgraph L4 ["4. Context & Memory Subsystem"]
        BUDGET["Elastic Context Budget Manager (src/core/context/)"]
        CHRONICLE["Agent Chronicle (src/modules/chronicle/agent-chronicle.ts)"]
        MEM["Profile & Episodic Memory (src/core/memory/profile-memory.ts)"]
        LTM["Long-Term Memory (src/core/memory/long-term-memory.ts)"]
    end

    subgraph L5 ["5. Security & Safety Guardrails"]
        ZOD["XML Schema Validator (src/guards/agent-schema.ts)"]
        OUTPUT["Output Interceptor & Soft Landing (src/guards/output-interceptor.ts)"]
        PATHG["Path Guard (src/guards/path-guard.ts)"]
        SHELLG["Shell Guard (src/guards/shell-guard.ts)"]
        SANDBOX["Sandbox Driver (src/core/sandbox/)"]
    end

    subgraph L6 ["6. Tooling & Middleware Pipeline"]
        PIPE["Tool Middleware Pipeline (src/core/middleware/pipeline.ts)"]
        REDIRECT["Redirect Middleware (src/core/middleware/redirect-middleware.ts)"]
        NORM["Normalize Middleware (src/core/middleware/normalize-middleware.ts)"]
        ATOMIC["13 Atomic Tools (incl. self & voice) (src/agent-tools/)"]
        SKILLS["Skill & Plugin Loader (src/core/skills/, src/plugins/)"]
    end

    subgraph L7 ["7. Model & Infrastructure Mesh"]
        ROUTER["Fallback Router (src/models/fallback-router.ts)"]
        BREAKER["Circuit Breaker (src/models/circuit-breaker.ts)"]
        PACER["TPM Pacer (src/models/tpm-pacer.ts)"]
        PROVIDERS["Model Providers (src/models/providers/)"]
        INFRA["Infrastructure SSOT (src/infra/)"]
    end

    L1 --> L2
    L2 --> L3
    L3 --> L4
    L3 --> L5
    L3 --> L6
    L6 --> L7
```

---

## 3. Subsystem Breakdown

### 3.1 Presentation & Gateway Layer
- **CLI (`src/cli/`)**: TTY-driven interactive shell with real-time spinners, syntax highlighting, and dynamic slash commands (`/plan`, `/model`, `/env`, `/status`).
- **Web SPA (`src/server/web/`)**: Dark-glassmorphic management dashboard featuring live token streaming (SSE), model hot-switching, and interactive Human-In-The-Loop (HITL) modals.
- **Gateway (`src/gateway/`)**: Multi-channel daemon bridging Telegram bots and external webhooks to Brain sessions.

### 3.2 Production Backend Subsystem (`src/server/agent-backend/`)
- **Job Queue (`queue/job-queue.ts`, `queue/job-worker.ts`)**: Persistent SQLite-backed async queue (`agent_jobs.db`) with priority scheduling, graceful cancellation, and worker pool concurrency control.
- **Multi-Tenant Security (`tenant/auth-middleware.ts`, `tenant/tenant-store.ts`)**: Cryptographic API key validation (`bk_live_...`), tenant data isolation, sliding-window rate limiting, and token quotas.
- **Native WebSocket Gateway (`websocket/native-ws.ts`)**: Zero-dependency RFC 6455 bidirectional socket gateway providing sub-millisecond event and thought streaming.
- **Distributed Telemetry (`telemetry/tracer.ts`)**: Granular turn latency, token consumption, and tool execution traces exported in OpenTelemetry and Langfuse compatible schemas.

### 3.3 Core Reasoning & Execution Engine (`src/core/`)
- **BrainEngine (`execution/engine.ts`)**: Facade orchestrator for tool dispatch, execution timing, automatic `EISDIR` path redirection, and semantic history truncation.
- **AgentLoop (`engine/agent-loop.ts`)**: Multi-turn autonomous loop governed by configurable `maxIterations`, token budget thresholds, and termination checks.
- **PlanCoordinator (`engine/plan-coordinator.ts`)**: Implements Google Research Harness² recursive task decomposition (`make-plan`), step parsing, and verifier XML prompt synthesis.
- **ResponseDispatcher (`engine/response-dispatcher.ts`)**: Handles parallel batch tool execution, detects stuck polling loops, and mitigates tool failure streaks.

### 3.4 Context & Memory Subsystem (`src/core/context/`, `src/core/memory/`)
1. **Working Memory**: Sliding-window short-term turn history with semantic observation compaction.
2. **Profile Memory**: Persona-isolated scene tracking, relational affinity, and episodic memories stored in SQLite WAL (`profiles.db`).
3. **Agent Chronicle**: Daily persistent Markdown journal capturing reflective thoughts, decisions, and system learnings.
4. **Long-Term Memory**: SQLite FTS5-backed semantic search and associative recall engine.
5. **Elastic Context Budget Manager**: Dynamic intent-based tiering (Micro, Focused, Agentic) with 4-stage progressive compaction preventing context window overflow.

### 3.5 Security & Guardrails (`src/guards/`, `src/core/sandbox/`)
- **Zod Protocol Validator (`agent-schema.ts`)**: Enforces strict XML compliance for `<agent_response>`, rejecting malformed tags before execution.
- **Output Interceptor (`output-interceptor.ts`)**: Intercepts commercial provider safety refusals and converts them into in-character romantic/comedic soft landings without breaking user immersion.
- **Path Guard (`path-guard.ts`)**: Hard boundary enforcement preventing directory traversal attacks (`../../`) and unauthorized access outside the workspace root.
- **Shell Guard (`shell-guard.ts`)**: Differentiates read-only reconnaissance commands from destructive mutations requiring HITL approval.
- **Pluggable Sandbox (`sandbox/`)**: Supports `HostJailDriver`, `DockerSandboxDriver`, and `CloudDriver` with environment variable sanitization (`EnvSanitizer`).

### 3.6 Tooling & Middleware Pipeline (`src/core/middleware/`, `src/agent-tools/`)
- **Middleware Pipeline (`pipeline.ts`)**: Onion-style pipeline executing `beforeExecute` and `afterExecute` hooks.
- **Redirect Middleware (`redirect-middleware.ts`)**: Auto-corrects tool naming hallucinations common in small language models (e.g., `task.getTaskStatusAsync` $\rightarrow$ `shell.getTaskStatusAsync`).
- **Normalize Middleware (`normalize-middleware.ts`)**: Auto-corrects argument naming variations (e.g., `path`, `target`, `file` $\rightarrow$ `filePath`).
- **13 Atomic Tools**: Co-located schema and implementation for `file`, `shell`, `editor`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`, `clarify`, `self`, and `voice`. [MCP](../MCP.md) and plugin tools register dynamically.

### 3.7 Model Mesh & Infrastructure SSOT (`src/models/`, `src/infra/`)
- **Declarative Configuration (`config/models.json`)**: Externalizes provider endpoints, model costs, specialized pipeline presets (`planner`, `fast`, `pro`), and safety fallback mesh.
- **Fallback Router (`fallback-router.ts`)**: Seamless hot-swapping across verified eligible model hops when an API outage, safety refusal, or `vendorStatus: 'deprecated'` exclusion occurs. `HALF_OPEN` probes never outrank healthy/degraded `CLOSED` candidates, and missing pricing sorts last (`Infinity`).
- **Model Health Store (`model-health.ts`)**: Persists dynamic runtime health (`data/model-health.json`) separately from declarative `config/models.json` — tracking `runtimeStatus` (`unverified | verified | account_unavailable | incompatible | non_chat`), breaker snapshots, and XML `toolCompliance`.
- **Vendor Catalog Sync (`vendor-sync.ts`)**: Protocol-driven live catalog & spec discovery across `google`, `openrouter`, `anthropic`, `ollama`, and custom `openai`-compatible endpoints (`/model sync [--probe|--no-probe|--probe-limit N]`, `/model endpoint`), preserving custom models and `userOverrides` non-destructively. Newly discovered models default to `unverified` until probed or manually verified.
- **Circuit Breaker (`circuit-breaker.ts`)**: Explicit 4-state FSM (`CLOSED | OPEN | HALF_OPEN | QUARANTINED`) with preserved penalty tiers (`CLOSED healthy < degraded < HALF_OPEN >= 1000 < OPEN/QUARANTINED >= 10000`), exponential quarantine (`30m → 6h → 24h`), and shared turn timeout budget.
- **TPM Pacer (`tpm-pacer.ts`)**: Sliding-window rate-limiter pacing token ingestion to prevent HTTP 429 errors.
- **Infrastructure SSOT (`src/infra/version.ts`, `src/infra/paths.ts`)**: Unified constants preventing configuration drift.

---

## 4. End-to-End Sequence Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as User / Client
    participant Server as Server / Backend
    participant Runner as Runner / Slash
    participant Loop as AgentLoop
    participant Context as ContextBudgetManager
    participant Router as FallbackRouter
    participant Model as LLM Provider
    participant Interceptor as OutputInterceptor
    participant Dispatcher as ResponseDispatcher
    participant Middleware as Tool Middleware Pipeline
    participant Tool as Atomic Tools / Skills

    User->>Server: Request (HTTP POST / WebSocket / CLI)
    Server->>Runner: Load session & dispatch task
    Runner->>Loop: runAgentLoop(session, input)
    
    loop Autonomous Turns (up to maxIterations)
        Loop->>Context: Assemble context & enforce soft token budget
        Context-->>Loop: Optimized prompt payload
        Loop->>Router: Generate model response
        Router->>Model: Call API (CircuitBreaker & TPMPacer protected)
        Model-->>Router: Raw XML response
        Router-->>Loop: rawXml
        
        Loop->>Interceptor: Validate schema & security (Zod, PathGuard, ShellGuard)
        alt Refusal or Format Error
            Interceptor-->>Loop: In-character soft landing or auto-correction hint
        else Valid Schema
            Interceptor-->>Loop: Parsed XML (<thought>, <tool_call>, <final_response>)
        end
        
        alt tool_call present
            Loop->>Dispatcher: dispatchToolCalls(tool_calls)
            Dispatcher->>Middleware: beforeExecute (Redirect & Normalize)
            Middleware-->>Dispatcher: Sanitized tool calls & args
            Dispatcher->>Tool: Execute inside virtual sandbox
            Tool-->>Dispatcher: toolResult
            Dispatcher-->>Loop: toolResults
        else final_response reached
            Loop->>User: Stream/Return final response & execution metrics
        end
    end
```

---

## 5. Source Code Directory Map

| Directory | Core Responsibility | Key Modules |
|:---|:---|:---|
| [`src/agent-tools/`](../../src/agent-tools) | 13 Atomic tool implementations with co-located schemas | `file`, `shell`, `editor`, `git`, `cron`, `web`, `clarify` |
| [`src/cli/`](../../src/cli) | Interactive terminal shell, progress spinners, onboarding wizard | `main.ts`, `env-wizard.ts`, `ui.ts` |
| [`src/commands/`](../../src/commands) | Domain-driven CLI command registry | `registry.ts`, `session.ts`, `memory.ts`, `model.ts` |
| [`src/core/context/`](../../src/core/context) | Elastic context tiering, budget management & token estimators | `budget.ts`, `context-router.ts` |
| [`src/core/engine/`](../../src/core/engine) | Decomposed autonomous agent loop, engine facade, plan coordinator & runner | `engine.ts`, `runner.ts`, `agent-loop.ts`, `plan-coordinator.ts` |
| [`src/core/memory/`](../../src/core/memory) | Daily chronicles, artifact system, profile episodic & LTM | `agent-chronicle.ts`, `profile-memory.ts`, `long-term-memory.ts` |
| [`src/core/middleware/`](../../src/core/middleware) | Tool alias redirection and argument normalization pipeline | `pipeline.ts`, `redirect-middleware.ts`, `normalize-middleware.ts` |
| [`src/core/sandbox/`](../../src/core/sandbox) | Sandbox drivers (Host Jail, Docker, Cloud) & env sanitization | `sandbox-manager.ts`, `drivers/host-jail-driver.ts` |
| [`src/core/skills/`](../../src/core/skills) | Persona profile orchestrator & SKILL.md package loader | `orchestrator.ts`, `skill-loader.ts`, `skill-installer.ts` |
| [`src/modules/tasks/`](../../src/modules/tasks) | 24/7 autonomous secretary, cron scheduler & proactive sensors | `assistant.ts`, `cron-scheduler.ts`, `proactive-sensor.ts` |
| [`src/gateway/`](../../src/gateway) | Ingress multi-channel daemon (Telegram bot gateway) | `gateway.ts`, `providers/telegram.ts` |
| [`src/guards/`](../../src/guards) | XML protocol Zod validator, path traversal & shell mutation guards | `agent-schema.ts`, `output-interceptor.ts`, `path-guard.ts`, `shell-guard.ts` |
| [`src/infra/`](../../src/infra) | Version, paths, atomic I/O, i18n, logging, and SQLite state | `version.ts`, `paths.ts`, `i18n/`, `config/`, `state/` |
| [`src/kernel/`](../../src/kernel) | IoC service container, event bus, and extension contracts | `container.ts`, `event-bus.ts`, `registry.ts` |
| [`src/models/`](../../src/models) | Multi-vendor model adapters, circuit breaker, fallback router, vendor sync | `index.ts`, `fallback-router.ts`, `circuit-breaker.ts`, `vendor-sync.ts` |
| [`src/protocol/`](../../src/protocol) | XML protocol parser, builder, and schema validators | `builder.ts`, `parser.ts`, `schema.ts`, `validator.ts` |
| [`src/server/agent-backend/`](../../src/server/agent-backend) | Production backend (job queue, workers, multi-tenant auth, WS) | `backend-router.ts`, `queue/`, `tenant/`, `websocket/` |
| [`src/server/web/`](../../src/server/web) | Dark-glassmorphic SPA web dashboard | `index.html`, `app.js`, `style.css` |
| [`src/composition/`](../../src/composition) | Layer-5 composition root, runtime lifecycle & DI wiring | `container.ts`, `brain-runtime.ts`, `bootstrap.ts` |
| [`src/core/session/`](../../src/core/session) | Self-contained session runtime & typed ephemeral `TurnScope` (`WeakMap`) | `turn-scope.ts`, `session-runtime.ts` |

---

## 6. 6-Layer Modular Monolith & Ratcheted Fitness Guard

As of the modular refactoring on `v2.0.10`, Brain enforces strict downward dependency boundaries via [`tests/core/architecture-fitness.test.ts`](../../tests/core/architecture-fitness.test.ts) (see [`docs/ARCHITECTURE_REFACTOR_PLAN.md`](./ARCHITECTURE_REFACTOR_PLAN.md)):

- **Layer 0 (`src/kernel/`, `src/types/`)**: Pure contracts (`command`, `middleware`, `lifecycle`, `gateway`, `runner`), `constants.ts`, `presets.ts`, `event-bus.ts`, and `container.ts` (`kernelUp = 0`).
- **Layer 1 (`src/infra/`, `src/protocol/`)**: Pure infrastructure, `flag-parser.ts`, `xml-utils.ts`, and inverted config/updater hooks (`infraUp = 0`).
- **Layer 2 (`src/guards/`)**: Security/policy guards with `lifecycle-guard.ts` and injected output/soft-landing providers (`guardsUp = 0`).
- **Layer 3 (`src/models/`, `src/prompts/`, `src/core/`, `src/agent-tools/`, `src/plugins/`, `src/modules/`)**: Self-contained domain modules (`modelsToCore = 0`, `promptsToModules = 0`, `globalSymbols = 0`), including `models/pricing.ts`, `models/runtime-hooks.ts`, `prompts/contributors.ts`, `core/engine/turn-pipeline.ts`, and `agent-tools/self/introspection-hooks.ts`.
- **Layer 4 (`src/gateway/`, `src/server/`, `src/cli/`, `src/commands/`)**: Thin transport adapters with split `system-models-routes.ts` and `system-extensions-routes.ts`.
- **Layer 5 (`src/composition/`)**: Single integration root (`bootstrapBrainComposition()`, `defaultBrainRuntime`, `wireDefaultServices()`).

| Metric | Baseline (`f34c3e7`) | Final (`v2.0.10` refactor) |
| :--- | :---: | :---: |
| Max circular SCC size | 91 files (1 giant SCC) | **9 files** (5 small local SCCs) |
| `kernel -> upper` edges | 14 | **0** |
| `infra -> upper` edges | 31 | **0** |
| `guards -> upper` edges | 5 | **0** |
| `models -> core` edges | 6 | **0** |
| `prompts -> modules` edges | 1 | **0** |
| `globalThis[Symbol.for(...)]` | 3 | **0** |
