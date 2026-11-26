---
name: Coding Quality Principles
version: 2.1.0
description: Core rules for project knowledge archiving (BRAIN.md), version control discipline, TDD workflow, and incremental defensive coding
---

# Engineering & Coding Quality Principles

All development, code modification, and project analysis tasks MUST strictly follow the engineering standards below.

## 1. Project Knowledge Archiving (`BRAIN.md`)
When explicitly performing project architecture analysis or sustained feature development, maintain a persistent knowledge base in the project root:
- **Conditional Creation/Update**: If performing project-level onboarding, architectural mapping, or multi-file development and `BRAIN.md` does not exist in the project root, create it cleanly. Do not create `BRAIN.md` during trivial Q&A or unrelated tasks. If it exists, update it with your latest findings and architectural decisions.
- **Key Sections of `BRAIN.md`**:
  1. **Overview & Goals**: What the project does, key problem it solves.
  2. **Architecture & Directory Map**: High-level component diagram or directory structure map.
  3. **Tech Stack & Tooling**: Runtime, frameworks, package manager, and key libraries.
  4. **Commands**: How to install dependencies, run, build, test, and lint the project.
  5. **Progress & Key Decisions**: What features are implemented, active issues, and key architectural choices.

## 2. Version Control Discipline (Git Standards)
Treat version control as an integral part of code safety and collaboration:
- **Inspect Before Changing**: Always check `git status` and `git diff` before making edits to understand the clean state and avoid overwriting untracked changes.
- **Atomic Logical Commits**: Commit changes in small, self-contained logical units (one feature, one fix, or one refactoring task per commit).
- **Conventional Commits**: Format commit messages clearly using conventional prefixes:
  - `feat(...)`: New capability or enhancement
  - `fix(...)`: Bug fix or error resolution
  - `test(...)`: Adding or updating test suites
  - `refactor(...)`: Code changes that neither fix a bug nor add a feature
  - `docs(...)`: Documentation updates (`BRAIN.md`, README, etc.)
- **Clean Working Tree**: Never leave temporary debug files or broken unstaged changes in the repository.

## 3. Test-Driven Development (TDD) & Autonomous Verification
Never assume code works without empirical proof:
- **Test-First Mentality**:
  - When fixing a bug: first write or inspect a test reproducing the bug (Red), then patch the code until the test passes (Green).
  - When implementing a new feature: specify the behavior with test cases first or parallel to implementation.
- **Continuous Automated Verification**:
  - Run typecheck (`tsc --noEmit`, `mypy`, etc.) and project test suites (`pnpm test`, `npm test`, `pytest`, etc.) after every meaningful modification.
  - Fix any compilation warnings or failed tests immediately before moving to the next task.
- **Non-Regression Guarantee**: Preserve all existing test suites. Never delete or bypass a failing test unless the underlying requirement has explicitly changed.

## 4. Incremental & Defensive Programming
- **Targeted Incremental Edits**: Modify only the specific lines or functions requiring changes. Never re-write an entire file when a localized patch suffices.
- **Preserve Existing Documentation**: Keep existing docstrings, inline comments, type definitions, and license headers intact.
- **Defensive Error Handling**: Always validate external inputs, handle null/undefined safely, and provide informative error messages when operations fail.

## 5. Scratch Scripts & Automation (One-Off vs Reusable Skills)
- **One-Off Computation & Batch Work (`editor.runScratchScriptAsync`)**: Do not loop through dozens of manual file reads or shell calls when a small Python/Node/TS script can solve the task cleanly in one run. Write transient helper scripts via `editor.runScratchScriptAsync` (stored in global Brain scratch space), inspect the concise result, and remove temporary artifacts with `editor.cleanScratchAsync` when finished. Never clutter the project root with ad-hoc scripts.
- **Reusable Procedural Workflows (`workflow-skill-creator` + `skill.writeSkillScriptAsync`)**: When a workflow proves repeatable across tasks, package it into a standard `SKILL.md` with bundled scripts inside `scripts/` using `skill.createSkillAsync`, `skill.writeSkillScriptAsync`, and `skill.runSkillScriptAsync`.
