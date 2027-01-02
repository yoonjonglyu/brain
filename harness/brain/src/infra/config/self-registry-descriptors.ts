// src/infra/config/self-registry-descriptors.ts
// Declarative static and dynamic setting descriptors for self-config registry

import { z } from 'zod';
import config from './index.js';
import {
  COMPANION_OPENING_STYLES,
  OUTBOUND_VOICE_REPLY_MODES,
  STT_PROVIDERS,
  TTS_PROTOCOLS,
  TTS_PROVIDERS,
} from './schema.js';
import { requireSelfConfigAdapter, type SettingDescriptor } from './self-registry-types.js';

const VALID_DRIVE_IDS = new Set(['curiosity', 'care', 'craft', 'order']);
const DYNAMIC_DRIVE_RE = /^doll\.drive\.(curiosity|care|craft|order)\.(enabled|weight|cooldownMinutes)$/;

export const STATIC_SETTINGS: SettingDescriptor[] = [
  {
    key: 'system.locale',
    category: 'system',
    description: 'Default interface locale (en | ko); conversational response language is set separately per session.',
    valueType: 'enum',
    allowedValues: ['en', 'ko'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['en', 'ko']),
    get: async () => ({ value: config.get('system.locale', 'en'), source: config.getValueSource('system.locale') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('system.locale', v);
      else config.set('system.locale', v);
    },
  },
  {
    key: 'system.timezone',
    category: 'system',
    description: 'IANA timezone used for runtime clock and cron scheduling (e.g. Asia/Seoul, UTC).',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().min(1).max(64),
    get: async () => ({ value: config.get('system.timezone', null), source: config.getValueSource('system.timezone') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('system.timezone', v);
      else config.set('system.timezone', v);
    },
  },
  {
    key: 'system.logLevel',
    category: 'system',
    description: 'Runtime log verbosity (debug | info | warn | error).',
    valueType: 'enum',
    allowedValues: ['debug', 'info', 'warn', 'error'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['debug', 'info', 'warn', 'error']),
    get: async () => ({ value: config.get('system.logLevel', 'info'), source: config.getValueSource('system.logLevel') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('system.logLevel', v);
      else config.set('system.logLevel', v);
    },
  },
  {
    key: 'default.profile',
    category: 'default',
    description: 'Default operational profile ID for new sessions.',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().min(1).max(64).regex(/^[a-zA-Z0-9._-]+$/),
    get: async () => ({ value: config.get('default.profile', 'developer'), source: config.getValueSource('default.profile') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('default.profile', v);
      else config.set('default.profile', v);
    },
  },
  {
    key: 'default.template',
    category: 'default',
    description: 'Default task template for new sessions.',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().min(1).max(64),
    get: async () => ({ value: config.get('default.template', 'code-edit'), source: config.getValueSource('default.template') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('default.template', v);
      else config.set('default.template', v);
    },
  },
  {
    key: 'default.model',
    category: 'default',
    description: 'Default LLM model ID (persisted to settings.json and synced to modelManager).',
    valueType: 'string',
    riskTier: 2,
    persistence: 'models.json',
    schema: z.string().min(1).max(128),
    get: async () => {
      return { value: requireSelfConfigAdapter('models').getDefaultModelId() || config.get('default.model'), source: 'models.json' };
    },
    apply: async (v, ctx) => {
      requireSelfConfigAdapter('models').setDefaultModel(String(v));
      if (ctx.persist) config.setPersistent('default.model', String(v));
      else config.set('default.model', String(v));
    },
  },
  {
    key: 'harness.adaptiveExecution',
    category: 'harness',
    description: 'Enable bounded BASIC-mode evidence-based quality model routing (separate from explicit PLAN mode and fallback).',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('harness.adaptiveExecution', true), source: config.getValueSource('harness.adaptiveExecution') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('harness.adaptiveExecution', v);
      else config.set('harness.adaptiveExecution', v);
    },
  },
  {
    key: 'harness.methodology.enabled',
    category: 'harness',
    description: 'Enable Core Cognitive Methodology Kernel (dynamic KV archetype playbooks, CompletionGate, and closed-loop bio-reflexes).',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('harness.methodology.enabled', true) !== false, source: config.getValueSource('harness.methodology.enabled') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('harness.methodology.enabled', Boolean(v));
      else config.set('harness.methodology.enabled', Boolean(v));
    },
  },
  {
    key: 'harness.maxIterations',
    category: 'harness',
    description: 'Maximum agent loop iterations per turn (1..50).',
    valueType: 'number',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.number().int().min(1).max(50),
    get: async () => ({ value: config.get('harness.maxIterations', 20), source: config.getValueSource('harness.maxIterations') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('harness.maxIterations', v);
      else config.set('harness.maxIterations', v);
    },
  },
  {
    key: 'harness.timeoutMs',
    category: 'harness',
    description: 'Default per-call harness timeout in milliseconds (5000..300000).',
    valueType: 'number',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.number().int().min(5000).max(300000),
    get: async () => ({ value: config.get('harness.timeoutMs', 60000), source: config.getValueSource('harness.timeoutMs') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('harness.timeoutMs', v);
      else config.set('harness.timeoutMs', v);
    },
  },
  {
    key: 'harness.circuitBreakerThreshold',
    category: 'harness',
    description: 'Consecutive failure threshold before tripping model circuit breaker (1..10).',
    valueType: 'number',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.number().int().min(1).max(10),
    get: async () => ({
      value: config.get('harness.circuitBreakerThreshold', 3),
      source: config.getValueSource('harness.circuitBreakerThreshold'),
    }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('harness.circuitBreakerThreshold', v);
      else config.set('harness.circuitBreakerThreshold', v);
    },
  },
  {
    key: 'models.active',
    category: 'models',
    description: 'Currently active LLM model ID.',
    valueType: 'string',
    riskTier: 2,
    persistence: 'runtime',
    schema: z.string().min(1).max(128),
    get: async () => {
      return { value: requireSelfConfigAdapter('models').getActiveModelId(), source: 'runtime' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('models').setActiveModel(String(v));
    },
  },
  {
    key: 'models.autoSpecialized',
    category: 'models',
    description: 'Enable capability-driven automatic specialized model routing.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'models.json',
    schema: z.boolean(),
    get: async () => {
      const summary = requireSelfConfigAdapter('models').getRoutingSummary();
      return { value: Boolean(summary.autoSpecialized), source: 'models.json' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('models').setAutoSpecialized(Boolean(v));
    },
  },
  {
    key: 'models.routing.strategy',
    category: 'models',
    description: 'Apply dynamic model routing strategy (balanced | quality | speed | cost | local).',
    valueType: 'enum',
    allowedValues: ['balanced', 'quality', 'speed', 'cost', 'local'],
    riskTier: 2,
    persistence: 'models.json',
    schema: z.enum(['balanced', 'quality', 'speed', 'cost', 'local']),
    get: async () => {
      const summary = requireSelfConfigAdapter('models').getRoutingSummary();
      return { value: summary.strategy || 'balanced', source: 'models.json' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('models').applyRoutingStrategy(v);
    },
  },
  {
    key: 'budget.dailyUsd',
    category: 'budget',
    description: 'Daily API cost limit in USD (number >= 0, or null to disable).',
    valueType: 'number|null',
    riskTier: 3,
    persistence: 'budget.db',
    schema: z.union([z.number().min(0).max(10000), z.null()]),
    get: async () => {
      return { value: requireSelfConfigAdapter('costLedger').getLimits().dailyLimitUsd, source: 'budget.db' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('costLedger').setLimit('daily', v === null ? null : Number(v));
    },
  },
  {
    key: 'budget.monthlyUsd',
    category: 'budget',
    description: 'Monthly API cost limit in USD (number >= 0, or null to disable).',
    valueType: 'number|null',
    riskTier: 3,
    persistence: 'budget.db',
    schema: z.union([z.number().min(0).max(100000), z.null()]),
    get: async () => {
      return { value: requireSelfConfigAdapter('costLedger').getLimits().monthlyLimitUsd, source: 'budget.db' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('costLedger').setLimit('monthly', v === null ? null : Number(v));
    },
  },
  {
    key: 'budget.action',
    category: 'budget',
    description: 'Action taken when budget cap is reached (warn | downgrade | pause).',
    valueType: 'enum',
    allowedValues: ['warn', 'downgrade', 'pause'],
    riskTier: 3,
    persistence: 'budget.db',
    schema: z.enum(['warn', 'downgrade', 'pause']),
    get: async () => {
      return { value: requireSelfConfigAdapter('costLedger').getLimits().action, source: 'budget.db' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('costLedger').setAction(v);
    },
  },
  {
    key: 'sandbox.driver',
    category: 'sandbox',
    description: 'Active virtual execution sandbox driver (host-jail | docker | cloud).',
    valueType: 'enum',
    allowedValues: ['host-jail', 'docker', 'cloud'],
    riskTier: 3,
    persistence: 'sandbox',
    schema: z.enum(['host-jail', 'docker', 'cloud']),
    get: async () => {
      return { value: requireSelfConfigAdapter('sandbox').getActiveDriverName(), source: config.getValueSource('sandbox.driver') };
    },
    apply: async (v, ctx) => {
      requireSelfConfigAdapter('sandbox').setActiveDriver(v);
      if (ctx.persist) config.setPersistent('sandbox.driver', v);
      else config.set('sandbox.driver', v);
    },
  },
  {
    key: 'doll.interactionDensity',
    category: 'doll',
    description: 'Aria SD sticker/companion reaction density (quiet | milestone | expressive).',
    valueType: 'enum',
    allowedValues: ['quiet', 'milestone', 'expressive'],
    riskTier: 2,
    persistence: 'dolls.db',
    schema: z.enum(['quiet', 'milestone', 'expressive']),
    get: async () => {
      const snap = requireSelfConfigAdapter('dolls').getStatusSnapshot();
      return { value: snap.genome?.channel?.interactionDensity || 'milestone', source: 'dolls.db' };
    },
    apply: async (v) => {
      requireSelfConfigAdapter('dolls').setInteractionDensity(v);
    },
  },
  {
    key: 'doll.sendStickers',
    category: 'doll',
    description: 'Enable or disable transparent Aria SD sticker dispatch on companion channels.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'dolls.db',
    schema: z.boolean(),
    get: async () => {
      const snap = requireSelfConfigAdapter('dolls').getStatusSnapshot();
      return { value: snap.genome?.channel?.sendStickers !== false, source: 'dolls.db' };
    },
    apply: async (v) => {
      const dolls = requireSelfConfigAdapter('dolls');
      const snap = dolls.getStatusSnapshot();
      const density = snap.genome?.channel?.interactionDensity || 'milestone';
      dolls.setInteractionDensity(density, { sendStickers: Boolean(v) });
    },
  },
  {
    key: 'approval.mode',
    category: 'approval',
    description: 'HITL approval policy mode (manual | auto | turbo). Escalating above manual requires Tier 4 HITL approval.',
    valueType: 'enum',
    allowedValues: ['manual', 'auto', 'turbo'],
    riskTier: 4,
    persistence: 'approval-grants',
    schema: z.enum(['manual', 'auto', 'turbo']),
    // Downgrading back to stricter manual mode is always safe (Tier 2); escalating to auto/turbo requires HITL (Tier 4).
    resolveRiskTier: (val) => (String(val).toLowerCase() === 'manual' ? 2 : 4),
    get: async () => {
      return { value: requireSelfConfigAdapter('approvals').getMode(), source: 'approval-grants' };
    },
    apply: async (v, ctx) => {
      requireSelfConfigAdapter('approvals').setMode(v, ctx.session, ctx.persist);
    },
  },
  {
    key: 'media.sttProvider',
    category: 'voice',
    description: 'Inbound audio/voice note STT provider (auto | local | gemini | google | openai | groq | disabled).',
    valueType: 'enum',
    allowedValues: ['auto', 'local', 'gemini', 'google', 'openai', 'groq', 'disabled'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['auto', 'local', 'gemini', 'google', 'openai', 'groq', 'disabled']),
    get: async () => ({ value: config.get('media.sttProvider', 'auto'), source: config.getValueSource('media.sttProvider') }),
    apply: async (v, ctx) => {
      if (ctx.persist) {
        config.setPersistent('media.sttProvider', v);
        config.setPersistent('voice.stt.provider', v);
      } else {
        config.set('media.sttProvider', v);
        config.set('voice.stt.provider', v);
      }
    },
  },
  {
    key: 'media.videoProvider',
    category: 'voice',
    description: 'Inbound video analysis provider (auto | gemini | google | disabled).',
    valueType: 'enum',
    allowedValues: ['auto', 'gemini', 'google', 'disabled'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['auto', 'gemini', 'google', 'disabled']),
    get: async () => ({ value: config.get('media.videoProvider', 'auto'), source: config.getValueSource('media.videoProvider') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('media.videoProvider', v);
      else config.set('media.videoProvider', v);
    },
  },
  {
    key: 'voice.enabled',
    category: 'voice',
    description: 'Master toggle for voice features (explicit opt-in; default false).',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: Boolean(config.get('voice.enabled', false)), source: config.getValueSource('voice.enabled') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.enabled', Boolean(v));
      else config.set('voice.enabled', Boolean(v));
    },
  },
  {
    key: 'voice.language',
    category: 'voice',
    description: 'Default BCP-47 language tag for voice STT/TTS (e.g. ko-KR, en-US).',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().min(2).max(16).regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/),
    get: async () => ({ value: config.get('voice.language', 'ko-KR'), source: config.getValueSource('voice.language') }),
    apply: async (v, ctx) => {
      if (ctx.persist) {
        config.setPersistent('voice.language', v);
        config.setPersistent('voice.stt.language', v);
        config.setPersistent('media.sttLanguage', v);
      } else {
        config.set('voice.language', v);
        config.set('voice.stt.language', v);
        config.set('media.sttLanguage', v);
      }
    },
  },
  {
    key: 'voice.tts.provider',
    category: 'voice',
    description: `Primary Brain TTS provider (${TTS_PROVIDERS.join(' | ')}).`,
    valueType: 'enum',
    allowedValues: [...TTS_PROVIDERS],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(TTS_PROVIDERS),
    get: async () => ({ value: config.get('voice.tts.provider', 'browser:local'), source: config.getValueSource('voice.tts.provider') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.provider', v);
      else config.set('voice.tts.provider', v);
    },
  },
  {
    key: 'voice.tts.fallbackToLocal',
    category: 'voice',
    description: 'Automatically fall back to local OS/browser TTS when the configured TTS provider fails.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: Boolean(config.get('voice.tts.fallbackToLocal', false)), source: config.getValueSource('voice.tts.fallbackToLocal') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.fallbackToLocal', Boolean(v));
      else config.set('voice.tts.fallbackToLocal', Boolean(v));
    },
  },
  {
    key: 'voice.stt.provider',
    category: 'voice',
    description: `Primary Brain STT provider (${STT_PROVIDERS.join(' | ')}).`,
    valueType: 'enum',
    allowedValues: [...STT_PROVIDERS],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(STT_PROVIDERS),
    get: async () => ({ value: config.get('voice.stt.provider', 'auto'), source: config.getValueSource('voice.stt.provider') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.stt.provider', v);
      else config.set('voice.stt.provider', v);
    },
  },
  {
    key: 'voice.tts.model',
    category: 'voice',
    description: 'Optional TTS model identifier for cloud or custom-url providers.',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().max(128),
    get: async () => ({ value: String(config.get('voice.tts.model', '') || ''), source: config.getValueSource('voice.tts.model') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.model', String(v));
      else config.set('voice.tts.model', String(v));
    },
  },
  {
    key: 'voice.tts.protocol',
    category: 'voice',
    description: `Custom TTS endpoint protocol (${TTS_PROTOCOLS.join(' | ')}).`,
    valueType: 'enum',
    allowedValues: [...TTS_PROTOCOLS],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(TTS_PROTOCOLS),
    get: async () => ({ value: config.get('voice.tts.protocol', 'generic'), source: config.getValueSource('voice.tts.protocol') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.protocol', v);
      else config.set('voice.tts.protocol', v);
    },
  },
  {
    key: 'voice.tts.url',
    category: 'voice',
    description: 'Custom TTS HTTPS or loopback HTTP endpoint URL (or empty string to clear).',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().max(512).refine((val) => {
      const trimmed = val.trim();
      if (!trimmed) return true;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:') return true;
        if (parsed.protocol === 'http:') {
          const host = parsed.hostname.toLowerCase();
          return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
        }
        return false;
      } catch {
        return false;
      }
    }, 'URL must be empty, HTTPS, or loopback HTTP (localhost / 127.0.0.1 / ::1).'),
    get: async () => ({ value: String(config.get('voice.tts.url', '') || ''), source: config.getValueSource('voice.tts.url') }),
    apply: async (v, ctx) => {
      const clean = String(v).trim();
      if (ctx.persist) config.setPersistent('voice.tts.url', clean);
      else config.set('voice.tts.url', clean);
    },
  },
  {
    key: 'voice.tts.voice',
    category: 'voice',
    description: 'Default voice name for Brain local/cloud TTS.',
    valueType: 'string',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.string().min(1).max(64),
    get: async () => ({ value: config.get('voice.tts.voice', 'default'), source: config.getValueSource('voice.tts.voice') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.voice', v);
      else config.set('voice.tts.voice', v);
    },
  },
  {
    key: 'voice.tts.rate',
    category: 'voice',
    description: 'Speech rate adjustment for local OS TTS (-10 to 10; 0 = normal).',
    valueType: 'number',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.number().min(-10).max(10),
    get: async () => ({ value: Number(config.get('voice.tts.rate', 0)), source: config.getValueSource('voice.tts.rate') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.rate', Number(v));
      else config.set('voice.tts.rate', Number(v));
    },
  },
  {
    key: 'voice.channels.telegram.outboundVoiceReply',
    category: 'voice',
    description: 'Telegram outbound voice reply policy (disabled | on-request | mirror-voice).',
    valueType: 'enum',
    allowedValues: [...OUTBOUND_VOICE_REPLY_MODES],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(OUTBOUND_VOICE_REPLY_MODES),
    get: async () => ({ value: config.get('voice.channels.telegram.outboundVoiceReply', 'disabled'), source: config.getValueSource('voice.channels.telegram.outboundVoiceReply') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.telegram.outboundVoiceReply', v);
      else config.set('voice.channels.telegram.outboundVoiceReply', v);
    },
  },
  {
    key: 'voice.channels.slack.outboundVoiceReply',
    category: 'voice',
    description: 'Slack outbound voice reply policy (disabled | on-request | mirror-voice).',
    valueType: 'enum',
    allowedValues: [...OUTBOUND_VOICE_REPLY_MODES],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(OUTBOUND_VOICE_REPLY_MODES),
    get: async () => ({ value: config.get('voice.channels.slack.outboundVoiceReply', 'disabled'), source: config.getValueSource('voice.channels.slack.outboundVoiceReply') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.slack.outboundVoiceReply', v);
      else config.set('voice.channels.slack.outboundVoiceReply', v);
    },
  },
  {
    key: 'voice.channels.discord.outboundVoiceReply',
    category: 'voice',
    description: 'Discord outbound voice reply policy (disabled | on-request | mirror-voice).',
    valueType: 'enum',
    allowedValues: [...OUTBOUND_VOICE_REPLY_MODES],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(OUTBOUND_VOICE_REPLY_MODES),
    get: async () => ({ value: config.get('voice.channels.discord.outboundVoiceReply', 'disabled'), source: config.getValueSource('voice.channels.discord.outboundVoiceReply') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.discord.outboundVoiceReply', v);
      else config.set('voice.channels.discord.outboundVoiceReply', v);
    },
  },
  {
    key: 'voice.channels.telegram.inboundStt',
    category: 'voice',
    description: 'Enable automatic inbound voice/audio STT transcription for Telegram messages.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('voice.channels.telegram.inboundStt', true) !== false, source: config.getValueSource('voice.channels.telegram.inboundStt') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.telegram.inboundStt', Boolean(v));
      else config.set('voice.channels.telegram.inboundStt', Boolean(v));
    },
  },
  {
    key: 'voice.channels.slack.inboundStt',
    category: 'voice',
    description: 'Enable automatic inbound voice/audio STT transcription for Slack messages.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('voice.channels.slack.inboundStt', true) !== false, source: config.getValueSource('voice.channels.slack.inboundStt') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.slack.inboundStt', Boolean(v));
      else config.set('voice.channels.slack.inboundStt', Boolean(v));
    },
  },
  {
    key: 'voice.channels.discord.inboundStt',
    category: 'voice',
    description: 'Enable automatic inbound voice/audio STT transcription for Discord messages.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('voice.channels.discord.inboundStt', true) !== false, source: config.getValueSource('voice.channels.discord.inboundStt') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.discord.inboundStt', Boolean(v));
      else config.set('voice.channels.discord.inboundStt', Boolean(v));
    },
  },
  {
    key: 'voice.channels.desktop.allowLocalSpeak',
    category: 'voice',
    description: 'Allow local OS speaker playback on desktop sessions.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('voice.channels.desktop.allowLocalSpeak', true) !== false, source: config.getValueSource('voice.channels.desktop.allowLocalSpeak') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.desktop.allowLocalSpeak', Boolean(v));
      else config.set('voice.channels.desktop.allowLocalSpeak', Boolean(v));
    },
  },
  {
    key: 'voice.channels.yongyeon.voiceEnabled',
    category: 'voice',
    description: 'Enable spoken TTS output in Yongyeon 3D Sanctuary using the shared voice.tts provider.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: Boolean(config.get('voice.channels.yongyeon.voiceEnabled', false)), source: config.getValueSource('voice.channels.yongyeon.voiceEnabled') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.yongyeon.voiceEnabled', Boolean(v));
      else config.set('voice.channels.yongyeon.voiceEnabled', Boolean(v));
    },
  },
  {
    key: 'voice.channels.telegram.blockLocalSpeakerFallback',
    category: 'voice',
    description: 'Prevent Telegram sessions from falling back to the local Windows/macOS speaker when voice reply is requested.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('voice.channels.telegram.blockLocalSpeakerFallback', true) !== false, source: config.getValueSource('voice.channels.telegram.blockLocalSpeakerFallback') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.telegram.blockLocalSpeakerFallback', Boolean(v));
      else config.set('voice.channels.telegram.blockLocalSpeakerFallback', Boolean(v));
    },
  },
  {
    key: 'voice.channels.webCockpit.mode',
    category: 'voice',
    description: 'Web Cockpit Live Studio voice capture mode (ptt | vad).',
    valueType: 'enum',
    allowedValues: ['ptt', 'vad'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['ptt', 'vad']),
    get: async () => ({ value: config.get('voice.channels.webCockpit.mode', 'ptt'), source: config.getValueSource('voice.channels.webCockpit.mode') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.webCockpit.mode', v);
      else config.set('voice.channels.webCockpit.mode', v);
    },
  },
  {
    key: 'voice.safety.allowSilentCloudFallback',
    category: 'voice',
    description: 'Per-Feature Provider Policy: disallow silent fallback to external cloud TTS/STT providers (true requires Tier 4 HITL).',
    valueType: 'boolean',
    riskTier: 4,
    persistence: 'settings.json',
    schema: z.boolean(),
    resolveRiskTier: (val) => (Boolean(val) ? 4 : 2),
    get: async () => ({ value: Boolean(config.get('voice.safety.allowSilentCloudFallback', false)), source: config.getValueSource('voice.safety.allowSilentCloudFallback') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.safety.allowSilentCloudFallback', Boolean(v));
      else config.set('voice.safety.allowSilentCloudFallback', Boolean(v));
    },
  },
  {
    key: 'companion.enabled',
    category: 'doll',
    description: 'Master toggle for configurable Companion Mode (recall cues, lifestyle heartbeat, Live Doll binding, compact UI).',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: Boolean(config.get('companion.enabled', false)), source: config.getValueSource('companion.enabled') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.enabled', Boolean(v));
      else config.set('companion.enabled', Boolean(v));
    },
  },
  {
    key: 'companion.incognitoDefault',
    category: 'doll',
    description: 'Default turns to incognito (zero-persistence: skips memory, episode, lesson, and Doll state writes).',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: Boolean(config.get('companion.incognitoDefault', false)), source: config.getValueSource('companion.incognitoDefault') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.incognitoDefault', Boolean(v));
      else config.set('companion.incognitoDefault', Boolean(v));
    },
  },
  {
    key: 'companion.recallCuesEnabled',
    category: 'doll',
    description: 'Inject a bounded <companion_cue> into dynamic user turn context from existing Doll intentions and journal.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('companion.recallCuesEnabled', true) !== false, source: config.getValueSource('companion.recallCuesEnabled') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.recallCuesEnabled', Boolean(v));
      else config.set('companion.recallCuesEnabled', Boolean(v));
    },
  },
  {
    key: 'companion.conversationalHeartbeat',
    category: 'doll',
    description: 'Use natural conversational openings instead of status-report style during proactive Doll heartbeats.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('companion.conversationalHeartbeat', true) !== false, source: config.getValueSource('companion.conversationalHeartbeat') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.conversationalHeartbeat', Boolean(v));
      else config.set('companion.conversationalHeartbeat', Boolean(v));
    },
  },
  {
    key: 'companion.cadenceAdaptive',
    category: 'doll',
    description: 'Adapt proactive heartbeat ping timing when previous pings are unanswered.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('companion.cadenceAdaptive', true) !== false, source: config.getValueSource('companion.cadenceAdaptive') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.cadenceAdaptive', Boolean(v));
      else config.set('companion.cadenceAdaptive', Boolean(v));
    },
  },
  {
    key: 'companion.openingStyle',
    category: 'doll',
    description: 'Preferred conversational heartbeat opening style (warm | concise | playful).',
    valueType: 'enum',
    allowedValues: [...COMPANION_OPENING_STYLES],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(COMPANION_OPENING_STYLES),
    get: async () => ({ value: config.get('companion.openingStyle', 'warm'), source: config.getValueSource('companion.openingStyle') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.openingStyle', v);
      else config.set('companion.openingStyle', v);
    },
  },
  {
    key: 'companion.liveBindDoll',
    category: 'doll',
    description: 'Inject mounted Doll identity and active recall cues into Live Control voice sessions.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('companion.liveBindDoll', true) !== false, source: config.getValueSource('companion.liveBindDoll') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.liveBindDoll', Boolean(v));
      else config.set('companion.liveBindDoll', Boolean(v));
    },
  },
  {
    key: 'companion.collapseToolLogsInUi',
    category: 'doll',
    description: 'Collapse <tool_call> cards in Cockpit chat while Companion Mode is enabled.',
    valueType: 'boolean',
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.boolean(),
    get: async () => ({ value: config.get('companion.collapseToolLogsInUi', true) !== false, source: config.getValueSource('companion.collapseToolLogsInUi') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('companion.collapseToolLogsInUi', Boolean(v));
      else config.set('companion.collapseToolLogsInUi', Boolean(v));
    },
  },
];

