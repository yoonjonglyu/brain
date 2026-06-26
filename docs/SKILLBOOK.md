# Skillbook System

The `skillbook` system is a modular architecture designed to expose internal functionality to LLMs via function calling. Each "skill" acts as a standalone tool with its own implementation and metadata.

## Directory Structure
```text
skillbook/
├── index.js          # Main entry point: aggregates and exports all skills
└── [skill-name]/     # Individual skill module
    ├── index.js      # Implementation (exported functions)
    └── skill.json    # Metadata for LLM (function descriptions & JSON Schema)
```

## Adding a New Skill
1. Create a new directory under `skillbook/`.
2. Implement your logic in `index.js` and `export` the functions.
3. Create `skill.json` using **JSON Schema** for parameters:
   ```json
   {
     "name": "skill-name",
     "description": "Short description of the skill.",
     "functions": [
       {
         "name": "functionName",
         "description": "Description of the function.",
         "parameters": {
           "type": "object",
           "properties": {
             "argName": { "type": "string" }
           },
           "required": ["argName"]
         }
       }
     ]
   }
   ```
4. The system automatically registers the skill through `index.js`.

## How it works
The central `index.js` uses dynamic loading to scan the `skillbook/` directory. It merges the implementation (`index.js`) with the metadata (`skill.json`), creating a unified interface:

- `skills[dir].execute`: Contains the imported module functions.
- `skills[dir].functions`: Contains the schema definitions for LLM tool calling.

### Why JSON Schema?
- **Compatibility:** Standardized format for OpenAI and other LLM API function calling.
- **Precision:** Explicitly defines required parameters, reducing hallucination.
- **Scalability:** New features are added without modifying the core system.