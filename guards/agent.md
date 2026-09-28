---
- name: Brain Agent Protocol
- version: 2.0.0
- description: XML-Native Agent Communication Protocol for Brain Harness
---

# Brain Agent XML Protocol Specification

## Overview
This document defines the **single XML schema** governing all LLM <-> Harness communication.
Every model response MUST be a valid `<agent_response>` document.
The engine loop parses, validates, executes tools, and feeds back results as XML.

---

## Root Element

```xml
<agent_response>
  <!-- All top-level tags are optional but at least ONE of tool_call/final_response/partial_response MUST exist -->
</agent_response>
```

---

## Tag Reference

### 1. `<context_layer>` — Persistent Agent State
**When:** Every turn (both request -> model, and model -> engine)
**Purpose:** Maintains long-term state across iterations without blowing context window.

```xml
<context_layer>
  <user_answer>go</user_answer>
  <chat_summary>User wants to refactor auth module; decided to use JWT + refresh tokens</chat_summary>
  <working_memory>
    <item>Goal: Migrate src/auth to TypeScript</item>
    <item>Step 3/5: Update token refresh logic</item>
    <item>Blocker: Need to check existing test coverage first</item>
  </working_memory>
  <active_plan>
    <step id="1" done="true">Analyze current auth flow</step>
    <step id="2" done="true">Write integration tests</step>
    <step id="3" done="false">Refactor token refresh</step>
    <step id="4" done="false">Add TypeScript types</step>
    <step id="5" done="false">Run full test suite</step>
  </active_plan>
</context_layer>
```

| Child | Required | Description |
|-------|----------|-------------|
| `user_answer` | yes | user current input.**very important** |
| `chat_summary` | No | 1-2 sentence conversation summary (updated each turn) | 
| `working_memory` | No | Bullet list of current task state, blockers, decisions |
| `active_plan` | No | Structured plan with step IDs + completion status |


**Engine Behavior:**
- On **request**: Injects current session's `context_layer` into prompt
- On **response**: Extracts & persists to session state (overwrites previous)

---

### 2. `<thinking>` — Internal Reasoning (Hidden from User)
**When:** Model needs to reason before acting
**Purpose:** Chain-of-thought scratchpad. **Never shown to user.**

```xml
<thinking>
User asked to "fix the bug". The error log shows TypeError at line 42.
But the actual issue is likely the missing null check on user.profile.
I should first read the file to confirm, then apply the fix.
</thinking>
```

**Engine Behavior:** Stripped before any user-facing output. Logged at debug level only.

---

### 3. `<tool_call>` — Request Tool Execution
**When:** Model needs external capability (file I/O, shell, API, etc.)
**Purpose:** Structured tool invocation. **Must have matching `<skillName>` + `<args>`.**

```xml
<tool_call>
  <skill>file</skill>
  <skillName>readFileAsync</skillName>
  <args>{"filePath": "/e/withc/Documents/coding/brain/src/auth.ts"}</args>
  <request_id>req-1724000001-abc</request_id>  <!-- optional, for async tracking -->
<tool_call>
```

| Child | Required | Description |
|-------|----------|-------------|
| `skill` | Yes | Skill namespace (e.g., `file`, `shell`, `web`, `github`) |
| `skillName` | Yes | Function name in camelCase (e.g., `readFileAsync`, `execAsync`) |
| `args` | Yes | JSON object — **must be valid JSON** |
| `request_id` | No | UUID for async/correlation tracking |

**Engine Behavior:**
1. Validates skill exists in `skillbookManager`
2. Executes `skillbookManager.run(skill, skillName, args)`
3. Returns `<tool_result>` with **mandatory `summary`** field

---

### 4. `<tool_result>` — Tool Execution Result (Engine -> Model Only)
**When:** Engine feeds back tool outcome
**Purpose:** Structured result with **mandatory summary** for context compression.

```xml
<tool_result>
  <request_id>req-1724000001-abc</request_id>
  <skill>file</skill>
  <skillName>readFileAsync</skillName>
  <success>true</success>
  <output>export const auth = { login: ..., logout: ... }</output>
  <summary>Read auth.ts — 142 lines, exports AuthService class with 4 public methods</summary>
  <tokens_used>312</tokens_used>
  <execution_ms>18</execution_ms>
</tool_result>
```

| Child | Required | Description |
|-------|----------|-------------|
| `request_id` | Yes | Matches originating `<tool_call>` |
| `skill` | Yes | Skill namespace |
| `skillName` | Yes | Function name |
| `success` | Yes | Boolean |
| `output` | No | Raw output (large payloads) |
| `summary` | **YES** | **Mandatory 1-line summary** — engine compresses output to this |
| `error` | No | Error message if failed |
| `tokens_used` | Yes | Token cost of this tool call |
| `execution_ms` | No | Latency |

**Engine Behavior:** Model **never** sends this. Engine generates it after every tool execution.

---

### 5. `<final_response>` — Task Complete (Shown to User)
**When:** All work done, ready to present to user



```xml
<final_response>
## ✅ Refactor Complete

Updated `src/auth/service.ts` to TypeScript with strict types.
All 47 tests pass. Coverage: 91%.
</final_response>
```

**Engine Behavior:** Terminates loop, returns content to user interface.

---

### 6. `<partial_response>` — Streaming / Progress Update
**When:** Long-running task, want to show progress in real-time

```xml
<partial_response>
⏳ Running test suite... 23/47 tests passed so far.
</partial_response>
```

**Engine Behavior:** Immediately forwarded to UI (WebSocket, CLI spinner, etc.). Loop continues.

---

### 7. `<error_response>` — Validation / Execution Failure
**When:** Schema violation, tool not found, execution error, max retries

```xml
<error_response>
  <code>SCHEMA_VIOLATION</code>
  <message>Missing required field: tool_call.skillName</message>
  <retry_with>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "/path/to/file"}</args>
  </retry_with>
</error_response>
```

| Child | Required | Description |
|-------|----------|-------------|
| `code` | Yes | `SCHEMA_VIOLATION`, `TOOL_NOT_FOUND`, `TOOL_EXECUTION_FAILED`, `MAX_RETRIES_EXCEEDED` |
| `message` | Yes | Human-readable detail |
| `retry_with` | No | Suggested corrected `<tool_call>` |

**Engine Behavior:** Logs error, injects `<retry_with>` as next input, continues loop.

---

## Complete Example: Multi-Step Task

### Turn 1 — Model Response
```xml
<agent_response>
  <context_layer>
    <chat_summary>User wants to add unit tests for AuthService</chat_summary>
    <working_memory>
      <item>Goal: Achieve 80%+ coverage on src/auth/service.ts</item>
      <item>Step 1: Read source file to understand methods</item>
    </working_memory>
  </context_layer>
  
  <thinking>
  Need to first read the source file to see what methods exist, then write tests.
  </thinking>
  
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "/e/withc/Documents/coding/brain/src/auth/service.ts"}</args>
    <request_id>req-1</request_id>
</agent_response>
```
[AGENT REASONING AND TOOL-USE POLICY]
1. Multi-Step Execution: You are capable of multi-step planning. If a task requires multiple tool calls (e.g., read file -> analyze -> write file), execute them sequentially.
2. Logical Flow:
   - If the task is not completed, identify the next required tool call.
   - If the task is completed based on tool results, provide the final answer clearly.
   - If a tool execution fails, describe the error and attempt a fix or inform the user.
3. Loop Prevention: Do not repeatedly call the same tool with the same arguments if the previous result was the same. Break the loop and provide a final answer or explain the deadlock.