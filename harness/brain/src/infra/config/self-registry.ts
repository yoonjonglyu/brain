// src/infra/config/self-registry.ts
// Single Source of Truth (SSOT) declarative registry for inspectable & safely controllable harness settings.
// Reuses Zod validation, persistent settings.json overlay, existing subsystem APIs, audit.db, and change rollback.

import { z } from 'zod';
import config from './index.js';
import {
  findConfigChange,
  listConfigHistory,
  markConfigChangeReverted,
  recordConfigChange,
  type ConfigChangeEntry,
} from './settings-store.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import auditLogger from '../audit-logger.js';

export interface SelfConfigRuntimeAdapters {
  models: {
    getDefaultModelId(): string | undefined;
    setDefaultModel(modelId: string): void;
    getActiveModelId(): string | undefined;
    setActiveModel(modelId: string): void;
    getRoutingSummary(): { autoSpecialized?: boolean; strategy?: string };
    setAutoSpecialized(enabled: boolean): void;
    applyRoutingStrategy(strategy: string): void;
  };
  costLedger: {
    getLimits(): { dailyLimitUsd: number | null; monthlyLimitUsd: number | null; action: string };
    setLimit(period: 'daily' | 'monthly', usd: number | null): void;
    setAction(action: string): void;
  };
  sandbox: {
    getActiveDriverName(): string;
    setActiveDriver(driver: string): void;
  };
  dolls: {
    getStatusSnapshot(): { genome?: any };
    setInteractionDensity(density: string, opts?: { sendStickers?: boolean }): void;
    updateDriveConfig(dollId: string, driveId: string, patch: Record<string, any>): void;
  };
  approvals: {
    getMode(): string;
    setMode(mode: string, session?: any, persist?: boolean): void;
  };
}

const _adapters: Partial<SelfConfigRuntimeAdapters> = {};

export function registerSelfConfigAdapters(adapters: Partial<SelfConfigRuntimeAdapters>): void {
  Object.assign(_adapters, adapters);
}

function requireAdapter<K extends keyof SelfConfigRuntimeAdapters>(name: K): SelfConfigRuntimeAdapters[K] {
  const adapter = _adapters[name];
  if (!adapter) {
    throw new Error(`[SelfConfigRegistry] Runtime adapter '${name}' is not registered (call bootstrapBrainComposition()).`);
  }
  return adapter;
}

export type SettingRiskTier = 2 | 3 | 4;
export type SettingPersistence =
  | 'settings.json'
  | 'models.json'
  | 'budget.db'
  | 'dolls.db'
  | 'approval-grants'
  | 'sandbox'
  | 'runtime';

export interface SettingApplyContext {
  persist: boolean;
  session?: any;
  actor: string;
  sessionId?: string;
  reason?: string;
}

export interface SettingDescriptor {
  key: string;
  category: 'system' | 'default' | 'harness' | 'models' | 'budget' | 'sandbox' | 'doll' | 'approval' | 'voice';
  description: string;
  valueType: string;
  allowedValues?: string[];
  riskTier: SettingRiskTier;
  persistence: SettingPersistence;
  requiresRestart?: boolean;
  schema: z.ZodTypeAny;
  resolveRiskTier?: (value: any) => SettingRiskTier;
  get: () => Promise<{ value: any; source: string }>;
  apply: (value: any, ctx: SettingApplyContext) => Promise<void>;
}

export interface PublicSettingSchema {
  key: string;
  category: SettingDescriptor['category'];
  description: string;
  valueType: string;
  allowedValues?: string[];
  riskTier: SettingRiskTier;
  persistence: SettingPersistence;
  requiresRestart: boolean;
  currentValue: any;
  source: string;
}

export interface ApplySettingOptions {
  key: string;
  value: any;
  dryRun?: boolean;
  persist?: boolean;
  actor?: string;
  session?: any;
  sessionId?: string;
  reason?: string;
  platform?: string;
}

export interface ApplySettingResult {
  success: boolean;
  code?: string;
  message: string;
  dryRun?: boolean;
  key: string;
  oldValue?: any;
  newValue?: any;
  persistence?: SettingPersistence;
  riskTier?: SettingRiskTier;
  requiresRestart?: boolean;
  changeId?: string;
}

const BLOCKED_KEY_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /^\.env/i, reason: '.env variables and secrets cannot be modified via self-config (use local CLI `/env` or edit .env).' },
  { re: /(?:^|\.)keys?(?:\.|$)|(?:api_?key|access_?key|private_?key|token|secret|password)/i, reason: 'Secrets and credentials are strictly CLI/user-only.' },
  { re: /^global_security\b|^input_security\b|^rsi/i, reason: 'Tier 0 security/RSI boundaries are immutable.' },
  { re: /^gateway\..*(?:allowedchatids|allowedchannelids|token|secret)/i, reason: 'Gateway RBAC allowlists and tokens are CLI/user-only.' },
  { re: /^paths\./i, reason: 'System storage paths are managed by environment/PATHS SSOT.' },
  { re: /^(?:__proto__|constructor|prototype)$|\.(?:__proto__|constructor|prototype)(?:\.|$)/, reason: 'Invalid configuration path.' },
];

