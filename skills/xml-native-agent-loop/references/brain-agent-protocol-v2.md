# Brain Agent Protocol v2.0.0 Reference

Source: `/e/withc/Documents/coding/brain/agent.md`

This is the canonical protocol specification for the XML-Native agent communication loop.
All implementation files in the Brain project MUST conform to this specification.

## Root Element
```xml
<agent_response>
  <!-- All tags optional but at least ONE action MUST exist -->
</agent_response>
```

## Tag Definitions

### `<context_layer>` — Persistent State
```xml
<context_layer>
  <chat_summary>Brief conversation summary</chat_summary>
  <working_memory>
    <item>Goal: Create hello world function</item>
    <item>Step 1: Write to hello.js</item>
  </working_memory>
  <active_plan>
    <step id="1" done="false">Create hello.js</step>
    <step id="2" done="false">Verify completion</step>
  </active_plan>
</context_layer>
```

### `<thinking>` — Hidden Reasoning
```xml
<thinking>
Internal reasoning never shown to user. Debug log only.
</thinking>
```

### `<tool_call>` — Tool Invocation (Model→Engine)
```xml
<tool_call>
  <skill>file</skill>
  <skillName>writeFileAsync</skillName>
  <args>{"filePath": "hello.js", "data": "console.log('Hello');"}</args>
  <request_id>uuid-v4</request_id>
</tool_call>