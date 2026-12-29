// apps/live-control/src/kill-switch.ts
// Standalone emergency kill-switch callback registry for @ryuis-brain/live-control

export type LiveKillSwitchHook = (reason: string) => void | Promise<void>;

const liveStopCallbacks = new Set<LiveKillSwitchHook>();

export function registerLiveKillSwitchHook(cb: LiveKillSwitchHook): () => void {
  liveStopCallbacks.add(cb);
  return () => {
    liveStopCallbacks.delete(cb);
  };
}

export function getLiveKillSwitchHooks(): LiveKillSwitchHook[] {
  return Array.from(liveStopCallbacks);
}

export async function triggerLiveKillSwitch(
  reason: string = 'user-kill-switch'
): Promise<{ success: boolean; liveHooksNotified: number; triggeredAt: string }> {
  let liveHooksNotified = 0;
  for (const hook of getLiveKillSwitchHooks()) {
    try {
      await hook(reason);
      liveHooksNotified++;
    } catch {
      // Keep notifying remaining hooks
    }
  }
  return {
    success: true,
    liveHooksNotified,
    triggeredAt: new Date().toISOString(),
  };
}
