// src/models/model-registry-helpers.ts
// Zone B (Atomic Functional): Pure model settings normalization, patching,
// endpoint merging, fallback hop ranking, timeout budgeting, and read projections.

import { DEFAULT_MODEL_STAGES, DEFAULT_SPECIALIZED_MODELS } from './defaults.js';
import { DEFAULT_PROVIDER_DEFAULTS, MODELS_REGISTRY_SCHEMA_VERSION } from '../infra/config/migrations.js';
import { resolveModelPricingRates } from './pricing.js';
import type { RoutingConfig } from './routing-profiles.js';
import type { VendorEndpointConfig } from './vendor-sync.js';
import type { RuntimeModelStatus } from './model-health.js';

export type ModelStageKey = 'planner' | 'worker' | 'verifier';

export function normalizeStageKey(stage?: string): ModelStageKey | null {
  const s = String(stage || '').toLowerCase().trim();
  if (s === 'plan' || s === 'planner') return 'planner';
  if (s === 'work' || s === 'worker' || s === 'exec') return 'worker';
  if (s === 'verify' || s === 'verifier' || s === 'test' || s === 'tester') return 'verifier';
  return null;
}

export function resolveConfiguredProviderName(
  endpoints: Record<string, any>,
  getConfigKey: (key: string) => any,
  env: Record<string, string | undefined>
): string {
  const preferredOrder = ['openrouter', 'openai', 'anthropic', 'google', 'nvidia'];
  const allEndpointNames = Object.keys(endpoints || {});
  const orderedEndpoints = [
    ...preferredOrder.filter((name) => name in (endpoints || {})),
    ...allEndpointNames.filter((name) => !preferredOrder.includes(name) && name !== 'ollama'),
  ];

  for (const epName of orderedEndpoints) {
    const ep = endpoints[epName];
    if (!ep?.apiKeyConfig) continue;
    const key = getConfigKey(ep.apiKeyConfig);
    if (key && String(key).trim() && String(key).trim() !== 'EMPTY') {
      return epName;
    }
    const envVal = env[ep.apiKeyConfig];
    if (envVal && String(envVal).trim() && String(envVal).trim() !== 'EMPTY') {
      return epName;
    }
  }

  // Fallback env-var scan when endpoints map is empty or minimal
  const fallbackEnvToEp: Array<[string, string]> = [
    ['OPENROUTER_API_KEY', 'openrouter'],
    ['OPENAI_API_KEY', 'openai'],
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['GEMINI_API_KEY', 'google'],
    ['NVIDIA_API_KEY', 'nvidia'],
    ['GROQ_API_KEY', 'groq'],
    ['DEEPSEEK_API_KEY', 'deepseek'],
    ['XAI_API_KEY', 'xai'],
    ['MISTRAL_API_KEY', 'mistral'],
    ['TOGETHER_API_KEY', 'together'],
    ['FIREWORKS_API_KEY', 'fireworks'],
    ['CEREBRAS_API_KEY', 'cerebras'],
    ['PERPLEXITY_API_KEY', 'perplexity'],
  ];
  for (const [envKey, epName] of fallbackEnvToEp) {
    if (env[envKey]?.trim()) return epName;
  }
  return 'ollama';
}

