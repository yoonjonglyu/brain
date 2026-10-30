# Changelog

All notable changes to **Brain** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

