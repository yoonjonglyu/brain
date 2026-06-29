# State Management System

The `state` system is responsible for managing session-based persistence. It allows the LLM and the application to maintain context across different interactions by saving and loading session data as JSON files.

## Directory Structure
```text
state/
└── index.js          # StateManager: Handles session loading, saving, and path management

# Default Data Storage
data/sessions/
└── [sessionId].json  # Individual session state files
```

## Key Features
- **Session Persistence:** Saves the entire session state (history, context, settings) to the disk, ensuring that the AI can resume tasks without losing progress.
- **Dynamic Path Configuration:** The storage directory can be specified during instantiation or changed at runtime.
- **Detailed Session Context:** Provides a rich initial state object to track not just history, but also the current role, active tasks, and system metadata.

## API Reference

### `StateManager` Class

#### `constructor(stateDir)`
- **Description:** Initializes the state manager and ensures the storage directory exists.
- **Arguments:** `stateDir` (Optional) - The path where session files will be stored. Defaults to `../data/sessions` relative to the state directory.

#### `initSession(sessionID)`
- **Description:** Initializes a new session with default values.
- **Arguments:** `sessionId` (String) - Unique identifier for the session.
- **Returns:** `Object` - The new session state object.

#### `loadSession(sessionId)`
- **Description:** Retrieves the state for a given session ID. If no file exists, it returns a detailed initial session object.
- **Arguments:** `sessionId` (String) - Unique identifier for the session.
- **Returns:** `Object` - The session state object.

#### `saveSession(session)`
- **Description:** Persists the current session object to a JSON file.
- **Arguments:** `session` (Object) - The session object to save. Must contain a `sessionId`.

#### `setStateDir(newDir)`
- **Description:** Changes the directory where sessions are stored and ensures the new directory exists.
- **Arguments:** `newDir` (String) - The new path for session storage.

## Session Object Structure

When a new session is initialized, the following structure is created:

```json
{
  "sessionId": "string",
  "status": "initialized",
  "history": [],
  "context": {
    "currentRole": "coder",
    "currentTemplate": "code-generation",
    "activeTask": null
  },
  "metadata": {
    "createdAt": "ISO-8601 timestamp",
    "version": "1.0.0",
    "platform": "node-js"
  },
  "settings": {
    "autoSave": true,
    "debugMode": false
  },
  "lastUpdated": "ISO-8601 timestamp"
}
```

## Usage Example

```javascript
const stateManager = require('./state');

// 1. Load or create a session
const session = stateManager.loadSession('user-123');

// 2. Update session data
session.context.activeTask = 'Implement User Auth';
session.history.push({ role: 'user', content: 'Hello!' });

// 3. Save the session
stateManager.saveSession(session);

// 4. Change storage path if needed
stateManager.setStateDir('./custom/session/path');
```