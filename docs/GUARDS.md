# Guardrail System

The `guard` system enforces constraints on the LLM's behavior and output format.

## Adding a Guardrail
1. Create a new `.txt` file in `guard/` (e.g., `coding.txt`).
2. Write the rules clearly in plain text.
3. Access it using `guardManager.getGuard('coding')`.

## Usage
```javascript
const guardManager = require('./guard');

// Get a single guard
const safetyRules = guardManager.getGuard('safety');

// Combine multiple guards
const combined = guardManager.getGuards(['safety', 'coding']);
```