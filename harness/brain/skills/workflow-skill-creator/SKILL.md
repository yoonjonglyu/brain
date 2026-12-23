---
name: workflow-skill-creator
description: "Distills a completed multi-step workflow or repetitive scripting task into a reusable Brain SKILL.md package with bundled CLI helper scripts (scripts/)."
version: 2.0.0
tools: [skill, editor, file, shell, clarify]
tags: [workflow, skill-creator, automation, script, distill]
---

# Workflow-to-Skill Distiller (Brain Edition)

Turns a completed multi-step workflow, data pipeline, or repetitive task into a reusable **SKILL.md** package paired with optional bundled CLI scripts under `scripts/`.

## When to Use Scratch Script vs. Reusable Skill Script

1. **One-Off Script (`editor.runScratchScriptAsync`)**:
   - Use for single-use data transformations, bulk codebase verification, log parsing, or throwaway experiments.
   - Writes cleanly into `.brain/scratch/<filename>` (never clutters project root) and runs in the sandbox.
   - Clean up afterward via `editor.cleanScratchAsync`.
2. **Reusable Bundled Skill (`skill.createSkillAsync` / `skill.patchSkillAsync` + `skill.writeSkillScriptAsync` / `skill.writeSkillReferenceAsync`)**:
   - Use when the user asks to save/package or refine a workflow ("make this a skill", "turn this into a skill", "update that skill"), or when a workflow will be repeated across sessions or projects.
   - Use `skill.patchSkillAsync` for targeted edits without rewriting the entire file, `skill.writeSkillReferenceAsync` / `skill.readSkillReferenceAsync` for reference guides, and `skill.validateSkillAsync` to check schema and tool alignment.

## 4-Phase Workflow

### Phase 1: Clarify Scope & Error Policy
If requirements are ambiguous, ask 2-3 concise questions using `clarify.askQuestionAsync`:
1. Expected inputs, outputs, and frequency (recurring vs. one-off).
2. Strict steps vs. flexible fallback behavior when an API/command fails.
3. Whether programmatic execution (Python/Node CLI script) is required or pure Markdown instructions suffice.
4. Target scope (`local` or `global` — both write into `~/.brain/skills/` at runtime, while built-in `project` skills under `skills/` are shadowed cleanly into `~/.brain/skills/` with bundled assets preserved when customized).

### Phase 2: Propose Design
Summarize before writing:
- Skill slug (`kebab-case`, <=64 chars) and trigger `tags`
- Required built-in Brain tools (`file`, `editor`, `shell`, `git`, `system`, `web`, `memory`, `task`, `cron`, `skill`, `clarify`)
- Any bundled script subcommands & file output flags (`--output <path>`)

### Phase 3: Implement Skill & Bundled CLI Script
Follow these rules strictly:
- **CLI Script Pattern**: Whenever a step calls APIs, parses datasets, or processes multiple files, bundle a script in `scripts/` using subcommands (`argparse` for Python, `process.argv` for Node/TS) rather than hardcoding inline strings.
- **File Output Over Huge Stdout**: Write large datasets to JSON/CSV files via `--output` and print only short summary metrics to `stdout` to keep context tokens small.
- **Reuse Built-in Tools**: Reference existing Brain tools (`file`, `editor`, `shell`, `web`, etc.) instead of reimplementing standard file I/O.
- **Safe Registration**:
  1. Create `SKILL.md` with `<tool_call><skill>skill</skill><skillName>createSkillAsync</skillName>...</tool_call>`.
  2. Save the bundled helper script with `<tool_call><skill>skill</skill><skillName>writeSkillScriptAsync</skillName>...</tool_call>`.
  3. Reference bundled scripts inside `SKILL.md` using `skill.runSkillScriptAsync` with `<args>{"skillName": "...", "scriptName": "cli.py", "args": ["--help"]}</args>`.

### Phase 4: Validate in Sandbox
Verify the newly created skill and script before reporting completion:
1. Run `<tool_call><skill>skill</skill><skillName>runSkillScriptAsync</skillName><args>{"skillName": "<name>", "scriptName": "<script>", "args": ["--help"]}</args></tool_call>` (or a minimal sample input).
2. Confirm exit code `0`, clean `stdout`, and expected `--output` file creation.

