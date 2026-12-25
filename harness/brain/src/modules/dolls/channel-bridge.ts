// src/modules/dolls/channel-bridge.ts
// Switchable Channel Embodiment Adapter: shared gateway mode <-> dedicated bot token env reference

import { isTestEnvironment } from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { dispatchDelivery } from '../tasks/delivery.js';
import type { DollStore } from './doll-store.js';
import type { DollIdentityGenome } from './types.js';

export const ERR_DOLL_RAW_SECRET_FORBIDDEN = 'ERR_DOLL_RAW_SECRET_FORBIDDEN';

const ENV_KEY_NAME_RE = /^[A-Z][A-Z0-9_]{2,63}$/;

export type ProactiveDispatcherFn = (genome: DollIdentityGenome, message: string) => Promise<boolean>;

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

    const updated: DollIdentityGenome = {
      ...genome,
      channel: {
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

  public async dispatchProactiveMessage(
    genome: DollIdentityGenome,
    message: string,
    opts: { dispatcher?: ProactiveDispatcherFn } = {}
  ): Promise<boolean> {
    const cleanMsg = String(message || '').trim();
    if (!cleanMsg) return false;

    if (typeof opts.dispatcher === 'function') {
      return opts.dispatcher(genome, cleanMsg);
    }

    if (isTestEnvironment()) {
      logger.debug(`[DollChannelBridge] Test env proactive dispatch suppressed for [${genome.id}]`);
      return true;
    }

    if (genome.channel.mode === 'dedicated') {
      const token = this.resolveDedicatedBotToken(genome);
      const chatId = genome.channel.allowedChatIds?.[0] || process.env.TELEGRAM_CHAT_ID || '';
      if (token && chatId) {
        try {
          const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: cleanMsg }),
            signal: AbortSignal.timeout(15000),
          });
          if (resp.ok) return true;
        } catch (err: any) {
          logger.warn(`[DollChannelBridge] Dedicated Telegram dispatch failed, falling back to shared: ${err?.message || err}`);
        }
      }
    }

    const rawTarget = String(genome.channel.proactiveTarget || 'telegram').trim();
    if (rawTarget.toLowerCase() === 'all') {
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
      return results.some((r) => r.status === 'fulfilled' && r.value === true);
    }

    const syntheticTask: any = {
      id: `doll-${genome.id}`,
      title: genome.anchor.name,
      deliver: rawTarget,
      metadata: { deliver: rawTarget },
    };
    return dispatchDelivery(rawTarget, syntheticTask, cleanMsg);
  }
}
