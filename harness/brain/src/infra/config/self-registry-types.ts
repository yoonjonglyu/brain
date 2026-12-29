// src/infra/config/self-registry-types.ts
// Types, runtime adapter hooks, blocked-key rules, and input coercion for self-config registry

import { z } from 'zod';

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

export function requireSelfConfigAdapter<K extends keyof SelfConfigRuntimeAdapters>(name: K): SelfConfigRuntimeAdapters[K] {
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

export const BLOCKED_KEY_PATTERNS: Array<{ re: RegExp; reason: string }> = [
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

export function coerceInputValue(raw: any, valueType: string): any {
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

