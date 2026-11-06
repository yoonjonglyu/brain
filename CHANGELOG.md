# Changelog

All notable changes to **Brain** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.4.0] - 2026-11-06 (Modular Production AI Agent Backend Subsystem)

### Added
- **Modular Production AI Agent Backend Subsystem (`src/server/agent-backend/`)**:
  - **Multi-Tenant Authentication & Quota Governance (`tenant/`)**:
    - Dedicated SQLite WAL engine `tenants.db` in `data/backend/`.
    - Cryptographically secure API keys (`bk_live_...`) with one-way SHA-256 hash storage.
    - Sliding-window rate limiter per tenant (`requestsPerMinute`) with automatic HTTP 429 & `Retry-After` headers.
    - Tenant-level monthly token consumption quotas.
    - Zero-friction development mode bypass (`BRAIN_REQUIRE_AUTH=false`), ensuring 100% backward compatibility for local CLI and Web UI.
  - **Durable Asynchronous Job Queue & Worker Pool (`queue/`)**:
    - Dedicated SQLite WAL engine `agent_jobs.db` in `data/backend/`.
    - Job lifecycle state machine (`queued` $\rightarrow$ `running` $\rightarrow$ `awaiting_approval` $\rightarrow$ `completed` / `failed` / `cancelled`).
    - Event-driven Pub/Sub message broker broadcasting fine-grained events (`job:thought`, `job:tool_call`, `job:tool_result`, `job:approval_required`).
    - Configurable concurrency worker pool (default: 5 parallel jobs).
    - Asynchronous Human-in-the-Loop (HITL) session freezing and external webhook/API approval resumption (`/v1/agent/jobs/:id/approve` & `/reject`).
  - **Distributed Observability & Telemetry Tracing (`telemetry/`)**:
    - Dedicated SQLite WAL engine `traces.db` in `data/backend/`.
    - Hierarchical Trace and Span tracking for LLM completions, tool executions, sandbox commands, and context compaction.
    - Export format support for Langfuse Ingestion (`?format=langfuse`) and OpenTelemetry schemas.
  - **Zero-Dependency RFC 6455 Native WebSocket Gateway (`websocket/`)**:
    - Pure Node.js standard library implementation (`crypto`, `net.Socket`) with zero npm package overhead.
    - Real-time bi-directional streaming for conversational turns, thought stream delivery, and instant HITL approval.
  - **Cloud & Ephemeral Sandbox Isolation Driver (`src/core/sandbox/drivers/cloud-driver.ts`)**:
    - Pluggable driver for remote MicroVMs (E2B, Modal, Firecracker) and containerized webhook sandboxes.
  - **REST API Suite (`/v1/agent/*`)**:
    - Full suite of asynchronous job endpoints (`/v1/agent/jobs`, `/v1/agent/jobs/:id/events`, `/v1/agent/tenants`, `/v1/agent/traces`).
  - **Comprehensive Hermetic Verification Suite**:
    - Added `tests/test_agent_backend.ts`, expanding the repository test suite to 33 hermetic suites with 100% pass rate.
  - **Architectural Specification**:
    - Created dedicated specification manual [`docs/AGENT_BACKEND.md`](./docs/AGENT_BACKEND.md).

---

## [2.3.0] - 2026-11-06 (Hermes Deployment, Protocol v2.3.0 & Modular Architecture)

### Added
- **Hermes-Style Multi-Environment Deployment & Packaging**:
  - **Portability Separation**: Decoupled `PACKAGE_ROOT` from `USER_HOME` (`~/.brain/` or `%USERPROFILE%\.brain`), allowing Brain to be installed globally or run in containers without writing state to read-only directories.
  - **Automated Bootstrap**: `ensureBrainHomeInitialized()` initializes directory trees, default configurations (`harness-policy.json`), profiles, and `.env` template on first launch.
  - **Diagnostic Health Checker (`brain doctor`)**: Comprehensive environment diagnostics reporting Node.js version, OS/Arch, SQLite native addon, directory write permissions, AI API keys (Gemini, OpenAI, OpenRouter, NVIDIA), active models, and Telegram gateway status.
  - **One-Shot Execution**: Direct execution via `brain "<prompt>"` or `brain -p "<prompt>"` with progress events and clean exit code 0.
  - **Executable Binaries**: `bin/brain.js` and `bin/brain-gateway.js` with shebangs, auto-detecting compiled `dist/` or falling back to `tsx`.
  - **Cross-Platform Installers**: One-line install scripts `install.sh` (Linux/macOS/WSL) and `install.ps1` (Windows PowerShell).
  - **Containerization**: Multi-stage `Dockerfile`, `docker-compose.yml`, and systemd service unit `scripts/brain-gateway.service`.
- **Brain Agent XML Protocol v2.3.0**:
  - **Parallel Tool Calling**: Supports executing multiple `<tool_call>` actions concurrently via `Promise.all` in a single turn, returning batched `<tool_result>` elements and preventing turn starvation.
  - **Transparent Thinking Streaming**: Streams `<thinking>` reasoning blocks in real-time to CLI spinners and Web UI.
  - **Single-Shot Directory Inspection**: Added `file.inspectDirectoryOverview` to inspect file hierarchies and previews of key files in a single turn.
  - **Dynamic CWD & Workspace Binding**: Added `-C` / `--workspace` CLI flags and `/cd`, `/pwd`, `/workspace` slash commands for effortless multi-repo navigation.
  - **Coding & Archiving Guardrails**: Enforced persistent `BRAIN.md` updates at project roots, Conventional Commits Git discipline, and TDD workflow.
