# 🧠 Brain — Enterprise Autonomous Agent Harness

<p align="center">
  <a href="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml">
    <img src="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg" alt="CI Status">
  </a>
  <img src="https://img.shields.io/badge/Language-TypeScript_5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Architecture-Harness²_&_Nous_Hermes-FF6B6B" alt="Architecture">
  <img src="https://img.shields.io/badge/Protocol-Brain_XML_v2.3.0-4A90E2" alt="Protocol">
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue.svg" alt="License">
</p>

> **Brain** is an enterprise-grade autonomous AI agent harness and recursive execution framework designed for reliable, deterministic, and safe long-running agentic operations.
>
> It bridges non-deterministic Large Language Models (LLMs) with local execution environments through strict **XML-native protocol streaming (v2.3.0)**, **parallel tool batch execution**, **real-time thinking broadcasts**, **Google Research Harness² PPC recursion**, **Nous Hermes code patching**, **elastic context compaction**, and **Human-In-The-Loop (HITL) safety guardrails**.

---

## 📑 Table of Contents

- [Key Features](#-key-features)
- [System Architecture](#-system-architecture)
- [Quick Start](#-quick-start)
- [Project Directory Structure](#-project-directory-structure)
- [Interactive CLI & Slash Commands](#-interactive-cli--slash-commands)
- [Web Dashboard & REST API](#-web-dashboard--rest-api)
- [Configuration & Providers](#-configuration--providers)
- [Testing & Quality Assurance](#-testing--quality-assurance)
- [Contributing](#-contributing)
- [License](#-license)

---

## ✨ Key Features

| Capability                                    | Description                                                                                                                                                                                                                                                             |
| :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hermes Multi-Environment Deployment**       | Standalone executable binaries (`bin/brain.js`, `bin/brain-gateway.js`), cross-platform one-line installers (`install.sh`, `install.ps1`), directory portability (`PACKAGE_ROOT` vs `~/.brain/`), `brain doctor` system diagnostics, and Docker/systemd daemon support. |
| **Kernel & Extension Plugin Core**            | Decoupled architecture with IoC `ServiceContainer` (tokens), `EventBus` (lifecycle/tool events), generic `Registry<T>`, and dynamic in-memory/local/npm plugin loader with manifest validation.                                                                         |
| **Command Registry & Domain Handlers**        | Fully modularized 8 domain command handlers (`system`, `model`, `session`, `task`, `memory`, `skill`, `gateway`, `doctor`) with sub-command routing.                                                                                                                    |
| **XML Protocol v2.3.0 & Parallel Tools**      | Eliminates JSON escaping hallucination by streaming structured XML tags. Supports multi-tool batch execution (`Promise.all`) in a single turn and real-time `<thinking>` broadcasts to CLI/UI spinners.                                                                 |
| **High-Level Directory Overview**             | Features `file.inspectDirectoryOverview` to inspect directory hierarchies and head previews of key files in a single shot, eliminating tedious multi-turn inspection loops.                                                                                             |
| **Hermes Dynamic CWD & Slash Commands**       | Adopts Hermes-standard CWD binding with `-C` / `--workspace` CLI flags and interactive `/cd`, `/pwd`, `/workspace` slash commands for seamless multi-repo navigation.                                                                                                   |
| **Coding & Archiving Guardrails**             | Enforces persistent `BRAIN.md` knowledge base maintenance at project roots, Git commit hygiene (Conventional Commits), and Test-Driven Development (TDD) discipline.                                                                                                    |
| **Google Research Harness²**                  | Dual-level recursive harness: Task-level **PPC** (Propose–Probe–Compose) and Harnessing-level **Domain Library** memory accumulation (`domain_library.db`).                                                                                                             |
| **Nous Hermes Code Engine**                   | Inline fuzzy indentation anchoring, line-level patcher (`replaceLinesAsync`), automatic pre/post syntax validation (`node -c`, `python -m py_compile`), and rich error feedback loops.                                                                                  |
| **Pluggable Virtual Sandbox Isolation**       | Multi-driver execution sandbox (`HostJailDriver`, `DockerSandboxDriver`) with environment sanitization (`EnvSanitizer`) to prevent host credential leaks.                                                                                                               |
| **Elastic Context Engine**                    | Dynamic intent-based tiering (Micro, Focused, Agentic), soft-budget token governance (3,500 target), observation auto-decay, and 4-stage progressive compaction.                                                                                                        |
| **Multi-Vendor LLM Mesh & Resilient Routing** | First-class unified routing across Google GenAI (Gemma 4, Gemini 2.5), OpenRouter, OpenAI, NVIDIA NIM, and local offline Ollama endpoints with automatic fallbacks, TPM pacing, and circuit breakers.                                                                   |
| **SQLite WAL Multi-Process Concurrency**      | Dedicated high-concurrency storage engines (`tasks.db`, `profiles.db`, `chronicle.db`, `domain_library.db`, `gates.db`) for lock-free simultaneous multi-process operations.                                                                                            |
| **HITL Security Tiering**                     | 4-tier risk classification (Tier 1 Safe Read $\rightarrow$ Tier 4 Destructive Mutation) with human-in-the-loop session freezing and cryptographic approval broker.                                                                                                      |
| **Modular AI Agent Backend Subsystem**        | Multi-tenant auth (`bk_live_...`), token quotas, sliding-window rate limiting, SQLite WAL async job queue (`agent_jobs.db`), real-time SSE event streams, native RFC 6455 WebSocket gateway (`/v1/agent/ws`), and Langfuse/OTel telemetry.                              |
| **24/7 Autonomous Secretary & CronScheduler** | Background worker with persistent SQLite priority queue (`tasks.db`), automatic scheduled cron jobs, and Markdown briefing generation.                                                                                                                                  |
| **Modern Web Dashboard**                      | Dark-glassmorphic Single Page Application (`http://localhost:3199`) with real-time SSE streaming, model switching, and HITL interactive modals.                                                                                                                         |

---

## 🏛️ System Architecture

````mermaid
flowchart TD
    User([User / CLI / Web / Telegram / npm]) --> Entry[Main Entrypoint / Ingress Gateway]

    subgraph UI_Layer ["Interface & Command Layer (src/cli, src/commands, src/server, src/gateway)"]
        Entry --> CLI["CLI Interactive Terminal & One-Shot (src/cli/)"]
        Entry --> WebServer["Web SPA & REST API Server (src/server/)"]
        Entry --> GW_Service["Ingress Gateway Daemon (src/gateway/)"]
        CLI --> CmdRegistry["Command Registry & Domain Handlers (src/commands/)"]
        WebServer --> CmdRegistry
        GW_Service --> CmdRegistry
    end

    subgraph Kernel_Layer ["Kernel & Extension Core (src/kernel/, src/plugins/)"]
        Container["ServiceContainer & TOKENS (src/kernel/container.ts)"]
        EventBus["EventBus Pub/Sub (src/kernel/event-bus.ts)"]
        Registry["Generic Registry (src/kernel/registry.ts)"]
        PluginLoader["Dynamic PluginLoader (src/plugins/)"]
    end

    subgraph Core_Execution ["Core Domain & Execution Pipeline (src/core/)"]
        CmdRegistry --> CoreRunner["Runner (src/core/execution/runner.ts)"]
        CoreRunner --> AgentLoop["Agent Loop (src/core/engine/agent-loop.ts)"]
        AgentLoop --> PlanCoord["Plan Coordinator (src/core/engine/plan-coordinator.ts)"]
        AgentLoop --> RespDisp["Response Dispatcher (src/core/engine/response-dispatcher.ts)"]
        CoreRunner --> CoreEngine["Engine Facade (src/core/execution/engine.ts)"]

        CoreEngine --> Sandbox["Virtual Sandbox (src/core/sandbox/: HostJail / Docker)"]
        CoreEngine --> ContextSub["Elastic Context & Budget (src/core/context/)"]
        CoreEngine --> MemorySub["Memory Subsystem (src/core/memory/: LTM, Chronicle, Domain)"]
        CoreEngine --> SkillsSub["Skill Loader & Orchestrator (src/core/skills/)"]
        CoreEngine --> TasksSub["24/7 Secretary & Cron (src/core/tasks/)"]
    end

    subgraph Harness_Layer ["Harness Control & Guardrails (src/harness/, src/guards/, src/models/)"]
        AgentLoop --> HarnessCore["HarnessCore 10-Stage FSM (src/harness/index.ts)"]
        HarnessCore --> PromptBook["PromptBook XML Assembly (src/prompts/)"]
        HarnessCore --> ModelManager["ModelManager Facade (src/models/index.ts)"]
        ModelManager --> CircuitBreaker["CircuitBreaker (src/models/circuit-breaker.ts)"]
        ModelManager --> TpmPacer["TpmPacer (src/models/tpm-pacer.ts)"]
        ModelManager --> FallbackRouter["FallbackRouter (src/models/fallback-router.ts)"]
        HarnessCore --> Interceptor["Output Interceptor (src/guards/output-interceptor.ts)"]
        HarnessCore --> PathGuard["Path Guard & CWD Jail (src/guards/path-guard.ts)"]
        HarnessCore --> HitlBroker["HITL Broker Tier 1-4 (src/guards/hitl.ts)"]
        Interceptor -.->|Schema Breach / Self-Correction| HarnessCore
    end

    subgraph Execution_Modules ["Agent Tools (10 Atomic Tools) & Infrastructure"]
        PromptBook --> StandardSkills["Standard Skills (skills/*/SKILL.md)"]
        PromptBook --> AgentTools["10 Atomic Tools (src/agent-tools/: file, shell, editor, git, web, system, memory, cron, task, skill)"]
        CoreEngine --> CentralPaths["Paths System (src/infra/paths.ts)"]
        CoreEngine --> FsUtils["Atomic I/O (src/infra/fs-utils.ts)"]
        CoreEngine --> Bootstrap["Bootstrap Engine (src/infra/bootstrap.ts)"]
    end

    subgraph External_Storage ["Persistent Storage & Configuration"]
        HarnessCore --> ConfigDir["Configuration & Policies (config/)"]
        HarnessCore --> TypesDir["Type System (types/)"]
        CoreEngine --> UserHome["Global User Home (~/.brain/)"]
        CoreEngine --> SqliteEngines["SQLite WAL Engines (tasks.db, profiles.db, chronicle.db, domain_library.db, gates.db)"]
        CoreEngine --> DataDir["Sessions & Logs (data/)"]
    end

---

## 🚀 Quick Start

### 1. One-Line Hermes-Style Global Installation

Install `brain` globally with a single command on any environment:

#### Linux / macOS / WSL
```bash
curl -fsSL https://raw.githubusercontent.com/withc/brain/main/install.sh | bash
````

#### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/withc/brain/main/install.ps1 | iex
```

After installation, verify with the built-in diagnostic doctor:

```bash
brain doctor
```

---

### 2. Manual / Developer Installation

```bash
# Clone repository
git clone https://github.com/yoonjonglyu/brain.git
cd brain

# Install dependencies & build
pnpm install
pnpm run build

# Link globally for development
npm link
```

### 3. Environment Setup (`.env` Onboarding Procedure)

Brain provides built-in interactive `.env` setup workflows for both **CLI** and **Web Dashboard** users (with automatic hot-reloading and zero server restarts):

```bash
# Option A: Interactive 4-Step CLI Onboarding Wizard (Recommended)
brain init

# Option B: Direct CLI .env commands (or inside interactive REPL via /env)
brain env list
brain env set GEMINI_API_KEY AIzaSyYourKeyHere
brain env set PORT 3199

# Option C: Web Dashboard GUI Setup
# Launch `brain serve 3199`, open http://localhost:3199, and click [⚙️ 환경설정 (.env)] in the top header
```

### 4. Running Brain

#### Global CLI Commands

```bash
# 1. Interactive terminal REPL
brain

# 2. Launch in specific project workspace
brain -C /path/to/project

# 3. One-shot direct prompt execution
brain "Explain the architecture of this repo"

# 4. Diagnostic system & API key check
brain doctor

# 5. Start Web Server on http://localhost:3000
brain serve 3000

# 6. Telegram Ingress Gateway daemon
brain gateway start
```

#### Docker & Docker Compose

```bash
# Run via docker-compose
docker-compose up -d
```

---

## 📂 Project Directory Structure

```text
brain/
├── bin/                    # Standalone Executable CLI Binaries
│   ├── brain.js            # Main CLI binary (dist auto-detection & tsx fallback)
│   └── brain-gateway.js    # Ingress Telegram gateway daemon binary
├── config/                 # External Declarative Configuration & Policies
│   ├── harness-policy.json # Security constraints, risk tiers & tool permissions
│   ├── models.json         # Multi-vendor endpoints, pricing & stage routing
│   ├── guards/             # Behavioral & security Markdown mandates
│   │   ├── agent.md        # Protocol v2.3.0 XML output specification
│   │   ├── coding.md       # Defensive coding, BRAIN.md persistence & TDD rules
│   └── profiles/           # Agent profile specifications (developer, architect, chat, etc.)
├── data/                   # Persistent Runtime State (Ignored by VCS)
│   ├── chronicle.db        # SQLite WAL: Agent thought & action audit journal
│   ├── domain_library.db   # SQLite WAL: Harness² lessons & domain rules
│   ├── gates.db            # SQLite WAL: CI/CD deployment approvals & tokens
│   ├── profiles.db         # SQLite WAL: Profile episodes & relational affinity
│   ├── tasks.db            # SQLite WAL: 24/7 autonomous secretary queue
│   ├── logs/               # Audit traces & distributed execution telemetry
│   └── sessions/           # State sessions & sliding window turn history
├── docs/                   # Detailed Technical Subsystem Specifications (18 documents)
├── scripts/                # Verification runners, installers & systemd units
│   ├── run_all_tests.ts    # 32 hermetic test suites orchestrator
│   └── brain-gateway.service # Linux systemd background service unit
├── skills/                 # Antigravity/Claude standard SKILL.md packages
│   ├── code-edit/          # Precise code modification
│   ├── code-generation/    # Scaffolding new modules
│   ├── code-review/        # Security and logic auditing
│   ├── general-chat/       # Conversational guidance
│   ├── git-workflow/       # Branching, Conventional Commits & PR rules
│   ├── system-diagnostics/ # Environment and port troubleshooting
│   └── task-planner/       # Multi-step agile plan decomposition
├── src/                    # Pure TypeScript Source Tree (Zero non-code artifacts)
│   ├── agent-tools/        # 10 Built-in Atomic Tools with Co-located Schemas
│   │   ├── cron/           # Recurring cron task management & catch-up
│   │   ├── editor/         # Hermes search, replace, line patch & syntax eval
│   │   ├── file/           # Overview inspection & safe file system operations
│   │   ├── git/            # Non-blocking Git checkpointing (--no-gpg-sign)
│   │   ├── memory/         # Persistent long-term memory & recall
│   │   ├── shell/          # Bounded execution, process trees & timeouts
│   │   ├── skill/          # SKILL.md package installer & inventory
│   │   ├── system/         # Host diagnostics, memory, port & dependency checks
│   │   ├── task/           # 24/7 autonomous secretary queue & briefings
│   │   └── web/            # Real-time web search & content scraping
│   ├── cli/                # Interactive TTY REPL & Terminal UI
│   ├── commands/           # Modular Domain Command Handlers (8 domains)
│   │   ├── doctor.ts       # System & API diagnostics report
│   │   ├── gateway.ts      # Deployment gate & remote communication
│   │   ├── memory.ts       # LTM & agent chronicle commands
│   │   ├── model.ts        # AI models, presets & API key management
│   │   ├── session.ts      # Profiles, switching, plans & CWD workspace
│   │   ├── skill.ts        # Skill ecosystem & package installation
│   │   ├── system.ts       # Setup, configuration & clear
│   │   └── task.ts         # Secretary queue, crons & HITL approvals
│   ├── core/               # Core Architecture Subsystems
│   │   ├── context/        # Elastic context tiering, budget & progressive compaction
│   │   ├── engine/         # Decomposed loop (AgentLoop, PlanCoordinator, ResponseDispatcher)
│   │   ├── execution/      # Engine Facade, Session & Runner
│   │   ├── memory/         # SQLite ProfileMemoryEngine, AgentChronicle, DomainLibrary
│   │   ├── middleware/     # ToolPipeline, interceptors & timing metrics
│   │   ├── sandbox/        # Pluggable Virtual Sandbox (HostJail, DockerSandbox, EnvSanitizer)
│   │   ├── skills/         # SKILL.md loader, installer & profile orchestrator
│   │   └── tasks/          # AssistantEngine, CronScheduler, TaskStore, ProjectOrchestrator
│   ├── guards/             # Interceptors, Path Guard, HitlBroker & Zod Schemas
│   ├── harness/            # 1-turn control loop & self-correction retry mesh
│   ├── infra/              # Centralized PATHS, bootstrap, safe atomic I/O & logger
│   ├── kernel/             # ServiceContainer (TOKENS), EventBus, Generic Registry
│   ├── models/             # Multi-vendor LLM adapters, CircuitBreaker, TpmPacer, FallbackRouter
│   ├── plugins/            # Dynamic PluginLoader & Manifest Schema Validators
│   ├── prompts/            # JIT PromptBook & XML context assembly
│   ├── protocol/           # XML builder, parser & response validators
│   └── server/             # HTTP REST API, SSE streaming & Web Dashboard SPA
│       ├── agent-backend/  # Multi-tenant Auth, Async Job Queue, Telemetry & WebSocket Gateway
│       └── web/            # Dark-glassmorphic Single Page Application
├── tests/                  # Dedicated Hermetic Verification Suites (33 test suites)
├── types/                  # Root Global TypeScript Type Definitions (.d.ts)
├── Dockerfile              # Multi-stage lightweight container build
├── docker-compose.yml      # Multi-service composition (Web + Gateway)
├── install.sh              # One-line cross-platform Linux/macOS/WSL installer
├── install.ps1             # One-line Windows PowerShell installer
└── tsconfig.build.json     # Pre-compiled distribution configuration
```

---

## ⌨️ Interactive CLI & Slash Commands

When running in interactive mode (`brain` or `pnpm start`), Brain provides an intuitive set of domain-driven slash commands:

| Domain                     | Command            | Arguments                                           | Description                                                       |
| :------------------------- | :----------------- | :-------------------------------------------------- | :---------------------------------------------------------------- |
| **System**                 | `/help`            | —                                                   | Display categorized command menu and active environment status    |
|                            | `/setup`           | —                                                   | Interactive guided wizard for keys, models, and profiles          |
|                            | `/doctor`          | —                                                   | Run system, SQLite, and API provider diagnostics                  |
|                            | `/clear`           | —                                                   | Clear active session history and reset working memory             |
|                            | `/exit`            | —                                                   | Gracefully terminate session and persist state                    |
| **Workspace & Session**    | `/cd`              | `<path>`                                            | Change active working directory (Hermes CWD binding)              |
|                            | `/pwd`             | —                                                   | Print current workspace directory                                 |
|                            | `/workspace`       | `[path]`                                            | Inspect or switch workspace root                                  |
|                            | `/status`          | —                                                   | Inspect session context, active profile, and token budget         |
|                            | `/profile`         | `[id]` (alias `/switch`)                            | Switch agent profile (`developer`, `architect`, `reviewer`, etc.) |
|                            | `/plan`            | `[on \| off \| info]`                               | Toggle autonomous multi-step planning mode                        |
| **Models & Config**        | `/model`           | `[list \| use \| add \| remove \| default \| info]` | Inspect, switch, or dynamically register LLM models               |
|                            | `/preset`          | `[id \| index]`                                     | Apply pre-configured model routing presets                        |
|                            | `/key`             | `<provider> <key>`                                  | Configure API key for Google, OpenAI, OpenRouter, NVIDIA          |
|                            | `/env`             | `[list \| set \| unset \| init \| path \| wizard]`  | Manage `.env` environment variables and run onboarding wizard     |
|                            | `/config`          | `[list \| get \| set \| key \| endpoint]`           | Inspect or update runtime and `.env` settings                     |
| **Tasks & 24/7 Secretary** | `/tasks`           | `[list \| clear]`                                   | Inspect or clear 24/7 autonomous secretary queue                  |
|                            | `/task`            | `<title> \| <prompt>`                               | Enqueue a new background autonomous task                          |
|                            | `/briefing`        | `[limit]`                                           | Review the latest executive task briefing ledger                  |
|                            | `/cron`            | `[list \| pause \| resume \| delete]`               | Manage recurring scheduled background jobs                        |
|                            | `/goal`            | `<objective>` (alias `/project`)                    | Decompose a high-level goal into actionable milestones            |
|                            | `/approve`         | `[id]`                                              | Authorize a Tier 4 high-risk operation                            |
|                            | `/reject`          | `[id]`                                              | Reject a high-risk operation and resume loop                      |
| **Memory & Knowledge**     | `/memory`          | `[list]` (alias `/memories`)                        | Inspect persistent long-term memories                             |
|                            | `/remember`        | `<text>`                                            | Store permanent project constraint or user preference             |
|                            | `/forget`          | `<id>`                                              | Delete a stored memory record                                     |
|                            | `/chronicle`       | `[limit]`                                           | Audit agent thought and decision journal                          |
| **Skills & Extensions**    | `/skills`          | —                                                   | Inspect loaded atomic tools and workflow skills                   |
|                            | `/skill-install`   | `<path \| package>`                                 | Dynamically install and verify a SKILL.md package                 |
|                            | `/skill-uninstall` | `<id>`                                              | Safely remove an installed skill package                          |
|                            | `/harness2`        | `[status \| domains \| guidance \| reflect]`        | Query Harness² PPC recursion & domain library lessons             |

---

## 🌐 Web Dashboard & REST API

Brain includes a built-in dark-glassmorphic Web Dashboard served at `http://localhost:3199`:

- **Real-Time Streaming**: Live token-by-token response rendering via Server-Sent Events (SSE).
- **Interactive HITL Approval**: When a Tier 4 high-risk tool call is requested, the session freezes and prompts the user with an interactive modal to approve or reject.
- **REST API Endpoints**:
  - `GET /v1/health`: System health, active model, and registered profiles.
  - `GET /v1/models`: List registered models and fallback chains.
  - `POST /v1/models`: Dynamically register a new custom model.
  - `DELETE /v1/models/:id`: Remove a registered model.
  - `POST /v1/models/active`: Change the active runtime model.
  - `GET /v1/config`: Retrieve masked configuration.
  - `POST /v1/config/key`: Register a new provider API key.
  - `GET /v1/env`: Retrieve `.env` file path, masked variables by category, and `needsOnboarding` status.
  - `POST /v1/env`: Save single or batch `.env` variables with instant runtime & model hot-reload.
  - `DELETE /v1/env/:key`: Remove an environment variable from `.env` and runtime.
  - `GET /v1/profiles`: List available agent profiles and active default.
  - `GET /v1/skills`: Inspect the 10-tool skillbook catalog and parameter schemas.
  - `POST /v1/sessions/:id/chat`: Execute turn or slash command programmatically.
  - `POST /v1/sessions/:id/chat/stream`: Stream live turn execution via Server-Sent Events (SSE).
  - `POST /v1/sessions/:id/switch`: Dynamically switch session profile.
  - `POST /v1/sessions/:id/reset`: Reset conversation history and working memory.
  - `POST /v1/sessions/:id/approve` / `POST /v1/sessions/:id/reject`: HITL approval broker.
  - `GET /v1/assistant/status`: 24/7 worker status and queue counts.
  - `GET /v1/assistant/tasks`: Query background tasks with status filter.
  - `POST /v1/assistant/tasks`: Enqueue a background task.
  - `POST /v1/assistant/tasks/:id/cancel`: Cancel an enqueued task.
  - `GET /v1/assistant/briefings`: Retrieve executive task briefing history.
  - `GET /v1/harness2/status` / `GET /v1/harness2/domains` / `POST /v1/harness2/reflect`: Harness² domain library.
  - `POST /v1/projects/decompose`: Decompose complex goals into sequenced milestones.
  - `GET /v1/gateway/status` & `GET /v1/gateway/gates`: Ingress gateway and deployment gates.
  - **Modular AI Agent Backend Subsystem Endpoints (`/v1/agent/*`)**:
    - `POST /v1/agent/jobs`: Enqueue an asynchronous agent turn. Returns `{ jobId, status: "queued", eventStreamUrl }`.
    - `GET /v1/agent/jobs`: Query background jobs with status & tenant filter.
    - `GET /v1/agent/jobs/:id`: Inspect real-time job progress, thoughts, and outputs.
    - `GET /v1/agent/jobs/:id/events`: Real-time Server-Sent Events (SSE) live stream for background jobs.
    - `POST /v1/agent/jobs/:id/cancel`: Cancel an active or queued job.
    - `POST /v1/agent/jobs/:id/approve` / `POST /v1/agent/jobs/:id/reject`: HITL approval broker for asynchronous jobs.
    - `GET /v1/agent/tenants` & `POST /v1/agent/tenants`: Multi-tenant organization and quota management.
    - `POST /v1/agent/tenants/:id/keys`: Generate cryptographically secure API keys (`bk_live_...`).
    - `GET /v1/agent/traces` & `GET /v1/agent/traces/:id`: Query distributed telemetry traces (supports `?format=langfuse`).
    - `WS /v1/agent/ws`: Native RFC 6455 bi-directional WebSocket gateway for interactive streaming and instant HITL.
    - _Detailed Architecture & SDK Integration Guide_: See [`docs/AGENT_BACKEND.md`](./docs/AGENT_BACKEND.md).

---

## ⚙️ Configuration & Providers

All system configurations are strictly isolated and follow a multi-stage override ladder:

- **Configuration Files**:
  - **`config/models.json`**: Multi-vendor endpoints, pricing per 1K tokens, and specialized routing (`planner`, `worker`, `verifier`).
  - **`config/harness-policy.json`**: Security constraints, risk tiers (Tier 1~4), command blocklists, and profile-to-guard mappings.
  - **`config/profiles/`**: Built-in agent profiles (`developer`, `architect`, `reviewer`, `chat`, `game-developer`, characters).
  - **`config/guards/`**: High-priority Markdown guardrails (`agent.md`, `coding.md`, `safety.md`).
- **Multi-Stage Environment Loading**:
  - `~/.brain/.env`: Global user defaults (API keys, ports, preferences).
  - `<workspace>/.env`: Project-specific local overrides.
  - `process.env`: Runtime environment variables.

---

## 🧪 Testing & Quality Assurance

Brain maintains a 100% test pass rate across all 33 hermetic test suites with strict sandbox isolation:

```bash
# 1. Static TypeScript check (0 errors required)
pnpm run typecheck

# 2. Pre-compiled distribution build (tsc -> dist/)
pnpm run build

# 3. Environment & provider diagnostics
pnpm run doctor

# 4. All 32 hermetic integration suites (100% sandbox isolation)
pnpm run test:all
```

---

## 🤝 Contributing

We welcome community contributions, bug reports, and suggestions!
Please read our [Contributing Guide](./CONTRIBUTING.md) and [Code of Conduct](./CODE_OF_CONDUCT.md) before submitting pull requests.

```bash
# Branch naming convention
git checkout -b feat/your-feature-name

# Always verify before commit
pnpm run typecheck
pnpm run build
pnpm run test:all
```

---

## 📄 License & Ownership

Copyright (C) 2026 **Yoonjong Ryu** ([@yoonjonglyu](https://github.com/yoonjonglyu)). All rights reserved.

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** with **Section 7 Additional Terms**:

- **Attribution Preservation (Section 7b)**: Original copyright notices and author attribution ("Yoonjong Ryu (@yoonjonglyu)") must be prominently retained in all copies, distributions, and user-facing interfaces.
- **No Misrepresentation (Section 7c)**: Prohibits misrepresenting the origin of the software or claiming authorship of original works.
- **Trademark & Name Protection (Section 7e)**: Prohibits the use of the author's name ("Yoonjong Ryu (@yoonjonglyu)") or project name ("Brain") for publicity, commercial endorsement, or advertising without express written permission.

See the [LICENSE](./LICENSE) file for complete legal text and terms.
