// src/models/capabilities.ts
// Model Capability Resolver (Replaces model-name hardcoding with size/context/TPM capacity profiles)

export type CapacityClass = 'compact' | 'standard' | 'flagship';

export interface ModelCapabilities {
  capacityClass: CapacityClass;
  compactPromptMode: boolean;
  supportsSystemInstruction: boolean;
  timeoutMs: number;
  maxRetries: number;
  tpmLimit: number | null;
  historyBudgetFloor: number;
}

/**
 * 모델의 크기/컨텍스트/티어/TPM 메타데이터를 기반으로 역량 프로파일을 동적으로 산출합니다.
 * 특정 모델명 문자열(예: 'gemma')에 의존하지 않고, 상대적 용량 제약(compact vs standard vs flagship)으로 분기합니다.
 */
export function resolveModelCapabilities(modelSettings?: Record<string, any>): ModelCapabilities {
  const s = modelSettings || {};
  const explicit = (s.capabilities && typeof s.capabilities === 'object') ? s.capabilities : {};

  const tier = typeof s.tier === 'number' ? s.tier : 2;
  const contextWindow = typeof s.contextWindow === 'number' && s.contextWindow > 0 ? s.contextWindow : 128000;
  const endpoint = String(s.endpoint || s.provider || '').toLowerCase();
  const isLocal = endpoint === 'ollama' || s.isLocal === true;
  const rawTpm = Number(explicit.tpmLimit ?? s.tpmLimit ?? 0);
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

  const compactPromptMode =
    typeof explicit.compactPromptMode === 'boolean'
      ? explicit.compactPromptMode
      : capacityClass === 'compact';

  const supportsSystemInstruction =
    typeof explicit.supportsSystemInstruction === 'boolean'
      ? explicit.supportsSystemInstruction
      : typeof s.supportsSystemInstruction === 'boolean'
        ? s.supportsSystemInstruction
        : true;

  const rawTimeout = Number(explicit.timeoutMs ?? s.timeoutMs ?? 0);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 5000
      ? rawTimeout
      : capacityClass === 'compact'
        ? 45000
        : 30000;

  const rawRetries = explicit.maxRetries ?? s.maxRetries;
  const maxRetries =
    typeof rawRetries === 'number' && rawRetries >= 0
      ? rawRetries
      : capacityClass === 'compact'
        ? 1
        : 2;

  const historyBudgetFloor =
    typeof explicit.historyBudgetFloor === 'number' && explicit.historyBudgetFloor > 0
      ? explicit.historyBudgetFloor
      : capacityClass === 'compact'
        ? 900
        : 1800;

  return {
    capacityClass,
    compactPromptMode,
    supportsSystemInstruction,
    timeoutMs,
    maxRetries,
    tpmLimit,
    historyBudgetFloor,
  };
}
