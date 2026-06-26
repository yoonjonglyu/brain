# Model Management System

The `models` system is a centralized configuration-driven architecture. It allows for managing multiple LLM providers and switching models dynamically using static JSON configurations.

## Directory Structure
```text
models/
├── index.js          # ModelManager: Loader and Dispatcher
├── registry.json     # Static configuration: Defines available models and settings
└── providers/        # Adapter implementations for different model providers
    ├── openai.js
    └── anthropic.js
```

## Adding a New Model
1. **Define in registry:** Add the model configuration to `models/registry.json`:
   ```json
   {
     "my-new-model": {
       "provider": "openai",
       "modelName": "gpt-4o",
       "temperature": 0.7
     }
   }
   ```
2. **Implement Provider:** If the provider is new, add a corresponding adapter in `models/providers/`.
3. **Usage:** The system automatically initializes all registered models on startup.

## How it works
The `ModelManager` (in `index.js`) acts as a singleton:
- **Initialization:** Reads `registry.json` and instantiates providers upon load.
- **Active Model:** Keeps track of the `activeModelId` (default is defined in the JSON).
- **Abstraction:** Provides a consistent `generate()` interface, hiding the implementation details of different model APIs from the main application.

## Configuration Schema (`registry.json`)
- `default`: The ID of the model to use by default.
- `models`: A map of model IDs to their specific configurations.
  - `provider`: The filename of the adapter in `providers/`.
  - `modelName`: The actual API model identifier (e.g., `gpt-4o`).
  - `temperature`: Default creativity setting for the model.

## Why Configuration-Driven?
- **No Code Changes:** Switch models or tweak parameters simply by editing a JSON file.
- **Separation of Concerns:** Business logic remains decoupled from specific model API implementations.
- **Maintainability:** Adding or removing models is clean, isolated, and documented in the config.