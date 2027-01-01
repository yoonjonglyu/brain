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
  triggerKillSwitch?: (sessionId?: string, reason?: string) => Promise<{ abortedSessions: string[]; liveHooksNotified: number }>;
  checkpointDatabases?: () => Promise<{ checkpointed: number; failed: number }> | { checkpointed: number; failed: number };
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

const VALID_VOICE_PLATFORMS = new Set(['telegram', 'slack', 'discord']);
const VALID_VOICE_MODES = new Set(['disabled', 'voice_only', 'always']);

export function createBuiltinControlHandlers(hooks: BuiltinDeckRuntimeHooks = {}): DeckHandlerAdapter[] {
  const voiceChannelPolicyHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.control.voice-channel-policy',
      version: '1.0.0',
      category: 'builtin.control',
      executionKind: 'direct',
      description: 'Update inboundStt and/or outboundVoiceReply policy for a specific messenger channel (telegram|slack|discord).',
      riskTier: 2,
      exclusiveResourceLock: true,
      defaultTimeoutMs: 5000,
    },
    validateInput(input) {
      const platform = String(input.platform || '').trim().toLowerCase();
      if (!VALID_VOICE_PLATFORMS.has(platform)) {
        return { ok: false, error: "platform must be one of 'telegram', 'slack', or 'discord'." };
      }
      const out: Record<string, unknown> = { platform };
      let hasMutation = false;
      if (input.inboundStt !== undefined) {
        if (typeof input.inboundStt !== 'boolean') {
          return { ok: false, error: 'inboundStt must be a boolean.' };
        }
        out.inboundStt = input.inboundStt;
        hasMutation = true;
      }
      if (input.outboundVoiceReply !== undefined) {
        const mode = String(input.outboundVoiceReply).trim().toLowerCase();
        if (!VALID_VOICE_MODES.has(mode)) {
          return { ok: false, error: "outboundVoiceReply must be 'disabled', 'voice_only', or 'always'." };
        }
        out.outboundVoiceReply = mode;
        hasMutation = true;
      }
      if (!hasMutation) {
        return { ok: false, error: 'Provide at least one of inboundStt or outboundVoiceReply.' };
      }
      return { ok: true, value: out };
    },
    async execute(ctx) {
      const platform = String(ctx.input.platform);
      const changed: string[] = [];
      if (typeof ctx.input.inboundStt === 'boolean') {
        config.set(`voice.channels.${platform}.inboundStt`, ctx.input.inboundStt);
        changed.push(`inboundStt=${ctx.input.inboundStt}`);
      }
      if (typeof ctx.input.outboundVoiceReply === 'string') {
        config.set(`voice.channels.${platform}.outboundVoiceReply`, ctx.input.outboundVoiceReply);
        changed.push(`outboundVoiceReply=${ctx.input.outboundVoiceReply}`);
      }
      return {
        summary: `Updated ${platform} voice policy: ${changed.join(', ')}`,
        data: {
          platform,
          inboundStt: config.get(`voice.channels.${platform}.inboundStt`, true) !== false,
          outboundVoiceReply: String(config.get(`voice.channels.${platform}.outboundVoiceReply`, 'disabled')),
          timestamp: new Date().toISOString(),
        },
      };
    },
  };

  const sessionKillSwitchHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.control.session-kill-switch',
      version: '1.0.0',
      category: 'builtin.control',
      executionKind: 'direct',
      description: 'Abort an active Brain session turn (or all active sessions) and notify live voice hooks without restarting Gateway.',
      riskTier: 3,
      exclusiveResourceLock: true,
      defaultTimeoutMs: 10000,
    },
    validateInput(input) {
      const scope = input.scope ? String(input.scope).trim().toLowerCase() : 'session';
      if (scope !== 'session' && scope !== 'all') {
        return { ok: false, error: "scope must be 'session' or 'all'." };
      }
      const sessionId = input.sessionId !== undefined ? String(input.sessionId).trim() : '';
      if (scope === 'session' && !sessionId) {
        return { ok: false, error: "sessionId is required when scope is 'session'." };
      }
      return { ok: true, value: { scope, ...(sessionId ? { sessionId } : {}) } };
    },
    async execute(ctx) {
      if (!hooks.triggerKillSwitch) {
        throw new Error('Kill-switch runtime hook is not wired.');
      }
      const targetSession = ctx.input.scope === 'all' ? undefined : String(ctx.input.sessionId || '');
      const res = await hooks.triggerKillSwitch(
        targetSession,
        `action-deck:${ctx.action.slug}:${ctx.principal.actorId}`
      );
      return {
        summary: `Kill-switch executed: aborted ${res.abortedSessions.length} session(s), liveHooks=${res.liveHooksNotified}`,
        data: {
          scope: ctx.input.scope,
          sessionId: targetSession || null,
          abortedSessions: res.abortedSessions,
          liveHooksNotified: res.liveHooksNotified,
          timestamp: new Date().toISOString(),
        },
      };
    },
  };

  const sqliteCheckpointHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.control.sqlite-checkpoint',
      version: '1.0.0',
      category: 'builtin.control',
      executionKind: 'direct',
      description: 'Trigger a safe passive SQLite WAL checkpoint across tracked Brain databases.',
      riskTier: 2,
      exclusiveResourceLock: true,
      defaultTimeoutMs: 15000,
    },
    async execute() {
      if (!hooks.checkpointDatabases) {
        throw new Error('SQLite checkpoint runtime hook is not wired.');
      }
      const res = await hooks.checkpointDatabases();
      return {
        summary: `SQLite WAL checkpoint complete: checkpointed=${res.checkpointed}, failed=${res.failed}`,
        data: { ...res, timestamp: new Date().toISOString() },
      };
    },
  };

  return [voiceChannelPolicyHandler, sessionKillSwitchHandler, sqliteCheckpointHandler];
}

export function registerBuiltinDeckHandlers(
  deck: ActionDeckService,
  hooks: BuiltinDeckRuntimeHooks = {}
): void {
  for (const adapter of createBuiltinReadHandlers(hooks)) {
    deck.registerHandler(adapter);
  }
  for (const adapter of createBuiltinControlHandlers(hooks)) {
    deck.registerHandler(adapter);
  }
}
