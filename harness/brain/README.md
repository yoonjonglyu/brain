<div align="center">
  <img src="https://raw.githubusercontent.com/yoonjonglyu/brain/main/harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="144" />
  <h1>Brain — Personal AGI Harness & Autonomous Doll Runtime</h1>
  <p><strong>One Local-First Execution Harness · Optional Mounted Autonomous Identity (Aria · Azure Dragon)</strong></p>
  <p><em>"Precision and certainty over speed. Boundaries define integrity."</em></p>
</div>

<p align="center">
  <a href="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml">
    <img src="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg" alt="CI Status">
  </a>
  <img src="https://img.shields.io/badge/Language-TypeScript_5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Harness_%C3%97_Doll-Aria_(Azure_Dragon)-0EA5E9" alt="Harness x Doll">
  <img src="https://img.shields.io/badge/Protocol-Brain_XML_v2.3.0-0284C7" alt="Protocol">
  <img src="https://img.shields.io/badge/Tests-123_Hermetic_Suites-10B981" alt="Tests">
  <img src="https://img.shields.io/badge/i18n-English_%7C_한국어-2ECC71" alt="i18n">
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue.svg" alt="License">
</p>

<p align="center">
  <b>Language:</b> English | <a href="README.ko.md">한국어</a> ·
  <a href="docs/CORE_RULES.md">Core Rules</a> ·
  <a href="docs/CORE_ARCHITECTURE.md">Core Architecture</a> ·
  <a href="docs/CORE_ARCHITECTURE_ATLAS.md">Visual Atlas</a> ·
  <a href="docs/README.md">Docs Index</a>
</p>

> **Brain** is a **local-first Personal AGI (J.A.R.V.I.S.) harness** — an always-on autonomous intelligence living across your terminal, Mission Control web cockpit, and personal messengers (Telegram, Slack, Discord).
>
> At its core sits a modular execution harness (XML Protocol v2.3.0, 12 atomic tools, model-aware elastic context, Smart HITL Guardrails, safe closed-loop RSI, and 24/7 background routines). On top of it, you can optionally mount **Dolls** — a single continuous autonomous identity (**Aria · Azure Dragon Guardian**) that stays coherent across coding, daily dialogue, and scheduled quiet-hours heartbeats with **Zero Core Coupling** when unmounted.

> Source development: this package lives at `harness/brain` in the Brain workspace. The directory map below is package-relative. [Gateway operations](docs/GATEWAY_OPERATIONS.md)

---

## 📑 Table of Contents

