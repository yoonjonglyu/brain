<div align="center">
  <img src="harness/brain/assets/dolls/aria-logo.png" alt="Brain × Aria — Azure Dragon Emblem" width="136" />
  <h1>Brain</h1>
  <p><strong>A local-first, biomimetic Personal AGI harness built for precision, sovereignty, and long-horizon reliability.</strong></p>
  <p><em>"Precision and certainty over speed. Boundaries define integrity."</em></p>

  <p>
    <a href="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml"><img src="https://github.com/yoonjonglyu/brain/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  </p>

  <p>
    <strong>English</strong> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="https://www.npmjs.com/package/ryuis-brain">npm</a> ·
    <a href="https://github.com/yoonjonglyu/brain/releases/tag/v2.2.2">v2.2.2 release</a> ·
    <a href="docs/GETTING_STARTED.md">Getting Started</a> ·
    <a href="harness/brain/docs/CORE_RULES.md">Core Rules</a> ·
    <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">Architecture Atlas</a> ·
    <a href="https://archive.ryuislabs.com/brain/">Official Website</a> ·
    <a href="LICENSE">GPL-3.0-or-later</a>
  </p>
</div>

---

**Brain** is a **local-first Personal AGI harness** that connects language models to deterministic tools, persistent memory, a terminal REPL, an optional Web Cockpit, 24/7 messaging gateways (Telegram, Slack, Discord), local open-source voice STT, and the optional **Yongyeon (龍淵)** 3D ink-wash sanctuary — all running inside your own machine.

Brain structures agent control with explicit state machines and hard boundaries: membrane codecs, CI-locked architectural invariants, multi-turn fatigue sensing, and host-aware proprioception.

## What Makes Brain Different