- **Kernel Layer & Plugin Subsystem (`src/kernel/`, `src/plugins/`)**:
  - `ServiceContainer`: Dependency injection container with token-based resolution (`TOKENS`) and lifecycle management.
  - `EventBus`: Decoupled publish/subscribe event bus for system lifecycle and tool events.
  - `Registry<T>`: Generic O(1) registry with override protection.
  - `PluginLoader`: Dynamic loader for in-memory, local directory, and external npm package plugins (`brain-plugin-*`) with manifest validation.
- **Command Registry & Domain Routing (`src/commands/`)**:
  - Decomposed monolithic 1,683-line slash command handler into 8 modular domain modules (`system`, `model`, `session`, `task`, `memory`, `skill`, `gateway`, `doctor`).
- **Decomposed Engine Pipeline & Resilient Routing (KISS/SOLID)**:
  - Extracted `AgentLoop`, `PlanCoordinator`, and `ResponseDispatcher` from monolithic `engine.ts`.
  - Extracted `CircuitBreaker`, `TpmPacer`, and `FallbackRouter` from `ModelManager`.
- **Hermetic Test Suite Expansion**: Expanded to 32 test suites with 100% isolation passing on Linux and Windows CI.

### Fixed
- **CI Dependency Installation**: Fixed `ERR_PNPM_OUTDATED_LOCKFILE` in CI by synchronizing `pnpm-lock.yaml` with `"tsx"` as a production dependency and adding `--no-frozen-lockfile` fallback to CI workflows.

---

## [2.0.0] - 2026-10-30 (Unified Production Major Release)

### Added
- **Brain Agent XML Protocol v2.0.0**: 100% XML-native streaming protocol (`<thinking>`, `<tool_call>`, `<tool_result>`, `<context_layer>`, `<final_response>`).
- **Google Research Harness² Dual Recursion**:
  - Task-level **PPC** (Propose–Probe–Compose) loop for iterative prompt/plan refinement.
  - Harnessing-level **Domain Library** memory accumulation (`data/domain_library/`).
- **Nous Hermes Code Engine**: Inline fuzzy indentation anchoring, pre/post syntax verification (`node -c`, `python -m py_compile`), and rich error self-correction loops.
- **Elastic Context Engine**: Dynamic intent-based tiering (Micro, Focused, Agentic), soft-budget token governance (3,500 target), and 4-stage progressive compaction.
- **Multi-Vendor LLM Mesh**: Support for Google GenAI (Gemma 4, Gemini 2.5), OpenRouter, OpenAI, NVIDIA NIM, and local offline Ollama endpoints.
- **Human-In-The-Loop (HITL) Security Tiering**: 4-tier risk classification with state freezing for high-risk tool calls.
- **Pluggable Virtual Sandbox Isolation Engine (`src/core/sandbox/`)**:
  - `SandboxManager`: Multi-driver lifecycle coordinator with hot-reload policy support and automatic host fallback.
  - `EnvSanitizer`: Dynamic environment variable cleansing to prevent host API keys and credential leakage into child execution contexts.
  - `HostJailDriver`: Zero-dependency, bounded CWD execution with timeout and cross-platform process tree termination.
  - `DockerSandboxDriver`: Containerized OS-level filesystem and network isolation (`--network none`, resource quotas).
  - Native integration with `editor.executeSnippetAsync` and `shell.executeCommandAsync`.
- **Agent Tools (`src/agent-tools/`)**: Built-in atomic tools (`editor`, `file`, `git`, `shell`, `system`, `web`) with co-located schemas (`skill.json`).
- **Modern Web Dashboard**: Glassmorphic SPA served at `http://localhost:3199` with SSE real-time streaming.
- **24/7 Autonomous Secretary**: Background worker with persistent priority queue (`data/tasks/`) and briefing generation.
- **GitHub Actions CI/CD**: Matrix testing across Windows and Ubuntu on Node.js 20.x & 22.x LTS, plus automated release publishing.

### Changed
- **Code-First Guardrail Architecture**: Offloaded programmatic rules (system paths, `.env`/`.git` access, command blocklists, symlink escape) from LLM system prompts into deterministic runtime code (`path-guard.ts`, `output-interceptor.ts`, `builder.ts`), providing structured intercept feedback on violation.
- **Removed Obsolete `safety.md` Prompt**: Fully eliminated redundant safety meta-prompts from system prompt assembly, cutting Micro turn tokens down to ~667 tokens (~30% total prompt reduction) while preserving 100% runtime security enforcement.
- **Eliminated Ineffective Keyword Filters**: Replaced brittle natural language keyword blacklists with deterministic tool-call execution checks and sandboxing, eliminating false positive blocks on benign user requests.
- **Standardized Guard Frontmatter & Clean Body Extraction**: Added standard YAML frontmatter to all guard definitions (`agent.md`, `coding.md`) while `GuardrailManager` automatically strips metadata headers before LLM injection, reducing Micro tokens further down to 635 tokens.
- Standardized runtime requirement to **Node.js >= 20.0.0** (Active LTS).
- Fully decoupled configuration into [`config/`](./config) and global types into [`types/`](./types).
- Centralized path resolution in `src/infra/paths.ts` and atomic file I/O in `src/infra/fs-utils.ts`.
- Consolidated all test suites into the dedicated `tests/` directory.

### License
- Licensed under **GPL-3.0-or-later** with Section 7 Attribution and Trademark protections by **Yoonjong Ryu (@yoonjonglyu)**.

