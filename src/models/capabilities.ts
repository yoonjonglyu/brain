// src/models/capabilities.ts
// Model Capability Resolver (Replaces model-name hardcoding with size/context/TPM capacity profiles)

export type CapacityClass = 'compact' | 'standard' | 'flagship';

export interface ModelCapabilities {
  capacityClass: CapacityClass;
  compactPromptMode: boolean;
  supportsSystemInstruction: boolean;
  supportsVision: boolean;
  timeoutMs: number;
  maxRetries: number;
  tpmLimit: number | null;
  historyBudgetFloor: number;
}

/**
 * Dynamically compute a capability profile from model size/context/tier/TPM metadata and global defaults.
 * Resolves in order: model settings -> global defaults -> final fallback, without relying on model-name strings (e.g., 'gemma').
 */
export function resolveModelCapabilities(
  modelSettings?: Record<string, any>,
  globalDefaults?: Record<string, any>,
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
  const endpoint = String(s.endpoint || s.provider || '').toLowerCase();
  const isLocal = endpoint === 'ollama' || s.isLocal === true;
  const rawTpm = Number(explicit.tpmLimit ?? s.tpmLimit ?? defaults.tpmLimit ?? 0);
  const tpmLimit = Number.isFinite(rawTpm) && rawTpm > 0 ? rawTpm : null;

  let capacityClass: CapacityClass;
  if (
    explicit.capacityClass === 'compact' ||
    explicit.capacityClass === 'standard' ||
    explicit.capacityClass === 'flagship'
  ) {
    capacityClass = explicit.capacityClass;
  } else if (isLocal || tier >= 2 || contextWindow <= 65536 || (tpmLimit !== null && tpmLimit <= 32000)) {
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

  const modelIdHint = String(s.modelName || s.id || '').toLowerCase();
  const inferredTextOnly = /\b(deepseek-r1|deepseek-v3|deepseek-v4|deepseek-coder|qwen.*coder|codestral|starcoder|llama-?3\.[13]|llama-?3\.2-[13]b|mistral-7b|phi-3-mini)\b/i.test(modelIdHint);
  const supportsVision =
    typeof explicit.supportsVision === 'boolean'
      ? explicit.supportsVision
      : typeof s.supportsVision === 'boolean'
        ? s.supportsVision
        : !inferredTextOnly;

  const defaultTimeout = Number(
    classDefaults.timeoutMs ??
    (isCompact ? defaults.compactTimeoutMs : defaults.standardTimeoutMs) ??
    defaults.timeoutMs ??
    (isCompact ? 45000 : 30000),
  );
  const rawTimeout = Number(explicit.timeoutMs ?? s.timeoutMs ?? 0);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 5000
      ? rawTimeout
      : Number.isFinite(defaultTimeout) && defaultTimeout >= 5000
        ? defaultTimeout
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
    capacityClass,
    compactPromptMode,
    supportsSystemInstruction,
    supportsVision,
    timeoutMs,
    maxRetries,
    tpmLimit,
    historyBudgetFloor,
  };
}
