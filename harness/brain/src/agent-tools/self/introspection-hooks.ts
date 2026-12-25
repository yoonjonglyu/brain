// src/agent-tools/self/introspection-hooks.ts
// Module-scoped downward-inverted registries for read-only self-introspection.
// Breaks upward/cyclic imports from agent-tools/self/inspect-scopes.ts to commands/plugins/mcp/dolls/registry.

export interface SelfIntrospectionHooks {
  getToolRegistry?: () => any;
  getCommandRegistry?: () => any;
  getPluginLoader?: () => any;
  getMcpClientManager?: () => any;
  getDollManager?: () => any;
}

let _hooks: SelfIntrospectionHooks = {};

export function registerSelfIntrospectionHooks(patch: Partial<SelfIntrospectionHooks>): void {
  _hooks = { ..._hooks, ...patch };
}

export function getSelfIntrospectionHooks(): SelfIntrospectionHooks {
  return _hooks;
}

export function clearSelfIntrospectionHooks(): void {
  _hooks = {};
}
