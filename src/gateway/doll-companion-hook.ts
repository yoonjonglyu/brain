// src/gateway/doll-companion-hook.ts
// Single Responsibility: Decoupled Work-Time Companion Hook (SSE agent:activity + Telegram SD WebP Stickers)

import { globalEventBus } from '../kernel/event-bus.js';
import type { AgentActivityPayload } from '../kernel/events.js';
import dollManager, {
  createTurnStickerTracker,
  recordStickerDispatched,
  shouldDispatchSticker,
  type DollExpressionResolution,
  type ProgressSignal,
  type TurnStickerTracker,
} from '../modules/dolls/index.js';
import logger from '../infra/log/index.js';

export interface StickerProviderLike {
  sendSticker?: (sticker: Buffer | string, options?: Record<string, any>) => Promise<any>;
}

export interface GatewayCompanionHookOptions {
  provider?: StickerProviderLike | null;
  targetId?: string | number | null;
  sessionId: string;
  isBackground?: boolean;
}

export interface GatewayCompanionHook {
  onProgress: (evt: ProgressSignal) => void;
  onFinal: (result: { interrupted?: boolean; error?: any; stats?: any } | null | undefined) => void;
  onError: (err: unknown) => void;
}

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

export function createGatewayDollCompanionHook(opts: GatewayCompanionHookOptions): GatewayCompanionHook {
  const tracker: TurnStickerTracker = createTurnStickerTracker();
  let maxIteration = 1;
  let settled = false;

  const tryDispatch = (signal: ProgressSignal) => {
    try {
      const mounted = dollManager.getMountedDoll();
      if (!mounted || !mounted.enabled) return;

      if (typeof signal.iteration === 'number' && signal.iteration > maxIteration) {
        maxIteration = signal.iteration;
      }

      const resolution = emitAgentActivityFromSignal(opts.sessionId, signal);
      if (!resolution) return;

      const decision = shouldDispatchSticker(resolution, tracker, {
        sessionId: opts.sessionId,
        density: mounted.channel?.interactionDensity || 'expressive',
        cooldownOverrideMs: mounted.channel?.stickerCooldownMs,
        sendStickers: mounted.channel?.sendStickers !== false,
        iterationCount: maxIteration,
        isBackground: opts.isBackground,
      });

      if (!decision.dispatch) return;
      if (!opts.provider || typeof opts.provider.sendSticker !== 'function' || opts.targetId == null) {
        return;
      }

      const asset = dollManager.resolveStickerAsset(resolution.state, 'webp', mounted.id);
      if (!asset?.filePath) return;

      recordStickerDispatched(tracker, resolution.state);
      void opts.provider
        .sendSticker(asset.filePath, {
          chat_id: opts.targetId,
          disable_notification: !resolution.isCritical,
        })
        .catch((err: any) => {
          logger.debug(`[DollCompanion] Sticker dispatch skipped: ${err?.message || err}`);
        });
    } catch {}
  };

  return {
    onProgress(evt: ProgressSignal) {
      if (!evt || settled) return;
      tryDispatch(evt);
    },
    onFinal(result) {
      if (settled) return;
      settled = true;
      if (result?.interrupted) {
        tryDispatch({ type: 'interrupt', iteration: maxIteration });
      } else if (result?.error) {
        tryDispatch({
          type: 'error',
          isError: true,
          message: typeof result.error === 'string' ? result.error : result.error?.message,
          iteration: maxIteration,
        });
      } else {
        tryDispatch({ type: 'final_response', iteration: maxIteration });
      }
    },
    onError(err: unknown) {
      if (settled) return;
      settled = true;
      const msg = err instanceof Error ? err.message : String(err || 'Execution failed');
      tryDispatch({ type: 'error', isError: true, message: msg, iteration: maxIteration });
    },
  };
}
