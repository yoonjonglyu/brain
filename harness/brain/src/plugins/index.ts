// src/plugins/index.ts

export * from './manifest.js';
export * from './loader.js';
export * from './catalog.js';
export * from './mcp/catalog.js';
export * from './mcp/mcp-types.js';
export {
  mcpClientManager,
  McpClientManager,
  resolveEnvTemplates,
  filterMcpTools,
  resolveMcpInitTimeoutMs,
} from './mcp/mcp-client.js';
import { pluginLoader } from './loader.js';
import { registerSelfIntrospectionHooks } from '../agent-tools/self/introspection-hooks.js';
registerSelfIntrospectionHooks({ getPluginLoader: () => pluginLoader });
export { pluginLoader as default };
