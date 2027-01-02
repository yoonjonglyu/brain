<div align="center">
  <img src="../assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="96" />
</div>

# Brain System Architecture Documentation (v2.2.2)

> [Getting Started](../../../docs/GETTING_STARTED.md) | [Workspace Docs Hub](../../../docs/README.md) | [Official Website](https://archive.ryuislabs.com/brain/) | [Gateway operations](./GATEWAY_OPERATIONS.md) | All paths in architecture documentation are relative to the harness package. The source repository stores it at `harness/brain`.

> **Language**: [ English | [한국어](./README.ko.md) ]

**Brain** is a **local-first, biomimetic Personal AGI (J.A.R.V.I.S.) harness** combining persistent memory, work & persona profiles, optional single-harness **Dolls (`Aria · Azure Dragon`)**, 24/7 background routines, safe closed-loop RSI, and XML-native tool execution across CLI, Web Cockpit, and Messengers.

> *"Precision and certainty over speed. Boundaries define integrity."* — [`CORE_RULES.md`](./CORE_RULES.md)

<div align="center">
  <a href="./CORE_ARCHITECTURE_ATLAS.md">
    <img src="./assets/biomimetic-body-map.svg" alt="Brain Harness Biomimetic Human Body Map" width="100%" />
  </a>
  <p><sub>Click the diagram to open the <a href="./CORE_ARCHITECTURE_ATLAS.md">Biomimetic Visual Architecture Atlas</a> (17-region brain map, turn signal flow, Two-Zone map, and Kernel IoC DAG).</sub></p>
</div>

### Recommended Reading Paths

- **First-Time Users & Operators**: [Getting Started](../../../docs/GETTING_STARTED.md) → [Gateway Operations](./GATEWAY_OPERATIONS.md) → [MCP Guide](./MCP.md) → [Configuration](./CONFIG.md)
- **Architects & Contributors**: [Core Rules](./CORE_RULES.md) → [Core Architecture](./CORE_ARCHITECTURE.md) → [Visual Atlas](./CORE_ARCHITECTURE_ATLAS.md) → [Harness Core](./HARNESS.md) → [Guards](./GUARDS.md)
- **Embodied Autonomy & World Model**: [Dolls Architecture](./DOLLS_ARCHITECTURE.md) → [Doll Embodiment](./DOLL_EMBODIMENT.md) → [Yongyeon v2 Domain Architecture](../../../docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md) → [Yongyeon Architecture](../../../docs/YONGYEON_ARCHITECTURE.md)

---

## 🗺️ Documentation Index

The architecture and technical specifications across all subsystems are organized into 5 categories below. For the monorepo-wide index (including companion apps, mods, and plugins), see [`docs/README.md`](../../../docs/README.md).

### 1. Core Philosophy, Rules & Cognitive Architecture

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`CORE_RULES.md`](./CORE_RULES.md)** | **Core engineering rules** | Author's 6 core engineering rules & philosophy (Precision over speed, Two-Zone boundaries, Membrane-first integrity, Verified causality, Planned slots, Local sovereignty) |
| **[`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md)** | **Core design specification** | Biomimetic mapping, typed internal contracts, boundary membranes, Zone A/B complexity policy; planned slots are not implemented features |
| **[`COGNITIVE_METHODOLOGY.md`](./COGNITIVE_METHODOLOGY.md)** | **Cognitive methodology (v1 + Roadmap)** | Implemented v1 kernel (L0–L5 ladder, dynamic KV archetypes, `CompletionGate`, bio-reflexes) + Phase 4+ Roadmap (working-memory branching & judgment model) |
| **[`MEMORY_AND_METHODOLOGY_TAXONOMY.md`](./MEMORY_AND_METHODOLOGY_TAXONOMY.md)** | **Memory & methodology taxonomy** | Code-verified 6-plane breakdown across all 13 core SQLite DBs / 31 tables (`api` [incl. lazy SaaS], `cockpit`, `live-control` extracted to `apps/`) with 4 Mermaid graphs & diet decision matrix |
| **[`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)** | **Visual architecture atlas** | Full-body & neuroanatomical 1:1 SVGs, post-refactor role-alignment audit table, turn signal flow, Two-Zone map, and Kernel IoC Zero-SCC DAG |
| **[`ADAPTIVE_CONTEXT_POLICY.md`](./ADAPTIVE_CONTEXT_POLICY.md)** | **Design proposal** | Separate execution limits, semantic protection, economic budgets, calibration and staged workspace extraction |

