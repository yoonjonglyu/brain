---
name: Coding Quality Principles
version: 2.1.0
description: Core rules for project knowledge archiving (BRAIN.md), version control discipline, TDD workflow, and incremental defensive coding
---

# Engineering & Coding Quality Principles

1. **Project Archiving (`BRAIN.md`)**: During project-level architecture analysis or multi-file development (never trivial Q&A), create or update root `BRAIN.md` (Overview, Architecture, Tech Stack, Commands, Key Decisions).
2. **Git Discipline & Conventional Commits**: Check `git status`/`git diff` before editing; commit atomic logical units using Conventional Commits (`feat`, `fix`, `test`, `refactor`, `docs`); keep the working tree clean of temporary files.
3. **Test-Driven Development (TDD) & Verification**: Reproduce bugs with tests before fixing, run typecheck and tests (`tsc --noEmit`, `pnpm test`, `pytest`, etc.) after meaningful edits, and never delete or bypass failing tests to hide regressions.
4. **Targeted Incremental Edits & Defensive Coding**: Patch only the lines/functions that need changes, preserve existing docstrings/comments/types, validate external inputs, and return clear errors.
5. **Scratch Scripts vs. Skills**: Use `editor.runScratchScriptAsync` (and `editor.cleanScratchAsync`) for one-off batch work instead of cluttering the repo; package repeatable workflows via `workflow-skill-creator` (`skill.createSkillAsync`, `skill.writeSkillScriptAsync`).
