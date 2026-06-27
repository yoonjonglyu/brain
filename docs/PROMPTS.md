# PromptBook System

The `prompts` system is the integration layer that orchestrates the **Role**, **Guardrails**, and **Task Templates** to construct a final prompt for the LLM. It facilitates autonomous multi-step reasoning through a standardized tool invocation protocol.

## Directory Structure
```text
prompts/
├── index.js          # PromptBook: Orchestrator class
└── templates/        # Task-specific prompts (.txt)
    └── [task-name].txt
```

## How it works
The `PromptBook` acts as a facade, consuming dependencies from `roles/` and `guards/` to build a clean prompt structure.

- **`compose(role, template, guards, input)`**: Merges components into an object optimized for LLM API structures (`system` + `user` messages).
- **Skill Library Integration**: Automatically maps the `skills` defined in the `role` configuration to provide the LLM with available tools.

## Tool Invocation Protocol (XML)
To perform actions, the model must output the following XML structure strictly:
```xml
<execute_skill>skill_name</execute_skill>
<skillName>methodName</skillName>
<args>{"arg1": "value"}</args>
```

## Advanced Agent Reasoning
The system supports autonomous multi-step execution:
1. **Interception**: `HarnessCore` detects the XML tool invocation.
2. **Context Loop**: Execution results are injected back into the prompt as `[TOOL EXECUTION RESULTS]`.
3. **Sequential Reasoning**: The agent re-evaluates the task based on the results to decide on the next step or final output.

## Usage
```javascript
const promptBook = require('./prompts');

// Compose a final prompt for a multi-step task
const finalPrompt = promptBook.compose(
  'coder',                // Role key
  'code-generation',      // Template filename
  ['safety', 'agent'],    // Guardrail filenames
  'Analyze ./src/main.js and create a summary report.'
);
```

## Adding a New Template
1. Create a new `.txt` file in `prompts/templates/`.
2. Define the workflow, ensuring the model is instructed to follow the **Tool Invocation Protocol**.
3. Call it by filename via `compose()`.

## Why this structure?
- **Context Separation:** Separating `system` (Roles + Guards + Skills) from `user` (Templates + Input + Results) significantly improves instruction following.
- **Dependency Injection:** Relies on centralized `roleManager` and `guardManager` for consistency.
- **Flexibility:** Swapping roles, adding guardrails, or changing task workflows requires zero core logic modifications.