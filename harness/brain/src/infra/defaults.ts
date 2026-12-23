// src/infra/defaults.ts
// Centralized infrastructure defaults (single source of truth across CLI, server, gateway, and config)

export const DEFAULT_SERVER_PORT = 3199;
export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_OPENAI_URL = `${DEFAULT_OLLAMA_BASE_URL}/v1`;
export const DEFAULT_IPC_PIPE_NAME = 'harness-gateway-sock';
