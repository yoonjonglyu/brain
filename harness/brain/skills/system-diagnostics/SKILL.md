---
name: system-diagnostics
version: 2.1.1
description: Inspect Brain harness self-state (logs, cron, models, config, security, storage), OS host environment, ports, processes, and runtime dependencies.
tools: [self, system, shell]
tags: [system, self, port, diagnostic, env, process, dependencies, environment, logs, models, health]
---

# System & Brain Harness Diagnostics Skill

## Check First
- Inspect live harness state (`self`, logs, incidents, storage, config source, security posture) before assuming an error is external.
- Measure host reality (OS, Node/Python versions, CPU, RAM, disk, open ports, active processes) rather than guessing resource limits.
- Cross-check active settings and changelog/docs when behavior differs from expectations.

## Refuse Shortcuts
- Never restart, kill processes, or mutate runtime config without identifying root cause and reversibility first.
- Never expose secrets, tokens, or raw `.env` values in diagnostic reports.
- Never report "healthy" from a single ping when logs show recurring overload bursts or degraded fallbacks.

## Workflow
1. Check live harness diagnostics (`self.inspectSelfAsync`, incl. `scope: "methodology"` for rules and dynamic KV signal stats) and recent error logs.
2. Probe host environment and live telemetry (`system.getHostResourcesAsync` for CPU/RAM/Disk/GPU/pressure), ports, and required binaries.
3. Propose minimal, reversible remediation steps (e.g., safe config diff with rollback ID or CLI command).

## Required Evidence
- Exact observed metrics/versions/port states and redacted error excerpts.
- Root-cause distinction (config vs. host resource vs. upstream provider vs. bug).
- Reversible remediation command or rollback reference.
