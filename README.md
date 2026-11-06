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

| Capability | Description |
| :--- | :--- |
| **Hermes Multi-Environment Deployment** | Standalone binaries (`brain`, `brain-gateway`), one-line cross-platform installers (`install.sh`, `install.ps1`), directory portability (`PACKAGE_ROOT` vs `~/.brain/`), `brain doctor` system diagnostics, and Docker/systemd daemon support. |
| **Kernel & Extension Plugin Core** | Decoupled architecture with IoC `ServiceContainer` (tokens), `EventBus` (lifecycle/tool events), generic `Registry<T>`, and dynamic in-memory/local/npm plugin loader with manifest validation. |
| **Command Registry & Domain Handlers** | Fully modularized 8 domain command handlers (`system`, `model`, `session`, `task`, `memory`, `skill`, `gateway`, `doctor`) with sub-command routing. |
| **XML Protocol v2.3.0 & Parallel Tools** | Eliminates JSON escaping hallucination by streaming structured XML tags. Supports multi-tool batch execution (`Promise.all`) in a single turn and real-time `<thinking>` broadcasts to CLI/UI spinners. |
| **High-Level Directory Overview** | Features `file.inspectDirectoryOverview` to inspect directory hierarchies and head previews of key files in a single shot, eliminating tedious multi-turn inspection loops. |
| **Hermes Dynamic CWD & Slash Commands** | Adopts Hermes-standard CWD binding with `-C` / `--workspace` CLI flags and interactive `/cd`, `/pwd`, `/workspace` slash commands for seamless multi-repo navigation. |
| **Coding & Archiving Guardrails** | Enforces persistent `BRAIN.md` knowledge base maintenance at project roots, Git commit hygiene (Conventional Commits), and Test-Driven Development (TDD) discipline. |
| **Google Research Harness²** | Dual-level recursive harness: Task-level **PPC** (Propose–Probe–Compose) and Harnessing-level **Domain Library** memory accumulation. |
| **Nous Hermes Code Engine** | Inline fuzzy indentation anchoring, unified diff patchers, automatic pre/post syntax validation (`node -c`, `python -m py_compile`), and rich error feedback loops. |
| **Elastic Context Engine** | Dynamic intent-based tiering (Micro, Focused, Agentic), soft-budget token governance (3,500 target), observation auto-decay, and 4-stage progressive compaction. |
| **Multi-Vendor LLM Mesh & Resilient Routing** | First-class unified routing across Google GenAI (Gemma 4, Gemini 4 Argon), OpenRouter, OpenAI, NVIDIA NIM, and local offline Ollama endpoints with quota-aware automatic fallbacks and polling circuit breakers. |
| **HITL Security Tiering** | 4-tier risk classification (Tier 1 Safe Read $\rightarrow$ Tier 4 Destructive Mutation) with human-in-the-loop session freezing and cryptographic approval broker. |
| **24/7 Autonomous Secretary** | Background worker with persistent priority queue (`data/tasks/`), automatic scheduled cron jobs, and Markdown briefing generation. |
| **Modern Web Dashboard** | Dark-glassmorphic Single Page Application (`http://localhost:3199`) with real-time SSE streaming, model switching, and HITL interactive modals. |

---

## 🏛️ System Architecture

