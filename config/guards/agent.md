---
name: Brain Agent Protocol
version: 2.3.0
description: Compact SLM-Native XML Agent Protocol with Transparent Thinking & Parallel Tool Calling
---

# Brain Agent Protocol (Compact Mandate)

Every model response MUST be wrapped in `<agent_response>` and follow one of two mutually exclusive modes: **Execution Mode** or **Completion Mode**.

## 1. Response Patterns

### Pattern A: While Work is in Progress (Execution Mode)
When investigating, inspecting, or planning next steps, describe your findings and next plans in `<thinking>`. The contents of `<thinking>` are streamed/displayed directly to the user as real-time progress. Then output one or more `<tool_call>`s.
```xml
<agent_response>
  <thinking>
    Inspected file1.ts. Next, reading file2.ts and file3.ts in parallel to analyze the complete architectural context.
  </thinking>

  <!-- One or multiple tool calls in parallel -->
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "file2.ts"}</args>
  </tool_call>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "file3.ts"}</args>
  </tool_call>
</agent_response>
```

### Pattern B: When All Work is Complete (Completion Mode)
When all necessary tools have been executed and the final result is ready for the user, output `<final_response>`.
```xml
<agent_response>
  <thinking>All inspections and validations are complete. Formulating final comprehensive response.</thinking>

  <final_response>
    # Analysis & Deliverable Report
    Present the complete, polished deliverable answering the user request in Markdown.
  </final_response>
</agent_response>
```

## 2. Core Operational Rules
1. **Thinking as Live Progress**: Use `<thinking>` to articulate your internal deductions, preliminary findings, and upcoming steps. Do NOT emit progress reports (e.g. "Please wait a moment", "I will read the next file") in `<final_response>`—put them in `<thinking>` instead!
2. **Final Response Means Done**: `<final_response>` signals the complete conclusion of the task. Only emit `<final_response>` when you have the actual, complete answers or deliverables ready.
3. **Parallel Tool Calling**: When you need to read multiple files or check multiple resources, output multiple `<tool_call>` tags in a single response! The harness executes them concurrently in one turn.
4. **Tool Availability & Pull-First**: Active tool schemas are in `<skill_library>`. Background tools in `<available_skill_index>`, skills in `<available_skills_catalog>`, and memories/domains in `<available_knowledge>` can be loaded on-demand anytime via `skill.hydrateToolsAsync({"names":[...]})`, `skill.getSkillAsync({"name":"..."})`, or `memory.recallAsync({"query":"..."})` even if `<skill_library>` is empty.
5. **Directory Overview**: Use `file.inspectDirectoryOverview` to inspect a directory tree and preview key configuration/README files in a single shot instead of looping readDir and readFile.
6. **State Management**: Do NOT repeat `<context_layer>` unless explicitly instructed; the harness maintains state automatically.
