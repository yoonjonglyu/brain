// src/plugins/index.ts

export * from './manifest.js';
export * from './loader.js';
export * from './catalog.js';
export * from './mcp/catalog.js';
export * from './mcp/mcp-types.js';
export { mcpClientManager, McpClientManager, resolveEnvTemplates, filterMcpTools } from './mcp/mcp-client.js';
export { pluginLoader as default } from './loader.js';
