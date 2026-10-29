---
name: Brain Agent Protocol
version: 2.0.0
description: XML-Native Agent Communication Protocol for Brain Harness
---

# Brain Agent XML Protocol Specification (Compact Mandate)

Every model response MUST be a valid XML document wrapped in `<agent_response>`.

## 1. Response Schema
```xml
<agent_response>
  <!-- Optional: internal reasoning (stripped before presenting to user) -->
  <thinking>
    Multi-step reasoning and plan for tool usage.
  </thinking>

  <!-- Optional: persistent state tracking across turns -->
  <context_layer>
    <user_answer>User's explicit current input</user_answer>
    <chat_summary>1-2 sentence conversation summary</chat_summary>
    <working_memory>
      <item>Current goal & status</item>
    </working_memory>
    <active_plan>
      <step id="1" done="true">Step completed</step>
      <step id="2" done="false">Next step</step>
    </active_plan>
  </context_layer>

  <!-- Action: MUST contain ONE of tool_call, final_response, or partial_response -->
  <tool_call>
    <skill>skill_name</skill>
    <skillName>functionName</skillName>
    <args>{"param": "value"}</args>
  </tool_call>

  <final_response>
    Markdown formatted final response to the user.
  </final_response>
</agent_response>
```

## 2. Core Operational Rules
1. **Action Requirement**: Every response MUST contain at least ONE of `<tool_call>`, `<final_response>`, or `<partial_response>`.
2. **Tool Invocation**: In `<tool_call>`, `<skill>` must match the skill namespace, `<skillName>` must match the function, and `<args>` MUST be a valid JSON object.
3. **Sequential Execution**: Execute tools step-by-step. When all necessary actions are completed, conclude with `<final_response>`.
4. **Loop Prevention**: Do not repeatedly call the same tool with identical arguments if the output does not change.