export function checkBlockedSelfConfigKey(key: string): { blocked: boolean; reason?: string } {
  const trimmed = String(key || '').trim();
  if (!trimmed) return { blocked: true, reason: 'Configuration key cannot be empty.' };
  for (const rule of BLOCKED_KEY_PATTERNS) {
    if (rule.re.test(trimmed)) {
      return { blocked: true, reason: rule.reason };
    }
  }
  return { blocked: false };
}

function coerceInputValue(raw: any, valueType: string): any {
  if (raw === null || raw === undefined) return raw;
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (valueType === 'boolean') {
    if (/^(?:true|on|1|yes)$/i.test(trimmed)) return true;
    if (/^(?:false|off|0|no)$/i.test(trimmed)) return false;
  }
  if (valueType === 'number' || valueType === 'number|null') {
    if (valueType === 'number|null' && /^(?:null|off|none)$/i.test(trimmed)) return null;
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}

const VALID_DRIVE_IDS = new Set(['curiosity', 'care', 'craft', 'order']);
const DYNAMIC_DRIVE_RE = /^doll\.drive\.(curiosity|care|craft|order)\.(enabled|weight|cooldownMinutes)$/;

const STATIC_SETTINGS: SettingDescriptor[] = [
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
      return { value: requireAdapter('models').getDefaultModelId() || config.get('default.model'), source: 'models.json' };
    },
    apply: async (v, ctx) => {
      requireAdapter('models').setDefaultModel(String(v));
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
      return { value: requireAdapter('models').getActiveModelId(), source: 'runtime' };
    },
    apply: async (v) => {
      requireAdapter('models').setActiveModel(String(v));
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
      const summary = requireAdapter('models').getRoutingSummary();
      return { value: Boolean(summary.autoSpecialized), source: 'models.json' };
    },
    apply: async (v) => {
      requireAdapter('models').setAutoSpecialized(Boolean(v));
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
      const summary = requireAdapter('models').getRoutingSummary();
      return { value: summary.strategy || 'balanced', source: 'models.json' };
    },
    apply: async (v) => {
      requireAdapter('models').applyRoutingStrategy(v);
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
      return { value: requireAdapter('costLedger').getLimits().dailyLimitUsd, source: 'budget.db' };
    },
    apply: async (v) => {
      requireAdapter('costLedger').setLimit('daily', v === null ? null : Number(v));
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
      return { value: requireAdapter('costLedger').getLimits().monthlyLimitUsd, source: 'budget.db' };
    },
    apply: async (v) => {
      requireAdapter('costLedger').setLimit('monthly', v === null ? null : Number(v));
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
      return { value: requireAdapter('costLedger').getLimits().action, source: 'budget.db' };
    },
    apply: async (v) => {
      requireAdapter('costLedger').setAction(v);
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
      return { value: requireAdapter('sandbox').getActiveDriverName(), source: config.getValueSource('sandbox.driver') };
    },
    apply: async (v, ctx) => {
      requireAdapter('sandbox').setActiveDriver(v);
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
      const snap = requireAdapter('dolls').getStatusSnapshot();
      return { value: snap.genome?.channel?.interactionDensity || 'milestone', source: 'dolls.db' };
    },
    apply: async (v) => {
      requireAdapter('dolls').setInteractionDensity(v);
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
      const snap = requireAdapter('dolls').getStatusSnapshot();
      return { value: snap.genome?.channel?.sendStickers !== false, source: 'dolls.db' };
    },
    apply: async (v) => {
      const dolls = requireAdapter('dolls');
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
      return { value: requireAdapter('approvals').getMode(), source: 'approval-grants' };
    },
    apply: async (v, ctx) => {
      requireAdapter('approvals').setMode(v, ctx.session, ctx.persist);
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
    description: 'Primary Brain TTS provider (os:local | browser:local | edge-tts | custom | gemini | openai | disabled).',
    valueType: 'enum',
    allowedValues: ['os:local', 'browser:local', 'edge-tts', 'custom', 'gemini', 'openai', 'disabled'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['os:local', 'browser:local', 'edge-tts', 'custom', 'gemini', 'openai', 'disabled']),
    get: async () => ({ value: config.get('voice.tts.provider', 'os:local'), source: config.getValueSource('voice.tts.provider') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.tts.provider', v);
      else config.set('voice.tts.provider', v);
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
    allowedValues: ['disabled', 'on-request', 'mirror-voice'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['disabled', 'on-request', 'mirror-voice']),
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
    allowedValues: ['disabled', 'on-request', 'mirror-voice'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['disabled', 'on-request', 'mirror-voice']),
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
    allowedValues: ['disabled', 'on-request', 'mirror-voice'],
    riskTier: 2,
    persistence: 'settings.json',
    schema: z.enum(['disabled', 'on-request', 'mirror-voice']),
    get: async () => ({ value: config.get('voice.channels.discord.outboundVoiceReply', 'disabled'), source: config.getValueSource('voice.channels.discord.outboundVoiceReply') }),
    apply: async (v, ctx) => {
      if (ctx.persist) config.setPersistent('voice.channels.discord.outboundVoiceReply', v);
      else config.set('voice.channels.discord.outboundVoiceReply', v);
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
];

const STATIC_MAP = new Map<string, SettingDescriptor>(STATIC_SETTINGS.map((s) => [s.key, s]));

function resolveDynamicDescriptor(key: string): SettingDescriptor | null {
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
        const snap = requireAdapter('dolls').getStatusSnapshot();
        return { value: (snap.genome?.drives?.[driveId] as any)?.[field], source: 'dolls.db' };
      },
      apply: async (v) => {
        const dolls = requireAdapter('dolls');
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

/**
 * Dynamically computes the effective Risk Tier for a self-config mutation.
 * Used by response-dispatcher.ts to enforce HITL/YOLO rules consistently per key.
 */
export function resolveSelfConfigRiskTier(key?: string, value?: any): SettingRiskTier {
  const trimmed = String(key || '').trim();
  const blocked = checkBlockedSelfConfigKey(trimmed);
  if (blocked.blocked) return 4;
  const desc = getSettingDescriptor(trimmed);
  if (!desc) return 3;
  if (desc.resolveRiskTier) return desc.resolveRiskTier(value);
  return desc.riskTier;
}

export async function listSettingSchemas(prefix?: string): Promise<PublicSettingSchema[]> {
  const normPrefix = String(prefix || '').trim().toLowerCase();
  const list = STATIC_SETTINGS.filter(
    (s) => !normPrefix || s.key.toLowerCase().startsWith(normPrefix) || s.category.toLowerCase() === normPrefix
  );

  const results: PublicSettingSchema[] = [];
  for (const desc of list) {
    let currentValue: any = undefined;
    let source: string = desc.persistence;
    try {
      const current = await desc.get();
      currentValue = current.value;
      source = current.source;
    } catch {
      currentValue = null;
      source = 'unavailable';
    }
    results.push({
      key: desc.key,
      category: desc.category,
      description: desc.description,
      valueType: desc.valueType,
      ...(desc.allowedValues ? { allowedValues: desc.allowedValues } : {}),
      riskTier: desc.riskTier,
      persistence: desc.persistence,
      requiresRestart: Boolean(desc.requiresRestart),
      currentValue,
      source,
    });
  }
  return results;
}

export async function getSelfSetting(key: string): Promise<PublicSettingSchema | null> {
  const blocked = checkBlockedSelfConfigKey(key);
  if (blocked.blocked) {
    throw new Error(blocked.reason || `Setting '${key}' is restricted.`);
  }
  const desc = getSettingDescriptor(key);
  if (!desc) return null;
  const current = await desc.get();
  return {
    key: desc.key,
    category: desc.category,
    description: desc.description,
    valueType: desc.valueType,
    ...(desc.allowedValues ? { allowedValues: desc.allowedValues } : {}),
    riskTier: desc.riskTier,
    persistence: desc.persistence,
    requiresRestart: Boolean(desc.requiresRestart),
    currentValue: current.value,
    source: current.source,
  };
}

export async function applySelfSetting(opts: ApplySettingOptions): Promise<ApplySettingResult> {
  const key = String(opts.key || '').trim();
  const blocked = checkBlockedSelfConfigKey(key);
  if (blocked.blocked) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_FORBIDDEN',
      key,
      message: blocked.reason || `Setting '${key}' cannot be modified via self-config.`,
    };
  }

  const desc = getSettingDescriptor(key);
  if (!desc) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_UNKNOWN_KEY',
      key,
      message: `Unknown controllable setting '${key}'. Inspect allowed keys via describeCapabilitiesAsync('config') or '/config schema'.`,
    };
  }

  const coerced = coerceInputValue(opts.value, desc.valueType);
  const parsed = desc.schema.safeParse(coerced);
  if (!parsed.success) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_INVALID_VALUE',
      key,
      message: `Invalid value for '${key}': ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    };
  }

  const newValue = parsed.data;
  const effectiveRiskTier = desc.resolveRiskTier ? desc.resolveRiskTier(newValue) : desc.riskTier;
  const persist = opts.persist !== false;

  let oldValue: any = undefined;
  try {
    oldValue = (await desc.get()).value;
  } catch {
    oldValue = undefined;
  }

  if (opts.dryRun) {
    return {
      success: true,
      dryRun: true,
      key,
      oldValue,
      newValue,
      persistence: persist ? desc.persistence : 'runtime',
      riskTier: effectiveRiskTier,
      requiresRestart: Boolean(desc.requiresRestart),
      message: `[Dry-Run] Would change '${key}' from ${JSON.stringify(oldValue)} to ${JSON.stringify(newValue)} (${persist ? desc.persistence : 'runtime'}).`,
    };
  }

  try {
    await desc.apply(newValue, {
      persist,
      session: opts.session,
      actor: opts.actor || 'agent',
      sessionId: opts.sessionId,
      reason: opts.reason,
    });
  } catch (err: any) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_APPLY_FAILED',
      key,
      oldValue,
      newValue,
      message: `Failed to apply '${key}': ${err?.message || String(err)}`,
    };
  }

  const change = recordConfigChange({
    key,
    oldValue,
    newValue,
    persistence: persist ? desc.persistence : 'runtime',
    actor: opts.actor || 'agent',
    sessionId: opts.sessionId,
    reason: opts.reason,
  });

  auditLogger.log({
    platform: opts.platform || 'cli',
    sessionId: opts.sessionId || '',
    actionType: 'command',
    actionName: `self.config.set:${key}`,
    decision: 'allow',
    detail: `${JSON.stringify(oldValue)} -> ${JSON.stringify(newValue)} (${change.changeId})`,
  });

  globalEventBus.emit('config:changed', {
    changeId: change.changeId,
    key,
    oldValue,
    newValue,
    persistence: change.persistence,
    actor: change.actor,
    timestamp: change.timestamp,
  });

  return {
    success: true,
    dryRun: false,
    key,
    oldValue,
    newValue,
    persistence: persist ? desc.persistence : 'runtime',
    riskTier: effectiveRiskTier,
    requiresRestart: Boolean(desc.requiresRestart),
    changeId: change.changeId,
    message: `Updated '${key}': ${JSON.stringify(oldValue)} -> ${JSON.stringify(newValue)} (saved: ${persist ? desc.persistence : 'runtime'}, rollbackId: ${change.changeId}).`,
  };
}

export async function revertSelfSetting(
  changeId?: string,
  opts: { actor?: string; session?: any; sessionId?: string; platform?: string } = {}
): Promise<ApplySettingResult> {
  const entry = findConfigChange(changeId);
  if (!entry) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_HISTORY_EMPTY',
      key: '',
      message: changeId
        ? `Config change '${changeId}' not found.`
        : 'No revertible config change found in history.',
    };
  }
  if (entry.reverted) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_ALREADY_REVERTED',
      key: entry.key,
      message: `Config change '${entry.changeId}' was already reverted.`,
    };
  }

  const desc = getSettingDescriptor(entry.key);
  if (!desc) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_UNKNOWN_KEY',
      key: entry.key,
      message: `Setting '${entry.key}' is no longer registered.`,
    };
  }

  const targetValue = entry.oldValue;
  const persist = entry.persistence !== 'runtime';
  try {
    if (targetValue === null && desc.persistence === 'settings.json' && desc.valueType !== 'number|null') {
      config.unsetPersistent(entry.key);
    } else {
      await desc.apply(targetValue, {
        persist,
        session: opts.session,
        actor: opts.actor || 'agent-revert',
        sessionId: opts.sessionId,
        reason: `Revert ${entry.changeId}`,
      });
    }
  } catch (err: any) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_REVERT_FAILED',
      key: entry.key,
      message: `Failed to revert '${entry.changeId}' (${entry.key}): ${err?.message || String(err)}`,
    };
  }

  markConfigChangeReverted(entry.changeId);
  auditLogger.log({
    platform: opts.platform || 'cli',
    sessionId: opts.sessionId || '',
    actionType: 'command',
    actionName: `self.config.revert:${entry.key}`,
    decision: 'allow',
    detail: `Reverted ${entry.changeId}: ${JSON.stringify(entry.newValue)} -> ${JSON.stringify(targetValue)}`,
  });

  return {
    success: true,
    key: entry.key,
    oldValue: entry.newValue,
    newValue: targetValue,
    persistence: entry.persistence as SettingPersistence,
    changeId: entry.changeId,
    message: `Reverted '${entry.key}' (${entry.changeId}): ${JSON.stringify(entry.newValue)} -> ${JSON.stringify(targetValue)}.`,
  };
}

export function getSelfConfigHistory(limit: number = 20): ConfigChangeEntry[] {
  return listConfigHistory(limit);
}
