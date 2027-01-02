// src/modules/dolls/channel-bridge.ts
// Switchable Channel Embodiment Adapter: shared gateway mode <-> dedicated bot token env reference
// Patch-preserves unrelated channel settings (D-02) and fails closed on dedicated dispatch (no silent shared fallback).

import { isTestEnvironment } from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { dispatchDelivery } from '../tasks/delivery.js';
import type { DollStore } from './doll-store.js';
import type { DollIdentityGenome, ProactiveOutboxStatus } from './types.js';

export const ERR_DOLL_RAW_SECRET_FORBIDDEN = 'ERR_DOLL_RAW_SECRET_FORBIDDEN';

const ENV_KEY_NAME_RE = /^[A-Z][A-Z0-9_]{2,63}$/;

export type ProactiveDispatcherFn = (genome: DollIdentityGenome, message: string) => Promise<boolean>;

export interface ProactiveDispatchReceipt {
  ok: boolean;
  status: Extract<ProactiveOutboxStatus, 'confirmed' | 'definitively_rejected' | 'uncertain'>;
  channelMode: 'shared' | 'dedicated';
  target: string;
  providerMessageId: string | null;
  errorCode: string | null;
  errorDetail: string | null;
}

export interface ProactiveDispatchOptions {
  dispatcher?: ProactiveDispatcherFn;
  fetchFn?: typeof fetch;
}

export class DollChannelBridge {
  constructor(private store: DollStore) {}

  public validateEnvKeyRef(envKey: string): string {
    const clean = String(envKey || '').trim();
    if (!clean || clean.includes(':') || /\s/.test(clean) || !ENV_KEY_NAME_RE.test(clean)) {
      const err: any = new Error(
        `Invalid botTokenEnvKey '${clean}'. Pass an uppercase .env variable name (e.g. DOLL_TELEGRAM_BOT_TOKEN), never a raw secret token.`
      );
      err.code = ERR_DOLL_RAW_SECRET_FORBIDDEN;
      throw err;
    }
    return clean;
  }

  public setChannelMode(
    dollId: string,
    mode: 'shared' | 'dedicated',
    opts: { botTokenEnvKey?: string | null; allowedChatIds?: string[] } = {}
  ): DollIdentityGenome {
    const genome = this.store.getDoll(dollId);
    if (!genome) {
      throw new Error(`Doll '${dollId}' not found.`);
    }

    let envKeyRef: string | null = genome.channel.botTokenEnvKey || null;
    if (mode === 'dedicated') {
      const candidateKey = opts.botTokenEnvKey ?? genome.channel.botTokenEnvKey ?? 'DOLL_TELEGRAM_BOT_TOKEN';
      envKeyRef = this.validateEnvKeyRef(candidateKey);
    }

    // D-02: Patch-preserve interactionDensity, sendStickers, stickerCooldownMs, proactiveTarget, perPlatform
    const updated: DollIdentityGenome = {
      ...genome,
      channel: {
        ...genome.channel,
        mode,
        dedicatedPlatform: mode === 'dedicated' ? 'telegram' : null,
        botTokenEnvKey: mode === 'dedicated' ? envKeyRef : null,
        allowedChatIds: Array.isArray(opts.allowedChatIds)
          ? opts.allowedChatIds.map((x) => String(x).trim()).filter(Boolean)
          : (genome.channel.allowedChatIds || []),
      },
    };
    return this.store.saveDoll(updated);
  }

  public resolveDedicatedBotToken(genome: DollIdentityGenome): string | null {
    if (genome.channel.mode !== 'dedicated' || !genome.channel.botTokenEnvKey) {
      return null;
    }
    const key = this.validateEnvKeyRef(genome.channel.botTokenEnvKey);
    const val = process.env[key];
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  }

