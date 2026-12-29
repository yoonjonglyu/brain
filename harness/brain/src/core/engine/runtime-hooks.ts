// src/core/engine/runtime-hooks.ts
// Downward-inverted runtime hooks so core/engine/* never imports optional modules/* directly
// (Invariant #6 & Two-Zone Boundary Rule 4: Zero Core -> Optional Module direct coupling).

export interface EngineDesktopHooks {
  isKillSwitchEngaged: () => boolean;
  isDesktopTool: (toolName: string) => boolean;
  runDesktopOperation: <T>(owner: string, toolName: string, fn: () => Promise<T>) => Promise<T>;
}

export interface EngineRsiHooks {
  startDiagnosisObserver: () => void;
}

export type EngineActivityEmitter = (sessionId: string, signal: any) => void;

let desktopHooks: EngineDesktopHooks = {
  isKillSwitchEngaged: () => false,
  isDesktopTool: () => false,
  runDesktopOperation: (_owner, _toolName, fn) => fn(),
};

let rsiHooks: EngineRsiHooks = {
  startDiagnosisObserver: () => {},
};

let activityEmitter: EngineActivityEmitter = () => {};

export function registerEngineDesktopHooks(hooks: Partial<EngineDesktopHooks>): void {
  desktopHooks = { ...desktopHooks, ...hooks };
}

export function getEngineDesktopHooks(): EngineDesktopHooks {
  return desktopHooks;
}

export function registerEngineRsiHooks(hooks: Partial<EngineRsiHooks>): void {
  rsiHooks = { ...rsiHooks, ...hooks };
}

export function getEngineRsiHooks(): EngineRsiHooks {
  return rsiHooks;
}

export function registerEngineActivityEmitter(fn: EngineActivityEmitter): void {
  activityEmitter = fn;
}

export function getEngineActivityEmitter(): EngineActivityEmitter {
  return activityEmitter;
}
