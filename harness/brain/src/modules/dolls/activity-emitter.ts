// src/modules/dolls/activity-emitter.ts
// Zero-token EventBus emitter for mounted Doll activity signals (decoupled from gateway/).

import { globalEventBus } from '../../kernel/event-bus.js';
import type { AgentActivityPayload } from '../../kernel/events.js';
import { dollManager } from './index.js';
import type { DollExpressionResolution } from './types.js';
import type { ProgressSignal } from './expression-mapper.js';

/**
 * Emits a zero-token `agent:activity` event onto the Kernel EventBus for any mounted Doll.
 * When no Doll is mounted (`dollManager.getMountedDoll()` is null), returns null immediately (Zero Core Coupling).
 */
export function emitAgentActivityFromSignal(
  sessionId: string,
  signal: ProgressSignal
): DollExpressionResolution | null {
  try {
    const mounted = dollManager.getMountedDoll();
    if (!mounted || !mounted.enabled) return null;

    const resolution = dollManager.resolveExpression(signal, {
      dollName: mounted.anchor.name,
    });
    const asset = dollManager.resolveStickerAsset(resolution.state, 'png', mounted.id);
    const payload: AgentActivityPayload = {
      sessionId,
      dollId: mounted.id,
      state: resolution.state,
      moodLabel: resolution.moodLabel,
      badgeEmoji: resolution.badgeEmoji,
      statusText: resolution.statusText,
      avatarUrl: asset?.webUrl || dollManager.stickers.resolvePublicWebUrl(mounted.id, resolution.state),
      isMilestone: resolution.isMilestone,
      isCritical: resolution.isCritical,
      timestamp: new Date().toISOString(),
    };
    globalEventBus.emit<AgentActivityPayload>('agent:activity', payload);
    return resolution;
  } catch {
    return null;
  }
}