  public resolveProactiveTarget(genome: DollIdentityGenome): string {
    if (genome.channel.mode === 'dedicated') {
      const chatId = (genome.channel.allowedChatIds || []).map((s) => String(s).trim()).find(Boolean) || '';
      return chatId ? `telegram:${chatId}` : 'telegram:unconfigured';
    }
    return String(genome.channel.proactiveTarget || 'telegram').trim() || 'telegram';
  }

  public async dispatchProactiveMessageDetailed(
    genome: DollIdentityGenome,
    message: string,
    opts: ProactiveDispatchOptions = {}
  ): Promise<ProactiveDispatchReceipt> {
    const cleanMsg = String(message || '').trim();
    const channelMode: 'shared' | 'dedicated' = genome.channel.mode === 'dedicated' ? 'dedicated' : 'shared';
    const target = this.resolveProactiveTarget(genome);

    if (!cleanMsg) {
      return {
        ok: false,
        status: 'definitively_rejected',
        channelMode,
        target,
        providerMessageId: null,
        errorCode: 'EMPTY_MESSAGE',
        errorDetail: 'Proactive message is empty.',
      };
    }

    if (typeof opts.dispatcher === 'function') {
      try {
        const ok = await opts.dispatcher(genome, cleanMsg);
        return ok
          ? { ok: true, status: 'confirmed', channelMode, target, providerMessageId: null, errorCode: null, errorDetail: null }
          : {
              ok: false,
              status: 'definitively_rejected',
              channelMode,
              target,
              providerMessageId: null,
              errorCode: 'DISPATCHER_REJECTED',
              errorDetail: 'Custom dispatcher returned false.',
            };
      } catch (err: any) {
        return {
          ok: false,
          status: 'uncertain',
          channelMode,
          target,
          providerMessageId: null,
          errorCode: 'DISPATCHER_ERROR',
          errorDetail: String(err?.message || err).slice(0, 500),
        };
      }
    }

    if (channelMode === 'dedicated') {
      // D-02: Fail closed BEFORE test suppression or delivery; NEVER read TELEGRAM_CHAT_ID or fall back to shared.
      let token: string | null = null;
      try {
        token = this.resolveDedicatedBotToken(genome);
      } catch (err: any) {
        return {
          ok: false,
          status: 'definitively_rejected',
          channelMode,
          target,
          providerMessageId: null,
          errorCode: err?.code || 'DEDICATED_TOKEN_INVALID',
          errorDetail: String(err?.message || err).slice(0, 500),
        };
      }
      if (!token) {
        return {
          ok: false,
          status: 'definitively_rejected',
          channelMode,
          target,
          providerMessageId: null,
          errorCode: 'DEDICATED_TOKEN_MISSING',
          errorDetail: `Env var '${genome.channel.botTokenEnvKey || ''}' is missing or empty.`,
        };
      }
      const chatId = (genome.channel.allowedChatIds || []).map((s) => String(s).trim()).find(Boolean) || '';
      if (!chatId) {
        return {
          ok: false,
          status: 'definitively_rejected',
          channelMode,
          target,
          providerMessageId: null,
          errorCode: 'DEDICATED_TARGET_MISSING',
          errorDetail: 'Dedicated channel requires an explicit allowedChatIds entry; refusing fallback to TELEGRAM_CHAT_ID or shared.',
        };
      }
      if (isTestEnvironment() && !opts.fetchFn) {
        logger.debug(`[DollChannelBridge] Test env proactive dispatch suppressed for [${genome.id}]`);
        return {
          ok: true,
          status: 'confirmed',
          channelMode,
          target: `telegram:${chatId}`,
          providerMessageId: 'test-suppressed',
          errorCode: null,
          errorDetail: null,
        };
      }
      const fetchImpl = opts.fetchFn || fetch;
      try {
        const resp = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: cleanMsg }),
          signal: AbortSignal.timeout(15000),
        });
        if (resp.ok) {
          let providerMessageId: string | null = null;
          try {
            const json = (await resp.json()) as any;
            if (json?.result?.message_id !== undefined) {
              providerMessageId = String(json.result.message_id);
            }
          } catch {}
          return {
            ok: true,
            status: 'confirmed',
            channelMode,
            target: `telegram:${chatId}`,
            providerMessageId,
            errorCode: null,
            errorDetail: null,
          };
        }
        if (resp.status >= 400 && resp.status < 500) {
          return {
            ok: false,
            status: 'definitively_rejected',
            channelMode,
            target: `telegram:${chatId}`,
            providerMessageId: null,
            errorCode: `HTTP_${resp.status}`,
            errorDetail: `Telegram rejected dedicated send with status ${resp.status}.`,
          };
        }
        return {
          ok: false,
          status: 'uncertain',
          channelMode,
          target: `telegram:${chatId}`,
          providerMessageId: null,
          errorCode: `HTTP_${resp.status}`,
          errorDetail: `Telegram returned ambiguous status ${resp.status}.`,
        };
      } catch (err: any) {
        logger.warn(`[DollChannelBridge] Dedicated Telegram dispatch uncertain (no shared fallback): ${err?.message || err}`);
        return {
          ok: false,
          status: 'uncertain',
          channelMode,
          target: `telegram:${chatId}`,
          providerMessageId: null,
          errorCode: 'TRANSPORT_OR_TIMEOUT',
          errorDetail: String(err?.message || err).slice(0, 500),
        };
      }
    }

    if (isTestEnvironment()) {
      logger.debug(`[DollChannelBridge] Test env proactive dispatch suppressed for [${genome.id}]`);
      return {
        ok: true,
        status: 'confirmed',
        channelMode,
        target,
        providerMessageId: 'test-suppressed',
        errorCode: null,
        errorDetail: null,
      };
    }

    try {
      let ok = false;
      if (target.toLowerCase() === 'all') {
        const targets: Array<'telegram' | 'slack' | 'discord'> = ['telegram', 'slack', 'discord'];
        const results = await Promise.allSettled(
          targets.map((platform) => {
            const syntheticTask: any = {
              id: `doll-${genome.id}`,
              title: genome.anchor.name,
              deliver: platform,
              metadata: { deliver: platform },
            };
            return dispatchDelivery(platform, syntheticTask, cleanMsg);
          })
        );
        ok = results.some((r) => r.status === 'fulfilled' && r.value === true);
        if (!ok && results.some((r) => r.status === 'rejected')) {
          return {
            ok: false,
            status: 'uncertain',
            channelMode,
            target,
            providerMessageId: null,
            errorCode: 'SHARED_DELIVERY_ERROR',
            errorDetail: 'One or more shared delivery targets threw an error.',
          };
        }
      } else {
        const syntheticTask: any = {
          id: `doll-${genome.id}`,
          title: genome.anchor.name,
          deliver: target,
          metadata: { deliver: target },
        };
        ok = await dispatchDelivery(target, syntheticTask, cleanMsg);
      }

      return ok
        ? { ok: true, status: 'confirmed', channelMode, target, providerMessageId: null, errorCode: null, errorDetail: null }
        : {
            ok: false,
            status: 'definitively_rejected',
            channelMode,
            target,
            providerMessageId: null,
            errorCode: 'SHARED_DELIVERY_REJECTED',
            errorDetail: `Shared delivery target '${target}' returned false.`,
          };
    } catch (err: any) {
      return {
        ok: false,
        status: 'uncertain',
        channelMode,
        target,
        providerMessageId: null,
        errorCode: 'SHARED_DELIVERY_ERROR',
        errorDetail: String(err?.message || err).slice(0, 500),
      };
    }
  }

  public async dispatchProactiveMessage(
    genome: DollIdentityGenome,
    message: string,
    opts: ProactiveDispatchOptions = {}
  ): Promise<boolean> {
    const receipt = await this.dispatchProactiveMessageDetailed(genome, message, opts);
    return receipt.ok;
  }
}
