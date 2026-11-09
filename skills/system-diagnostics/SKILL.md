---
name: system-diagnostics
version: 2.0.0
description: Inspect OS host environment, port availability, process status, and runtime dependencies.
tools: [system, shell]
tags: [system, port, diagnostic, env, process, dependencies, 시스템, 포트, 진단, 의존성, 환경]
---

# Host System Diagnostics Skill

## Operational Workflow
1. **[Environment Probe]**: Call `system.getDiagnosticsAsync` to verify Node.js, Python, OS architecture, and memory.
2. **[Port & Service Inspection]**: If diagnosing server errors, invoke `system.checkPortAsync` to identify occupied or available ports.
3. **[Dependency Verification]**: Invoke `system.checkDependenciesAsync` to ensure required binaries (`git`, `node`, `pnpm`, etc.) exist on PATH.
4. **[Resolution Plan]**: Provide root-cause diagnostics and remediation commands in `<final_response>`.