### 2. Engine, Context, State & Models

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`HARNESS.md`](./HARNESS.md)** | **Harness Core** | 1-turn execution control, 3-stage pipeline, token budget, error contracts (**Core Spec**) |
| **[`ELASTIC_CONTEXT.md`](./ELASTIC_CONTEXT.md)** | **Elastic Context Engine** | Pull-First catalogs, model-aware dynamic budgets, observation decay & user-input-preserving L1–L4 compaction |
| **[`STATE.md`](./STATE.md)** | **State & Session** | 3-tier memory, atomic persistence, concurrency locks, session lifecycle |
| **[`MODELS.md`](./MODELS.md)** | **Model Gateway** | Multi-vendor LLM abstraction, intelligent routing, fallback mesh, token/cost tracking |
| **[`CONFIG.md`](./CONFIG.md)** | **Configuration** | 5-stage hierarchical override ladder, Zod boot validation, secret masking, hot-reloading |
| **[`LOGGING.md`](./LOGGING.md)** | **Observability** | Distributed tracing, security audit logging, real-time performance metrics |
| **[`RSI_ARCHITECTURE.md`](./RSI_ARCHITECTURE.md)** | **RSI Self-Improvement** | Tier 0–3 mutability boundary, 5 RSI-native tools (`self.inspect`/`proposePatch`/`promote`), Watchdog rollback & roadmap |
| [RSI Self-awareness Follow-up](./methodology/09-self-awareness-and-rsi.md) | **Draft** | Runtime capability projection, effect receipts, failure/false-success diagnosis, bounded improvement loop |

### 3. Tools, Protocols, Personas & Security

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`SKILLBOOK.md`](./SKILLBOOK.md)** | **Tool Execution** | 13 atomic tools library (including `self` and `voice`) and virtual sandbox environments |
| **[`HERMES_INTEGRATION.md`](./HERMES_INTEGRATION.md)** | **Precision Code Engine** | Fuzzy indentation code patching (`replaceLinesAsync`), pre/post syntax verification |
| **[`MCP.md`](./MCP.md)** | **MCP** | Catalog, transport, tools, resources/prompts, configuration and diagnostics |
| **[`PROMPTS.md`](./PROMPTS.md)** | **Prompt Engineering** | XML Protocol v2.3.0 assembly, templates, context layer injection |
| **[`COMPONENTS.md`](./COMPONENTS.md)** | **Component Architecture** | Standardization of personas, skills, templates, and knowledge bases |
| **[`ROLES.md`](./ROLES.md)** | **Persona System** | Role permissions, allowed tools, domain-specific instructions |
| **[`GUARDS.md`](./GUARDS.md)** | **Guardrails** | Security policy, Zero-Trust filtering, Path Traversal isolation, prompt injection defense |
| **[`LIVE_SCENARIO_HARNESS.md`](./LIVE_SCENARIO_HARNESS.md)** | **Live verification spec** | Real-world disposable staging sandbox architecture, hard budget/HITL caps, 6 live scenarios (S1–S6), and report schema (planned) |

