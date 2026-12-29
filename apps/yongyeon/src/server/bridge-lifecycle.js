// apps/yongyeon/src/server/bridge-lifecycle.js
// Brain live SSE choreography handler plus sync & ambient-life background timers.

import { chooseAmbientStep } from '../embodiment/ambient-life.js';
import { generateBotCollabStep } from '../embodiment/hideout-crew.js';

export function createBridgeLifecycle(ctx, {
  enableBrainBridge = true,
  syncIntervalMs = 10_000,
  ambientIntervalMs = 55_000,
  enableEventStream = true,
} = {}) {
  const { kernel, bridge, broadcast } = ctx;
  let syncTimer = null;
  let ambientTimer = null;

  const handleLiveBrainEvent = (eventName, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const type = String(eventName || payload.type || '');
    if (type === 'snapshot') {
      bridge.setLastOverview?.(payload);
      broadcast('office', { updatedAt: payload.timestamp || new Date().toISOString() });
      return;
    }
    if (type === 'agent_activity' || type === 'agent:activity' || payload.type === 'agent:activity') {
      const st = String(payload.state || '').toLowerCase();
      if (st === 'working') {
        kernel.act({ type: 'move', actorId: 'aria', toZoneId: 'craft', direct: true });
        broadcast('choreography', { motionClip: 'idle_breathe_sway', expression: 'working', emote: 'focus', zoneId: 'craft' });
      } else if (st === 'success') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'celebrate' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      } else if (st === 'awaiting') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'observe' });
        broadcast('choreography', { motionClip: 'idle_sanctuary_look', expression: 'awaiting', emote: null, zoneId: null });
      }
    } else if (type === 'doll_activity' || type === 'doll:activity' || payload.type === 'doll:activity') {
      bridge.syncIntoKernel(kernel).catch(() => {});
    } else if (type === 'turn_completed') {
      if (payload.isSuccess) {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'sparkle' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'sparkle', zoneId: null });
      }
      bridge.syncIntoKernel(kernel).catch(() => {});
    }
  };

  const start = async () => {
    if (enableBrainBridge) {
      await bridge.syncIntoKernel(kernel).catch(() => {});
      if (enableEventStream && bridge.mode === 'brain-api') {
        bridge.startEventStream(handleLiveBrainEvent);
      }
      if (syncIntervalMs > 0) {
        syncTimer = setInterval(() => {
          bridge.syncIntoKernel(kernel).catch(() => {});
        }, syncIntervalMs);
        if (typeof syncTimer.unref === 'function') syncTimer.unref();
      }
    }
    if (ambientIntervalMs > 0) {
      ambientTimer = setInterval(() => {
        if (Date.now() - ctx.getLastUserActivityAt() < 45_000) return;
        const stepNum = ctx.nextAmbientStepIndex();
        const hasBots = kernel.getState().entities.some((e) => e.kind === 'agent_bot');
        if (hasBots && stepNum % 2 === 1) {
          const collab = generateBotCollabStep(kernel.getState(), { stepIndex: stepNum });
          if (collab && kernel.act(collab).ok) {
            broadcast('collab', {
              fromId: collab.fromId,
              toId: collab.toId,
              kind: collab.kind,
              summary: collab.summary,
              worldLocal: true,
            });
            return;
          }
        }
        const step = chooseAmbientStep(kernel.getState(), { stepIndex: stepNum });
        for (const act of step.actions) {
          kernel.act(act);
        }
        if (step.motionClip) {
          broadcast('choreography', {
            motionClip: step.motionClip,
            expression: step.reason === 'low_energy_rest' ? 'resting' : 'idle',
            emote: null,
            zoneId: step.actions[0]?.toZoneId || null,
          });
        }
      }, ambientIntervalMs);
      if (typeof ambientTimer.unref === 'function') ambientTimer.unref();
    }
  };

  const stop = () => {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    if (ambientTimer) {
      clearInterval(ambientTimer);
      ambientTimer = null;
    }
    bridge.stopEventStream();
  };

  return {
    handleLiveBrainEvent,
    start,
    stop,
  };
}
