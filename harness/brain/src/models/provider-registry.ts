// src/models/provider-registry.ts
// Enterprise Model Provider Service Provider Interface (SPI) & Static Registry

import { Registry } from '../kernel/registry.js';
import GoogleProviderMod from './providers/google.js';
import NvidiaProviderMod from './providers/nvidia.js';
import OpenAIProviderMod from './providers/openai.js';
import AnthropicProviderMod from './providers/anthropic.js';

const GoogleProvider = (GoogleProviderMod as any).default || (GoogleProviderMod as any).GoogleProvider || GoogleProviderMod;
const NvidiaProvider = (NvidiaProviderMod as any).default || (NvidiaProviderMod as any).NvidiaProvider || NvidiaProviderMod;
const OpenAIProvider = (OpenAIProviderMod as any).default || (OpenAIProviderMod as any).OpenAIProvider || OpenAIProviderMod;
const AnthropicProvider = (AnthropicProviderMod as any).default || (AnthropicProviderMod as any).AnthropicProvider || AnthropicProviderMod;

export type ModelProviderFactory = (config: Record<string, any>) => any;

export interface ModelProviderRegistration {
  name: string;
  aliases?: string[];
  factory: ModelProviderFactory;
}

export const modelProviderRegistry = new Registry<ModelProviderRegistration>('model-providers');

// ── Built-in Static Model Providers ──────────────────────────────────────────
modelProviderRegistry.register({
  name: 'google',
  aliases: ['gemini'],
  factory: (cfg: Record<string, any>) => new GoogleProvider(cfg),
});

modelProviderRegistry.register({
  name: 'nvidia',
  aliases: ['nim'],
  factory: (cfg: Record<string, any>) => new NvidiaProvider(cfg),
});

modelProviderRegistry.register({
  name: 'openai',
  aliases: ['gpt'],
  factory: (cfg: Record<string, any>) => new OpenAIProvider(cfg),
});

modelProviderRegistry.register({
  name: 'anthropic',
  aliases: ['claude'],
  factory: (cfg: Record<string, any>) => new AnthropicProvider(cfg),
});

/**
 * Safely instantiate a model provider via the provider factory.
 */
export function createModelProvider(providerType: string, providerConfig: Record<string, any>): any {
  if (!providerType) return null;
  const reg = modelProviderRegistry.get(providerType);
  if (reg) {
    return reg.factory(providerConfig);
  }
  return null;
}
