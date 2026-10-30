---
name: xml-native-agent-loop
version: 1.0.0
description: Implementation patterns for XML-Native agent communication loops (Brain Harness v2.0 protocol). Covers schema definition, validation, parsing, engine loop, harness integration, and model manager initialization.
tags:
  - xml-protocol
  - agent-loop
  - harness
  - zod-schema
  - brain-project
---

# XML-Native Agent Loop Implementation Skill

## Overview
This skill covers the complete implementation of an XML-Native agent communication loop following the Brain Agent Protocol v2.0.0. It provides patterns for:
- Single-source Zod schema definitions (`agent-schema.js`)
- XML parsing with fast-xml-parser + regex fallback
- Validation interceptors with direction invariants
- Engine loop: Reasoning → Action → Observation
- Harness core integration with retry/feedback
- Model manager async initialization

## Trigger Conditions
- Building or refactoring an agent system to use structured XML I/O
- Implementing ReAct-style loops with schema validation
- Migrating from free-text + regex parsing to schema-driven XML

## Core Architecture

### 1. Single Source of Truth: `guards/agent-schema.js`
```
guards/agent-schema.js (MASTER)
├── Zod Schemas (ToolCall, ToolResult, ContextLayer, AgentResponse)
├── Parsing (parseAgentXml, parseToolCall, parseToolResult, etc.)
├── Validation (safeValidateAgentResponse, validateAgentResponse)
├── Building (serializeAgentResponse, buildToolResultXml, etc.)
└── Utilities (escapeXml, safeCDATA, detectActionType)
```

**All other components import from this file only.**

### 2. Protocol Tags (v2.0)
| Tag | Direction | Purpose |
|-----|-----------|---------|
| `<context_layer>` | Both | Persistent state (chat_summary, working_memory, active_plan) |
| `<thinking>` | Model→Engine | Hidden reasoning (never shown to user) |
| `<tool_call>` | Model→Engine | Tool invocation (skill, skillName, args, request_id) |
| `<tool_result>` | Engine→Model | **Engine only** - MANDATORY `summary` for compression |
| `<final_response>` | Model→Engine | Task complete, terminates loop |
| `<partial_response>` | Model→Engine | Streaming progress |
| `<error_response>` | Engine→Model | Validation/execution failure with `retry_with` hint |

### 3. Direction Invariants (Enforced by Schema + Interceptor)
- **Model → Engine**: MUST have exactly ONE of `tool_call`, `final_response`, `partial_response`, `error_response`
- **Engine → Model**: Generates `tool_result` — Model NEVER sends this
- `AgentResponseSchema.refine()` enforces the invariant

## Implementation Patterns

### Harness Core (`harness/index.js`)
```javascript
async execute(roleId, templateId, userInput, history = [], contextLayer = null) {
  // 1. Compose prompt with protocol spec + contextLayer
  const currentPrompt = promptBook.compose(roleId, templateId, guards, userInput, contextLayer);
  
  // 2. Ensure model manager initialized
  await modelManager.ensureInit();
  
  // 3. Generate + Validate loop
  while (retryCount <= maxRetries) {
    const rawOutput = await modelManager.generate(currentPrompt.user, { system: currentPrompt.system });
    const validation = safeValidateAgentResponse(rawOutput);
    
    if (validation.success) return validation.data; // Parsed AgentResponse
    
    // Feedback loop with structured error
    currentPrompt = this._composeFeedbackPrompt(currentPrompt, rawOutput, validation.error?.message);
    retryCount++;
  }
}
```

### Engine Loop (`app/engine.js`)
```javascript
async _runStep(session, input, history, stats) {
  while (true) {
    const output = await harnessCore.execute(role, template, input, history, contextLayer);
    const validation = safeValidateAgentResponse(output);
    
    if (!validation.success) {
      input = this._buildCorrectionPrompt(validation.error);
      continue;
    }
    
    const parsed = validation.data;
    
    if (parsed.tool_call) {
      const toolResultXml = await executeToolCall(parsed.tool_call); // Uses agent-schema.js
      const toolResult = parseToolResult(toolResultXml);
      input = this._buildToolFeedback(toolResult); // Next turn input
      continue;
    }
    
    if (parsed.final_response) return this._formatResponse(parsed.final_response, stats);
    if (parsed.partial_response) { input = '[CONTINUE]'; continue; }
    if (parsed.error_response) { input = this._buildErrorRetryPrompt(parsed.error_response); continue; }
    
    input = '[SYSTEM] No valid action detected...';
  }
}
```

