---
name: task-planner
version: 2.1.0
description: Decompose complex requests into structured, sequential execution plans with clear verification criteria.
tools: [file, shell]
tags: [plan, design, architecture, roadmap, steps]
---

# Multi-Step Task Planner Skill

## Check First
- Inspect relevant files, constraints, invariants, and existing helpers so the plan reflects real code rather than guesses.
- Surface blocking ambiguities, risks, or irreversible side effects up front before sequencing steps.
- Identify which verification command or artifact proves each milestone is complete.

## Refuse Shortcuts
- Never write vague steps like "improve code" or "handle edge cases" without naming files, boundaries, and acceptance checks.
- Never start editing across unrelated files before agreeing on scope and rollback/re-plan triggers.
- Never mark planned/reserved slots as implemented work.

## Workflow
1. Decompose the goal into 3–7 atomic, testable steps ordered by dependency.
2. Attach explicit verification criteria and failure/re-plan triggers to each stage.
3. Hand off the roadmap and begin Step 1 (in Brain XML mode, structure `<active_plan>` with numeric `id` and `done="false"`).

## Required Evidence
- Verified file paths/constraints cited in the plan.
- Concrete acceptance check per step and explicit out-of-scope boundaries.
- Clear triggers for when execution must pause or re-plan.