### 4. Interfaces, Gateway, API & Secretary

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`APP.md`](./APP.md)** | **Application Framework** | Agent profiles (expert/character/tool), multi-interface serving (CLI/Web/API) |
| **[`INTERFACES.md`](./INTERFACES.md)** | **User Interfaces** | CLI terminal (TTY/interactive), Mission Control Web Cockpit (Bento Overview, RSI Console, Live Inspector, SSE telemetry), REST/WS UX |
| **[`I18N.md`](./I18N.md)** · **[Modular Spec](../../../docs/I18N_ARCHITECTURE.md)** | **i18n** | UI locale resolution, per-session language, explicit response preference, React-ready pure-JSON catalog plan & `audit:i18n` |
| **[`AGENT_BACKEND.md`](./AGENT_BACKEND.md)** | **Agent Backend (Unified in `apps/api`)** | Reference spec for multi-tenant SaaS subsystem unified inside [`apps/api`](../../../apps/api/README.md) (`bk_live_...`, `agent_jobs.db`, tracing, RFC 6455 WS) |
| **[`GATEWAY.md`](./GATEWAY.md)** | **Ingress Gateway** | Multi-channel ingress daemon, SSE/WebSocket normalization, Telegram bot integration |
| **[Action Deck architecture](./ACTION_DECK_ARCHITECTURE.md)** | **Implemented, unreleased (Phases 1–6)** | Deterministic zero-LLM direct actions, multi-step sequences, profiles & live SSE, Cron/Task trigger bridge, and Messenger/Cockpit/Yongyeon Work integration |
| **[Command registry](./COMMAND_REGISTRY.md)** | **Active · source of truth** | Dynamic help, command registration, provider menus and typed Action Deck dispatch |
| **[`SECRETARY.md`](./SECRETARY.md)** | **Autonomous Secretary** | 24/7 background worker, persistent task queue (`tasks.db`), autonomous briefing ledger |
| **[`LIVE_VOICE_CONTROL_ARCHITECTURE.md`](./LIVE_VOICE_CONTROL_ARCHITECTURE.md)** | **Voice & Live Control** | Phase 1 local voice/kill-switch tool & skill and Phase 2 Gemini Live real-time desktop control prototype |

### 5. Autonomy, Dolls & Yongyeon World Model

| Document | Layer / Domain | Core Focus |
| :--- | :--- | :--- |
| **[`DOLLS_ARCHITECTURE.md`](./DOLLS_ARCHITECTURE.md)** | **Dolls Autonomous Identity** | Single-harness mounted identity (`dolls.db`), deterministic `IdentityCompiler`, pluggable drives, persistent intentions, event-aware heartbeat, bounded evolution & switchable channels |
| **[Doll & Bot Architecture (R1–R7)](./doll-bot/README.md)** | **Implemented (R3–R6 opt-in, default OFF)** | Single mounted self + epoch fencing, bounded multi-role `BotRole`/`ChannelBinding`, authenticated inbound & callbacks, `connectionId` registry & failure isolation, dual global/role budgets, bounded proactive outbox & audit, verified experience & methodology gates |
| **[`DOLL_EMBODIMENT.md`](./DOLL_EMBODIMENT.md)** | **Doll Web Embodiment** | Opt-in state-driven motion and local-only foreground speech |
| **[`YONGYEON_V2_DOMAIN_ARCHITECTURE.md`](../../../docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md)** | **Yongyeon v2 Domain Blueprint (SSOT)** | Play vs Work domain separation, `.yymod` boundary integration, one-way `Work → Play` projector, unified `WorkItem`, and 4-Shell UI |
| **[`YONGYEON_ARCHITECTURE.md`](../../../docs/YONGYEON_ARCHITECTURE.md)** | **Yongyeon Sanctuary & World Model** | Headless 6-zone world model (`apps/yongyeon`), 1st-person 3D ink-wash sanctuary, `dolls.db` mirror, `brain yongyeon` CLI & `yongyeon-bridge` plugin |
| **[`YONGYEON_VIRTUAL_OFFICE.md`](../../../docs/YONGYEON_VIRTUAL_OFFICE.md)** | **Yongyeon Virtual Office / Company** | Phase 1–5 agent company ops, 14-tool MCP gateway, collab rooms/DAG, and `/mobile` PWA |
| **[`YONGYEON_MOD_PLATFORM_RFC.md`](../../../docs/YONGYEON_MOD_PLATFORM_RFC.md)** | **Yongyeon Mod Platform RFC** | Declarative `.yymod` schema v1, capability sandboxing, content-addressed storage, and creator catalog |
| **[`WORLD_MODEL_DECISION_PLAN.md`](../../../docs/WORLD_MODEL_DECISION_PLAN.md)** | **World Model × Decision Model** | System 1 decision calibration loop paired with Yongyeon What-if rollout |

---

## 📦 Archived Planning Documents

