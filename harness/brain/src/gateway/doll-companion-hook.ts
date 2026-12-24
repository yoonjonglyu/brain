// src/gateway/doll-companion-hook.ts
// Single Responsibility: Decoupled Work-Time Companion Hook
// Supports SSE agent:activity + Telegram SD WebP Stickers + Discord Embed/Presence/Reactions + Slack Block Kit/Reactions

import { globalEventBus } from '../kernel/event-bus.js';
import type { AgentActivityPayload } from '../kernel/events.js';
import dollManager, {
  beginTurnOnTracker,
  createTurnStickerTracker,
  isInQuietHours,
  recordStickerDispatched,
  shouldDispatchSticker,
  type DollExpressionResolution,
  type DollExpressionState,
  type ProgressSignal,
  type TurnStickerTracker,
} from '../modules/dolls/index.js';
import type { GatewayPlatform } from './providers/types.js';
import logger from '../infra/log/index.js';
import type { SupportedLocale } from '../infra/i18n/index.js';
import { gatewayLabel, gatewayLocale } from './locale.js';

const sessionStickerTrackers = new Map<string, TurnStickerTracker>();

const DISCORD_STATE_COLORS: Record<DollExpressionState, number> = {
  idle: 0x64748b,
  working: 0x3b82f6,
  observing: 0x06b6d4,
  awaiting: 0xf59e0b,
  sweating: 0xef4444,
  success: 0x10b981,
  resting: 0x8b5cf6,
};

const SLACK_STATE_REACTIONS: Record<DollExpressionState, string> = {
  idle: 'sparkles',
  working: 'gear',
  observing: 'eyes',
  awaiting: 'raised_hand',
  sweating: 'warning',
  success: 'white_check_mark',
  resting: 'zzz',
};

function getOrCreateSessionTracker(sessionId: string): TurnStickerTracker {
  const key = String(sessionId || 'default');
  let tracker = sessionStickerTrackers.get(key);
  if (!tracker) {
    tracker = createTurnStickerTracker();
    if (sessionStickerTrackers.size > 100) {
      const oldest = sessionStickerTrackers.keys().next().value;
      if (oldest) sessionStickerTrackers.delete(oldest);
    }
    sessionStickerTrackers.set(key, tracker);
  }
  return tracker;
}

export function resetSessionStickerTrackers(): void {
  sessionStickerTrackers.clear();
}

export interface DollChannelProviderLike {
  platform?: GatewayPlatform;
  sendSticker?: (sticker: Buffer | string, options?: Record<string, any>) => Promise<any>;
  sendEmbed?: (embed: Record<string, any>, options?: Record<string, any>) => Promise<any>;
  updatePresence?: (statusText: string, status?: 'online' | 'idle' | 'dnd', activityType?: number) => void;
  sendDollCard?: (
    card: {
      dollName: string;
      state: DollExpressionState;
      moodLabel: string;
      badgeEmoji: string;
      statusText: string;
      locale?: SupportedLocale;
    },
    options?: Record<string, any>
  ) => Promise<any>;
  addReaction?: (channelId: string, messageId: string, emoji: string) => Promise<any>;
}

export interface GatewayCompanionHookOptions {
  provider?: DollChannelProviderLike | null;
  platform?: GatewayPlatform;
  targetId?: string | number | null;
  sourceMessageId?: string | number | null;
  threadId?: string | null;
  sessionId: string;
  isBackground?: boolean;
  now?: Date;
  locale?: SupportedLocale;
}

