# PromptBook System

The `prompts` system is the integration layer that orchestrates the **Role**, **Guardrails**, and **Task Templates** to construct a final prompt for the LLM.

## Directory Structure
```text
prompts/
├── index.js          # PromptBook: Orchestrator class
└── templates/        # Task-specific prompts (.txt)
    └── [task-name].txt
```

## How it works
The `PromptBook` acts as a facade, consuming dependencies from `roles/` and `guard/` to build a clean prompt structure.

- **`compose(role, template, guards, input)`**: The primary method that merges all components into an object compatible with most LLM API structures (`system` + `user` messages).

## Usage
```javascript
const promptBook = require('./prompts');

// Compose a final prompt set
const finalPrompt = promptBook.compose(
  'coder',                // Role key
  'code_refactor',        // Template filename in templates/
  ['safety', 'coding'],   // List of Guardrail filenames
  'async function init() {}' // User input
);

// finalPrompt result:
// {
//   system: "You are a coder... [GUARDRAILS] ...safety rules...",
//   user: "Refactor the following code: ... [USER INPUT] ... async function init() {}"
// }
```

## Adding a New Template
1. Create a new `.txt` file in `prompts/templates/`.
2. Write the task instructions using descriptive text.
3. Call it by filename via `compose()`.

## Why this structure?
- **Context Separation:** By separating `system` (Roles + Guards) from `user` (Templates + Input), you improve LLM instruction following and reduce hallucination.
- **Dependency Injection:** The system relies on existing `roleManager` and `guardManager` logic, maintaining a "Single Source of Truth".
- **Flexibility:** You can swap out a role, add/remove guardrails, or change task templates instantly without modifying core logic.