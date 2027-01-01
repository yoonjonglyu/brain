// src/modules/action-deck/builtin-handlers.ts
// Deterministic, zero-LLM built-in read handlers for Action Deck Phase 1 MVP.

import os from 'os';
import config from '../../infra/config/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { getTrackedSqliteDatabasePaths } from '../../infra/sqlite.js';
import type { DeckHandlerAdapter } from '../../kernel/contracts/action-deck.js';
import type { ActionDeckService } from './service.js';

export interface BuiltinDeckRuntimeHooks {
  getActiveModelId?: () => string;
  getVoiceStatus?: () => Promise<unknown>;
  getTasksSummary?: () => Promise<{ total: number; pending: number; running: number; completed: number; failed: number }>;
}

export function createBuiltinReadHandlers(hooks: BuiltinDeckRuntimeHooks = {}): DeckHandlerAdapter[] {
  const systemStatusHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.system-status',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Read Brain version, runtime platform, uptime, active model ID, and tracked SQLite DB count.',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      const activeModel = hooks.getActiveModelId ? hooks.getActiveModelId() : String(config.get('default.model', 'unknown'));
      const trackedDbs = getTrackedSqliteDatabasePaths().length;
      const uptimeSec = Math.floor(process.uptime());
      const data = {
        version: PACKAGE_VERSION,
        platform: os.platform(),
        nodeVersion: process.version,
        uptimeSec,
        activeModel,
        trackedSqliteDbs: trackedDbs,
        timestamp: new Date().toISOString(),
      };
      return {
        summary: `Brain v${PACKAGE_VERSION} (${data.platform}) · uptime ${uptimeSec}s · model=${activeModel} · dbs=${trackedDbs}`,
        data,
      };
    },
  };

  const gatewayStatusHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.gateway-status',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Read configured Gateway platform readiness and voice reply policies (secrets masked).',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      const gwCfg: any = config.get('gateway') || {};
      const data = {
        telegram: {
          configured: Boolean(gwCfg.telegram?.botToken),
          inboundStt: config.get('voice.channels.telegram.inboundStt', true) !== false,
          outboundVoiceReply: String(config.get('voice.channels.telegram.outboundVoiceReply', 'disabled')),
        },
        slack: {
          configured: Boolean(gwCfg.slack?.botToken),
          socketMode: Boolean(gwCfg.slack?.appToken),
          inboundStt: config.get('voice.channels.slack.inboundStt', true) !== false,
          outboundVoiceReply: String(config.get('voice.channels.slack.outboundVoiceReply', 'disabled')),
        },
        discord: {
          configured: Boolean(gwCfg.discord?.botToken),
          inboundStt: config.get('voice.channels.discord.inboundStt', true) !== false,
          outboundVoiceReply: String(config.get('voice.channels.discord.outboundVoiceReply', 'disabled')),
        },
        timestamp: new Date().toISOString(),
      };
      return {
        summary:
          `Gateway: Telegram=${data.telegram.configured ? 'ready' : 'off'} (${data.telegram.outboundVoiceReply}), ` +
          `Slack=${data.slack.configured ? 'ready' : 'off'} (${data.slack.outboundVoiceReply}), ` +
          `Discord=${data.discord.configured ? 'ready' : 'off'} (${data.discord.outboundVoiceReply})`,
        data,
      };
    },
  };

  const voiceStatusHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.voice-status',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Read current TTS/STT providers and per-channel inbound/outbound voice policies.',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      const liveStatus = hooks.getVoiceStatus ? await hooks.getVoiceStatus() : null;
      const ttsProvider = String(config.get('voice.tts.provider', 'browser:local'));
      const sttProvider = String(config.get('voice.stt.provider', 'auto'));
      const data = {
        ttsProvider,
        sttProvider,
        silentCloudFallback: Boolean(config.get('voice.safety.allowSilentCloudFallback', false)),
        ...(liveStatus ? { live: liveStatus } : {}),
        timestamp: new Date().toISOString(),
      };
      return {
        summary: `Voice: TTS=${ttsProvider}, STT=${sttProvider}, silentCloudFallback=${data.silentCloudFallback}`,
        data,
      };
    },
  };

  const tasksSummaryHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.tasks-summary',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Read current background task queue counts (pending, running, completed, failed).',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      const counts = hooks.getTasksSummary
        ? await hooks.getTasksSummary()
        : { total: 0, pending: 0, running: 0, completed: 0, failed: 0 };
      return {
        summary: `Tasks: total=${counts.total}, running=${counts.running}, pending=${counts.pending}, completed=${counts.completed}, failed=${counts.failed}`,
        data: { ...counts, timestamp: new Date().toISOString() },
      };
    },
  };

  return [systemStatusHandler, gatewayStatusHandler, voiceStatusHandler, tasksSummaryHandler];
}

export function registerBuiltinDeckHandlers(
  deck: ActionDeckService,
  hooks: BuiltinDeckRuntimeHooks = {}
): void {
  for (const adapter of createBuiltinReadHandlers(hooks)) {
    deck.registerHandler(adapter);
  }
}
