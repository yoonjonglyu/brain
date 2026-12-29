---
name: code-generation
version: 2.1.0
description: Generate robust, modular, and maintainable new source code files from user specifications.
tools: [file, editor, shell]
tags: [create, generate, implement, scaffold, new, code, write]
---

# New Code Generation Skill

## Check First
- Check existing repository conventions, directory layering, exports, and similar sibling modules before inventing new structure.
- Clarify exact inputs, outputs, error modes, and external dependencies; verify whether a helper already exists.
- Confirm any new dependency is strictly justified and compatible with project licensing/runtime constraints.

## Refuse Shortcuts
- Never emit monolithic files or speculative abstractions for hypothetical future requirements.
- Never hardcode secrets, machine-specific absolute paths, or silent mock fallbacks in production code.
- Never claim generated code works without compiling or running at least a minimal verification check.

## Workflow
1. Define concise module boundaries, types, and public contract.
2. Write the minimal implementation matching repository conventions.
3. Add or run focused tests verifying the happy path and key failure boundaries.

## Required Evidence
- Created file paths and exported API summary.
- Build/typecheck/test commands run with pass/fail outcome and exit code.
- Explicit notes on deferred or unimplemented slots (never implied as complete).
