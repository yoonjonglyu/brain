---
name: brain-self-guide
version: 2.2.1
description: Query Brain's live runtime state, capability snapshots, Action Deck (read/draft-only), voice readiness, latest docs/changelog, commands, tools, and safely inspect or update harness settings with rollback support.
tools: [self, deck, voice]
tags: [self, brain, harness, config, settings, version, commands, routing, doll, yongyeon, backup, rsi, docs, voice, deck, action-deck]
---

# Brain Live Self-Knowledge & Configuration Guide

> **Always prefer live introspection over memory.** Brain evolves continuously; static text can lag behind the running runtime.

## 1. Discovering Live Facts About Brain
Use the `self` tool instead of guessing:
- **Full live snapshot or targeted scope**: `self.inspectSelfAsync({"scope": "<scope>"})`
  - Valid scopes: `all`, `cron`, `gateway`, `eval`, `incidents`, `boundary`, `architecture`, `models`, `config`, `security`, `capabilities`, `doll`, `storage`, `methodology`, `voice`, `deck`
- **Normalized JIT capability snapshots (strictly secret-free)**:
  - `self.getSelfCapabilitiesAsync({"channel": "desktop|telegram|slack|discord|cockpit|yongyeon"})`
- **Live catalog of tools, skills, slash commands, controllable settings, plugins, MCP servers, voice readiness, Action Deck summary, and docs**:
  - `self.describeCapabilitiesAsync({"category": "all|tools|skills|commands|config|plugins|mcp|docs|voice|deck"})`
- **Read-only Action Deck inspection** (zero-LLM; no draft assist, registration, execution, binding, or approval mutations):
  - `deck.getDeckSummaryAsync()`, `deck.listHandlersAsync()`, `deck.listActionsAsync()`, `deck.getActionAsync()`, `deck.listInvocationsAsync()`, `deck.getInvocationAsync()`
  - Local owner setup & draft preview: `brain deck setup`, `brain deck assist`, `brain deck register`, `brain deck bind`, or Cockpit UI.
- **Latest bundled documentation / changelog** (works even inside an external `-C` project workspace; also supports `docs/methodology/*` and `docs/doll-bot/*`):
  - `self.readHarnessDocAsync({"topic": "list"})`
  - `self.readHarnessDocAsync({"topic": "changelog", "sectionQuery": "2.2.1"})`
  - `self.readHarnessDocAsync({"topic": "docs/methodology/09-self-awareness-and-rsi"})`
  - `self.readHarnessDocAsync({"topic": "docs/COGNITIVE_METHODOLOGY"})`
  - `self.readHarnessDocAsync({"topic": "docs/CORE_ARCHITECTURE"})`
  - `self.readHarnessDocAsync({"topic": "docs/MEMORY_AND_METHODOLOGY_TAXONOMY"})`
  - `self.readHarnessDocAsync({"topic": "docs/DOLLS_ARCHITECTURE", "sectionQuery": "heartbeat"})`
- **Unified Memory, Dynamic Key-Value Signals & Live Host Resources**:
  - Unified CLI: `/memory [atoms|policy|timeline|probe|snapshot|domains|guidance|reflect|ingest|chronicle]` (aliases: `/ingest`, `/chronicle`).
  - Dynamic KV signals (`semantic_dictionary.db`): `memory.listSignalsAsync()` / `memory.learnSignalAsync({"category": "methodology_archetype", "targetKey": "debug", "keyword": "..."})`.
  - Host resources & pressure telemetry: `system.getHostResourcesAsync({"includeSlow": false})` (CPU/RAM/Disk/GPU/top processes + parallelism recommendation).
  - Extracted workspace apps (via `ryuis-brain/runtime`): `apps/api`, `apps/gateway`, `apps/cockpit`, `apps/live-control`, `apps/yongyeon`.
- **Bundled Yongyeon (龍淵) 3D Sanctuary & World Model**: Yongyeon is Brain's own first-person 3D East Asian ink-wash sanctuary and deterministic world model (`apps/yongyeon`, `http://127.0.0.1:3299`), NOT Jeju's Yongyeon Valley. Manage and interact with it directly using the `yongyeon_world` plugin tool:
  - `yongyeon_world.statusAsync()` — check online status, PID, URL, and current tick.
  - `yongyeon_world.startAsync({"openBrowser": false})` — launch Yongyeon in the background and wait for HTTP readiness.
  - `yongyeon_world.stopAsync()` — cleanly stop the managed Yongyeon process.
  - `yongyeon_world.observeAsync()` / `actAsync()` / `simulateRolloutAsync()` — observe, act as Aria, and run What-if rollouts.
  - Manual CLI: `brain yongyeon` (install plugin via `/plugin install yongyeon-bridge` if missing).
- **Local Open-Source Voice STT & Official Docs**: Voice attachments and mic capture prioritize local `BRAIN_STT_CMD` (e.g. `sherpa-onnx` + `SenseVoiceSmall int8 2024-07-17` + `Silero VAD`) before cloud fallbacks (`gemini-3.5-flash-lite` -> `gemini-3.8-flash` -> OpenAI/Groq Whisper). Official website: `https://archive.ryuislabs.com/brain/` (design system docs: `https://docs.ryuislabs.com/`).

## 2. Inspecting & Safely Updating Settings
1. Inspect available keys, current values, persistence stores, and Risk Tiers:
   - `self.getSettingAsync()` or `self.getSettingAsync({"key": "models.routing.strategy"})`
2. Preview or apply a validated setting change:
   - `self.applySettingAsync({"key": "system.locale", "value": "ko", "dryRun": true})`
   - `self.applySettingAsync({"key": "system.locale", "value": "ko", "persist": true, "reason": "User requested Korean UI"})`
3. Roll back immediately if needed:
   - `self.revertSettingAsync({"changeId": "<id>"})` (omit `changeId` to undo the latest change)

## 3. Approval / Security Rules
- For an approval left in an uncertain executing state, verify the external outcome before clearing the marker with `/reject`; never repeat the approved action automatically.
- Settings reuse the active HITL / YOLO policy (`approval_mode` in `<runtime_environment>`): `manual` | `auto` | `turbo`.
- **Tier 2** (safe reversible: `system.locale`, `system.logLevel`, `default.*`, `harness.*` incl. `harness.methodology.enabled`, `models.*`, `doll.*`) apply cleanly with audit trail & rollback ID.
- **Tier 3** (`budget.*`, `sandbox.driver`) ask for approval in `manual` mode; proceed with audit trail in `auto`/`turbo` mode (blocked in unattended runs).
- **Tier 4** (escalating `approval.mode` to `auto`/`turbo`, RSI `promoteProposalAsync`, `migrateStateAsync`) always require HITL approval.
- **Never accessible to the tool**: `.env` secrets, API keys, tokens, `config/rsi-boundary.json`, and CLI-only destructive commands (`brain backup restore`, `brain data reset`, `brain uninstall`). Direct the user to run those locally in their terminal.
