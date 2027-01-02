// src/kernel/introspection-hooks.ts
// Pure Layer-0 downward-inverted registries for read-only self-introspection.
// Eliminates agent-tools <-> modules and upward cyclic imports into agent-tools/self/.

export interface SelfIntrospectionHooks {
  getToolRegistry?: () => any;
  getCommandRegistry?: () => any;
  getPluginLoader?: () => any;
  getMcpClientManager?: () => any;
  getDollManager?: () => any;
  getActionDeck?: () => any;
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
