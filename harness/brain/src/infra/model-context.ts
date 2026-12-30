// Request-local model selection context shared by the engine and model providers.
// This belongs below both layers; no engine imports or global config mutation.
import { AsyncLocalStorage } from 'node:async_hooks';

type ModelOverride = { explicit: boolean; modelId: string | null };
const modelOverride = new AsyncLocalStorage<ModelOverride>();

export const isExplicitModelOverride = (): boolean => modelOverride.getStore()?.explicit === true;
export const getScopedModelOverride = (): string | null => modelOverride.getStore()?.modelId ?? null;

export function withExplicitModelOverride<T>(explicit: boolean, run: () => T, modelId?: string | null): T {
  const normalizedModel = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : null;
  return modelOverride.run({ explicit, modelId: explicit ? normalizedModel : null }, run);
}
