---
name: workflow-skill-creator
description: "Distills a completed multi-step workflow or repetitive scripting task into a reusable Brain SKILL.md package with bundled CLI helper scripts (scripts/)."
version: 2.1.0
tools: [skill, editor, file, shell, clarify]
tags: [workflow, skill-creator, automation, script, distill]
---

# Workflow-to-Skill Distiller

Turns a completed multi-step workflow or repetitive scripting task into a reusable **SKILL.md** package paired with optional CLI helper scripts under `scripts/`.

## Check First
- Distinguish one-off scripts (run in `.brain/scratch/` and clean up) from repeatable workflows worth packaging as a skill.
- Confirm inputs, outputs, error policy, and whether deterministic scripts belong in `scripts/` rather than inline prompt prose.
- Check existing skills before creating a duplicate slug; prefer patching an existing skill when refining it.

## Refuse Shortcuts
- Never write huge inline scripts or raw dataset dumps into `SKILL.md` stdout; write artifacts via `--output` and summarize metrics.
- Never ship a skill without `Check First`, `Refuse Shortcuts`, and `Required Evidence` judgment guidance.
- Never register a skill without running schema validation and a `--help`/sample smoke test on bundled scripts.

## Workflow
1. Clarify scope, error behavior, and script need (ask 2–3 concise questions if ambiguous).
2. Propose slug (`kebab-case`, <=64 chars), trigger tags, required tools, and script subcommands.
3. Write `SKILL.md`, optional `scripts/`, and optional `references/` (keeping vendor-specific tool XML in `references/`).
4. Validate schema and execute bundled scripts in sandbox.

## Required Evidence
- Validation result (`skill.validateSkillAsync`) with zero errors.
- Smoke-test command, exit code `0`, and confirmed output artifact for any bundled script.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.
