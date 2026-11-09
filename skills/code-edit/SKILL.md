---
name: code-edit
version: 2.0.0
description: Analyze, patch, refactor, and safely modify source code files with minimal side effects.
tools: [file, editor, shell]
tags: [edit, patch, refactor, fix, bug, code, 수정, 편집, 패치, 코드, 리팩토링, 버그]
---

# Code Edit & Safe Patching Skill

## Operational Workflow
1. **[Investigate]**: Use `file.readFileAsync` to read the target source code. Understand existing context, imports, and style.
2. **[Analyze]**: In `<thinking>`, plan the precise lines to modify, ensuring zero breaking changes and preserving comments.
3. **[Patch]**: Use `editor.replaceInFileAsync` or `file.writeFileAsync` to apply targeted edits.
4. **[Verify]**: Verify that the modification is syntactically sound and satisfies user requirements. Conclude in `<final_response>`.

## Mandates
- Never overwrite entire files with dummy placeholders.
- Always preserve existing formatting and non-related code.
- Report changed line numbers and summary of improvements clearly.

