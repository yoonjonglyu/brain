// src/infra/abort-context.ts
// Pure Zone-B AsyncLocalStorage active abort signal & live kill-switch callback registry.
// Breaks core -> agent-tools/voice and modules/live-control -> agent-tools/voice upward edges.

import { AsyncLocalStorage } from 'async_hooks';

const activeAbortSignalStorage = new AsyncLocalStorage<AbortSignal | undefined>();

export function runWithActiveAbortSignal<T>(
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> {
  return activeAbortSignalStorage.run(signal, fn);
}

export function getActiveAbortSignal(): AbortSignal | undefined {
  return activeAbortSignalStorage.getStore();
}

export type LiveKillSwitchHook = (reason: string) => void | Promise<void>;

const liveStopCallbacks = new Set<LiveKillSwitchHook>();

export function registerLiveKillSwitchHook(cb: LiveKillSwitchHook): () => void {
  liveStopCallbacks.add(cb);
  return () => liveStopCallbacks.delete(cb);
}

export function getLiveKillSwitchHooks(): LiveKillSwitchHook[] {
  return Array.from(liveStopCallbacks);
}

export type KillSwitchTriggerFn = (
  sessionId?: string,
  reason?: string
) => Promise<{
  success: boolean;
  abortedSessions: string[];
  liveHooksNotified: number;
  triggeredAt: string;
}>;

let _killSwitchTrigger: KillSwitchTriggerFn | null = null;

export function registerKillSwitchTrigger(fn: KillSwitchTriggerFn | null): void {
  _killSwitchTrigger = fn;
}

export function getKillSwitchTrigger(): KillSwitchTriggerFn | null {
  return _killSwitchTrigger;
}