```mermaid
flowchart TD
    User([User / CLI / Web / Telegram]) --> Entry[Main Runner / Gateway]
    
    subgraph UI_Layer ["Interface Layer (src/cli, src/server, src/gateway)"]
        Entry --> CLI["CLI Interactive Terminal (src/cli/)"]
        Entry --> WebServer["Web SPA & REST API (src/server/)"]
        Entry --> GW_Service["Ingress Gateway Daemon (src/gateway/)"]
    end

    subgraph Core_Layer ["Core Domain Layer (src/core/)"]
        CLI --> CoreRunner["Runner (src/core/execution/runner.ts)"]
        WebServer --> CoreRunner
        GW_Service --> CoreRunner
        CoreRunner --> CoreEngine["Engine (src/core/execution/engine.ts)"]
        CoreEngine --> ContextSub["Context Router & Budget (src/core/context/)"]
        CoreEngine --> MemorySub["Domain Library & Artifacts (src/core/memory/)"]
        CoreEngine --> SkillsSub["Skill Loader & Orchestrator (src/core/skills/)"]
    end

    subgraph Harness_Layer ["Harness Control Layer (src/harness/)"]
        CoreEngine --> HarnessCore["HarnessCore (src/harness/index.ts)"]
        HarnessCore --> PromptBook["PromptBook (src/prompts/)"]
        HarnessCore --> ModelManager["ModelManager (src/models/)"]
        HarnessCore --> Interceptor["Output Interceptor (src/guards/)"]
        Interceptor -.->|Schema Breach / Self-Correction| HarnessCore
    end

    subgraph Execution_Modules ["Agent Tools & Infrastructure"]
        PromptBook --> StandardSkills["Standard Skills (skills/*/SKILL.md)"]
        PromptBook --> AgentTools["Agent Tools (src/agent-tools/)"]
        CoreEngine --> CentralPaths["Paths System (src/infra/paths.ts)"]
        CoreEngine --> FsUtils["Atomic I/O (src/infra/fs-utils.ts)"]
    end

    subgraph External_Storage ["Isolated Configuration & Data"]
        HarnessCore --> ConfigDir["Configuration (config/)"]
        HarnessCore --> TypesDir["Type System (types/)"]
        HarnessCore --> DataDir["Sessions & Logs (data/)"]
    end
```

---

## 🚀 Quick Start

### 1. One-Line Hermes-Style Global Installation

Install `brain` globally with a single command on any environment:

#### Linux / macOS / WSL
```bash
curl -fsSL https://raw.githubusercontent.com/withc/brain/main/install.sh | bash
```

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

### 3. Environment Setup
```bash
# Copy environment template
cp .env.example .env

# Configure your API key (e.g. Google Gemini, OpenRouter, or NVIDIA)
# GEMINI_API_KEY=your_gemini_api_key_here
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
├── bin/                    # Standalone Executable CLI Binaries (brain, brain-gateway)
├── config/                 # External Declarative Configuration & Policies
│   ├── harness-policy.json # Guardrail rules, forbidden commands, risk mapping
│   ├── models.json         # Multi-vendor endpoints, pricing, routing stages
│   ├── guards/             # Security & behavioral Markdown mandates
│   │   ├── agent.md        # Protocol v2.0.0 XML output specification
│   │   ├── coding.md       # Senior engineering & defensive coding rules
│   │   └── safety.md       # Path traversal, credential protection & jailbreak defense
│   └── profiles/           # Agent profile specifications (developer, architect, chat, etc.)
├── data/                   # Persistent Runtime State (Ignored by VCS)
│   ├── domain_library/     # Harness² accumulated experiences & lessons
│   ├── logs/               # Audit traces & distributed execution logs
│   ├── sessions/           # State sessions & sliding window history
│   └── tasks/              # Secretary priority queue & briefings
├── docs/                   # Detailed Technical Subsystem Specifications
├── scripts/                # Verification, test runners & deployment daemons
├── skills/                 # Antigravity/Claude standard SKILL.md packages
├── src/                    # Pure TypeScript Source Tree (Zero non-code artifacts)
│   ├── agent-tools/        # Built-in Atomic Tools with Co-located Schemas
│   │   ├── editor/         # Hermes search, replace & REPL snippet eval
│   │   ├── file/           # Path-isolated safe file system operations
│   │   ├── git/            # Non-blocking Git checkpointing (--no-gpg-sign)
│   │   ├── shell/          # Background tasks, process execution & timeouts
│   │   ├── system/         # Host diagnostics, memory, port & dependency checks
│   │   └── web/            # Real-time search & scraping
│   ├── cli/                # Interactive TTY REPL & Terminal CLI
│   ├── commands/           # Modular Domain Command Handlers (system, model, session, task, etc.)
│   ├── core/               # Engine, Runner, Context Router, Budget & Orchestrator
│   ├── guards/             # Interceptors, Path Guard & Zod Schemas
│   ├── harness/            # 1-turn control loop & self-correction retry mesh
│   ├── infra/              # Centralized PATHS, safe atomic file utils & logger
│   ├── kernel/             # ServiceContainer, EventBus, Registry core primitives
│   ├── models/             # Multi-vendor LLM provider adapters, CircuitBreaker, TpmPacer
│   ├── plugins/            # Dynamic PluginLoader & Manifest Schema Validators
│   ├── prompts/            # JIT PromptBook & XML context assembly
│   ├── protocol/           # XML builder, parser & response validators
│   └── server/             # HTTP REST API, SSE streaming & Web Dashboard SPA
├── tests/                  # Dedicated Verification Test Suites (32 hermetic test suites)
└── types/                  # Root Global TypeScript Type Definitions (.d.ts)
```

