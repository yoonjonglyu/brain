# Brain System Architecture Documentation (v2.0.0 Major)

> **Language**: [ English | [한국어](./README.ko.md) ]

**Brain** is a modular autonomous agent harness and execution operating system designed to run non-deterministic Large Language Models (LLMs) deterministically and safely in enterprise environments.

---

## 🗺️ Documentation Index

The architecture and technical specifications across all subsystems are cataloged below:

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`system_architecture.md`](./system_architecture.md)** | **System Architecture** | Full 7-layer architecture, subsystem breakdown, end-to-end sequence flow, and directory map |
| **[`AGENT_BACKEND.md`](./AGENT_BACKEND.md)** | **Agent Backend** | Multi-tenant SaaS auth (`bk_live_...`), durable async job queue (`agent_jobs.db`), telemetry, native RFC 6455 WebSocket |
| **[`HARNESS.md`](./HARNESS.md)** | **Harness Core** | 1-turn execution control, 3-stage pipeline, token budget, error contracts (**Core Spec**) |
| **[`GUARDS.md`](./GUARDS.md)** | **Guardrails** | Security policy, Zero-Trust filtering, Path Traversal isolation, prompt injection defense |
| **[`APP.md`](./APP.md)** | **Application Framework** | Agent profiles (expert/character/tool), multi-interface serving (CLI/Web/API) |
| **[`COMPONENTS.md`](./COMPONENTS.md)** | **Component Architecture** | Standardization of personas, skills, templates, and knowledge bases |
| **[`PROMPTS.md`](./PROMPTS.md)** | **Prompt Engineering** | XML Protocol v2.3.0 assembly, templates, context layer injection |
| **[`ROLES.md`](./ROLES.md)** | **Persona System** | Role permissions, allowed tools, domain-specific instructions |
| **[`SKILLBOOK.md`](./SKILLBOOK.md)** | **Tool Execution** | 10 atomic tools library and virtual sandbox environments |
| **[`INTERFACES.md`](./INTERFACES.md)** | **User Interfaces** | CLI terminal (TTY/interactive), Web UI (dark glassmorphic SPA), REST/WS streaming UX |
| **[`MODELS.md`](./MODELS.md)** | **Model Gateway** | Multi-vendor LLM abstraction, intelligent routing, fallback mesh, token/cost tracking |
| **[`STATE.md`](./STATE.md)** | **State & Session** | 3-tier memory, atomic persistence, concurrency locks, session lifecycle |
| **[`CONFIG.md`](./CONFIG.md)** | **Configuration** | 5-stage hierarchical override ladder, Zod boot validation, secret masking, hot-reloading |
| **[`LOGGING.md`](./LOGGING.md)** | **Observability** | Distributed tracing, security audit logging, real-time performance metrics |
| **[`GATEWAY.md`](./GATEWAY.md)** | **Ingress Gateway** | Multi-channel ingress daemon, SSE/WebSocket normalization, Telegram bot integration |
| **[`SECRETARY.md`](./SECRETARY.md)** | **Autonomous Secretary** | 24/7 background worker, persistent task queue (`tasks.db`), autonomous briefing ledger |
| **[`HARNESS2_IMPLEMENTATION.md`](./HARNESS2_IMPLEMENTATION.md)** | **Harness² Architecture** | 8 mutable components (c1..c8), PPC (Propose–Probe–Compose), domain library spec |
| **[`google-harness2.md`](./google-harness2.md)** | **Research Reference** | Google Research Harness² analysis and deep comparison with Brain |
| **[`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md)** | **Elastic Context Engine** | Intent-based 3-tier context, dynamic skill routing, delta prompts, observation decay |
| **[`HERMES_INTEGRATION.md`](./HERMES_INTEGRATION.md)** | **Hermes Integration** | Fuzzy indentation code patching (`replaceLinesAsync`), pre/post syntax verification |

---

## 🏗️ Major Version Roadmap & Milestones

1. **Phase 1: Harness Core Pipeline (Completed ✅)**
   - 10-stage FSM design, 3-stage execution pipeline, and standardized DTO/error hierarchies.
2. **Phase 2: Engine Integration & ReAct Loop (Completed ✅)**
   - Unified `BrainEngine`, declarative profile orchestrator (`config/profiles/`), and HITL Tier 4 approval broker.
3. **Phase 3: Context Budget Manager & Progressive Compaction (Completed ✅)**
   - Token slot allocation and 4-stage progressive compaction engine (`src/core/context/budget.ts`).
4. **Phase 4: Multi-Channel Serving & Modern Web Dashboard (Completed ✅)**
   - Dark-glassmorphic SPA (`src/server/web/`) and multi-channel HTTP/SSE gateway (`port: 3199`).
5. **Phase 5: 24/7 Secretary Engine & Autonomous Project Orchestration (Completed ✅)**
   - Background task queue worker, scheduled cron jobs, and executive briefing ledger.
6. **Phase 6: Google Research Harness² 2-Stage Recursive Architecture (Completed ✅)**
   - 8 mutable components (c1..c8), Task-Level PPC recursion, and persistent Domain Library memory.
7. **Phase 7: Google Harness² & Nous Hermes 10-Tool Ecosystem (Completed ✅)**
   - Atomic tool suite (`file`, `shell`, `editor`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`).
8. **Phase 8: Nous Hermes Code Engine & Self-Correction Feedback (Completed ✅)**
   - Inline code patcher, line-level replacement, automatic syntax validation, and rich error injection.
9. **Phase 9: Elastic Context Engine & SLM Optimization (Completed ✅)**
   - Intent-based 3-tier context, dynamic skill routing, and observation decay under 3,500 token soft budget.
10. **Phase 10: Standard Skill Ecosystem & JIT Prompt Assembly (Completed ✅)**
    - Standard `SKILL.md` parser, zero-turn JIT skill detection, and inactive catalog indexing.
11. **Phase 11: 100% Pure TypeScript Migration (Completed ✅)**
    - Strict `tsc --noEmit` clean compilation (0 errors) across all modules.
12. **Phase 12: Production AI Agent Backend Subsystem (Completed ✅)**
    - Multi-tenant auth (`bk_live_...`), async job queue, worker pool, native RFC 6455 WebSocket gateway, and distributed telemetry.
13. **Phase 13: SSOT Hardcoding Cleanup & Multi-Language Support (Completed ✅)**
    - Declarative `config/models.json` presets, dynamic safety fallback mesh, SSOT versions, and complete i18n localization engine.
14. **Phase 14: Multi-Gateway, Setup Wizard & Demand Expansion Modules (Completed ✅)**
    - Telegram, Slack (Socket Mode), and Discord (Gateway WS v10) with per-channel/thread session isolation, Hermes-style `brain gateway setup` wizard, CostLedger (`budget.db`) + `/budget`, native Anthropic `/v1/messages`, Ollama auto-detection, Checkpoint Diff (`/rewind diff`), Sender RBAC + `audit.db`, zero-dependency MCP Client (`/mcp`), and HMAC Inbound Webhooks + `/recipe` (44 hermetic test suites).
