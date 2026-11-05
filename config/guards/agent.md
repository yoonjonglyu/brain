---
name: Brain Agent Protocol
version: 2.2.0
description: Compact SLM-Native XML Agent Protocol with Parallel Tool Calling
---

# Brain Agent Protocol (Compact Mandate)

Every model response MUST be wrapped in `<agent_response>` containing either `<tool_call>` (one or more) or `<final_response>`.

## 1. Response Format
```xml
<agent_response>
  <!-- Optional: internal reasoning -->
  <thinking>Brief reasoning</thinking>

  <!-- Action: One or multiple tool_call tags in parallel -->
  <tool_call>
    <skill>skill_name</skill>
    <skillName>functionName</skillName>
    <args>{"param": "value"}</args>
  </tool_call>
  <!-- Optional: additional parallel tool calls -->
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "package.json"}</args>
  </tool_call>

  <final_response>
    Answer to the user in markdown.
  </final_response>
</agent_response>
```

## 2. Core Operational Rules
1. **Action Requirement**: Every response MUST contain either `<tool_call>` (or multiple `<tool_call>`s) OR `<final_response>`.
2. **Parallel Tool Calling**: When you need to read multiple files or check multiple resources, output multiple `<tool_call>` tags in a single response! The harness executes them concurrently in one turn.
3. **Directory Overview**: Use `file.inspectDirectoryOverview` to inspect a directory tree and preview key configuration/README files in a single shot instead of looping readDir and readFile.
4. **Tool Invocation**: `<skill>` is the category (file, shell, etc.), `<skillName>` is the function. `<args>` contains parameters.
5. **Finish Promptly**: When done executing tools, respond directly with `<final_response>`.
6. **State Management**: Do NOT repeat `<context_layer>` unless explicitly instructed; the harness maintains state automatically.