export function pickEndpointModelId(
  hasModel: (id: string) => boolean,
  modelSettings: Record<string, any>,
  endpoint: string,
  candidate?: string,
  fallback?: string
): string {
  const belongs = (id: string | undefined): id is string =>
    Boolean(id && hasModel(id) && modelSettings[id]?.endpoint === endpoint);
  const isActiveEndpointModel = (id: string | undefined): id is string =>
    Boolean(belongs(id) && modelSettings[id]?.vendorStatus !== 'deprecated');
  const isUnconstrained = (id: string): boolean => {
    const caps = modelSettings[id]?.capabilities;
    if (!caps || typeof caps !== 'object') return true;
    const tpm = Number(caps.tpmLimit ?? 0);
    if (Number.isFinite(tpm) && tpm > 0 && tpm <= 32000) return false;
    if (caps.supportsSystemInstruction === false) return false;
    return true;
  };
  if (isActiveEndpointModel(candidate)) return candidate;
  if (isActiveEndpointModel(fallback)) return fallback;
  const activeIds = Object.keys(modelSettings).filter((id) => isActiveEndpointModel(id));
  const preferredActive = activeIds.find((id) => isUnconstrained(id)) || activeIds[0];
  if (preferredActive) return preferredActive;
  if (belongs(candidate)) return candidate;
  if (belongs(fallback)) return fallback;
  const sameEndpoint = Object.keys(modelSettings).find((id) => belongs(id));
  // Keep an unavailable sentinel rather than choosing an unrelated cloud vendor.
  return (
    sameEndpoint ||
    (candidate && modelSettings[candidate]?.endpoint === endpoint ? candidate : undefined) ||
    (fallback && modelSettings[fallback]?.endpoint === endpoint ? fallback : undefined) ||
    `unconfigured:${endpoint}`
  );
}

export function buildModelSettingsFromSpec(
  id: string,
  endpoint: string,
  spec: any,
  defaultModelId: string
): Record<string, any> {
  return {
    endpoint,
    modelName: spec.modelName || id,
    origin: spec.origin || 'custom',
    ...(spec.kind ? { kind: spec.kind } : {}),
    ...(spec.runtime ? { runtime: spec.runtime } : {}),
    ...(spec.modalities && typeof spec.modalities === 'object' ? { modalities: spec.modalities } : {}),
    ...(spec.classification && typeof spec.classification === 'object' ? { classification: spec.classification } : {}),
    tier: spec.tier ?? 2,
    temperature: spec.temperature ?? 0.7,
    contextWindow: spec.contextWindow || 128000,
    fallback: spec.fallback || defaultModelId,
    ...(spec.vendorStatus ? { vendorStatus: spec.vendorStatus } : {}),
    ...(spec.lastSyncedAt ? { lastSyncedAt: spec.lastSyncedAt } : {}),
    ...(Array.isArray(spec.userOverrides) ? { userOverrides: [...spec.userOverrides] } : {}),
    ...(typeof spec.maxOutputTokens === 'number' && spec.maxOutputTokens > 0 ? { maxOutputTokens: spec.maxOutputTokens } : {}),
    ...(typeof spec.isLocal === 'boolean' ? { isLocal: spec.isLocal } : {}),
    ...(typeof spec.tpmLimit === 'number' && spec.tpmLimit > 0 ? { tpmLimit: spec.tpmLimit } : {}),
    ...(typeof spec.timeoutMs === 'number' && spec.timeoutMs >= 5000 ? { timeoutMs: spec.timeoutMs } : {}),
    ...(typeof spec.maxRetries === 'number' && spec.maxRetries >= 0 ? { maxRetries: spec.maxRetries } : {}),
    ...(typeof spec.supportsSystemInstruction === 'boolean'
      ? { supportsSystemInstruction: spec.supportsSystemInstruction }
      : {}),
    ...(spec.capabilities && typeof spec.capabilities === 'object' ? { capabilities: spec.capabilities } : {}),
    ...(spec.pricing && typeof spec.pricing === 'object' ? { pricing: spec.pricing } : {}),
  };
}

