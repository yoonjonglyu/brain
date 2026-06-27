# Logging System

The logging system provides a centralized way to track application events, tool executions, and errors. It supports file-based persistence and console output, with customizable storage locations.

## Directory Structure
```text
log/
└── index.js          # Logger implementation
```

## Usage
### 1. Initialization
You should initialize the logger once at the application's entry point (e.g., `main.js`) to define the log storage path:

```javascript
const logger = require('./log');
const path = require('path');

// Initialize with a custom path
logger.init(path.join(__dirname, 'logs', 'app.log'));
```

### 2. Logging Levels
Use the appropriate method based on the severity of the event:

| Method | Level | Use Case |
| :--- | :--- | :--- |
| `logger.info(msg, data)` | INFO | General application flow tracking. |
| `logger.warn(msg, data)` | WARN | Potential issues that don't stop execution. |
| `logger.error(msg, data)` | ERROR | Critical failures or exceptions. |
| `logger.debug(msg, data)` | DEBUG | Verbose information for troubleshooting. |

## How it works
- **Dynamic Pathing:** The `init(path)` method ensures the directory exists (`recursive: true`) before logging starts.
- **Persistence:** Logs are appended to the file, and errors are highlighted in the console using `console.error`.
- **Structured Data:** The `data` parameter accepts objects, which are automatically serialized to JSON for better machine readability.

## Best Practices
- **Consistent Logging:** Always log significant LLM tool calls (inputs and outputs) using `info`.
- **Error Trapping:** Always use `logger.error` in `catch` blocks when a skill or model execution fails.
- **Contextual Data:** Include relevant metadata (like `modelId`, `skillName`, or `args`) in the `data` parameter to make debugging easier.