Historical implementation roadmaps kept for design traceability:
- [`archive/ASSISTANT_ARCHITECTURE.md`](./archive/ASSISTANT_ARCHITECTURE.md) — Early 24/7 Autonomous Secretary & Cron Architecture blueprint
- [`archive/CLI_MODERNIZATION_PLAN.md`](./archive/CLI_MODERNIZATION_PLAN.md) — Phase 1–4 CLI & `/setup` modernization plan
- [Archive index and historical architecture documents](./archive/README.md)

---

## 🏗️ Major Version Roadmap & Milestones

1. **Phase 1: Harness Core Pipeline (Completed ✅)**
   - 10-stage FSM design, 3-stage execution pipeline, and standardized DTO/error hierarchies.
2. **Phase 2: Engine Integration & ReAct Loop (Completed ✅)**
   - Unified `BrainEngine`, declarative profile orchestrator (`config/profiles/`), and HITL Tier 4 approval broker.
3. **Phase 3: Context Budget Manager & Progressive Compaction (Completed ✅)**
   - Token slot allocation and 4-stage progressive compaction engine (`src/core/context/budget.ts`).
4. **Phase 4: Multi-Channel Serving & Modern Web Dashboard (Completed ✅)**
   - Dark-glassmorphic SPA (`apps/cockpit/public/`) and unified composable HTTP/SSE API (`apps/api`, `port: 3199`).
5. **Phase 5: 24/7 Secretary Engine & Autonomous Project Orchestration (Completed ✅)**
   - Background task queue worker, scheduled cron jobs, and executive briefing ledger.
6. **Phase 6: Google Research Harness² 2-Stage Recursive Architecture (Completed ✅)**
   - 8 mutable components (c1..c8), Task-Level PPC recursion, and persistent Domain Library memory.
7. **Phase 7: Unified 11-Tool Atomic Ecosystem (Completed ✅)**
   - Atomic tool suite (`file`, `shell`, `editor`, `git`, `web`, `system`, `memory`, `task`, `cron`, `skill`, `clarify`).
8. **Phase 8: Precision Code Engine & Self-Correction Feedback (Completed ✅)**
   - Inline code patcher, line-level replacement, automatic syntax validation, and rich error injection.
9. **Phase 9: Elastic Context Engine & Model-Aware Optimization (Completed ✅)**
   - Intent-based 3-tier context, Pull-First skill/knowledge catalogs, and model-aware dynamic soft budgets.
10. **Phase 10: Standard Skill Ecosystem & JIT Prompt Assembly (Completed ✅)**
    - Standard `SKILL.md` parser, zero-turn JIT skill detection, and inactive catalog indexing.
11. **Phase 11: 100% Pure TypeScript Migration (Completed ✅)**
    - Strict `tsc --noEmit` clean compilation (0 errors) across all modules.
12. **Phase 12: Production AI Agent Backend Subsystem (Completed ✅)**
    - Multi-tenant auth (`bk_live_...`), async job queue, worker pool, native RFC 6455 WebSocket gateway, and distributed telemetry.
13. **Phase 13: SSOT Hardcoding Cleanup & Multi-Language Support (Completed ✅)**
    - Declarative `config/models.json` presets, dynamic safety fallback mesh, SSOT versions, and initial i18n infrastructure.
14. **Phase 14: Multi-Gateway, Setup Wizard & Demand Expansion Modules (Completed ✅)**
    - Telegram, Slack (Socket Mode), and Discord (Gateway WS v10) with per-channel/thread session isolation, interactive `brain gateway setup` wizard, CostLedger (`budget.db`) + `/budget`, native Anthropic `/v1/messages`, Ollama auto-detection, Checkpoint Diff (`/rewind diff`), Sender RBAC + `audit.db`, zero-dependency MCP Client (`/mcp`), and HMAC Inbound Webhooks + `/recipe`.
15. **Phase 15: Smart HITL, Uncompressed Guardrails, Model-Aware Compaction & Architectural Invariants (v2.0.2–2.0.3, Completed ✅)**
    - Pull-First skill/knowledge catalogs, uncompressed immutable `<system>` guardrails, user-input-preserving L4 compaction, model-aware dynamic budgets, Smart HITL (`manual`/`auto`/`turbo` + `/yolo` + 4-choice scopes + unbypassable Hardline Blocklist SSOT), Web chat client queue, and 5 real-config architectural invariant tests (**48 hermetic test suites**).
