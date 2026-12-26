// src/models/endpoint-helpers.ts
// Pure endpoint configuration, API key lookup & local Ollama model matching helpers extracted from models/index.ts

import config from '../infra/config/index.js';
import type { VendorEndpointConfig } from './vendor-sync.js';

export function resolveEndpointApiKeyValue(ep?: VendorEndpointConfig): string | undefined {
  if (!ep?.apiKeyConfig) return undefined;
  const fromConfig = config.get(ep.apiKeyConfig);
  if (typeof fromConfig === 'string' && fromConfig.trim() && fromConfig.trim() !== 'EMPTY') {
    return fromConfig.trim();
  }
  const envVal = process.env[ep.apiKeyConfig];
  if (typeof envVal === 'string' && envVal.trim() && envVal.trim() !== 'EMPTY') {
    return envVal.trim();
  }
  return undefined;
}

export function isEndpointConfiguredForModel(
  settings: Record<string, any> | undefined,
  endpoints: Record<string, any> | undefined,
  includeLocal: boolean = true
): boolean {
  const epName = String(settings?.endpoint || '').toLowerCase();
  if (!epName) return false;
  const ep = endpoints?.[epName];
  if (!ep) return false;
  if (epName === 'ollama' || settings?.isLocal) {
    return includeLocal;
  }
  if (!ep.apiKeyConfig) return true;
  const keyVal = config.get(ep.apiKeyConfig);
  return Boolean(keyVal && typeof keyVal === 'string' && keyVal.trim() && keyVal.trim() !== 'EMPTY');
}

export function normalizeLocalOllamaNames(names: string[]): Set<string> {
  const normalized = new Set<string>();
  for (const raw of names) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean) continue;
    normalized.add(clean);
    if (clean.endsWith(':latest')) {
      normalized.add(clean.slice(0, -':latest'.length));
    }
  }
  return normalized;
}

export function isLocalOllamaModelInstalled(
  verifiedLocalModels: Set<string> | null,
  modelName?: string
): boolean {
  if (verifiedLocalModels === null) return true;
  if (verifiedLocalModels.size === 0) return false;
  const target = String(modelName || '').trim().toLowerCase();
  if (!target) return false;
  return verifiedLocalModels.has(target) || verifiedLocalModels.has(`${target}:latest`);
}