| Pillar | How Brain Does It |
| :--- | :--- |
| **Biomimetic Architecture** | Maps deterministic control subsystems 1:1 to human physiology — **Thalamus** (adaptive 3-stage context routing), **Hippocampus** (verified `FactLedger` & vector memory), **Amygdala** (zero-trust hardline guards, context-aware shell policy, outbound egress guard, integrity lockfile, and `manual` / `auto` / `turbo` HITL modes), **Nociception** (multi-turn session fatigue monitor), and **Proprioception** (live CPU%/RAM/Disk/GPU/WAL/latency host telemetry wired into pressure reflexes). |
| **Two-Zone Complexity & Pure DAG** | Separates **Zone A** (complex orchestration governed by explicit state machines and typed DTOs) from **Zone B** (context-blind, deterministic atomic tools). Across **383** pure TypeScript source files (`0` JS shims): **0** files `>= 1,000` lines, **14** `>= 700` lines, **0** file cycles, and **0** Zone B violations — locked in CI (`tests/core/invariants.test.ts`, **110** core + **9** API + **7** gateway + **2** cockpit + **9** live-control hermetic suites, **30**-scenario baseline-diff Golden Eval). |
| **Local-First & Provider-Independent** | All state lives inside `BRAIN_HOME` (`~/.brain`, SQLite WAL). Supports **14 built-in providers** — zero-key local **Ollama** plus Gemini/Gemma 4, OpenRouter, OpenAI, NVIDIA NIM, Anthropic, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras, and Perplexity — with vendor catalog sync, enrichment, and rate-limit learning. Includes **Execution Receipts & Live Token Meter** (`/receipt`, `GET /v1/dashboard/receipts`), **Scoped Agent Identity** (`/identity`), **Judgment-First Skills + `AGENTS.md` bridge**, unified cross-channel voice (`sherpa-onnx` + `SenseVoiceSmall int8` + `Silero VAD` STT, shared `voice.tts.*` / `voice.channels.*`), modular Web Cockpit Host Resource Monitor (`GET /v1/dashboard/resources`, `GET /v1/desktop/resources`), MCP, and 10 bundled official plugins (including `yongyeon-bridge`). |
| **Embodied Sanctuary & Collab Hub (Optional)** | Alongside the CLI and Web Cockpit (`brain serve 3199`), Brain supports an optional single-harness autonomous identity (**Aria · Azure Dragon**) and **Yongyeon (龍淵)** / **[Aria Live Studio](apps/yongyeon/README.md#aria-live-studio)** (`brain yongyeon`, **151 JS modules · 0 cycles · Play/Work domain separation · 124/124 tests**) featuring real-time Multi-Agent Collab Hub (Rooms, Task DAG, SHA-256 Artifact BlackBoard), 14-tool MCP, and declarative multi-zone mods (`moon-garden` v0.2.0, `jade-academy` v1.1.0, `ai-companions`). |

## Architecture at a Glance

<div align="center">
  <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">
    <img src="harness/brain/docs/assets/biomimetic-body-map.svg" alt="Brain Harness Biomimetic Human Body Map" width="100%" />
  </a>
  <p><sub>Click the diagram to open the full <a href="harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md">Biomimetic Visual Atlas</a> (turn signal flow, Two-Zone module map, and Kernel IoC Zero-SCC DAG).</sub></p>
</div>

<details>
<summary><strong>Explore Neuroanatomy Region Map (17 Brain Regions) &amp; Yongyeon 3D Sanctuary</strong></summary>
<br />
<div align="center">
  <img src="harness/brain/docs/assets/biomimetic-brain-map.svg" alt="Brain Harness Neuroanatomical Region Map" width="100%" />
  <br /><br />
  <img src="apps/website/public/yongyeon-sanctuary-3d.png" alt="Yongyeon 3D Ink-Wash Sanctuary" width="100%" />
  <p><sub><strong>Yongyeon (龍淵)</strong> — 1st-person 3D East Asian ink-wash sanctuary &amp; deterministic world model for Aria (<code>brain yongyeon</code>).</sub></p>
</div>
</details>

## Quick Start

Requires **Node.js 22.12+** and npm (optional features like Yongyeon VRM/TTS and Python sandbox use **Python 3.9+**, `pillow`, `edge-tts`, and `uv` — all version rules live in [`harness/brain/config/runtime-deps.json`](harness/brain/config/runtime-deps.json)).

```sh
npm install -g ryuis-brain@2.2.2
brain init        # Bilingual interactive wizard (providers, approval mode, gateway, STT, paths)
brain doctor      # Verify core/optional runtimes, API keys, and gateway health
brain             # Launch interactive terminal REPL
```

On Windows PowerShell environments with `AllSigned`/`Restricted` execution policy, invoke **`brain.cmd`** instead of `brain`.

> **v2.2.2:** Adds **Action Deck** (Phase 1–6 zero-LLM direct actions, sequences & setup wizard), **Dolls R1–R7 & Companion Mode** (roles, bindings, dual budgets, bounded proactivity, verified experience, autonomy controls), **Voice** (`edge-tts` auto-install, `/voice` UX & honest failures), **data-preserving Clean Update**, and **automated multi-provider model routing** (AI Routing Advisor, cross-provider Thinking Effort, Cockpit Routing UI & Korean `/model list` fix). See [changelog](harness/brain/CHANGELOG.md#222---2027-01-03).
>
> **v2.2.1:** Approval/execution isolation, durable recovery, model reliability and bundled installation hardening. See [changelog](harness/brain/CHANGELOG.md#221---2026-12-31).
>
> **v2.2.0 baseline:** Brain v2.2.0 introduces the dynamic Key-Value **Core Cognitive Methodology Kernel v1** (`CompletionGate` + bio-reflexes), Tier 2 Memory Diet (retired `CacheManager`), standalone composable workspace apps (`apps/api`, `apps/gateway`, `apps/cockpit`, `apps/live-control`), workspace-wide modular React-ready i18n (Phase 0–4 with CI `audit:i18n` ratchet), and **Yongyeon v0.2.0** (`Play`/`Work` domain separation + 4-Shell UI + 5 CC BY companions), building on the v2.1.x foundation (Invariant #6, Nociception, Proprioception, `/receipt`, `/identity`, egress guard, integrity lockfile, context-aware shell policy, judgment-first skills + `AGENTS.md` bridge, and 30-scenario `--baseline` Golden Eval). See the [release changelog](harness/brain/CHANGELOG.md) for details and the [Live Scenario Harness specification](harness/brain/docs/LIVE_SCENARIO_HARNESS.md) for planned work.

## Essential Reading

| Document | Focus |
| :--- | :--- |
| **[Core Engineering Rules](harness/brain/docs/CORE_RULES.md)** | The 6 engineering rules & RyuisLabs philosophy (*Precision over speed, Two-Zone boundaries, Membrane-first integrity*) |
| **[Core Architecture Spec](harness/brain/docs/CORE_ARCHITECTURE.md)** | 1:1 biomimetic system & brain-region tables, membrane contracts, and reserved planned slots |
| **[Visual Architecture Atlas](harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md)** | Full-body & neuroanatomy SVGs, role-alignment audit, signal flow, Two-Zone map, and IoC DAG |
| **[Getting Started (EN)](docs/GETTING_STARTED.md)** · **[시작 가이드 (KO)](docs/GETTING_STARTED.ko.md)** | Step-by-step installation, provider setup, and daily workflow guide |
| **[Gateway Operations](harness/brain/docs/GATEWAY_OPERATIONS.md)** · **[한국어](harness/brain/docs/GATEWAY_OPERATIONS.ko.md)** | 24/7 Telegram, Slack, and Discord daemon setup with HITL approval |
| **[Action Deck Architecture](harness/brain/docs/ACTION_DECK_ARCHITECTURE.md)** | Deterministic zero-LLM typed actions, multi-step sequences, profiles & live SSE, Cron/Task bridge, and Messenger/Cockpit/Yongyeon Work surfaces |
| **[Workspace Docs Hub (`docs/README.md`)](docs/README.md)** | 5-pillar categorized monorepo documentation index across core, apps, Yongyeon, mods, and plugins |
| **[Yongyeon v2 Domain Architecture](docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md)** | Play vs Work domain separation blueprint, `.yymod` integration, `Work → Play` projector, unified `WorkItem`, and 4-Shell UI |
| **[Architecture (BRAIN.md)](harness/brain/BRAIN.md)** · **[MCP Guide](harness/brain/docs/MCP.md)** · **[Full Docs Index](harness/brain/docs/README.md)** · **[Changelog](harness/brain/CHANGELOG.md)** | System architecture overview, Model Context Protocol integration, subsystem specs, and release history |

## Workspace Structure

Brain is organized as a modular monorepo while keeping the public npm distribution at [`ryuis-brain`](https://www.npmjs.com/package/ryuis-brain).

| Group | Purpose |
| :--- | :--- |
| [harness/brain](harness/brain/README.md) | Core pure-DAG harness, CLI, unified app launcher, built-in atomic tools & `ryuis-brain/runtime` |
| [apps/cockpit](apps/cockpit/README.md) | Zero-build Mission Control Web Cockpit SPA (embedded in `brain serve` or standalone `:3198` proxy) |
| [apps/api](apps/api/README.md) | Unified composable REST API, OpenAI-compat, WebSocket & optional multi-tenant SaaS backend (presets, `--mount`, `--extra-endpoint`, in-process `ryuis-brain/runtime`) |
| [apps/gateway](apps/gateway/README.md) | Standalone 24/7 Telegram / Slack / Discord & IPC Gateway daemon consuming `ryuis-brain/runtime` in-process |
| [apps/live-control](apps/live-control/README.md) | Standalone real-time Gemini Live audio/camera/screen streaming bridge & Live Studio UI |
| [apps/website](apps/website/README.md) | Official Brain product & docs website built with `asharyu-design-react` |
| [apps/yongyeon](apps/yongyeon/README.md) | **Yongyeon (龍淵)** — 1st-person 3D ink-wash sanctuary & deterministic world model for Aria |
| [plugins](plugins/README.md) | Independently versioned extension packages (SDK + 10 bundled official plugins) |
| [docs](docs/README.md) | Getting-started guides, workspace architecture, and design specifications |

Launch the optional apps from the workspace root:

```sh
pnpm run website:dev      # Official product website (Asharyu React)
pnpm run yongyeon:serve    # Yongyeon 3D sanctuary (http://127.0.0.1:3299)
# or from a global npm install:
brain yongyeon
```

## Local Development

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run audit:i18n
pnpm run test:all
pnpm run test:apps
pnpm run test:plugins
pnpm run test:yongyeon
pnpm run build
pnpm run test:smoke
pnpm run eval
```

For source installation use [install.sh](install.sh) or [install.ps1](install.ps1). Please report bugs or ideas on [GitHub Issues](https://github.com/yoonjonglyu/brain/issues) (without API keys or private logs).

---

<div align="center">
  <p>Designed &amp; maintained by <strong>Isa (Yoonjong Ryu / <a href="https://github.com/yoonjonglyu">@yoonjonglyu</a>)</strong> · <strong>RyuisLabs</strong></p>
</div>