16. **Phase 16: Personal AGI (J.A.R.V.I.S.) Rebranding, Character & Profile Studio & Live Gateway Progress (v2.0.4, Completed ✅)**
    - Unified Personal AGI (J.A.R.V.I.S.) branding across CLI/Web/docs, user profile CRUD (`~/.brain/profiles`), **Character & Profile Studio** (AI 1-line Character Forge `/profile forge` + SillyTavern/RisuAI Character Card v2 import/export + Web Cockpit persona editor & instant greeting launch), and Telegram live progress `result.message_id` update fix.
17. **Phase 17: Remote Desktop Hardening, Windowless Interactive Gateway, Global Workspace & Quality Baseline (v2.0.5, Completed ✅)**
    - `DesktopSessionProbe` Session 0 detection, `AppCatalog` verified Windows app discovery/launch (`findAppsAsync`/`openAppAsync`), `/desktop snap` + Telegram `sendPhoto` delivery, 3-button HITL scopes (`Once`/`Session`/`Reject`) + RBAC parity across Telegram/Slack/Discord, windowless `wscript.exe` Interactive Logon Task (`brain gateway startup`, `Priority=4`), `SSRF Guard` (`src/guards/ssrf-guard.ts`), centralized `src/infra/defaults.ts`, Hermes-aligned `~/.brain/workspace` global daemon default workspace with per-session `/cd` isolation, 24-scenario Golden Eval (`pnpm run eval`), production `dist/` CLI smoke verification (`pnpm run test:smoke`), Web Dashboard parity checks, and **55 hermetic test suites**.
18. **Phase 18: Safe Closed-Loop RSI (RSI-1~4) & Sleep-Resilient Cron Hardening (v2.0.6, Completed ✅)**
    - Default cron `catchUpPolicy: 'run_once'` + wake-from-sleep clock-jump recovery, TCB 4-Tier Mutability Boundary (`config/rsi-boundary.json` + `SelfBoundaryGuard`), 12th built-in tool `self` (`inspectSelfAsync`, `checkBoundaryAsync`, `proposePatchAsync`, `promoteProposalAsync`, `migrateStateAsync`), `WorktreeManager` isolated patch operating room + `/rsi`, HITL `GatewayWatchdog` automatic rollback, `RsiStateMigrator`, Tier 2 `~/.brain/` overlay isolation (`RsiOverlayManager`), `RsiUpdateReconciler` upstream rebase/graduation (`superseded`/`needs_readapt`), and **59 hermetic test suites**.
19. **Phase 19: Stateless Datetime Crons & Mission Control Web Cockpit Upgrade (v2.0.6, Completed ✅)**
    - Injected local `now`/`tz`/`default_deliver` attributes into `<runtime_environment>` and defaulted recurring cron executions to stateless mode (`metadata.retainHistory: true` opt-in); upgraded Web Cockpit with zero-build central `BrainStore`, live `/v1/events/stream` SSE telemetry, Mission Control Bento overview, `RSI Console` (`GET/POST /v1/rsi/*`), collapsible right-side `Live Agent Inspector` (`Ctrl+I`), Multi-Session Switcher, and `Ctrl+K` Command Palette.
20. **Phase 20: Single-Harness Dolls (`Aria`), Live E2E Hardening & Focus-Preserving Compaction (v2.0.7, Completed ✅)**
    - Added optional single-harness autonomous identity `Dolls` (`docs/DOLLS_ARCHITECTURE.md`, `dolls.db`, `/doll`, Web Cockpit `#/dolls`, approved Azure Dragon emblem `assets/dolls/aria-logo.png`), fail-closed `dollAllowedTools` Heartbeat sandbox + lightweight `chat` execution (`~86%` token reduction), Telegram polling watchdog + Safe HTML + menu sync, permanent-error model quarantine & dynamic fallback, slash-command `ctx.flags` forwarding + nested XML `<args>` security fix, parallel-read context retention, focus/anchor-preserving `/compact`, and **64 hermetic test suites**.
