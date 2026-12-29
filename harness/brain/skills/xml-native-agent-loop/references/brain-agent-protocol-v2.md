# Brain Agent Protocol v2.3.0 Reference

Source: `src/protocol/schema.ts`, `src/protocol/renderers.ts`, `src/protocol/builder.ts`

This is the canonical protocol specification for the XML-Native agent communication loop.
All implementation files in the Brain project MUST conform to this specification.

- **Invariant #1**: `<system>` stays uncompressed and byte-identical across turns and iterations.
- **Invariant #6 (Wire-Boundary XML Only)**: Internal modules exchange pure TypeScript DTOs; XML is serialized/parsed strictly at the LLM I/O boundary.
- **Dynamic Directives (`<user_request><directives>`)**: Includes `<methodology archetype="..." phase="..." ladder="L1&gt;L2&gt;L3">` (from `src/core/methodology/`).
- **Session State (`<user_request><session_state>`)**: Contains `<verified_state>` (`FactLedger`) and `<context_layer>` (legacy `<knowledge_cache>` retired).
- **Verification Feedback (`<system_feedback type="methodology_gate">`)**: Engine-to-model bounce requesting post-mutation verification or honest unverified notice.

## Root Element
```xml
<agent_response>
  <!-- All tags optional, at least ONE action (tool_call / final_response / partial_response / error_response) MUST exist -->
</agent_response>
```

## Tag Definitions

### `<context_layer>` — Persistent State
```xml
<context_layer>
  <chat_summary>Brief conversation summary</chat_summary>
  <working_memory>
    <item>Goal: Analyze protocol schema</item>
    <item>Step 1: Read schema.ts</item>
  </working_memory>
  <active_plan>
    <step id="1" done="false">Inspect schema.ts</step>
    <step id="2" done="false">Verify test suite</step>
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
```