export function applyModelSettingsPatch(
  current: Record<string, any>,
  patchOrKey: Record<string, any> | string,
  value?: any
): Record<string, any> {
  const overrides = new Set<string>(Array.isArray(current.userOverrides) ? current.userOverrides : []);
  const updated: Record<string, any> = {
    ...current,
    ...(current.capabilities ? { capabilities: { ...current.capabilities } } : {}),
    ...(current.pricing ? { pricing: { ...current.pricing } } : {}),
    ...(current.modalities ? { modalities: { ...current.modalities } } : {}),
  };

  const applyKeyVal = (key: string, val: any) => {
    const cleanKey = key.trim();
    if (!cleanKey) return;
    if (cleanKey.includes('.')) {
      const [group, sub] = cleanKey.split('.', 2);
      if (!updated[group] || typeof updated[group] !== 'object') {
        updated[group] = {};
      }
      if (val === undefined || val === null || val === '') {
        delete updated[group][sub];
        overrides.delete(cleanKey);
      } else {
        updated[group][sub] = val;
        overrides.add(cleanKey);
      }
    } else if (val === undefined || val === null || val === '') {
      delete updated[cleanKey];
      overrides.delete(cleanKey);
    } else {
      updated[cleanKey] = val;
      overrides.add(cleanKey);
      if (cleanKey === 'kind') {
        updated.classification = { source: 'user', confidence: 'high' };
      }
    }
  };

  if (typeof patchOrKey === 'string') {
    applyKeyVal(patchOrKey, value);
  } else if (patchOrKey && typeof patchOrKey === 'object') {
    for (const [k, v] of Object.entries(patchOrKey)) {
      if ((k === 'capabilities' || k === 'pricing' || k === 'modalities') && v && typeof v === 'object') {
        updated[k] = { ...(updated[k] || {}), ...v };
        for (const subKey of Object.keys(v)) {
          overrides.add(`${k}.${subKey}`);
        }
      } else {
        applyKeyVal(k, v);
      }
    }
  }

  if (overrides.size > 0) {
    updated.userOverrides = Array.from(overrides);
  } else {
    delete updated.userOverrides;
  }

  return updated;
}

export function mergeEndpointConfig(
  cleanName: string,
  existing: Partial<VendorEndpointConfig>,
  epConfig: Partial<VendorEndpointConfig>
): VendorEndpointConfig {
  return {
    ...existing,
    type: epConfig.type || existing.type || 'openai',
    description: epConfig.description ?? existing.description ?? `Custom endpoint ${cleanName}`,
    ...(epConfig.baseURL !== undefined
      ? epConfig.baseURL
        ? { baseURL: epConfig.baseURL }
        : {}
      : existing.baseURL
        ? { baseURL: existing.baseURL }
        : {}),
    apiKeyConfig:
      epConfig.apiKeyConfig !== undefined
        ? epConfig.apiKeyConfig || null
        : existing.apiKeyConfig !== undefined
          ? existing.apiKeyConfig
          : null,
    ...(epConfig.discoveryUrl !== undefined
      ? epConfig.discoveryUrl
        ? { discoveryUrl: epConfig.discoveryUrl }
        : {}
      : existing.discoveryUrl
        ? { discoveryUrl: existing.discoveryUrl }
        : {}),
    ...(typeof epConfig.syncEnabled === 'boolean'
      ? { syncEnabled: epConfig.syncEnabled }
      : typeof existing.syncEnabled === 'boolean'
        ? { syncEnabled: existing.syncEnabled }
        : {}),
    ...(typeof epConfig.syncLimit === 'number' && epConfig.syncLimit >= 0
      ? { syncLimit: epConfig.syncLimit }
      : typeof existing.syncLimit === 'number'
        ? { syncLimit: existing.syncLimit }
        : {}),
    ...(epConfig.syncFilter !== undefined
      ? epConfig.syncFilter
        ? { syncFilter: epConfig.syncFilter }
        : {}
      : existing.syncFilter
        ? { syncFilter: existing.syncFilter }
        : {}),
    ...(typeof epConfig.isLocal === 'boolean'
      ? { isLocal: epConfig.isLocal }
      : typeof existing.isLocal === 'boolean'
        ? { isLocal: existing.isLocal }
        : {}),
  };
}