21. **Phase 21: Aria SD Visual Companion, AI Service API, Vendor Catalog Sync & RSI Diagnostics (v2.0.8, Completed ✅)**
    - Added 7-state `512×512` transparent Aria SD sticker pack (`assets/dolls/stickers/`, `apps/cockpit/public/stickers/`), zero-token expression mapping & anti-spam density policy (`expressive`/`milestone`/`quiet`, casual 0-tool suppression, `90s` cross-turn cooldown, `/doll density`, Telegram `sendSticker`, SSE `agent_activity`), OpenAI-compatible multimodal AI Service API (`POST /v1/chat/completions`, `POST /v1/images/generations`) + `TtlLruCache`, capability-driven dynamic routing & `/model sync` vendor catalog discovery, skill/plugin/MCP hardening, `GatewayProgressStreamer` duplicate-edit suppression, `CircuitBreaker` 503 exponential backoff, and `self.inspectSelfAsync()` runtime log + architecture diagnostics.
22. **Phase 22: Backup/Migration, Self-Awareness, Selectable Storage Paths, Runtime Hygiene & Provider-Agnostic Onboarding (v2.0.9, Completed ✅)**
    - Added single `.tar.gz` backup/verify/migration/reset/uninstall (`src/infra/backup/`), `SelfConfigRegistry` + `settings.json` persistent overlay + `self` access across all operational profiles + `brain-self-guide`, decoupled `BRAIN_DATA_DIR` + selectable installer/setup paths (`install.ps1`/`install.sh`/`brain init`/`/setup 9`), `buildStamp` stale-gateway detection + `/update plan` + `doctor --fix` scratch TTL reaper + IPv4-first Telegram backoff, table-driven `schemaVersion` migrations (`anthropic` endpoint + `providerDefaults` + `"auto"` resolution), `/skills list-modified`, and **78 hermetic test suites**.
    - **Next Roadmap (v2.1.0+)**: Voice-driven control (Skydive-style live STT/TTS operation), Computer Use deepening, and DOLL system enhancements.

### v2.1.0 — Biomimetic Architecture, Invariant #6 & Sensory Reflexes

