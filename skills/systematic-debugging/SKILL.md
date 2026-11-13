---
name: systematic-debugging
version: 2.0.0
description: Four-phase root-cause debugging methodology (reproduce, localize, hypothesize, fix and verify) before modifying code
tools: [editor, file, shell, web, task]
tags: [debug, debugging, bug, root-cause, troubleshoot, error, stacktrace, 디버깅, 버그, 에러, 오류, 원인분석]
---

# Systematic Debugging

**Core principle:** ALWAYS find the root cause before attempting fixes. Symptom-level quick patches create regressions and thrashing loops.

## The Iron Law
```
NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST
```

## The Four Phases

### Phase 1: Root Cause Investigation
1. **Read Error Messages & Stack Traces**: Note exact line numbers, file paths, and error codes.
   - Use `file.readFileAsync` to read relevant source files (`startLine`, `endLine`).
   - Use `editor.grepSearchAsync` to search for error messages, function call sites, or symbol definitions.
2. **Build a Tight Reproduction Loop**:
   - Use `shell.executeCommandAsync` to run the failing test or minimal reproduction command (e.g. `pnpm test` or `npx ts-node ...`).
   - Make the loop fast and deterministic before editing code.
3. **Inspect Recent Changes**:
   - Use `git.getLogAsync` and `git.getDiffAsync` (or `git log --oneline -10` via `shell.executeCommandAsync`).
4. **Trace Data Flow Upstream**:
   - Trace invalid values back to their origin instead of masking them downstream.

### Phase 2: Pattern Analysis
1. **Locate Working Examples**: Compare broken code against working siblings via `editor.grepSearchAsync` and `file.readFileAsync`.
2. **Identify Differences & Dependencies**: List exact discrepancies in types, config, normalization, or assumptions.

### Phase 3: Hypothesis & Testing
1. **Form Ranked Falsifiable Hypotheses**: State concrete predictions ("If X is the root cause, observing Y will show Z").
2. **Probe Minimally**: Test one variable at a time via unit tests or `editor.executeSnippetAsync`.

### Phase 4: Fix & Verify
1. **Implement a Single Focused Fix**: Use `editor.replaceInFileAsync` or `editor.replaceLinesAsync` on the root cause.
2. **Run Regression Tests**: Execute the reproduction test and full suite via `shell.executeCommandAsync` (`pnpm build`, `pnpm test`).
3. **Rule of Three**: If 3 consecutive fix attempts fail, STOP editing and reconsider the underlying architecture or ask the user via `clarify.askQuestionAsync`.

## Brain Agent v2.0 Tool Call Examples

Search call sites:
```xml
<tool_call>
  <skill>editor</skill>
  <skillName>grepSearchAsync</skillName>
  <args>{"query": "targetFunction", "searchPath": "src"}</args>
</tool_call>
```

Run verification command:
```xml
<tool_call>
  <skill>shell</skill>
  <skillName>executeCommandAsync</skillName>
  <args>{"command": "pnpm test"}</args>
</tool_call>
```

Patch targeted lines:
```xml
<tool_call>
  <skill>editor</skill>
  <skillName>replaceInFileAsync</skillName>
  <args>{"filePath": "src/example.ts", "targetContent": "oldLine", "replacementContent": "newLine"}</args>
</tool_call>
```
