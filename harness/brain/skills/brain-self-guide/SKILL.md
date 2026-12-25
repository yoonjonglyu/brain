---
name: brain-self-guide
version: 2.0.10
description: Query Brain's live runtime state, latest docs/changelog, commands, tools, and safely inspect or update harness settings with rollback support.
tools: [self]
tags: [self, brain, harness, config, settings, version, commands, routing, doll, yongyeon, backup, rsi, docs]
---

# Brain Live Self-Knowledge & Configuration Guide

> **Always prefer live introspection over memory.** Brain evolves continuously; static text can lag behind the running runtime.

## 1. Discovering Live Facts About Brain
Use the `self` tool instead of guessing:
- **Full live snapshot or targeted scope**: `self.inspectSelfAsync({"scope": "<scope>"})`
  - Valid scopes: `all`, `cron`, `gateway`, `eval`, `incidents`, `boundary`, `architecture`, `models`, `config`, `security`, `capabilities`, `doll`, `storage`
- **Live catalog of tools, skills, slash commands, controllable settings, plugins, MCP servers, and docs**:
  - `self.describeCapabilitiesAsync({"category": "all|tools|skills|commands|config|plugins|mcp|docs"})`
- **Latest bundled documentation / changelog** (works even inside an external `-C` project workspace):
  - `self.readHarnessDocAsync({"topic": "list"})`
  - `self.readHarnessDocAsync({"topic": "changelog", "sectionQuery": "2.0.10"})`
  - `self.readHarnessDocAsync({"topic": "docs/DOLLS_ARCHITECTURE", "sectionQuery": "heartbeat"})`
- **Bundled Yongyeon Sanctuary & plugins**: launch the optional 3D ink-wash sanctuary/world model via `brain yongyeon` (`http://127.0.0.1:3299`, zero core overhead when stopped), and install any of the 10 official bundled plugins (including `yongyeon-bridge`) via `/plugin install <name>` or `/plugin install all`.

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
- **Tier 2** (safe reversible: `system.locale`, `system.logLevel`, `default.*`, `harness.*`, `models.*`, `doll.*`) apply cleanly with audit trail & rollback ID.
- **Tier 3** (`budget.*`, `sandbox.driver`) ask for approval in `manual` mode; proceed with audit trail in `auto`/`turbo` mode (blocked in unattended runs).
- **Tier 4** (escalating `approval.mode` to `auto`/`turbo`, RSI `promoteProposalAsync`, `migrateStateAsync`) always require HITL approval.
- **Never accessible to the tool**: `.env` secrets, API keys, tokens, `config/rsi-boundary.json`, and CLI-only destructive commands (`brain backup restore`, `brain data reset`, `brain uninstall`). Direct the user to run those locally in their terminal.
