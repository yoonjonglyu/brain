# Configuration System

The `config` system provides a unified interface for environment-specific settings and application parameters.

## Usage
```javascript
const config = require('./config');

const apiKey = config.get('keys.openai');
const logDir = config.get('paths.logs');
```

## Adding New Configs
1. Define the key in `config/index.js`.
2. Add the corresponding environment variable to `.env`.