---

## ⌨️ Interactive CLI & Slash Commands

When running in interactive mode (`pnpm start`), Brain provides an intuitive set of slash commands:

| Command | Arguments | Description |
| :--- | :--- | :--- |
| `/help` | — | Display categorized command menu and active environment status |
| `/setup` | — | Interactive guided wizard for keys, models, and profiles |
| `/model` | `[number \| add \| info \| remove]` | Inspect, switch, or register LLM models dynamically |
| `/profile` | `[developer \| architect \| reviewer]` | Switch agent profile and bind specialized tool configurations |
| `/plan` | `[on \| off \| info]` | Toggle autonomous multi-step planning mode |
| `/tasks` | `[list \| add \| run]` | Manage 24/7 autonomous secretary task queue |
| `/briefing` | — | Generate or review the latest executive task briefing ledger |
| `/harness2` | `[status \| reflect \| guidance]` | Inspect Google Research Harness² recursion & lessons learned |
| `/clear` | — | Clear active session history and reset context memory |
| `/exit` | — | Gracefully terminate session and persist state |

---

## 🌐 Web Dashboard & REST API

Brain includes a built-in modern dark-mode Web Dashboard served at `http://localhost:3199`:

- **Real-Time Streaming**: Live token-by-token response rendering via Server-Sent Events (SSE).
- **Interactive HITL Approval**: When a high-risk tool call (Tier 4) is requested, the session freezes and prompts the user with an interactive modal to approve or reject.
- **REST API Endpoints**:
  - `GET /v1/health`: System health and circuit breaker status.
  - `GET /v1/profiles`: List available agent profiles.
  - `POST /v1/chat`: Programmatic non-blocking chat completion endpoint.
  - `POST /v1/sessions/:id/switch`: Dynamically switch active profile or model.

---

## ⚙️ Configuration & Providers

All system configurations are strictly isolated in the [`config/`](./config) directory:

- **`config/models.json`**: Configure API endpoints, token pricing per 1K tokens, and specialized routing (e.g. coding $\rightarrow$ Gemma 4 31B, fast $\rightarrow$ Gemma 4 26B).
- **`config/harness-policy.json`**: Security constraints, path traversal protection, forbidden bash commands, and role-to-guard mappings.
- **`config/profiles/`**: Self-contained agent profiles (`developer`, `architect`, `reviewer`, `chat`, `game-developer`) defining persona instructions, allowed toolkits, guardrails, and runtime limits.
- **`config/guards/`**: High-priority Markdown guardrails injected into prompts.

---

## 🧪 Testing & Quality Assurance

Brain maintains 100% test pass rates across all subsystems:

```bash
# Run TypeScript static type check
pnpm run typecheck

# Run static TypeScript check
pnpm run typecheck

# Run pre-compiled distribution build
pnpm run build

# Run environment & key diagnostics
pnpm run doctor

# Run all 32 hermetic integration suites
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

