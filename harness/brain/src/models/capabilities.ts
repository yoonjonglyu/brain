// src/models/capabilities.ts
// Model Capability Resolver (Replaces model-name hardcoding with size/context/TPM capacity profiles + 4-Tier Taxonomy)

import {
  classifyModel,
  type ClassificationSource,
  type FeatureSlot,
  type ModelKind,
  type ModelModalities,
  type ModelRuntime,
} from './taxonomy.js';
import { extractParameterCountBillions } from './model-scoring.js';

export type { ClassificationSource, FeatureSlot, ModelKind, ModelModalities, ModelRuntime };
export type CapacityClass = 'compact' | 'standard' | 'flagship';

export interface ModelCapabilities {
  kind: ModelKind;
  runtime: ModelRuntime;
  modalities: ModelModalities;
  classificationSource: ClassificationSource;
  capacityClass: CapacityClass;
  compactPromptMode: boolean;
  supportsSystemInstruction: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  timeoutMs: number;
  maxRetries: number;
  contextWindow: number;
  maxOutputTokens: number | null;
  tpmLimit: number | null;
  rpmLimit: number | null;
  historyBudgetFloor: number;
}

/**
 * Dynamically compute a capability profile from model size/context/tier/TPM metadata and global defaults.
 * Resolves in order: model settings -> global defaults -> final fallback, backed by 4-Tier Taxonomy.
 */
export interface ObservedModelRateLimits {
  tpmLimit?: number | null;
  rpmLimit?: number | null;
}

