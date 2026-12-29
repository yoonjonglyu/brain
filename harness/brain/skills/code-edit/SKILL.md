---
name: code-edit
version: 2.1.0
description: Analyze, patch, refactor, and safely modify source code files with minimal side effects.
tools: [file, editor, shell]
tags: [edit, patch, refactor, fix, bug, code, modify]
---

# Code Edit & Safe Patching Skill

## Check First
- Read the target file and immediate callers/tests before drafting any edit; confirm exact types, imports, and line endings.
- Identify the smallest boundary that fixes the root cause without rippling across unrelated modules.
- Check whether existing tests or invariants already cover the behavior you are changing.

## Refuse Shortcuts
- Never overwrite whole files with placeholders, truncated stubs, or `// ... rest unchanged`.
- Never silence a type, lint, or test failure with `any`, empty `catch`, or deleted assertions.
- Never bundle unrelated cleanups or formatting churn into a targeted fix.

## Workflow
1. Read target context and call sites.
2. Apply minimal, targeted patches (`editor.replaceInFileAsync` or `editor.replaceLinesAsync`).
3. Verify syntax, types, and relevant tests; inspect the diff for unintended changes.

## Required Evidence
- Exact changed file paths and line ranges or diff summary.
- Command(s) executed for syntax/type/test verification and their exit codes.
- Any unverified edge cases or assumptions remaining.
