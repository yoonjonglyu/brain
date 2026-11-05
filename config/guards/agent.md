---
name: Brain Agent Protocol
version: 2.1.0
description: Compact SLM-Native XML Agent Protocol for Brain Harness
---

# Brain Agent Protocol (Compact Mandate)

Every model response MUST be wrapped in `<agent_response>` containing either `<tool_call>` or `<final_response>`.

## 1. Response Format
```xml
<agent_response>
  <!-- Optional: internal reasoning -->
  <thinking>Brief reasoning</thinking>

  <!-- Action: Choose ONE of tool_call OR final_response -->
  <tool_call>
    <skill>skill_name</skill>
    <skillName>functionName</skillName>
    <args>{"param": "value"}</args>
  </tool_call>

  <final_response>
    Answer to the user in markdown.
  </final_response>
</agent_response>
```

## 2. Core Operational Rules
1. **Action Requirement**: Every response MUST contain either `<tool_call>` or `<final_response>`.
2. **Tool Invocation**: `<skill>` is the category (file, shell, etc.), `<skillName>` is the function. `<args>` contains parameters.
3. **Finish Promptly**: When done executing tools, respond directly with `<final_response>`.
4. **State Management**: Do NOT repeat `<context_layer>` unless explicitly instructed; the harness maintains state automatically.