export const STATIC_MAP = new Map<string, SettingDescriptor>(STATIC_SETTINGS.map((s) => [s.key, s]));

export function resolveDynamicDescriptor(key: string): SettingDescriptor | null {
  const driveMatch = key.match(DYNAMIC_DRIVE_RE);
  if (driveMatch) {
    const driveId = driveMatch[1] as 'curiosity' | 'care' | 'craft' | 'order';
    const field = driveMatch[2] as 'enabled' | 'weight' | 'cooldownMinutes';
    if (!VALID_DRIVE_IDS.has(driveId)) return null;
    const schema =
      field === 'enabled'
        ? z.boolean()
        : field === 'weight'
          ? z.number().min(0).max(1)
          : z.number().int().min(0).max(10080);
    const valueType = field === 'enabled' ? 'boolean' : 'number';
    return {
      key,
      category: 'doll',
      description: `Mounted Doll '${driveId}' drive ${field} setting.`,
      valueType,
      riskTier: 2,
      persistence: 'dolls.db',
      schema,
      get: async () => {
        const snap = requireSelfConfigAdapter('dolls').getStatusSnapshot();
        return { value: (snap.genome?.drives?.[driveId] as any)?.[field], source: 'dolls.db' };
      },
      apply: async (v) => {
        const dolls = requireSelfConfigAdapter('dolls');
        const snap = dolls.getStatusSnapshot();
        if (!snap.genome) throw new Error('No Doll initialized. Run `/doll init` first.');
        dolls.updateDriveConfig(snap.genome.id, driveId, { [field]: v });
      },
    };
  }
  return null;
}

export function getSettingDescriptor(key: string): SettingDescriptor | null {
  const trimmed = String(key || '').trim();
  return STATIC_MAP.get(trimmed) || resolveDynamicDescriptor(trimmed);
}