export function buildRegistryPayload(params: {
  defaultModelId: string;
  modelDefaults: Record<string, any>;
  providerDefaults: Record<string, Record<string, string>>;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  features?: Record<string, string>;
  endpoints: Record<string, any>;
  safetyFallbackChain: string[];
  routing: RoutingConfig;
  presets: any[];
  pipelinePresets: any[];
  modelSettings: Record<string, any>;
}) {
  const persistentModels: Record<string, any> = {};
  for (const [id, settings] of Object.entries(params.modelSettings)) {
    if (settings.endpoint || settings.provider) {
      persistentModels[id] = settings;
    }
  }

  return {
    schemaVersion: MODELS_REGISTRY_SCHEMA_VERSION,
    default: params.defaultModelId,
    ...(Object.keys(params.modelDefaults || {}).length > 0 ? { defaults: params.modelDefaults } : {}),
    providerDefaults: params.providerDefaults || DEFAULT_PROVIDER_DEFAULTS,
    stages: params.stages || { ...DEFAULT_MODEL_STAGES },
    specialized: params.specialized || { ...DEFAULT_SPECIALIZED_MODELS },
    ...(params.features && Object.keys(params.features).length > 0 ? { features: params.features } : {}),
    endpoints: params.endpoints || {},
    safetyFallbackChain: params.safetyFallbackChain,
    routing: params.routing || { strategy: 'balanced', autoSpecialized: true },
    ...(Array.isArray(params.presets) && params.presets.length > 0 ? { presets: params.presets } : {}),
    ...(Array.isArray(params.pipelinePresets) && params.pipelinePresets.length > 0
      ? { pipelinePresets: params.pipelinePresets }
      : {}),
    models: persistentModels,
  };
}

export function buildEndpointSummaries(
  endpoints: Record<string, any>,
  modelSettings: Record<string, any>,
  resolveApiKey: (ep?: VendorEndpointConfig) => string | undefined
) {
  return Object.entries(endpoints || {}).map(([id, ep]) => {
    let modelCount = 0;
    let availableCount = 0;
    let deprecatedCount = 0;
    for (const settings of Object.values(modelSettings)) {
      if (settings?.endpoint !== id) continue;
      modelCount++;
      if (settings.vendorStatus === 'deprecated') {
        deprecatedCount++;
      } else {
        availableCount++;
      }
    }
    const apiKeyConfigured = !ep.apiKeyConfig || Boolean(resolveApiKey(ep));
    return {
      id,
      ...ep,
      apiKeyConfigured,
      modelCount,
      availableCount,
      deprecatedCount,
    };
  });
}

export function buildHealthSummaries(params: {
  modelSettings: Record<string, any>;
  getHealthRecord: (id: string) => any;
  getRuntimeStatus: (id: string, origin?: string) => RuntimeModelStatus;
  getCircuitState: (id: string) => string;
  getHealthPenalty: (id: string) => number;
}): Array<{
  id: string;
  origin: string;
  vendorStatus: string;
  runtimeStatus: RuntimeModelStatus;
  circuitState: string;
  penalty: number;
  schemaBreachStreak: number;
  lastErrorSummary?: string;
}> {
  return Object.entries(params.modelSettings || {}).map(([id, s]) => {
    const rec = params.getHealthRecord(id);
    return {
      id,
      origin: String(s?.origin || 'builtin'),
      vendorStatus: String(s?.vendorStatus || 'available'),
      runtimeStatus: params.getRuntimeStatus(id, s?.origin),
      circuitState: params.getCircuitState(id),
      penalty: params.getHealthPenalty(id),
      schemaBreachStreak: rec?.toolCompliance?.schemaBreachStreak || 0,
      ...(rec?.lastErrorSummary ? { lastErrorSummary: rec.lastErrorSummary } : {}),
    };
  });
}

