---
name: git-workflow
version: 2.0.0
description: Execute safe Git version control operations following Conventional Commits and branch hygiene.
tools: [git, shell]
tags: [git, commit, branch, diff, log, status, 깃, 커밋, 브랜치, 로그, 디프]
---

# Git Workflow & Safe Version Control Skill

## Operational Workflow
1. **[Status Check]**: Always invoke `git.getStatusAsync` to inspect dirty files before staging or committing.
2. **[Diff Review]**: Call `git.getDiffAsync` to review exact changes and avoid accidental staging of unintended files.
3. **[Commit Execution]**: Formulate a message adhering to Conventional Commits:
   - Types: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`.
   - Always apply `--no-gpg-sign` to avoid interactive signing blocks in headless environments.
4. **[Report]**: Summarize committed commit hash and branch in `<final_response>`.

## Mandates
- Never execute destructive reset or hard checkout unless explicitly requested by the user.
- Strictly keep commits atomic and focused on a single logical change.