export interface GatewayCompanionHook {
  onProgress: (evt: ProgressSignal) => DollExpressionResolution | null;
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

// Translate only presentation labels; keep tool identifiers, raw progress messages,
 // expression state, sticker decisions, and event-bus payload unchanged.
export function localizeGatewayDollExpression(
  resolution: DollExpressionResolution, signal: ProgressSignal, locale: SupportedLocale
): DollExpressionResolution {
  if (locale === 'ko') return resolution;
  const tool = signal.skillName ? `${signal.skill}.${signal.skillName}` : undefined;
  let moodLabel: string;
  let statusText: string;
  switch (resolution.state) {
    case 'awaiting':
      moodLabel = 'Awaiting approval';
      statusText = tool ? `Waiting for confirmation: ${tool}` : signal.message || 'Waiting for confirmation...';
      break;
    case 'sweating':
      moodLabel = resolution.isCritical ? 'Paused' : 'Recovering';
      statusText = signal.type === 'fallback' ? 'Switching to a fallback model...'
        : signal.code === 'HUMAN_TAKEOVER_DETECTED' ? 'Paused after manual control was detected.'
        : signal.message || (resolution.isCritical ? 'Paused by a safety guard.' : tool ? `Recovering from ${tool} error...` : 'Checking the issue again...');
      break;
    case 'success':
      moodLabel = 'Completed'; statusText = 'The task is complete!'; break;
    case 'observing':
      moodLabel = 'Exploring';
      statusText = tool ? `Inspecting ${tool}...` : 'Inspecting the situation...';
      break;
    case 'working':
      moodLabel = signal.type === 'thinking' ? 'Thinking' : 'Working';
      statusText = tool ? `Running ${tool}...` : signal.type === 'thinking'
        ? (Number(signal.iteration || 0) > 0 ? `Preparing next step (iteration ${Number(signal.iteration) + 1})...` : 'Reviewing your request...')
        : signal.message || 'Working on the task...';
      break;
    case 'resting':
      moodLabel = 'Resting'; statusText = 'Resting during quiet hours.'; break;
    default:
      moodLabel = 'Idle'; statusText = 'Waiting for your next instruction.';
  }
  return { ...resolution, moodLabel, statusText: statusText.slice(0, 140) };
}

export function createGatewayDollCompanionHook(opts: GatewayCompanionHookOptions): GatewayCompanionHook {
  const tracker: TurnStickerTracker = getOrCreateSessionTracker(opts.sessionId);
  beginTurnOnTracker(tracker);
  let maxIteration = 1;
  let toolsUsedInTurn = 0;
  let settled = false;

  const platform: GatewayPlatform | undefined = opts.platform || opts.provider?.platform;
  const locale = opts.locale ?? gatewayLocale();

  const tryDispatch = (signal: ProgressSignal): DollExpressionResolution | null => {
    try {
      const mounted = dollManager.getMountedDoll();
      if (!mounted || !mounted.enabled) return null;

      if (typeof signal.iteration === 'number' && signal.iteration > maxIteration) {
        maxIteration = signal.iteration;
      }
      if (signal.type === 'tool_call') {
        toolsUsedInTurn += 1;
      }

      const original = emitAgentActivityFromSignal(opts.sessionId, signal);
      if (!original) return null;
      const resolution = localizeGatewayDollExpression(original, signal, locale);

      const channelPolicy = dollManager.resolveChannelPolicy(mounted, platform);

      // Update Discord bot presence non-blockingly whenever Doll state changes
      if (platform === 'discord' && typeof opts.provider?.updatePresence === 'function') {
        const presenceStatus = resolution.state === 'resting' ? 'idle' : resolution.isCritical ? 'dnd' : 'online';
        try {
          opts.provider.updatePresence(
            `${resolution.badgeEmoji} ${mounted.anchor.name} · ${resolution.moodLabel}`,
            presenceStatus,
            3
          );
        } catch {}
      }

      // Per-channel Quiet Hours guard (non-critical stickers/cards are suppressed during quiet hours)
      const nowDate = opts.now || new Date();
      if (
        !resolution.isCritical &&
        channelPolicy.quietHours &&
        isInQuietHours(nowDate, channelPolicy.quietHours, mounted.autonomy.timezone)
      ) {
        return resolution;
      }

      const decision = shouldDispatchSticker(resolution, tracker, {
        sessionId: opts.sessionId,
        density: channelPolicy.density,
        cooldownOverrideMs: channelPolicy.stickerCooldownMs,
        sendStickers: channelPolicy.sendStickers,
        iterationCount: maxIteration,
        toolsUsedInTurn,
        signalType: signal.type,
        isBackground: opts.isBackground,
      });

      if (!decision.dispatch) return resolution;
      if (!opts.provider || opts.targetId == null) {
        return resolution;
      }

      // 1) Telegram: native 512x512 WebP sticker (unchanged behavior)
      if (typeof opts.provider.sendSticker === 'function' && (!platform || platform === 'telegram')) {
        const asset = dollManager.resolveStickerAsset(resolution.state, 'webp', mounted.id);
        if (!asset?.filePath) return resolution;

        recordStickerDispatched(tracker, resolution.state);
        void opts.provider
          .sendSticker(asset.filePath, {
            chat_id: opts.targetId,
            disable_notification: !resolution.isCritical,
          })
          .catch((err: any) => {
            logger.debug(`[DollCompanion] Telegram sticker dispatch skipped: ${err?.message || err}`);
          });
        return resolution;
      }

      // 2) Discord: Rich Embed card + optional PNG thumbnail + reaction on source message
      if (platform === 'discord' && typeof opts.provider.sendEmbed === 'function') {
        const pngAsset = dollManager.resolveStickerAsset(resolution.state, 'png', mounted.id);
        recordStickerDispatched(tracker, resolution.state);
        const embed: Record<string, any> = {
          title: `${resolution.badgeEmoji} ${mounted.anchor.name} — ${resolution.moodLabel}`,
          description: resolution.statusText,
          color: DISCORD_STATE_COLORS[resolution.state] ?? 0x3b82f6,
          footer: { text: `${gatewayLabel(locale, 'Doll State', 'Doll 상태')}: ${resolution.state}` },
        };
        void opts.provider
          .sendEmbed(embed, {
            channel_id: String(opts.targetId),
            ...(pngAsset?.filePath ? { thumbnailFilePath: pngAsset.filePath } : {}),
          })
          .catch((err: any) => {
            logger.debug(`[DollCompanion] Discord embed dispatch skipped: ${err?.message || err}`);
          });

        if (opts.sourceMessageId && typeof opts.provider.addReaction === 'function') {
          void opts.provider
            .addReaction(String(opts.targetId), String(opts.sourceMessageId), resolution.badgeEmoji)
            .catch(() => {});
        }
        return resolution;
      }

      // 3) Slack: Block Kit Doll card + emoji reaction on source message
      if (platform === 'slack' && typeof opts.provider.sendDollCard === 'function') {
        recordStickerDispatched(tracker, resolution.state);
        void opts.provider
          .sendDollCard(
            {
              dollName: mounted.anchor.name,
              state: resolution.state,
              moodLabel: resolution.moodLabel,
              badgeEmoji: resolution.badgeEmoji,
              statusText: resolution.statusText,
              locale,
            },
            {
              channel: String(opts.targetId),
              ...(opts.threadId ? { thread_ts: opts.threadId } : {}),
            }
          )
          .catch((err: any) => {
            logger.debug(`[DollCompanion] Slack Doll card dispatch skipped: ${err?.message || err}`);
          });

        if (opts.sourceMessageId && typeof opts.provider.addReaction === 'function') {
          const slackEmoji = SLACK_STATE_REACTIONS[resolution.state] || 'sparkles';
          void opts.provider
            .addReaction(String(opts.targetId), String(opts.sourceMessageId), slackEmoji)
            .catch(() => {});
        }
        return resolution;
      }

      return resolution;
    } catch {
      return null;
    }
  };

  return {
    onProgress(evt: ProgressSignal): DollExpressionResolution | null {
      if (!evt || settled) return null;
      return tryDispatch(evt);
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
