---
name: task-planner
version: 2.0.0
description: Decompose complex requests into structured, sequential execution plans with clear verification criteria.
tools: [file, shell]
tags: [plan, design, architecture, roadmap, steps, 플랜, 계획, 설계, 아키텍처]
---

# Multi-Step Task Planner Skill

## Operational Workflow
1. **[Requirement Breakdown]**: Analyze user goals and dependencies thoroughly.
2. **[Step Structuring]**: Generate an `<active_plan>` XML structure containing 3 to 7 sequential steps:
   - Each `<step>` must have a numeric `id` and boolean `done="false"`.
   - Each step should be atomic, testable, and assignable to a specific tool.
3. **[Execution Hand-off]**: Present the roadmap in `<final_response>` with clear milestones and proceed with Step 1.

## Structure Format
```xml
<active_plan>
  <step id="1" done="false">Analyze project configuration and requirements</step>
  <step id="2" done="false">Implement core logic and modules</step>
  <step id="3" done="false">Run test suite and verify edge cases</step>
</active_plan>
```

