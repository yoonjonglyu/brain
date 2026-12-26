---
name: system-diagnostics
version: 2.0.11
description: Inspect Brain harness self-state (logs, cron, models, config, security, storage), OS host environment, ports, processes, and runtime dependencies.
tools: [self, system, shell]
tags: [system, self, port, diagnostic, env, process, dependencies, environment, logs, models, health]
---

# System & Brain Harness Diagnostics Skill

## Operational Workflow
1. **[Brain Live State First]**: Call `self.inspectSelfAsync({"scope": "all"})` (or targeted `cron`, `gateway`, `models`, `config`, `security`, `incidents`, `storage`, `doll`) to inspect live runtime state, 503 overload bursts, tool failures, and config sources.
2. **[Host Environment Probe]**: Call `system.getDiagnosticsAsync` to verify Node.js, Python, OS architecture, memory, and CPU.
3. **[Port & Service Inspection]**: If diagnosing server or gateway errors, invoke `system.checkPortAsync` and `system.queryLogsAsync`.
4. **[Dependency Verification]**: Invoke `system.checkDependenciesAsync` to ensure required binaries (`git`, `node`, `pnpm`, etc.) exist on PATH.
5. **[Config / Docs Cross-Check]**: Use `self.getSettingAsync()` or `self.readHarnessDocAsync({"topic": "changelog"})` when answering questions about active behavior or recent upgrades.
6. **[Resolution Plan]**: Provide root-cause diagnostics, safe reversible `self.applySettingAsync` options (with `rollbackId`), or local CLI commands in `<final_response>`.