export function rankDynamicFallbackHops(params: {
  requestedId: string;
  modelSettings: Record<string, any>;
  hasModel: (id: string) => boolean;
  isAutoRoutingEligible: (id: string) => boolean;
  isFallbackProviderAllowed: (requestedId: string, candidateId: string) => boolean;
  isCircuitBlocked: (id: string) => boolean;
  isEndpointConfigured: (id: string, includeLocal: boolean) => boolean;
  isLocalModelInstalled: (modelName?: string) => boolean;
  getTrustTier: (id: string) => number;
}): string[] {
  const reqEndpoint = String(params.modelSettings[params.requestedId]?.endpoint || '').toLowerCase();
  const sameEndpointHops: Array<{ id: string; trustTier: number; combinedCost: number }> = [];
  const remoteHops: Array<{ id: string; trustTier: number; combinedCost: number }> = [];
  const localHops: string[] = [];

  for (const [id, settings] of Object.entries(params.modelSettings)) {
    if (!params.hasModel(id) || id === params.requestedId) continue;
    if (!params.isAutoRoutingEligible(id) || !params.isFallbackProviderAllowed(params.requestedId, id)) continue;
    if (params.isCircuitBlocked(id)) continue;
    const epName = String(settings?.endpoint || '').toLowerCase();
    if (!epName) continue;
    if (!params.isEndpointConfigured(id, true)) continue;

    if (epName === 'ollama' || settings?.isLocal) {
      if (params.isLocalModelInstalled(settings?.modelName)) {
        localHops.push(id);
      }
      continue;
    }

    const trustTier = params.getTrustTier(id);
    const hasKnownPricing = Boolean(
      settings?.pricing &&
        (Number.isFinite(Number(settings.pricing.inputPer1M)) ||
          Number.isFinite(Number(settings.pricing.outputPer1M)))
    );
    const rates = hasKnownPricing ? resolveModelPricingRates(id, settings.pricing) : null;
    const combinedCost = rates ? rates.input + rates.output : Number.POSITIVE_INFINITY;
    const entry = { id, trustTier, combinedCost };
    if (epName === reqEndpoint) {
      sameEndpointHops.push(entry);
    } else {
      remoteHops.push(entry);
    }
  }

  const compareHop = (
    a: { id: string; trustTier: number; combinedCost: number },
    b: { id: string; trustTier: number; combinedCost: number }
  ) => {
    if (a.trustTier !== b.trustTier) return a.trustTier - b.trustTier;
    if (a.combinedCost !== b.combinedCost) return a.combinedCost - b.combinedCost;
    return a.id.localeCompare(b.id);
  };
  sameEndpointHops.sort(compareHop);
  remoteHops.sort(compareHop);
  return [
    ...sameEndpointHops.slice(0, 4).map((h) => h.id),
    ...remoteHops.slice(0, 6).map((h) => h.id),
    ...localHops.slice(0, 2),
  ];
}

export function computeEffectiveTimeoutMs(
  baseCap: number,
  isFallbackHop: boolean,
  remainingBudgetMs: number
): number {
  const hopCap = isFallbackHop ? Math.min(baseCap, 25000) : baseCap;
  return Math.max(5000, Math.min(hopCap, Math.floor(remainingBudgetMs)));
}

export function applyDollOutputCapOptions(
  modelId: string,
  spec: any,
  endpoints: Record<string, any>,
  options: any
): any {
  const cap = Number(options?.dollOutputCap);
  const boundedDoll = Number.isFinite(cap) && cap > 0;
  if (!boundedDoll) return options;

  const kind = String(endpoints[spec?.endpoint]?.type || spec?.provider || spec?.type || '').toLowerCase();
  const existing = options.config || {};
  // Built-in providers use different output-cap spellings. Never increase a configured cap.
  const key =
    kind === 'google' || kind === 'gemini'
      ? 'maxOutputTokens'
      : kind === 'anthropic' || kind === 'claude'
        ? 'maxTokens'
        : kind === 'openai' && (!spec?.endpoint || spec?.endpoint === 'openai') && /^(?:o\d|gpt-[56])/.test(String(spec?.modelName || modelId))
          ? 'max_completion_tokens'
          : 'max_tokens';
  return {
    ...options,
    disableRetries: true,
    config: {
      ...existing,
      [key]: Math.min(cap, Number(existing[key]) > 0 ? Number(existing[key]) : cap),
    },
  };
}
