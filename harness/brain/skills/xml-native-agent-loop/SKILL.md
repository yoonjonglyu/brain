---
name: xml-native-agent-loop
version: 2.2.2
description: Validate, inspect, and maintain the Brain XML-Native Protocol v2.3.0, schema, output interceptor, and harness loop (check live runtime via self.describeCapabilitiesAsync).
tools: [self, file, editor, shell]
tags: [xml-protocol, agent-loop, harness, schema, interceptor, protocol]
---

# XML-Native Agent Loop Implementation Skill

## Overview
This skill documents the Brain Agent v2.0 XML-Native TypeScript architecture:
- Single-source Zod schema definitions (`src/protocol/schema.ts`)
- XML parsing & serialization with `fast-xml-parser` (`src/protocol/parser.ts`)
- Streaming/post-generation validation & guardrails (`src/guards/output-interceptor.ts`)
- ReAct Engine loop & Loop Breaker (`src/core/engine/agent-loop.ts`)
- Harness execution & retry feedback (`src/harness/index.ts`)
- Elastic Context Router & Prompt Composer (`src/core/context/context-router.ts`, `src/prompts/index.ts`)

## Trigger Conditions
- Debugging or extending XML tag schemas (`<agent_response>`, `<tool_call>`, `<final_response>`, `<context_layer>`)
- Inspecting harness guardrail rejections (`HarnessGuardrailError`) or Loop Breaker behavior
- Auditing tool parameter resolution (`src/agent-tools/index.ts`, `src/agent-tools/builtins.ts`)

## Core Architecture (v2.0 TypeScript)

### 1. Protocol Schema & Parser (`src/protocol/`)
```
src/protocol/
├── schema.ts   # MASTER: Zod Schemas (ToolCall, ToolResult, ContextLayer, AgentResponse)
└── parser.ts   # parseAgentXml, safeValidateAgentResponse, escapeXml, safeCDATA
```

### 2. Protocol Tags & Direction Invariants
| Tag | Direction | Purpose |
|-----|-----------|---------|
| `<agent_response>` | Model → Engine | **Model output wrapper only** — Harness feedback never reuses `<agent_response>` |
| `<tool_feedback>` | Engine → Model | **Engine only** — Wraps `<tool_result id="...">` batch + next-step `<instruction>` |
| `<system_feedback>` | Engine → Model | **Engine only** — Schema violation, no-action, partial-ack, guardrail interception, `methodology_gate` verification bounce |
| `<pull_catalog>` | Engine → Model | Unified Pull-First index (`<tools>`, `<skills>`, `<memory>`) inside `<user_request>` |
| `<directives>` | Engine → Model | Turn directives (`<response_language>`, `<execution_policy>`, `<methodology>`, `<domain_lessons>`) |
| `<memory_context>` | Engine → Model | Memory & scene (`<long_term_memory>`, `<current_scene>`, `<profile_context>`) |
| `<session_state>` | Engine → Model | Active work state (`<verified_state>`, `<context_layer>`) |
| `<thinking>` | Model → Engine | Plain-text reasoning (streamed live; never nest XML tags inside) |
| `<tool_call>` | Model → Engine | Tool invocation (`<skill>`, `<skillName>`, `<args>`, optional `<request_id>`) |
| `<tool_result>` | Engine → Model | **Engine only** — Model must NEVER emit `<tool_result>` |
| `<final_response>` | Model → Engine | Task complete, terminates the agent loop |
| `<partial_response>` | Model → Engine | Streaming progress |
| `<error_response>` | Model → Engine | Validation/execution failure notice |

- **Canonical `<tool_call>` format**:
```xml
<tool_call>
  <skill>file</skill>
  <skillName>readFileAsync</skillName>
  <args>{"filePath": "src/protocol/schema.ts"}</args>
</tool_call>
```
- **Invariant**: `<args>` MUST be a valid JSON object string matching the parameters declared in `src/agent-tools/<skill>/skill.json`.

### 3. Repository File Structure (`src/`)
```
src/
├── protocol/
│   ├── schema.ts                # Zod schemas + direction invariants
│   ├── parser.ts                # XML parsing utilities
│   ├── builder.ts               # Outbound wire-boundary feedback XML builders (incl. methodology_gate)
│   └── renderers.ts             # Pure DTO -> XML renderers (incl. <methodology>)
├── guards/
│   ├── output-interceptor.ts    # Validates XML + <tool_call> against guardrails
│   └── path-guard.ts            # Path traversal, symlink, ADS, secret file isolation
├── harness/
│   └── index.ts                 # Harness retry/feedback loop around model generation
├── core/
│   ├── engine/
│   │   ├── agent-loop.ts        # ReAct iteration loop + consecutive breach Loop Breaker
│   │   └── methodology-loop-bridge.ts # Methodology state, bio-reflex & CompletionGate hook
│   ├── methodology/             # Zone B dynamic KV archetype classifier, playbooks & gate
│   ├── context/context-router.ts# Tier 0/1/2 adaptive routing & skill selection
│   └── skills/skill-loader.ts   # Standard SKILL.md loader & catalog builder
├── prompts/
│   └── index.ts                 # PromptBook XML composer
└── agent-tools/
    ├── index.ts                 # Built-in & dynamic tool registry
    ├── builtins.ts              # Tool parameter schemas & alias normalization
    └── <tool>/skill.json        # Built-in atomic tool manifests (query live list via self.describeCapabilitiesAsync('tools'))
```

> **Freshness note**: Always call `self.describeCapabilitiesAsync()` or `self.readHarnessDocAsync({"topic": "brain"})` for the live version, tool count, slash commands, Dolls, RSI, Backup, and OpenAI API gateway architecture rather than assuming static text is current.

## Runtime invariants
- **Wire-Boundary XML Only (Invariant #6)**: Internal modules (engine loop, dispatcher, history, compactor, runner, chronicle, methodology) MUST pass and store pure typed objects/DTOs (`TurnInput`/`TurnFeedbackPayload`, `toolMeta`/`summaryMeta`, `ChronicleSnapshot`, `MethodologyDirectiveDto`) rather than raw XML strings. XML serialization happens strictly at the LLM outbound boundary (`PromptBook.compose()` + `protocol/renderers.ts` + `protocol/builder.ts`), and XML parsing happens strictly at the LLM inbound boundary (`protocol/parser.ts`).
- Hydration is schema visibility, not execution authorization. Canonical names such as `web.searchWebAsync` can be mounted; use the live tool catalog rather than inventing aliases. Expired hydration stays absent across all iterations.
- Only independent read-only calls run in parallel. Mixed/unknown effects execute in declared order; do not assume a subsequent mutation can safely depend on an unverified result.
- Pure greeting prompts omit filesystem paths; tool-enabled prompts retain authoritative runtime paths.
- Explicit HITL claims are persisted before the tool runs. An uncertain execution marker requires external outcome verification, not an automatic repeat.

## Verification Workflow
Run the TypeScript build and full hermetic test suite using `shell.executeCommandAsync`:
```bash
pnpm build
pnpm test
```
