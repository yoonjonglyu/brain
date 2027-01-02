// apps/yongyeon/src/server/bridge-lifecycle.js
// Brain live SSE choreography handler plus sync & ambient-life background timers.

import { chooseAmbientStep } from '../embodiment/ambient-life.js';
import { generateBotCollabStep } from '../embodiment/hideout-crew.js';
import { resolveDollEventChoreography } from '../embodiment/choreography.js';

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
      const choreo = resolveDollEventChoreography(type, payload);
      if (!payload.incognito) {
        ctx.recordMobileBriefingEvent?.({
          botId: payload.botId || payload.dollId || 'aria',
          kind: 'agent_activity',
          status: st || 'info',
          summary: String(payload.summary || payload.message || payload.toolName || st || 'activity').slice(0, 220),
          source: 'brain-api',
          provenance: payload.botId ? 'brain-bot-role' : 'brain-doll',
          createdAt: payload.timestamp || new Date().toISOString(),
        });
      }
      if (st === 'working') {
        kernel.act({ type: 'move', actorId: 'aria', toZoneId: 'craft', direct: true });
        broadcast('choreography', { motionClip: 'idle_breathe_sway', expression: 'working', emote: 'focus', zoneId: 'craft', bubbleText: choreo.bubbleText });
      } else if (st === 'success') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'celebrate' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null, bubbleText: choreo.bubbleText });
      } else if (st === 'awaiting') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'observe' });
        broadcast('choreography', { motionClip: 'idle_sanctuary_look', expression: 'awaiting', emote: null, zoneId: null, bubbleText: choreo.bubbleText });
      }
      if (choreo.targetBotId && kernel.getState().entities.some((e) => e.id === choreo.targetBotId)) {
        broadcast('character_react', {
          botId: choreo.targetBotId,
          reaction: st === 'working' ? 'working' : st === 'success' ? 'celebrate' : 'speak',
          bubbleText: payload.incognito ? '' : String(payload.summary || '').slice(0, 80),
          lookAtId: 'aria',
          durationMs: 5000,
        });
      }
    } else if (type === 'doll_activity' || type === 'doll:activity' || payload.type === 'doll:activity') {
      if (!payload.incognito) {
        ctx.recordMobileBriefingEvent?.({
          botId: payload.dollId || 'aria',
          kind: 'doll_activity',
          status: String(payload.state || payload.kind || payload.event || 'info'),
          summary: String(payload.summary || payload.message || 'Doll activity updated').slice(0, 220),
          source: 'brain-doll',
          provenance: 'brain-doll',
          createdAt: payload.timestamp || new Date().toISOString(),
        });
      }
      const choreo = resolveDollEventChoreography(type, payload);
      if (choreo.targetZoneId) {
        kernel.act({ type: 'move', actorId: 'aria', toZoneId: choreo.targetZoneId, direct: true });
      }
      if (choreo.emote) {
        kernel.act({ type: 'emote', actorId: 'aria', emote: choreo.emote });
      }
      if (choreo.motionClip || choreo.expression || choreo.targetZoneId || choreo.bubbleText) {
        broadcast('choreography', {
          motionClip: choreo.motionClip,
          expression: choreo.expression,
          emote: choreo.emote,
          zoneId: choreo.targetZoneId,
          bubbleText: choreo.bubbleText,
        });
      }
      bridge.syncIntoKernel(kernel).catch(() => {});
    } else if (type === 'bot_proactive' || type === 'bot:proactive') {
      if (payload.incognito !== true) {
        ctx.recordMobileBriefingEvent?.({
          botId: payload.botId || payload.dollId || 'aria',
          kind: 'proactive',
          status: String(payload.status || 'sent'),
          summary: String(payload.summary || payload.message || 'Proactive briefing').slice(0, 220),
          source: 'brain-proactive',
          provenance: 'brain-proactive',
          createdAt: payload.timestamp || new Date().toISOString(),
        });
      }
      const choreo = resolveDollEventChoreography(type, payload);
      if (choreo.motionClip || choreo.expression || choreo.emote || choreo.bubbleText) {
        broadcast('choreography', {
          motionClip: choreo.motionClip,
          expression: choreo.expression,
          emote: choreo.emote,
          zoneId: choreo.targetZoneId,
          bubbleText: choreo.bubbleText,
        });
      }
      if (choreo.collabBeam && kernel.getState().entities.some((e) => e.id === choreo.collabBeam.fromId)) {
        broadcast('collab', {
          fromId: choreo.collabBeam.fromId,
          toId: 'aria',
          kind: 'result_reported',
          summary: choreo.bubbleText || '',
          worldLocal: false,
        });
        broadcast('character_react', {
          botId: choreo.collabBeam.fromId,
          reaction: 'celebrate',
          bubbleText: choreo.bubbleText || '',
          lookAtId: 'aria',
          durationMs: 5500,
        });
      }
    } else if (type === 'bot_budget' || type === 'bot:budget') {
      ctx.recordMobileBriefingEvent?.({
        botId: payload.botId || 'aria',
        kind: 'budget',
        status: String(payload.status || 'info'),
        summary: String(payload.summary || 'Bot budget updated').slice(0, 220),
        source: 'brain-api',
        provenance: 'brain-bot-role',
        createdAt: payload.timestamp || new Date().toISOString(),
      });
      broadcast('office', { updatedAt: new Date().toISOString(), reason: 'bot_budget' });
    } else if (type === 'turn_completed') {
      ctx.recordMobileBriefingEvent?.({
        botId: payload.botId || payload.dollId || 'aria',
        kind: 'turn_completed',
        status: payload.isSuccess ? 'succeeded' : 'failed',
        summary: String(payload.summary || (payload.isSuccess ? 'Turn completed' : 'Turn failed')).slice(0, 220),
        source: 'brain-api',
        provenance: payload.botId ? 'brain-bot-role' : 'brain-doll',
        createdAt: payload.timestamp || new Date().toISOString(),
      });
      if (payload.isSuccess) {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'sparkle' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'sparkle', zoneId: null });
      }
      bridge.syncIntoKernel(kernel).catch(() => {});
    }
  };

  let syncing = false;
  let stopped = false;
  async function refreshBridge() {
    if (syncing || stopped) return;
    syncing = true;
    try {
      await bridge.syncIntoKernel(kernel);
      if (!stopped && enableEventStream && bridge.mode === 'brain-api') {
        bridge.startEventStream(handleLiveBrainEvent);
      }
    } catch {
      // Keep the existing periodic snapshot retry, never replay chat POSTs.
    } finally {
      syncing = false;
    }
  }

  const start = async () => {
    if (enableBrainBridge) {
      await refreshBridge();
      if (syncIntervalMs > 0) {
        syncTimer = setInterval(refreshBridge, syncIntervalMs);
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
    stopped = true;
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
