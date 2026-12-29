---
name: git-workflow
version: 2.1.0
description: Execute safe Git version control operations following Conventional Commits and branch hygiene.
tools: [git, shell]
tags: [git, commit, branch, diff, log, status]
---

# Git Workflow & Safe Version Control Skill

## Check First
- Inspect working tree status and diff before staging so unrelated files, secrets, or scratch outputs stay out.
- Check current branch, recent commit style, and ahead/behind state before history-affecting operations.
- Confirm whether tests/build passed for the exact staged scope.

## Refuse Shortcuts
- Never run destructive resets, force pushes, or hard checkouts unless explicitly requested by the user.
- Never use `git add -A` blindly when unrelated dirty files or secrets may exist.
- Never bundle unrelated changes into one commit or bypass failing hooks/tests silently.

## Workflow
1. Check `git status` and review `git diff`.
2. Stage only files belonging to the single logical change.
3. Commit using Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`); pass `--no-gpg-sign` in headless environments if signing prompts block execution.

## Required Evidence
- Commit hash, branch name, and exact file list committed.
- Verification status of checks run prior to committing (or explicit note if skipped).
- Remaining untracked/modified files if any.