### Model Manager (`models/index.js`) - Critical: Async Init
```javascript
constructor() {
  this.models = new Map();
  this.config = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry.json'), 'utf8'));
  this._initPromise = this._init(); // Start immediately
}

async _init() {
  await Promise.all(
    Object.entries(this.config.models).map(async ([id, settings]) => {
      const provider = require(`./providers/${settings.provider}`);
      this.models.set(id, new provider(settings));
    })
  );
  this.activeModelId = this.config.default; // MUST match registry key exactly
}

async ensureInit() { return this._initPromise; }

async generate(prompt, options) {
  await this._initPromise; // ALWAYS await before use
  const model = this.models.get(this.activeModelId);
  if (!model) throw new Error(`Model ${this.activeModelId} not initialized`);
  return await model.generate(prompt, options);
}
```

### Registry Key Matching (`models/registry.json`)
```json
{
  "default": "gemma4-31b",  // <-- Key name, NOT display name
  "models": {
    "gemma4-31b": { "provider": "google", "modelName": "gemma-4-31b-it", "temperature": 0.5 }
  }
}
```
**Pitfall**: `default` must be the **key** (`gemma4-31b`), not the display name (`Gemma 4 31B`).

## Common Pitfalls & Fixes

| Issue | Root Cause | Fix |
|-------|------------|-----|
| `Model X not initialized` | `activeModelId` is display name, not key | Ensure `registry.json` default = key name |
| `Cannot read generate of undefined` | Harness calls before `ensureInit()` | Add `await modelManager.ensureInit()` in harness |
| Schema validation fails on `<args>` | Args must be JSON string, not object | `args: z.string()` in schema; stringify in builder |
| `tool_result` from model | Model incorrectly sends tool_result | Interceptor rejects; engine generates it |
| Path confusion `/e/` vs `C:\\e\\` | WSL mount points | Use `/e/withc/...` consistently; they're the same file |
| UUID missing | `app/tool.js` uses `uuid` | `pnpm add uuid` |
| Skill args wrong order | `Object.values(args)` ignores param order | Use manifest `parameters.properties` key order in `skillbook/index.js` |
| Harness retry loop timeout | Model keeps producing invalid XML | Add backoff + structured error feedback in `_composeFeedbackPrompt` |

## File Structure (Brain Project)
```
brain/
├── agent.md                    # Protocol specification v2.0
├── guards/
│   ├── agent-schema.js         # MASTER: Zod + parse + build
│   └── output-interceptor.js   # Validation + direction rules
├── app/
│   ├── engine.js               # XML-Native loop (imports from agent-schema)
│   └── tool.js                 # Convenience re-exports from agent-schema
├── harness/
│   └── index.js                # execute() returns Parsed AgentResponse
├── prompts/
│   └── index.js                # compose(role, template, guards, input, contextLayer)
├── models/
│   ├── index.js                # ModelManager with _initPromise + ensureInit()
│   ├── registry.json           # default = key name
│   └── providers/
│       ├── google.js           # GoogleGenAI (config passed directly)
│       └── nvidia.js           # OpenAI-compatible (config passed directly)
└── roles/
    └── index.js                # Directory-name-based role loading
```

## Verification Checklist
- [ ] `node -c` passes on all modified files
- [ ] `harness.execute()` returns parsed `AgentResponse` object
- [ ] `safeValidateAgentResponse()` validates schema + direction rules
- [ ] Engine loop: tool_call → executeToolCall → tool_result → feedback → continue
- [ ] Model manager initializes all providers before first `generate()`
- [ ] Registry default matches a model key exactly

## Related Skills
- `autonomous-ai-agents/hermes-agent` — For Hermes configuration
- `software-development/test-driven-development` — For validation-first approach