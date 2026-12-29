---
name: code-review
version: 2.1.0
description: Conduct rigorous code reviews assessing correctness, security vulnerabilities, edge cases, and architectural alignment.
tools: [file, editor, git]
tags: [review, verify, audit, quality, security]
---

# Code Review & Quality Assurance Skill

## Check First
- Read the actual diff and surrounding callers/tests before commenting; distinguish changed behavior from pre-existing code.
- Check trust boundaries (user/LLM input, paths, shell execution, dynamic object keys, auth/RBAC, outbound network).
- Verify whether changes preserve repository invariants, layering, and public contracts.

## Refuse Shortcuts
- Never approve a change solely because it compiles or looks tidy without checking failure paths and edge cases.
- Never report stylistic nits while missing correctness bugs, silent swallows, or privilege/injection risks.
- Never invent findings without citing exact file, line, and concrete failure scenario.

## Workflow
1. Inspect diff and impacted files/tests.
2. Evaluate correctness, security, state/concurrency safety, and test gaps.
3. Group findings by severity (Critical, High, Medium, Low) with actionable fixes.

## Required Evidence
- Exact `file:line` citations and concrete reproduction/failure scenarios for each finding.
- Missing test coverage or verification gaps observed.
- Clear verdict (`approve`, `request changes`, or `blocked`) grounded in checked evidence.