- **Core Engineering Rules & Visual Atlas**: Codified the 6 RyuisLabs engineering rules ([`CORE_RULES.md`](./CORE_RULES.md)) and published the 1:1 full-body & 17-region neuroanatomy SVG atlas ([`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)).
- **Typed Internal Protocol Boundary (Invariant #6)**: Eliminated legacy XML string builders inside `src/core/`; internal subsystems exchange pure TypeScript DTOs while XML serialization occurs strictly at the LLM wire boundary, locked in CI (`tests/core/invariants.test.ts`). Split 6 Zone B helper modules cleanly from core-adjacent/interface files.
- **Nociception & Proprioception Circuits**: Implemented multi-turn session fatigue sensing (`src/core/engine/fatigue-monitor.ts`) and live host CPU/RAM/WAL/latency telemetry (`src/infra/telemetry/index.ts`), wired into bounded parallel tool concurrency, host-pressure compact-context reflex, failed-LLM latency recording, and live `/status` reporting.

### v2.0.11 release highlights

- Official product website & bilingual docs hub (`apps/website`) built with `asharyu-design-react@1.0.0` + `asharyu-design-token@2.1.2` and deployed to GitHub Pages.
- Upgraded bilingual onboarding wizard (`brain init` / `brain setup`), Windows/POSIX installer UX, and Getting Started guides.
- Classic Web Cockpit script build fix (`tsconfig.build.json` + `post_build.js` + `web-ui-parity.test.ts` regression guard).
- Voice STT reliability: Gemini audio 404 fallback chain (`gemini-3.5-flash-lite` -> `gemini-3.8-flash`) and Windows UTF-8 env for local `BRAIN_STT_CMD`.
- Dynamic plugin/MCP auto-routing (`extractDynamicToolTokens()`), 60s stdio / 30s HTTP MCP `initialize` timeout (`initTimeoutMs` override), and profile `traits.language` removal in favor of explicit `/locale` / `/locale response`.
- Prompt/runtime caching alignment & token optimization: stable-first `<user_request>` ordering (volatile `<runtime_environment now="...">` placed right before `<user_input>`, dynamic `<current_scene>` separated from `<system>`), unified `<pull_catalog>` (`<tools>`/`<skills>`/`<memory>` with alphabetical tool sorting), unidirectional `<tool_feedback>` / `<system_feedback>` wrappers, slimmed guardrails (`agent.md`/`coding.md`) and non-character profiles (voice/personality delegated to `<doll_identity>`), Tier 0 / mid-loop token optimizations (`params` density downgrade, distance-based history decay, empty `<context_layer>` omission), unified `tokens.cached` telemetry, and 1.5s throttled `skillLoader.ensureFresh()`.

### v2.0.10 reliability maintenance

See [Elastic Context](ELASTIC_CONTEXT.md), [Guards](GUARDS.md) and [State](STATE.md) for schema hydration/authorization separation, TTL, and durable HITL execution claims. RSI numeric shorthand is supported; see the CLI README and changelog for the latest behavior.

### Current release v2.2.2 / 현재 릴리스

See [v2.2.2 changelog](../CHANGELOG.md#222---2027-01-03) for Action Deck (Phase 1–6), Dolls R1–R7 & Companion Mode, Voice auto-install/UX, data-preserving Clean Update, and automated multi-provider model routing + AI Routing Advisor + Thinking Effort.

### Previous release v2.2.1

See [v2.2.1 changelog](../CHANGELOG.md#221---2026-12-31) for execution, recovery, model and packaging hardening.

### v2.2.0 verified baseline / 검증 기준선

- **Cognitive Methodology Kernel v1, Standalone Apps, Modular i18n & Yongyeon v0.2.0**: Dynamic Key-Value Cognitive Methodology Kernel (`CompletionGate` + bio-reflexes), Tier 2 Memory Diet (retired `CacheManager`), extracted standalone apps (`apps/api`, `apps/gateway`, `apps/cockpit`, `apps/live-control`, `apps/yongyeon` **v0.2.0** with `Play`/`Work` domain separation and 4-Shell UI), modular pure-JSON i18n across all 5 surfaces with CI `audit:i18n` ratchet, **110** core + **27** app + **124** Yongyeon tests, and **30/30** Golden Eval.

- **P0/P1 Security, Receipts, Scoped Identity & RedMonk 2027 Readiness**: Dynamic identifier hardening (`safe-identifiers.ts`), context-aware shell policy (`command-prefixes.ts` + `command-classifier.ts`, `ws=` grants, opt-in `BRAIN_SANDBOX_SHELL=true`), outbound egress guard (`egress-guard.ts`), SHA-256 integrity lockfile (`/doctor --lock-integrity|--verify-integrity`), unified `tool_executions.db` Execution Receipts (`/receipt`, `GET /v1/dashboard/receipts`) + Live Token Meter, short-lived scoped Agent Identity (`/identity`), 12 judgment-first portable skills + `AGENTS.md` wire-boundary bridge, retired legacy `/gate`/`/recipe`/`/harness2` wrappers (`DomainLibrary` relocated to `/memory domains|guidance|reflect` & `/v1/memory/domains*`), **120** hermetic test suites, and **30**-scenario `--baseline` Golden Eval.
- **14 Built-in Providers & Host Resource Monitor**: Model Taxonomy v2, vendor catalog sync/enrichment, unified cross-channel voice (`voice.tts.*`/`voice.channels.*`), and modular host telemetry (`GET /v1/dashboard/resources`, `GET /v1/desktop/resources`, `/desktop resources`).
- [Adaptive BASIC model routing / 기본 적응 실행](MODELS.md), [runtime setting](CONFIG.md), [desktop observation and gateway](GATEWAY.md).
- [Voice Phase 1 and Phase 2 prototype / 음성 구현 범위](LIVE_VOICE_CONTROL_ARCHITECTURE.md), [work and character profiles](ROLES.md), [ten official bundled plugins](../../../plugins/README.md).
- [MCP setup and operations](MCP.md), [interface and reply language preferences](I18N.md), and [gateway cancellation boundaries](GATEWAY.md).
- [Changelog](../CHANGELOG.md) and [Live Scenario Harness](LIVE_SCENARIO_HARNESS.md) (planned, not implemented). The adaptive context policy is a design proposal, not the implemented BASIC routing.
