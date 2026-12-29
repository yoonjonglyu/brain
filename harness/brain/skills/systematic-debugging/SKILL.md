---
name: systematic-debugging
version: 2.1.0
description: Four-phase root-cause debugging methodology (reproduce, localize, hypothesize, fix and verify) before modifying code
tools: [editor, file, shell, web, task]
tags: [debug, debugging, bug, root-cause, troubleshoot, error, stacktrace, analysis]
---

# Systematic Debugging

**Iron Law:** No fixes without root-cause investigation first.

## Check First
- Read full error messages, codes, and stack traces with exact file/line references before touching code.
- Build the smallest deterministic reproduction loop and inspect recent changes/diffs upstream of the failure.
- Trace invalid values back to their origin instead of masking symptoms at the crash site.

## Refuse Shortcuts
- Never apply speculative patches or try-catch swallowers without a falsifiable root-cause hypothesis.
- Never re-run flaky checks hoping for green without explaining the non-determinism.
- **Rule of Three:** After 3 failed fix attempts on the same issue, stop editing and re-evaluate architecture or ask the user.

## Four-Phase Workflow
1. **Reproduce & Localize**: Capture exact failure and upstream data flow.
2. **Pattern Analysis**: Compare broken path against working siblings, types, and config assumptions.
3. **Hypothesize & Probe**: Predict observable outcome and test one variable at a time.
4. **Fix & Verify**: Apply one focused root-cause fix and run reproduction + regression checks.

## Required Evidence
- Minimal reproduction command and observed failure before fix.
- Root-cause explanation tied to exact file/line and upstream trigger.
- Verification command(s), exit codes, and regression check output after fix.

See `references/brain-tool-examples.md` for Brain-specific tool call snippets.
