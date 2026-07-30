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

### Turn 2 — Engine Feeds Back Result
```xml
<agent_response>
  <context_layer>
    <chat_summary>User wants to add unit tests for AuthService</chat_summary>
    <working_memory>
      <item>Goal: Achieve 80%+ coverage on src/auth/service.ts</item>
      <item>Step 1 DONE: Read service.ts — 4 public methods found</item>
      <item>Step 2: Write test file with vitest</item>
    </working_memory>
  </context_layer>
  
  <tool_result>
    <request_id>req-1</request_id>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <success>true</success>
    <output>export class AuthService { login() {...} logout() {...} refreshToken() {...} getProfile() {...} }</output>
    <summary>Read service.ts — 142 lines, AuthService class with 4 public methods: login, logout, refreshToken, getProfile</summary>
    <tokens_used>312</tokens_used>
    <execution_ms>18</execution_ms>
  </tool_result>
</agent_response>
```

### Turn 3 — Model Continues
```xml
<agent_response>
  <context_layer>
    <chat_summary>User wants to add unit tests for AuthService</chat_summary>
    <working_memory>
      <item>Goal: Achieve 80%+ coverage on src/auth/service.ts</item>
      <item>Step 1 DONE: Read service.ts — 4 public methods</item>
      <item>Step 2 IN PROGRESS: Writing test file</item>
    </working_memory>
  </context_layer>
  
  <tool_call>
    <skill>file</skill>
    <skillName>writeFileAsync</skillName>
    <args>{"filePath": "/e/withc/Documents/coding/brain/tests/auth/service.test.ts", "data": "import { describe, it, expect } from 'vitest'...\n\ndescribe('AuthService', () => {\n  it('login succeeds with valid credentials', async () => {...})\n  it('login fails with invalid password', async () => {...})\n  ...\n})"}</args>
    <request_id>req-2</request_id>
</agent_response>
```

### Turn 4 — Final Response
```xml
<agent_response>
  <context_layer>
    <chat_summary>Added unit tests for AuthService — 4 methods covered</chat_summary>
    <working_memory>
      <item>Goal: Achieve 80%+ coverage on src/auth/service.ts — DONE</item>
    </working_memory>
  </context_layer>
  <final_response>
## ✅ Unit Tests Added for AuthService

**Coverage:** 87% (statements), 82% (branches), 90% (functions)

### Test File: `tests/auth/service.test.ts`
- `login()` — 3 cases (success, invalid password, user not found)
- `logout()` — 2 cases (valid token, expired token)
- `refreshToken()` — 2 cases (valid, invalid/expired)
- `getProfile()` — 2 cases (found, not found)

Run with: `pnpm test tests/auth/service.test.ts`
  </final_response>
</agent_response>
```

---

## Validation Rules (Zod Schema)

```typescript
// guards/agent-schema.ts
import { z } from 'zod';

export const ToolCallSchema = z.object({
  skill: z.string().min(1),
  skillName: z.string().min(1),
  args: z.record(z.any()),
  request_id: z.string().optional(),
});

export const ToolResultSchema = z.object({
  request_id: z.string(),
  skill: z.string(),
  skillName: z.string(),
  success: z.boolean(),
  output: z.string().optional(),
  summary: z.string().min(1), // MANDATORY
  error: z.string().optional(),
  tokens_used: z.number(),
  execution_ms: z.number().optional(),
});

export const ContextLayerSchema = z.object({
  chat_summary: z.string().optional(),
  working_memory: z.array(z.string()).optional(),
  active_plan: z.array(z.object({
    id: z.string(),
    done: z.boolean(),
    description: z.string(),
  })).optional(),
});

export const AgentResponseSchema = z.object({
  context_layer: ContextLayerSchema.optional(),
  thinking: z.string().optional(),
  tool_call: ToolCallSchema.optional(),
  tool_result: ToolResultSchema.optional(),  // Engine -> Model only
  final_response: z.string().optional(),
  partial_response: z.string().optional(),
  error_response: z.object({
    code: z.string(),
    message: z.string(),
    retry_with: ToolCallSchema.optional(),
  }).optional(),
}).refine(
  (data) => data.tool_call || data.final_response || data.partial_response || data.error_response,
  { message: "At least one of tool_call, final_response, partial_response, error_response required" }
);

export type AgentResponse = z.infer<typeof AgentResponseSchema>;
```

---

## Engine Loop Contract

| Input (Engine -> Model) | Output (Model -> Engine) |
|------------------------|-------------------------|
| `<agent_response>` with `context_layer` + optional `tool_result(s)` | `<agent_response>` with **exactly one** of: `tool_call`, `final_response`, `partial_response`, `error_response` |

**Invariant:** Model never sends `tool_result`. Engine never sends `tool_call`.

---

## Migration Notes (v1 -> v2)

| Old (`agent.md` v1) | New (v2) |
|---------------------|----------|
| `<execute_skill>` | `<tool_call>` |
| `<skillName>` | `<skillName>` (inside `<tool_call>`) |
| `<args>` | `<args>` (inside `<tool_call>`) |
| `<final_response>` | `<final_response>` + `<partial_response>` |
| No context layer | `<context_layer>` with `chat_summary`, `working_memory`, `active_plan` |
| No thinking tag | `` (hidden) |
| No tool result format | `<tool_result>` with **mandatory `summary`** |
| No error handling | `<error_response>` with retry hints |
| Regex parsing in engine | Zod schema validation (`guards/agent-schema.ts`) |