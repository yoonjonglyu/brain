# Role System

The `roles` system manages the personas and personas' instructions for the LLM. By centralizing roles as JSON configurations, you ensure consistent behavior across different tasks.

## Directory Structure
```text
src/roles/
└── index.ts          # RoleManager: Loader and validator for role configurations
config/roles/         # External role definitions
├── coder.json
├── designer.json
├── manager.json
└── tester.json
```

## Adding a New Role
1. Create a new `[role-name].json` file in `config/roles/` (e.g., `analyst.json`).
2. Define the role structure:
   ```json
   {
     "name": "analyst",
     "instruction": "You are a senior data analyst. Interpret data with critical thinking.",
     "context": "Focus on identifying trends and anomalies.",
     "skills": [
       "file",
       "shell"
     ]
   }
   ```

## Usage
```javascript
const roleManager = require('./roles');

// Get the full role object
const coderRole = roleManager.getRole('coder');
console.log(coderRole.instruction);

// Get just the instruction string
const instruction = roleManager.getInstruction('coder');
```

## How it works
- **JSON Serialization:** Uses JSON files to store instructions, allowing for complex metadata (like `context`, `skills`) alongside the core `instruction`.
- **Modularity:** Each role is isolated, making it easy to swap personas based on the task (e.g., switching from 'Coder' to 'Reviewer').
- **Separation:** Keeps the persona logic out of your main codebase, allowing non-developers to edit role behaviors easily.

## Best Practices
- **Atomic Instructions:** Keep the `instruction` field focused on the specific behavior of the role.
- **Contextual Meta:** Use the `context` field to store environmental rules or style guides that the role should follow.
- **Skills:** Use the `skills` field to store the skills that the role has.