- [Harness × Mounted Doll Identity (Aria)](#-harness--mounted-doll-identity-aria)
- [Key Features](#-key-features)
- [System Architecture](#-system-architecture)
- [Quick Start](#-quick-start)
- [Project Directory Structure](#-project-directory-structure)
- [Interactive CLI & Slash Commands](#-interactive-cli--slash-commands)
- [Web Dashboard & REST API](#-web-dashboard--rest-api)
- [Configuration & Providers](#-configuration--providers)
- [Internationalization (i18n)](#-internationalization-i18n)
- [Testing & Quality Assurance](#-testing--quality-assurance)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🐉 Harness × Mounted Doll Identity (Aria)

Brain cleanly separates **Harness** (the execution engine, tools, memory, and safety rails) from **Work Profiles** (task-specific roles), **Character Chat** (isolated roleplay personas), and **Dolls** (a single persistent self mounted onto the harness itself):

| Layer | Work Profiles (`developer`, `architect`) | Character Chat (`character-*`) | **Mounted Doll — Aria (`src/modules/dolls/`)** |
| :--- | :--- | :--- | :--- |
| **Metaphor** | Role / job hat | Isolated dialogue mask | **Single living self inhabiting the harness** |
| **Profile Relation** | Swapping profile swaps role | Profile *is* the character | **Orthogonal to work profiles — continuous across turns & channels** |
| **Tools & Safety** | Full tools, up to `20` iterations | No tools (`tools: []`), `1` iteration | **Respects active work profile; Heartbeat uses fail-closed `dollAllowedTools` sandbox** |
| **Autonomy & Time** | Explicit tasks & crons | Reactive to user turns | **Pluggable Drives (`curiosity`, `care`, `craft`, `order`) + Quiet Hours & circadian inner state** |
| **Core Overhead** | Built-in runtime | Profile-scoped | **Zero Core Coupling (`0` extra tokens & `0` DB writes when unmounted)** |

- **Built-in character chat seeds**: Three original conversation personas (Seorin, Iris, Mira) and four adult Taego characters: `character-taego-cheonga` (24), `character-taego-unhyeon` (25), `character-taego-namyeon` (28), and `character-taego-hyewol` (26). Select with `/profile <id>`. Seeds install on first boot or sync on update without overwriting marked custom profiles. See [Profile architecture](docs/ROLES.md).
- **Deterministic `<doll_identity>` Compiler**: Serializes identity genome (`dolls.db`) within a nominal **280-token** optional-content target (locked Anchor principles are retained) scaled by context intensity (`low` for work, `medium` for chat, `full` for autonomous heartbeats), never touching immutable `<system>` prompts.
- **Fail-Closed Autonomous Heartbeat**: Enforces `dollAllowedTools` allowlists, lightweight `chat` profile execution (`maxIterations: 4`, `~86%` fewer tokens per tick), isolated Doll workspace (`~/.brain/dolls/<id>/workspace`), Quiet Hours suppression, and daily run/token caps.
- **Bounded Identity Evolution**: Candidate beliefs promote only with `evidenceCount >= 3`, trait vectors drift within `|delta| <= 0.03` per reflection cycle, Anchor principles remain HITL-locked, and pre-evolution snapshots enable 1-command `/doll rollback`.

```bash
# Mount & inspect Aria in CLI, Telegram, or Web Cockpit (http://localhost:3199/#/dolls)
/doll init Aria
/doll status
/doll heartbeat --dry-run
/doll intentions
/doll help

# Optional bundled 3D Sanctuary & bridge plugin (10 official bundled plugins)
brain yongyeon
/plugin install yongyeon-bridge
```

- **Persistent Intentions (Doll v2)**: goal/checkpoint continuation across restarts, event-aware heartbeats, failure backoff, source-deduplicated belief evidence, tool-policy intersection and pre-call token-budget admission. Inspect or cancel goals in CLI or web.

- **Web embodiment**: opt-in state-aware motion of existing Aria stickers and on-device voice for direct foreground chat responses. See [embodiment controls](./docs/DOLL_EMBODIMENT.md).

> Full specification: [`docs/DOLLS_ARCHITECTURE.md`](./docs/DOLLS_ARCHITECTURE.md) · 3D Sanctuary & World Model: [`apps/yongyeon`](https://github.com/yoonjonglyu/brain/blob/main/apps/yongyeon/README.md)

---

## ✨ Key Features

| Capability | Description |
| :--- | :--- |
| **Biomimetic Architecture & Core Rules** | 1:1 physiological mapping (**Thalamus** routing, **Hippocampus** memory, **Amygdala** guards, **Nociception** fatigue, **Proprioception** host sensing) governed by the 6 [Core Engineering Rules](docs/CORE_RULES.md) and Two-Zone complexity separation ([Visual Atlas](docs/CORE_ARCHITECTURE_ATLAS.md)). |
| **Typed Internal Boundary (Invariant #6)** | Pure TypeScript DTOs inside `src/core/`; XML serialization occurs strictly at the LLM wire boundary and is CI-locked via `tests/core/invariants.test.ts`. |
| **Nociception & Proprioception Telemetry** | Multi-turn session fatigue sensing (`src/core/engine/fatigue-monitor.ts`) with clean-turn recovery and modular host resource collectors (`src/infra/telemetry/{index,cpu-sampler,disk-probe,gpu-probe,process-probe,host-resources}.ts`) covering CPU %, RAM, Disk volumes, optional NVIDIA GPU/VRAM/temp, Top 5 RAM/CPU processes, WAL & latency — surfaced in `/status`, `/desktop resources`, and Web Cockpit (`resource-monitor.js`). |
| **Execution Receipts & Live Token Meter** | SQLite WAL `tool_executions.db` links canonical `toolCallId`, SHA-256 retry chains, `exit_code`, `touched_files`, `policy_decision`, and `actor_id` across engine/dispatcher/HITL. Exposed via `/receipt [last\|session [n]\|call <id>\|--json]`, `/status` `Token Meter:`, and `GET /v1/dashboard/receipts`. |
| **Scoped Short-Lived Agent Identity** | SQLite WAL `agent_identities.db` stores SHA-256 hashed `bid_` tokens with TTL expiry, max risk tier, skill/path/domain scopes, and isolated per-identity revocation (`/identity [issue\|list\|bind\|unbind\|revoke]`, alias `/id`). Enforced in `ResponseDispatcher` (`policyDecision='identity_denied'`). |
| **Defense-in-Depth Harness Security** | Dynamic identifier hardening (`safe-identifiers.ts`), context-aware shell policy (`command-prefixes.ts` + `command-classifier.ts`, `sideEffects` taxonomy, workspace-scoped `ws=` grants), outbound egress guard (`egress-guard.ts`: `allow_public` vs `allowlist` + wildcard blocklist), SHA-256 integrity lockfile (`integrity-lock.ts` + repo auto-exec config warnings via `/doctor --lock-integrity\|--verify-integrity` & opt-in `security.integrity.enforcePlugins`), and opt-in shell sandbox routing (`sandbox.enforceShell` / `BRAIN_SANDBOX_SHELL=true`). |
| **Judgment-First Skills & `AGENTS.md` Bridge** | 12 core portable skills standardized with `## Check First`, `## Refuse Shortcuts`, and `## Required Evidence` (`references/brain-tool-examples.md`), paired with an untrusted `AGENTS.md` repo-context bridge rendered strictly at the wire boundary inside `<user_request>` (never `<system>`). |
| **Single-Harness Dolls Identity (`Aria`)** | Optional mounted self (`src/modules/dolls/`, `dolls.db`) with Zero Core Coupling (`0` tokens unmounted), `<= 280` tok `<doll_identity>`, pluggable drives, fail-closed `dollAllowedTools` Heartbeat sandbox, bounded evolution + rollback, and switchable `shared` / `dedicated` Telegram embodiment. |
| **Portable Multi-Environment Runtime** | Standalone global binaries (`brain`, `brain-gateway`), cross-platform one-line installers (`install.sh`, `install.ps1`), isolated user home (`~/.brain/`), `brain doctor` self-diagnostics, and Docker/systemd daemon support. |
| **Kernel & Extension Plugin Core** | Decoupled architecture with IoC `ServiceContainer` (tokens), `EventBus` (lifecycle/tool events), generic `Registry<T>`, and dynamic in-memory/local/npm plugin loader with manifest validation. |
| **Command Registry & Domain Handlers** | Modular command domains (`system`, `model`, `session`, `approval`, `task`, `memory`, `skill`, `gateway`, `doctor`, `budget`) shared consistently across CLI, Web, and Messengers. |
| **XML Protocol v2.3.0 & Parallel Tools** | Eliminates JSON escaping hallucination via structured XML tags. Supports multi-tool batches in a single turn: independent read-only calls run in parallel; mixed/unknown effects run in order. Real-time `<thinking>` progress broadcasts remain supported. |
| **High-Level Directory Overview** | Features `file.inspectDirectoryOverview` to inspect directory hierarchies and head previews of key files in a single shot, eliminating tedious multi-turn inspection loops. |
| **Dynamic Workspace Binding** | Seamless multi-project navigation via `-C` / `--workspace` CLI flags and interactive `/cd`, `/pwd`, `/workspace` commands with workspace-scoped path protection. |
| **Coding & Knowledge Archiving Discipline** | Uncompressed `<system>` guardrails enforcing persistent `BRAIN.md` project memory, Git commit hygiene (Conventional Commits), and Test-Driven Development (TDD) verification. |
| **Self-Evolving Recursive Memory (Harness²)** | Dual-level recursive execution: Task-level **PPC** (Propose–Probe–Compose) refinement and persistent **Domain Library** experience accumulation (`domain_library.db`). |
| **Precision Code Editing Engine** | Fuzzy indentation anchoring, targeted line-level patching (`replaceLinesAsync`), automatic pre/post syntax validation (`node -c`, `python -m py_compile`), and scratch script automation. |
| **Pluggable Virtual Sandbox Isolation** | Multi-driver execution sandbox (`HostJailDriver`, `DockerSandboxDriver`) with environment sanitization (`EnvSanitizer`) to prevent host credential leaks. |
| **Model-Aware Elastic Context Engine** | Pull-First skill/knowledge loading, dynamic soft-budget scaling from each model's `contextWindow`/`tpmLimit`, model-aware parallel-read retention (`keepRecent` decay), focus/anchor-preserving `/compact`, and user-input-preserving L1–L4 compaction. |
| **Multi-Vendor LLM Mesh & Resilient Routing** | Declarative routing (`config/models.json`) across Google GenAI (Gemma 4, Gemini), Anthropic, OpenRouter, OpenAI, NVIDIA NIM, and local offline **Ollama (live-verified)** with protocol-driven live vendor catalog sync (`/model sync`), dynamic same-vendor fallback, permanent-error quarantine, TPM pacing, and circuit breakers. |
| **SQLite WAL Multi-Process Concurrency** | Dedicated high-concurrency storage engines (`tasks.db`, `profiles.db`, `dolls.db`, `chronicle.db`, `domain_library.db`, `gates.db`, `budget.db`, `audit.db`, `webhooks.db`) for lock-free simultaneous multi-process operations. |
| **Smart HITL, Hardline Blocklist & Security** | 4-tier risk classification, `Manual` / `Auto` / `Turbo (/yolo)` policy modes, 4-choice Web/CLI & 3-button Messenger HITL scopes (`Once` / `Session` / `Reject`), unbypassable **Hardline Blocklist**, **SSRF Guard**, sender **RBAC**, **Audit Trail**, and **CostLedger** USD caps. |
| **24/7 Multi-Gateway Daemon** | Always-on presence on **Telegram, Slack (Socket Mode), and Discord (Gateway WS v10)** with isolated per-channel/thread sessions, debounced live progress streaming, multimodal attachments, event deduplication, `brain gateway setup`, and windowless Windows Interactive Logon Task (`brain gateway startup`). |
| **Native MCP Client & Inbound Webhooks** | Zero-dependency **MCP Client** (`stdio` / `HTTP`) bridging external tools into `kernelToolRegistry`, HMAC-SHA256 **Inbound Webhooks** (`POST /v1/hooks/:id`), and one-click `/recipe` automation templates. [MCP operations](docs/MCP.md) |
| **Modular AI Agent Backend Subsystem** | Multi-tenant auth (`BRAIN_SERVER_TOKEN` / `bk_live_...`) with strict tenant IDOR isolation, token quotas, sliding-window rate limiting, SQLite WAL async job queue (`agent_jobs.db`), real-time SSE event streams, native RFC 6455 WebSocket gateway (`/v1/agent/ws`), and Langfuse/OTel telemetry. |
| **Safe Closed-Loop RSI (RSI-1~4)** | 4-Tier TCB mutability boundary (`config/rsi-boundary.json` + `SelfBoundaryGuard`), 12th built-in tool `self`, isolated Git worktree patch engine (`/rsi`), HITL `GatewayWatchdog` rollback, WAL `RsiStateMigrator`, Tier 2 `~/.brain/` overlays, and upstream `RsiUpdateReconciler`. |
| **24/7 Autonomous Secretary & CronScheduler** | Background worker with persistent SQLite priority queue (`tasks.db`), default `run_once` catch-up + sleep/wake recovery, stateless recurring runs, runtime datetime injection (`<runtime_environment now="..." tz="..." />`), and Markdown briefings. |
| **Mission Control Web Cockpit** | Zero-build SPA (`http://localhost:3199`) powered by `BrainStore` + SSE `/v1/events/stream`, Bento Mission Control (Model Circuit Breaker mesh, SVG budget gauge, Cron controls), **Dolls (`#/dolls`) Console** with Azure Dragon emblem (`aria-logo.png`), RSI Console, right-side Live Inspector (`Ctrl+I`), Multi-Session Switcher, and `Ctrl+K` palette. |
| **App-Agnostic Remote Desktop & Computer Use** | Mobile-first Web Cockpit (`🖥️ Remote`) + Telegram `/desktop snap` + Multimodal VLM vision loop for controlling any desktop GUI app (`Antigravity`, `VS Code`, `Photoshop`, etc.) via `DesktopSessionProbe` Session 0 detection, `AppCatalog` verified launch (`findAppsAsync`/`openAppAsync`), DPI-independent `0..1000` coordinates, Set-of-Mark UIA inspection, Korean/Unicode typing, Window Scope Lock, Tailscale/LAN discovery, and 1-tap `STOP` Kill-Switch. |
| **Multi-Language (i18n) Engine** | English/Korean UI, per-session preference and request-scoped localization with optional response language. [Coverage](docs/I18N.md) |

---

## 🏛️ System Architecture

<div align="center">
  <a href="docs/CORE_ARCHITECTURE_ATLAS.md">
    <img src="docs/assets/biomimetic-body-map.svg" alt="Brain Harness Biomimetic Human Body Map" width="100%" />
  </a>
  <p><sub>Click to open the full <a href="docs/CORE_ARCHITECTURE_ATLAS.md">Biomimetic Visual Atlas</a> (17-region neuroanatomy map, turn signal flow, Two-Zone map, and Kernel IoC Zero-SCC DAG).</sub></p>
</div>

<details>
<summary><strong>View 17-Region Neuroanatomy Map SVG</strong></summary>
<br />
<div align="center">
  <img src="docs/assets/biomimetic-brain-map.svg" alt="Brain Harness Neuroanatomical Region Map" width="100%" />
</div>
</details>

```mermaid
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

    subgraph Backend_Layer ["Production Agent Backend Subsystem (src/server/agent-backend/)"]
        WebServer --> Auth["Auth & Tenant Store (bk_live_...)"]
        WebServer --> JobQueue["Job Queue & Worker Pool (agent_jobs.db)"]
        WebServer --> WsGateway["Native RFC 6455 WebSocket Gateway (/v1/agent/ws)"]
        WebServer --> Telemetry["OpenTelemetry / Langfuse Tracer"]
    end

    subgraph Kernel_Layer ["Kernel & Extension Core (src/kernel/, src/plugins/)"]
        Container["ServiceContainer & TOKENS (src/kernel/container.ts)"]
        EventBus["EventBus Pub/Sub (src/kernel/event-bus.ts)"]
        Registry["Generic Registry (src/kernel/registry.ts)"]
        PluginLoader["Dynamic PluginLoader (src/plugins/)"]
    end

    subgraph Core_Execution ["Core Domain & Execution Pipeline (src/core/, src/modules/)"]
        CmdRegistry --> CoreRunner["Runner (src/core/engine/runner.ts)"]
        CoreRunner --> AgentLoop["Agent Loop (src/core/engine/agent-loop.ts)"]
        AgentLoop --> PlanCoord["Plan Coordinator (src/core/engine/plan-coordinator.ts)"]
        AgentLoop --> RespDisp["Response Dispatcher (src/core/engine/response-dispatcher.ts)"]
        CoreRunner --> CoreEngine["Engine Facade (src/core/engine/engine.ts)"]

        CoreEngine --> Sandbox["Virtual Sandbox (src/core/sandbox/: HostJail / Docker)"]
        CoreEngine --> ContextSub["Elastic Context & Budget (src/core/context/, src/core/budget/)"]
        CoreEngine --> MemorySub["Memory Subsystem (src/core/memory/, src/modules/chronicle/)"]
        CoreEngine --> SkillsSub["Skill Loader & Orchestrator (src/core/skills/)"]
        CoreEngine --> TasksSub["24/7 Secretary, Recipes & Webhooks (src/modules/tasks/, recipes/, webhooks/)"]
        DollsSub["Optional Mounted Doll — Aria (src/modules/dolls/, dolls.db)"] -.->|Zero-Coupling Hooks| TasksSub
    end

    subgraph Harness_Layer ["Harness Control & Guardrails (src/harness/, src/guards/, src/models/)"]
        AgentLoop --> HarnessCore["HarnessCore FSM (src/harness/index.ts)"]
        HarnessCore --> PromptBook["PromptBook XML Assembly (src/prompts/)"]
        DollsSub -.->|Identity <= 280 tok| PromptBook
        EventBus -.->|turn:completed| DollsSub
        HarnessCore --> ModelManager["ModelManager Facade (src/models/index.ts)"]
        ModelManager --> CircuitBreaker["CircuitBreaker (src/models/circuit-breaker.ts)"]
        ModelManager --> TpmPacer["TpmPacer (src/models/tpm-pacer.ts)"]
        ModelManager --> FallbackRouter["FallbackRouter (src/models/fallback-router.ts)"]
        HarnessCore --> Interceptor["Output Interceptor (src/guards/output-interceptor.ts)"]
        HarnessCore --> PathGuard["Path Guard & CWD Jail (src/guards/path-guard.ts)"]
        HarnessCore --> ShellGuard["Shell Guard Read-Only Filter (src/guards/shell-guard.ts)"]
        HarnessCore --> RbacGuard["Sender RBAC & Audit (src/guards/rbac.ts, src/infra/audit-logger.ts)"]
    end

    subgraph Execution_Modules ["Agent Tools, MCP & Infrastructure"]
        PromptBook --> StandardSkills["Standard Skills (skills/*/SKILL.md)"]
        PromptBook --> AgentTools["12 Atomic Tool Modules (src/agent-tools/)"]
        PromptBook --> McpBridge["MCP Client Bridge (src/plugins/mcp/)"]
        CoreEngine --> CentralPaths["Paths System (src/infra/paths.ts)"]
        CoreEngine --> VersionSSOT["Version SSOT (src/infra/version.ts)"]
        CoreEngine --> I18nSub["i18n Engine (src/infra/i18n/)"]
    end
```

---

## 🚀 Quick Start

### 1. Global Installation (npm / Docker / One-Line Script)

Install `brain` globally with a single command:

#### npm Global Install (Recommended)
```bash
npm install -g ryuis-brain
```

On Windows, use the current npm supplied with Node.js 22+. If an older npm 8 installation unnecessarily invokes `node-gyp` for the bundled SQLite prebuild despite using a compatible Node version, update npm or use `npm install -g --ignore-scripts ryuis-brain@2.1.1` for the published package, then run `brain doctor`. The published package is already compiled; this workaround is not for Git source installs.

#### Docker Container (Local Build)
```bash
# Build locally and run Web UI + 24/7 Telegram Gateway:
docker compose up -d --build
```

#### Linux / macOS / WSL (Script)
```bash
curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
```

#### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
```

After installation, verify core (`Node.js >= 22.12.0`, `Git`, SQLite) and optional feature runtimes (`Python 3`, `Pillow`, `edge-tts`, `uv`, local STT `.venv`) defined in [`config/runtime-deps.json`](config/runtime-deps.json) with the built-in diagnostic doctor:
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
npm link --workspace=ryuis-brain
```

### 3. Environment Setup (`.env` Onboarding Procedure)

Brain provides built-in interactive `.env` setup workflows for both **CLI** and **Web Dashboard** users (with automatic hot-reloading and zero server restarts):

```bash
# Option A: Interactive 4-Step CLI Onboarding Wizard (Recommended)
brain init

# Option B: Direct CLI .env commands (or inside interactive REPL via /env)
brain env list
brain env set GEMINI_API_KEY <YOUR_GEMINI_API_KEY>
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
brain "Explain the architecture of this repository"

# 4. Diagnostic system & API key check
brain doctor

# 5. Start Web Server on http://localhost:3199
brain serve 3199

# 6. Interactive Gateway Setup Wizard (Telegram / Slack / Discord), Daemon & Windows Interactive Logon Task
brain gateway setup
brain gateway start
brain gateway startup

# 7. Backup, Cross-PC Migration, Scoped Reset & Safe Uninstall (CLI-only for destructive ops; .env always excluded)
brain backup create [--workspace]
brain backup verify <archive.tar.gz>
brain backup restore <archive.tar.gz> [--dry-run] [--remap-paths]
brain data reset <scope> [--backup] [--dry-run]
brain uninstall [--purge-data]
```

#### Docker & Docker Compose

```bash
docker-compose up -d
```

---

## 📂 Project Directory Structure

```text
brain/
├── assets/                 # Canonical Visual Brand Assets
│   └── dolls/              # Approved Azure Dragon artwork (aria-logo, aria-2d, aria-sd) & 512px transparent stickers/
├── bin/                    # Standalone Executable CLI Binaries
│   ├── brain.js            # Main CLI binary (dist auto-detection & tsx fallback)
│   └── brain-gateway.js    # Ingress Telegram gateway daemon binary
├── config/                 # External Declarative Configuration & Policies
│   ├── harness-policy.json # Security constraints, risk tiers & tool permissions
│   ├── models.json         # Declarative model presets & safety fallback chains
│   ├── guards/             # Behavioral & security Markdown mandates
│   │   ├── agent.md        # Protocol v2.3.0 XML output specification
│   │   └── coding.md       # Defensive coding, BRAIN.md persistence & TDD rules
│   └── profiles/           # Agent profile specifications (developer, architect, chat, etc.)
├── data/                   # Persistent Runtime State (Ignored by VCS)
│   ├── agent_identities.db # SQLite WAL: Scoped short-lived Agent Identities (SHA-256 hashed tokens)
│   ├── audit.db            # SQLite WAL: Gateway RBAC & HITL immutable audit log
│   ├── budget.db           # SQLite WAL: Token cost ledger & daily/monthly caps
│   ├── chronicle.db        # SQLite WAL: Agent thought & action audit journal
│   ├── dolls/dolls.db      # SQLite WAL: Mounted Doll identity genome, beliefs, state & snapshots
│   ├── domain_library.db   # SQLite WAL: Harness² lessons & domain rules
│   ├── gates.db            # SQLite WAL: CI/CD deployment approvals & tokens
│   ├── harness-integrity.lock.json # SHA-256 digests of core configs, skills & local plugins
│   ├── profiles.db         # SQLite WAL: Profile episodes & relational affinity
│   ├── tasks.db            # SQLite WAL: 24/7 autonomous secretary queue
│   ├── tool_executions.db  # SQLite WAL: Unified tool execution journal, retry chains & receipt evidence
│   ├── webhooks.db         # SQLite WAL: Inbound webhook triggers & HMAC secrets
│   ├── logs/               # Audit traces & distributed execution telemetry
│   └── sessions/           # State sessions & sliding window turn history
├── docs/                   # Detailed Technical Subsystem Specifications
├── scripts/                # Verification runners, installers & systemd units
│   ├── run_all_tests.ts    # 123 hermetic test suites orchestrator
│   └── brain-gateway.service # Linux systemd background service unit
├── skills/                 # Pull-First standard SKILL.md packages (14 skills)
├── src/                    # Pure TypeScript Source Tree (Zero non-code artifacts)
│   ├── agent-tools/        # 12 Built-in Atomic Tool Modules (incl. self) with Co-located Schemas
│   ├── cli/                # Interactive TTY REPL, env-wizard & gateway-wizard
│   ├── commands/           # Modular Domain Command Handlers (/profile, /approve, /yolo, /budget, /mcp, /recipe, etc.)
│   ├── core/               # Core Subsystems (budget, checkpoints, context, engine + fatigue-monitor, memory, middleware, sandbox, skills)
│   ├── gateway/            # Multi-channel ingress gateway (Telegram, Slack, Discord, media, progress)
│   ├── guards/             # RBAC, Hardline Blocklist, Approval Grants, Interceptors, Path/Shell Guard & Zod Schemas
│   ├── harness/            # 1-turn control loop & self-correction retry mesh
│   ├── infra/              # Centralized PATHS, bootstrap, i18n, telemetry (proprioception), audit-logger, version SSOT & logger
│   ├── kernel/             # ServiceContainer (TOKENS), EventBus, Generic Registry
│   ├── models/             # Multi-vendor LLM adapters (Google, OpenAI, NVIDIA, Anthropic), CircuitBreaker, TpmPacer
│   ├── modules/            # Domain Modules (character, chronicle, dolls, recipes, tasks, webhooks)
│   ├── plugins/            # Dynamic PluginLoader, Manifest Validators & Native MCP Client (mcp/)
│   ├── prompts/            # Pull-First PromptBook & immutable <system> XML assembly
│   ├── protocol/           # XML builder, parser & response validators
│   └── server/             # HTTP REST API, Webhooks, SSE streaming & Web Cockpit SPA
│       ├── agent-backend/  # Multi-tenant Auth, Async Job Queue, Telemetry & WebSocket Gateway
│       └── web/            # Dark-glassmorphic Cockpit SPA (Mission Control, Dolls Aria View, HITL, Tasks)
├── tests/                  # Dedicated Hermetic Verification Suites (incl. architectural invariants)
├── Dockerfile              # Multi-stage lightweight container build
├── docker-compose.yml      # Multi-service composition (Web + Gateway)
├── install.sh              # One-line cross-platform Linux/macOS/WSL installer
├── install.ps1             # One-line Windows PowerShell installer
└── tsconfig.build.json     # Pre-compiled distribution configuration
```

---

## ⌨️ Interactive CLI & Slash Commands

| Domain | Command | Arguments | Description |
| :--- | :--- | :--- | :--- |
| **System** | `/help` | `[command]` | Display categorized command menu or inspect detailed help for a specific command (e.g. `/help doll`) |
| | `/setup` | `[1..8 \| gateway]` | Interactive guided wizard for keys, models, profiles, and gateways (`/setup 8`) |
| | `/budget` | `[status \| limit <daily\|monthly> <usd\|off> \| action <warn\|downgrade\|pause>]` | Inspect USD token cost ledger & set budget caps (aliases: `/cost`, `/usage`) |
| | `/sandbox` | `[status \| driver <name> \| cloud <url> \| test [cmd]]` | Inspect or switch virtual execution sandbox & run isolated probe commands |
| | `/rewind` | `[list \| diff \| <turn\|id>]` | Inspect checkpoint diff or roll back workspace & session (aliases: `/undo`, `/rollback`) |
| | `/doctor` | `[--fix \| --lock-integrity \| --verify-integrity]` | Run core/optional runtime (`config/runtime-deps.json`), SQLite, telemetry, API & SHA-256 integrity lockfile diagnostics |
| | `/receipt` | `[last \| session [n] \| call <id> \| --json]` | Inspect verifiable execution receipts, boundary decisions, touched files & retry chains (alias: `/receipts`) |
| | `/identity` | `[issue \| list [--all] \| bind <id> \| unbind \| revoke <id>]` | Manage scoped, short-lived, individually revocable Agent Identities (alias: `/id`) |
| | `/update` | `[check \| apply \| sync]` | Check updates, self-update (`git`/`npm`) & safely merge `~/.brain` |
| | `/backup` | `[create \| list \| verify \| storage \| clean]` | Single `.tar.gz` backups (`.env` excluded), SHA-256/SQLite verification & cleanup (`restore`/`reset`/`uninstall` CLI-only) |
| | `/desktop` | `[status \| resources \| snap \| windows \| focus \| allow \| stop \| resume \| help]` | Remote Desktop Cockpit, Host Resource Monitor (CPU/RAM/Disk/GPU/Top 5), Telegram Snapshot, Window Scope Lock & Kill-Switch (`/cu`, `/remote`) |
| | `/clear` | — | Clear active session history and reset working memory |
| | `/exit` | — | Gracefully terminate session and persist state |
| **Workspace & Session** | `/cd` | `<path>` | Change active working directory dynamically |
| | `/pwd` | — | Print current workspace directory |
| | `/workspace` | `[path]` | Inspect or switch workspace root |
| | `/status` | — | Inspect session context, active profile, token budget, Live Token Meter, Nociception fatigue state, and Proprioception host telemetry |
| | `/locale` | `[en\|ko\|auto\|response en\|ko\|auto]` | Set the session interface language or separate response preference ([guide](docs/I18N.md)) |
| | `/compact` | `[keepTurns] [focus]` | Manually compact conversation history while preserving focus constraints & key anchors |
| | `/scene` | `<description>` | View or override the dynamic scene state of the active persona |
| | `/profile` | `[list \| show \| create \| forge \| clone \| export \| delete \| <id>]` | Switch profiles, forge AI characters, or manage custom personas (alias `/switch`) |
| | `/plan` | `[on \| off \| info]` | Toggle autonomous multi-step planning mode |
| **Dolls Identity** | `/doll` | `[help \| init \| status \| on \| off \| traits \| beliefs \| drives \| journal \| heartbeat \| evolve \| history \| rollback \| export \| channel \| density]` | Manage mounted single-harness Doll (`Aria`), drives, evolution & SD sticker reaction density |
| **Models & Config** | `/model` | `[list \| help \| routing \| auto \| sync \| endpoint \| use \| add \| set \| remove \| default \| info]` | Inspect, switch, dynamically auto-route models, register custom models, manage vendor endpoints, and sync live vendor catalogs |
| | `/preset` | `[id \| index]` | Apply pre-configured model routing presets (`planner`, `fast`, `pro`) |
| | `/key` | `<provider> <key>` | Configure API key for Google, OpenAI, OpenRouter, NVIDIA |
| | `/env` | `[list \| set \| unset \| init \| path \| wizard]` | Manage `.env` environment variables and run onboarding wizard |
| | `/config` | `[list \| get \| set \| key \| endpoint]` | Inspect or update runtime and `.env` settings |
| **Tasks & 24/7 Secretary** | `/tasks` | `[list \| clear]` | Inspect or clear 24/7 autonomous secretary queue |
| | `/task` | `<title> \| <prompt> [--wt]` | Enqueue a background task (optional isolated git worktree) |
| | `/worktree` | `[list \| diff \| merge \| prune]` | Inspect diffs, merge, or clean isolated task worktrees (alias `/wt`) |
| | `/council` | `[--profiles=a,b] [--rounds=n] [--wt] <topic>` | Multi-profile collaboration handoff (`architect→developer→reviewer`) or roundtable |
| | `/briefing` | `[limit]` | Review the latest executive task briefing ledger |
| | `/cron` | `[list \| pause \| resume \| delete]` | Manage recurring scheduled background jobs |
| | `/rsi` | `[status \| list \| show <no\|id> [--full] \| promote \| reject \| reconcile \| boundary \| help]` | Inspect RSI boundary, manage isolated patch proposals & reconcile updates |
| | `/goal` | `<objective>` (alias `/project`) | Decompose a high-level goal into actionable milestones |
| | `/approve` | `[once \| session \| always \| mode <manual\|auto\|turbo> \| list \| revoke \| clear]` | Authorize Tier 4 operations, manage grants & switch HITL policy mode |
| | `/reject` | `[reason]` | Reject a high-risk operation and resume loop |
| | `/yolo` | `[on \| off]` (alias `/turbo`) | Toggle Turbo auto-approval mode (Hardline Blocklist enforced; destructive deletes/downloads still confirmed) |
| **Memory & Knowledge** | `/memory` | `[atoms \| policy \| timeline \| probe \| snapshot]` (alias `/memories`) | Inspect LTM, structured `MemoryAtoms`, `memoryPolicy`, cross-channel timeline, proactive check-ins & backups |
| | `/remember` | `<text>` | Store permanent project constraint or user preference |
| | `/forget` | `<id>` | Delete a stored memory record |
| | `/ingest` | `[status \| scan \| <file\|url>]` | Absorb files, URLs, or `~/.brain/inbox/` into `MemoryAtoms` & `DomainLibrary` |
| | `/chronicle` | `[limit]` | Audit agent thought and decision journal |
| **Skills & Extensions** | `/skills` | — | Inspect loaded atomic tools and workflow skills |
| | `/mcp` | `[catalog \| install \| list \| add \| tools \| ping \| reload \| enable/disable \| env \| remove]` | Connect external MCP servers (`stdio` / `HTTP`) into `kernelToolRegistry` ([guide](docs/MCP.md)) |
| | `/recipe` | `[list \| install <id> [platform] [channelId]]` | Install one-click automation workflows & webhook recipes |
| | `/logs` | `[stats \| tail \| errors \| audit \| clean]` | Inspect system logs and gateway RBAC/HITL audit trail (`audit.db`) |
| | `/skill-install` | `<path \| package>` | Dynamically install and verify a SKILL.md package |
| | `/skill-uninstall` | `<id>` | Safely remove an installed skill package |
| | `/harness2` | `[status \| domains \| guidance \| reflect]` | Query Harness² PPC recursion & domain library lessons |

---

## 🌐 Web Dashboard & REST API

Brain includes a built-in dark-glassmorphic Mission Control Web Cockpit served at `http://localhost:3199`:

- **Central Store, Multi-View & Live SSE (`Mission Control`, `Dolls`, `Agent Chat`, `RSI Console`)**: Powered by `BrainStore` (`store.js`) and `GET /v1/events/stream` SSE telemetry featuring Model Circuit Breaker mesh, SVG budget arc gauge, live Cron countdowns & controls, **Aria Doll Cockpit (`#/dolls`)** with Azure Dragon emblem (`aria-logo.png`), Multi-Session Switcher, collapsible right-side **Live Agent Inspector (`Ctrl+I`)**, and `Ctrl+K` Command Palette.
- **Real-Time Streaming & Queued Dispatch**: Live token-by-token response rendering via SSE with client-side message queueing to prevent overlapping turns.
- **Character & Profile Studio (`➕`)**: Create work modes or rich character personas with **1-line AI Character Forge**, full persona editor, **Character Card v2/v3 (`.json` & `.png` drag-and-drop) Import/Export**, avatar rendering, **Companion Mood/Affinity Strip**, and **Web Speech Voice Mode (TTS/STT)**.
- **REST API Endpoints**:
  - `GET /v1/health`: System health, `version`, `installMode`, active model, and registered profiles.
  - `GET /v1/system/update`, `POST /v1/system/update/check`, `POST /v1/system/update/sync`, `POST /v1/system/update/apply`: Check updates, safely sync `~/.brain` config/profiles, and trigger self-update.
  - `GET /v1/system/storage`, `GET /v1/system/backups`, `POST /v1/system/backup`, `POST /v1/system/backup/verify`: Storage breakdown and safe single `.tar.gz` backup/verify (`.env` excluded; no REST `restore`/`uninstall`).
  - `GET /v1/desktop/status|resources|windows|frame|policy`, `POST /v1/desktop/focus|input|stop|resume`, `PATCH /v1/desktop/policy`: Remote Desktop streaming frames, host resources snapshot (`?fresh=1`), touch/keyboard/hotkey injection with optional `verifyChange` before/after sampled-pixel or window observation, Scope Lock, and Kill-Switch control.
  - `GET /v1/openapi.json`, `POST /v1/chat/completions` (sync & SSE streaming, multimodal `image_url`, `agent` or `direct` mode), `POST /v1/images/generations`: Drop-in OpenAI-compatible AI Service API Gateway with multi-tenant `bk_live_...` auth & token quota metering.
  - `GET /v1/models`, `POST /v1/models`, `DELETE /v1/models/:id`, `POST /v1/models/active`, `GET/POST /v1/models/routing`, `POST /v1/models/sync`, `GET/POST/DELETE /v1/models/endpoints`: Runtime model registry, hot-swap, capability-driven dynamic routing strategies, live vendor catalog sync, and vendor endpoint CRUD.
  - `GET /v1/config`, `POST /v1/config/key`, `GET/POST /v1/env`, `DELETE /v1/env/:key`: Live `.env` and provider configuration.
  - `GET/POST /v1/profiles`, `GET/DELETE /v1/profiles/:id`, `GET /v1/profiles/:id/avatar`: Profile CRUD and PNG avatar serving.
  - `POST /v1/profiles/generate` & `POST /v1/profiles/import`: AI Character Forge & Character Card v2/v3 JSON/PNG import.
  - `GET/POST/DELETE /v1/memory*`: LTM, Chronicle, Profile Memory, Structured `MemoryAtoms`, Snapshots, `memoryPolicy`, Knowledge `/v1/memory/ingest`, `/v1/memory/inbox/scan`, and `/v1/memory/impulses/probe`.
  - `GET/POST/DELETE /v1/worktrees*` & `POST /v1/council/run`: Isolated Git Worktree diff/merge/cleanup and multi-profile collaboration.
  - `GET /v1/approvals/grants`, `POST /v1/approvals/grants/revoke`, `DELETE /v1/approvals/grants`, `POST /v1/approvals/mode`: HITL grants & approval mode management.
  - `GET /v1/dashboard/overview`, `GET /v1/dashboard/resources`, `GET /v1/dashboard/receipts` & `GET /v1/events/stream`: Mission Control live telemetry snapshot, on-demand host resources (`?fresh=1`, CPU/RAM/Disk/GPU/Top 5), verifiable execution receipts (`?sessionId=...&limit=...`), & real-time SSE stream (`doll_activity`, `agent_activity`).
  - `GET /v1/dolls/status`, `GET /v1/dolls/stickers`, `GET /v1/dolls/stickers/file/:dollId/:filename`, `POST /v1/dolls/{toggle,heartbeat,evolve,rollback,interaction}`, `PATCH /v1/dolls/{traits,drives/:id}`: Single-harness Doll inspection, transparent SD sticker pack serving, reaction density controls, bounded evolution & drive settings.
  - `GET /v1/rsi/status`, `POST /v1/rsi/proposals/:id/{promote,reject}`, `POST /v1/rsi/reconcile`: RSI boundary, isolated diff proposals & update reconciliation.
  - `GET /v1/skills`: Inspect the 12-tool skillbook catalog and parameter schemas.
  - `GET /v1/sessions` & `DELETE /v1/sessions/:id`: List multi-channel sessions (`web`, `telegram`, `cron`) with turn/token metrics or remove old sessions.
  - `POST /v1/sessions/:id/chat`: Execute turn or slash command programmatically (supports multimodal `images[]`, `model`, `profile`).
  - `POST /v1/sessions/:id/chat/stream`: Stream live turn execution via Server-Sent Events (SSE, supports `images[]`).
  - `POST /v1/sessions/:id/switch`: Dynamically switch session profile.
  - `POST /v1/sessions/:id/reset`: Reset conversation history and working memory.
  - `POST /v1/sessions/:id/approve` / `POST /v1/sessions/:id/reject`: HITL approval broker.
  - `GET /v1/assistant/status`: 24/7 worker status and queue counts.
  - `GET /v1/assistant/tasks`: Query background tasks with status filter.
  - `POST /v1/assistant/tasks`: Enqueue a background task.
  - `POST /v1/assistant/tasks/:id/cancel` & `POST /v1/assistant/crons/:id/{trigger,pause,resume}`: Cancel tasks or trigger/pause/resume crons.
  - `GET /v1/assistant/briefings`: Retrieve executive task briefing history.
  - `GET /v1/harness2/status` / `GET /v1/harness2/domains` / `POST /v1/harness2/reflect`: Harness² domain library.
  - `POST /v1/projects/decompose`: Decompose complex goals into sequenced milestones.
  - `GET /v1/gateway/status` & `GET /v1/gateway/gates`: Ingress gateway and deployment gates.
  - `POST /v1/hooks/:hookId` & `/v1/hooks`: HMAC-SHA256 authenticated inbound webhook triggers & management.
  - `GET /v1/checkpoints`, `GET /v1/checkpoints/:id/diff`, `POST /v1/checkpoints/rollback`: Shadow-Git diff preview & rollback.
  - `GET /v1/budget`: Real-time daily/monthly USD cost ledger summary & limits.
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

All system configurations follow a multi-stage override ladder:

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

## 🌐 Internationalization (i18n)

English and Korean are supported for the Web Cockpit and selected CLI/gateway surfaces. The default UI locale is configured independently from the assistant's response language.

```bash
export BRAIN_LOCALE=ko
# In an interactive Brain session:
/config set system.locale ko
/locale ko
/locale response ko  # explicit conversational preference, optional
/locale response auto
```

The Web language toggle is a local browser preference; request scope prevents changing other sessions. See [i18n operations and coverage](docs/I18N.md).

---

## 🧪 Testing & Quality Assurance

Brain maintains **123 hermetic test suites** (including P0 dynamic identifier & context-aware shell policy tests, P1 tool execution identity & Stage 2–4 RedMonk 2027 suites for receipts/token meter, egress/integrity/sandbox, and scoped agent identity, Dolls core/heartbeat/evolution suites in `tests/harness/dolls-*.test.ts`, Nociception fatigue & Proprioception telemetry suites, focus compaction & slash flag suites, and all 6 architectural invariants including Invariant #6 in `tests/core/invariants.test.ts`) with strict sandbox isolation:

```bash
# 1. Static TypeScript check (0 errors required)
pnpm run typecheck

# 2. Pre-compiled distribution build & CLI smoke check (tsc -> dist/)
pnpm run build && pnpm run test:smoke

# 3. Environment & 30-scenario Golden Eval (plus baseline regression check)
pnpm run doctor && pnpm run eval && pnpm exec tsx scripts/run_golden_eval.ts --baseline

# 4. All 123 hermetic integration suites (owned test-sandbox teardown)
pnpm run test:all
```

---

## 🤝 Contributing

We welcome community contributions, bug reports, and suggestions!
Please read our [Contributing Guide](https://github.com/yoonjonglyu/brain/blob/main/CONTRIBUTING.md) and [Code of Conduct](https://github.com/yoonjonglyu/brain/blob/main/CODE_OF_CONDUCT.md) before submitting pull requests.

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

### Runtime reliability (v2.0.10)

Tool hydration mounts schemas on demand without granting execution permission. Unused hydration expires after five unused user turns. Explicit HITL approvals are durably claimed before execution; if a crash leaves the outcome uncertain, verify the external state and use `/reject` to clear the recovery marker without automatic replay. See [Elastic Context](docs/ELASTIC_CONTEXT.md) and [Guards](docs/GUARDS.md).

### Desktop interaction reliability

- Inspect the intended foreground window first. Set-of-Mark IDs and normalized coordinates belong to the latest capture, not the resized image pixels; system mouse tools require explicit `space: physical` for raw pixels; empty/failed inspections invalidate prior marks. Agent sessions and the web cockpit cannot reuse each other’s marks. The web cockpit attaches the displayed observation ID to pointer input; stale input is rejected and the view refreshed, never automatically retried.
- Cross-check the UIA name/type and pass `expectedName` and `observationId` from that observation to `clickElementAsync`. Windows uses UIA InvokePattern for eligible single left clicks; unsupported controls use guarded coordinates. Stale or failed native invocation is never automatically retried.
- `success` / `dispatched` means input was sent, not that the intended application outcome occurred. `verification.outcome` is `change_observed`, `no_change_observed`, or `inconclusive`; encoded-frame changes alone do not verify success. Re-inspect rather than repeating uncertain inputs. Locked/non-interactive desktops and sensitive-window guards remain enforced.

### Adaptive BASIC execution

BASIC mode (`harness.adaptiveExecution`, enabled by default) normally uses the existing worker/default or specialized model. It uses configured planner/verifier (or an available vision model) for the next existing reasoning call when deterministic task structure, a fresh visual observation, uncertain desktop outcome, a higher-risk tool result, or repeated no-progress evidence warrants it. At most four quality-routing decisions per execution segment; it does not add a separate model call, plan pipeline, or provider. Normal successful tasks return to the baseline. Model/provider availability fallback is still a separate mechanism.

The original user goal is retained across tool observations. Pre-input desktop screenshots are retired after an action that may have changed the screen; user-provided images are preserved. Desktop dispatch is not proof of the goal; uncertain or duplicate inputs require a fresh inspection before additional input, and unresolved outcomes are explicitly reported. Inline `[model:...]` or `[task]` model selections, explicit API model overrides, and a manually pinned session model (or legacy non-default session pin different from the configured worker) are not replaced by quality routing. Default/profile-derived session models and pipeline presets remain eligible for BASIC quality routing; explicit model selection stays pinned (select a pipeline preset to return to its worker). Explicit PLAN mode and unattended Dolls keep their existing routing, approval/allowlist and token budget behavior. Disable quality routing with `harness.adaptiveExecution: false`; safety gates remain active. No live model-quality improvement is guaranteed by routing alone.

### Current source reference / 현재 소스 기준

See [Core Rules](docs/CORE_RULES.md), [Core Architecture](docs/CORE_ARCHITECTURE.md), [Visual Architecture Atlas](docs/CORE_ARCHITECTURE_ATLAS.md), [Changelog](CHANGELOG.md), [model routing](docs/MODELS.md), [configuration](docs/CONFIG.md), [desktop/gateway](docs/GATEWAY.md), [voice implementation and prototype limits](docs/LIVE_VOICE_CONTROL_ARCHITECTURE.md), [profile seeds](docs/ROLES.md), and [official plugins](https://github.com/yoonjonglyu/brain/blob/main/plugins/README.md). The adaptive context policy is a separate [proposal](docs/ADAPTIVE_CONTEXT_POLICY.md).
