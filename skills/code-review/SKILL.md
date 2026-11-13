---
name: code-review
version: 2.0.0
description: Conduct rigorous code reviews assessing correctness, security vulnerabilities, edge cases, and architectural alignment.
tools: [file, editor, git]
tags: [review, verify, audit, quality, security, 리뷰, 검토, 품질, 보안]
---

# Code Review & Quality Assurance Skill

## Operational Workflow
1. **[Target Inspection]**: Read target files or diffs using `file.readFileAsync` or `git.getDiffAsync`.
2. **[Dimension Evaluation]**:
   - Correctness: Edge case handling, null checks, concurrency issues.
   - Security: Path traversal, command injection, secret leakage.
   - Maintainability: Modularity, typing, readability, duplication.
3. **[Report Output]**: Present findings structured by severity (Critical, High, Medium, Low) and provide actionable patch suggestions in `<final_response>`.

