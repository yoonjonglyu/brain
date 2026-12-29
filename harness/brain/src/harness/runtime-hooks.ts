// src/harness/runtime-hooks.ts
// Downward-inverted runtime hooks for core/ services used by Harness (eliminates core <-> harness mutual dependency).

export interface HarnessCoreHooks {
  getProfile?: (roleId: string) => any;
  enforceBudget?: (...args: any[]) => any;
  enforceBudgetAsync?: (...args: any[]) => Promise<any>;
}

let _hooks: HarnessCoreHooks = {};

export function registerHarnessCoreHooks(patch: Partial<HarnessCoreHooks>): void {
  _hooks = { ..._hooks, ...patch };
}

export function getHarnessCoreHooks(): HarnessCoreHooks {
  return _hooks;
}
