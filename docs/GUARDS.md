# Guardrail System

The `guards` system enforces constraints on the LLM's behavior, output format, and execution safety.

## Guardrail Files (`config/guards/*.md`)
- `safety.md`: Core system security mandate (Path traversal, forbidden commands, credential masking, jailbreak defense).
- `agent.md`: Brain Agent XML Protocol v2.0.0 specification (`<agent_response>`, `<tool_call>`, etc.).
- `coding.md`: Coding quality and modification integrity rules.

## Adding a Guardrail
1. Create a new `.md` file in `config/guards/` (e.g., `coding.md`).
2. Write rules clearly using Markdown.
3. Access it using `guardManager.getGuard('coding')`.
4. Role-specific additional guards can be configured in `config/harness-policy.json`.

## Usage
```javascript
const guardManager = require('../guards');

// Get a single guard
const safetyRules = guardManager.getGuard('safety');

// Combine multiple guards
const combined = guardManager.getGuards(['safety', 'agent', 'coding']);
```

## Policy Configuration (`config/harness-policy.json`)
- `global_security.forbidden_keywords`: Trigger words for prompt injection or jailbreak attempts.
- `global_security.forbidden_commands`: Destructive commands blocked before execution.
- `input_security`: User input validation rules (max length, jailbreak filtering).
- `role_guardrail_mapping`: Role-specific format requirements and additional guard assignments.