export function resolveModelCapabilities(
  modelSettings?: Record<string, any>,
  globalDefaults?: Record<string, any>,
  observedLimits?: ObservedModelRateLimits | null,
): ModelCapabilities {
  const s = modelSettings || {};
  const explicit = (s.capabilities && typeof s.capabilities === 'object') ? s.capabilities : {};
  const resolvedGlobal =
    globalDefaults ??
    (s._globalDefaults && typeof s._globalDefaults === 'object' ? s._globalDefaults : undefined);
  const defaults = (resolvedGlobal && typeof resolvedGlobal === 'object') ? resolvedGlobal : {};

  const tier = typeof s.tier === 'number' ? s.tier : (typeof defaults.tier === 'number' ? defaults.tier : 2);
  const defaultCtx = typeof defaults.contextWindow === 'number' && defaults.contextWindow > 0 ? defaults.contextWindow : 128000;
  const contextWindow = typeof s.contextWindow === 'number' && s.contextWindow > 0 ? s.contextWindow : defaultCtx;
  const rawMaxOut = Number(s.maxOutputTokens ?? explicit.maxOutputTokens ?? defaults.maxOutputTokens ?? 0);
  const maxOutputTokens = Number.isFinite(rawMaxOut) && rawMaxOut > 0 ? rawMaxOut : null;
  const endpoint = String(s.endpoint || s.provider || '').toLowerCase();
  const isLocal = endpoint === 'ollama' || s.isLocal === true;
  const userOverrides: string[] = Array.isArray(s.userOverrides) ? s.userOverrides : [];
  const hasManualTpmOverride = userOverrides.includes('tpmLimit') || userOverrides.includes('capabilities.tpmLimit');
  const staticTpmRaw = Number(explicit.tpmLimit ?? s.tpmLimit ?? defaults.tpmLimit ?? 0);
  const staticTpm = Number.isFinite(staticTpmRaw) && staticTpmRaw > 0 ? staticTpmRaw : null;
  const observedTpmRaw = Number(observedLimits?.tpmLimit ?? 0);
  const observedTpm = Number.isFinite(observedTpmRaw) && observedTpmRaw > 0 ? observedTpmRaw : null;
  const tpmLimit = hasManualTpmOverride
    ? staticTpm
    : (staticTpm !== null && observedTpm !== null ? Math.min(staticTpm, observedTpm) : (observedTpm ?? staticTpm));
  const staticRpmRaw = Number(explicit.rpmLimit ?? s.rpmLimit ?? defaults.rpmLimit ?? 0);
  const staticRpm = Number.isFinite(staticRpmRaw) && staticRpmRaw > 0 ? staticRpmRaw : null;
  const observedRpmRaw = Number(observedLimits?.rpmLimit ?? 0);
  const observedRpm = Number.isFinite(observedRpmRaw) && observedRpmRaw > 0 ? observedRpmRaw : null;
  const rpmLimit = staticRpm !== null && observedRpm !== null ? Math.min(staticRpm, observedRpm) : (observedRpm ?? staticRpm);

  const paramB = extractParameterCountBillions(String(s.modelName || s.id || ''), s.parameterCountB);
  const isLargeCapableLocal =
    isLocal && paramB !== null && paramB >= 20 && contextWindow >= 65536 && tier <= 2;

  let capacityClass: CapacityClass;
  if (
    explicit.capacityClass === 'compact' ||
    explicit.capacityClass === 'standard' ||
    explicit.capacityClass === 'flagship'
  ) {
    capacityClass = explicit.capacityClass;
  } else if (isLargeCapableLocal) {
    capacityClass = 'standard';
  } else if (isLocal || tier >= 3 || contextWindow <= 65536 || (tpmLimit !== null && tpmLimit <= 32000)) {
    capacityClass = 'compact';
  } else if (tier === 1 && contextWindow >= 200000) {
    capacityClass = 'flagship';
  } else {
    capacityClass = 'standard';
  }

  const classDefaults =
    (defaults[capacityClass] && typeof defaults[capacityClass] === 'object')
      ? defaults[capacityClass]
      : {};
  const isCompact = capacityClass === 'compact';

  const compactPromptMode =
    typeof explicit.compactPromptMode === 'boolean'
      ? explicit.compactPromptMode
      : typeof classDefaults.compactPromptMode === 'boolean'
        ? classDefaults.compactPromptMode
        : isCompact;

  const supportsSystemInstruction =
    typeof explicit.supportsSystemInstruction === 'boolean'
      ? explicit.supportsSystemInstruction
      : typeof s.supportsSystemInstruction === 'boolean'
        ? s.supportsSystemInstruction
        : typeof classDefaults.supportsSystemInstruction === 'boolean'
          ? classDefaults.supportsSystemInstruction
          : typeof defaults.supportsSystemInstruction === 'boolean'
            ? defaults.supportsSystemInstruction
            : true;

  const classified = classifyModel({
    modelName: String(s.modelName || s.id || ''),
    endpointId: s.endpoint || s.provider,
    existingSettings: s,
  });

  const kind: ModelKind = s.kind || classified.kind;
  const runtime: ModelRuntime = s.runtime || classified.runtime;
  const modalities: ModelModalities =
    s.modalities && Array.isArray(s.modalities.input) && Array.isArray(s.modalities.output)
      ? { input: [...s.modalities.input], output: [...s.modalities.output] }
      : classified.modalities;
  const classificationSource: ClassificationSource =
    s.classification?.source || classified.source;

  const supportsVision =
    typeof explicit.supportsVision === 'boolean'
      ? explicit.supportsVision
      : typeof s.supportsVision === 'boolean'
        ? s.supportsVision
        : modalities.input.includes('image');

  const supportsTools =
    typeof explicit.supportsTools === 'boolean'
      ? explicit.supportsTools
      : typeof classified.supportsTools === 'boolean'
        ? classified.supportsTools
        : kind === 'chat';

  const supportsReasoning =
    typeof explicit.supportsReasoning === 'boolean'
      ? explicit.supportsReasoning
      : typeof classified.supportsReasoning === 'boolean'
        ? classified.supportsReasoning
        : false;

  const defaultTimeout = Number(
    classDefaults.timeoutMs ??
    (isLocal ? defaults.localTimeoutMs : undefined) ??
    (isCompact ? defaults.compactTimeoutMs : defaults.standardTimeoutMs) ??
    defaults.timeoutMs ??
    (isLocal ? 120000 : isCompact ? 45000 : 30000),
  );
  const rawTimeout = Number(explicit.timeoutMs ?? s.timeoutMs ?? 0);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 5000
      ? rawTimeout
      : Number.isFinite(defaultTimeout) && defaultTimeout >= 5000
        ? defaultTimeout
        : isLocal
          ? 120000
          : isCompact
            ? 45000
            : 30000;

  const defaultRetries =
    classDefaults.maxRetries ??
    (isCompact ? defaults.compactMaxRetries : defaults.standardMaxRetries) ??
    defaults.maxRetries ??
    (isCompact ? 1 : 2);
  const rawRetries = explicit.maxRetries ?? s.maxRetries;
  const maxRetries =
    typeof rawRetries === 'number' && rawRetries >= 0
      ? rawRetries
      : typeof defaultRetries === 'number' && defaultRetries >= 0
        ? defaultRetries
        : isCompact
          ? 1
          : 2;

  const defaultHistoryFloor = Number(
    classDefaults.historyBudgetFloor ??
    (isCompact ? defaults.compactHistoryBudgetFloor : defaults.standardHistoryBudgetFloor) ??
    defaults.historyBudgetFloor ??
    (isCompact ? 900 : 1800),
  );
  const historyBudgetFloor =
    typeof explicit.historyBudgetFloor === 'number' && explicit.historyBudgetFloor > 0
      ? explicit.historyBudgetFloor
      : Number.isFinite(defaultHistoryFloor) && defaultHistoryFloor > 0
        ? defaultHistoryFloor
        : isCompact
          ? 900
          : 1800;

  return {
    kind,
    runtime,
    modalities,
    classificationSource,
    capacityClass,
    compactPromptMode,
    supportsSystemInstruction,
    supportsVision,
    supportsTools,
    supportsReasoning,
    timeoutMs,
    maxRetries,
    contextWindow,
    maxOutputTokens,
    tpmLimit,
    rpmLimit,
    historyBudgetFloor,
  };
}
