// src/models/pricing.ts
// Pure Layer-3 model pricing rate resolution & metadata provider registry (zero core/ imports).

import { FALLBACK_PRICING_PER_1M } from '../kernel/constants.js';

export interface ModelCostMetadata {
  pricing?: {
    inputPer1M?: number;
    outputPer1M?: number;
  };
  tier?: number;
  endpoint?: string;
  isLocal?: boolean;
  capabilities?: {
    capacityClass?: string;
  };
}

export type ModelCostMetadataProvider = (modelId: string) => ModelCostMetadata | null;

let _modelMetadataProvider: ModelCostMetadataProvider | null = null;

export function setModelMetadataProvider(provider: ModelCostMetadataProvider | null): void {
  _modelMetadataProvider = provider;
}

export function getModelMetadataProvider(): ModelCostMetadataProvider | null {
  return _modelMetadataProvider;
}

export function resolveModelPricingRates(
  modelId: string,
  explicitPricing?: { inputPer1M?: number; outputPer1M?: number } | null
): { input: number; output: number; source: 'explicit' | 'registry' | 'local' | 'fallback' } {
  if (
    explicitPricing &&
    (typeof explicitPricing.inputPer1M === 'number' || typeof explicitPricing.outputPer1M === 'number')
  ) {
    return {
      input: Math.max(0, Number(explicitPricing.inputPer1M ?? 0)),
      output: Math.max(0, Number(explicitPricing.outputPer1M ?? 0)),
      source: 'explicit',
    };
  }

  const meta = _modelMetadataProvider ? _modelMetadataProvider(modelId) : null;
  if (meta?.pricing && (typeof meta.pricing.inputPer1M === 'number' || typeof meta.pricing.outputPer1M === 'number')) {
    return {
      input: Math.max(0, Number(meta.pricing.inputPer1M ?? 0)),
      output: Math.max(0, Number(meta.pricing.outputPer1M ?? 0)),
      source: 'registry',
    };
  }
  if (meta && (meta.endpoint === 'ollama' || meta.isLocal === true)) {
    return { input: 0, output: 0, source: 'local' };
  }

  const rule = FALLBACK_PRICING_PER_1M.find((r) => r.match.test(modelId || ''));
  return {
    input: rule ? rule.input : 0.5,
    output: rule ? rule.output : 1.5,
    source: 'fallback',
  };
}
