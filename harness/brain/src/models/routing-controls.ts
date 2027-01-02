// src/models/routing-controls.ts
// Extracted ModelManager provider defaults, routing strategies, presets, session self-healing, and fallback preview logic

import logger from '../infra/log/index.js';
import { findPresetByIndexOrQuery, SPECIALIZED_ALIAS_MAP } from './presets.js';
import {
  normalizeRoutingStrategy,
  type DynamicRoutingProfile,
  type RoutingConfig,
} from './routing-profiles.js';
import type { FallbackRouter } from './fallback-router.js';
import type { ModelCapabilities } from './capabilities.js';
import {
  ALL_MODEL_KINDS,
  isModelCompatibleWithFeature,
  type FeatureSlot,
  type ModelKind,
} from './taxonomy.js';
import { applyModelSettingsPatch, normalizeStageKey } from './model-registry-helpers.js';

export interface ProviderDefaultsContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  getDefaultModelId(): string;
  getProviderDefaults(endpoint?: string): Record<string, string>;
  pickEndpointModel(endpoint: string, candidate?: string, fallback?: string): string;
  applySelection(defaultModel: string, stages: Record<string, string>, specialized: Record<string, string>): void;
  saveRegistry(): boolean;
}

export function applyProviderDefaultsToState(
  ctx: ProviderDefaultsContext,
  endpoint: string
): {
  endpoint: string;
  defaultModel: string;
  stages: Record<string, string>;
  specialized: Record<string, string>;
} {
  const ep = String(endpoint || '').toLowerCase();
  const mapped = ctx.getProviderDefaults(ep);
  const defaultModel = ctx.pickEndpointModel(ep, mapped.default, ctx.getDefaultModelId());
  if (ctx.modelSettings[defaultModel]?.endpoint !== ep || !ctx.models.has(defaultModel)) {
    throw new Error(`No registered models for provider '${ep}'.`);
  }
  const stages = {
    planner: ctx.pickEndpointModel(ep, mapped.planner, defaultModel),
    worker: ctx.pickEndpointModel(ep, mapped.worker, defaultModel),
    verifier: ctx.pickEndpointModel(ep, mapped.verifier, defaultModel),
  };
  const specialized = {
    image: ctx.pickEndpointModel(ep, mapped.image, defaultModel),
    coding: ctx.pickEndpointModel(ep, mapped.coding, defaultModel),
    reasoning: ctx.pickEndpointModel(ep, mapped.reasoning, defaultModel),
    fast: ctx.pickEndpointModel(ep, mapped.fast, defaultModel),
    blender: ctx.pickEndpointModel(ep, mapped.blender, defaultModel),
  };

  ctx.applySelection(defaultModel, stages, specialized);
  ctx.saveRegistry();
  return { endpoint: ep, defaultModel, stages, specialized };
}

export interface RoutingStrategyContext {
  models: Map<string, any>;
  getRouting(): RoutingConfig;
  setRouting(routing: RoutingConfig): void;
  getDefaultModelId(): string;
  setDefaultModelId(id: string): void;
  setActiveModelId(id: string): void;
  getStages(): Record<string, string>;
  setStages(stages: Record<string, string>): void;
  getSpecialized(): Record<string, string>;
  setSpecialized(specialized: Record<string, string>): void;
  getDynamicRoutingProfiles(): DynamicRoutingProfile[];
  isAutoSpecializedEnabled(): boolean;
  saveRegistry(): boolean;
}

export function applyRoutingStrategyToState(
  ctx: RoutingStrategyContext,
  strategyOrIndex: string | number = 'balanced',
  opts: { dryRun?: boolean; updateDefault?: boolean; updateSpecialized?: boolean } = {}
) {
  const strategyId = normalizeRoutingStrategy(strategyOrIndex);
  const profiles = ctx.getDynamicRoutingProfiles();
  const target =
    (strategyId ? profiles.find((p) => p.id === strategyId) : null) ||
    findPresetByIndexOrQuery(profiles, strategyOrIndex);

  if (!target) {
    throw new Error(
      `Routing strategy '${strategyOrIndex}' not found. Available: [balanced, economy, flagship, local]`
    );
  }

  const dryRun = Boolean(opts.dryRun);
  const updateDefault = opts.updateDefault !== false;
  const updateSpecialized = opts.updateSpecialized !== false;

  const previous = {
    strategy: ctx.getRouting()?.strategy || 'balanced',
    defaultModel: ctx.getDefaultModelId(),
    stages: { ...ctx.getStages() },
    specialized: { ...ctx.getSpecialized() },
  };

  if (!dryRun) {
    ctx.setStages({ ...target.stages });
    if (updateSpecialized) {
      ctx.setSpecialized({ ...target.specialized });
    }
    if (updateDefault && ctx.models.has(target.defaultModel)) {
      ctx.setDefaultModelId(target.defaultModel);
      ctx.setActiveModelId(target.defaultModel);
    } else if (ctx.models.has(target.stages.worker)) {
      ctx.setActiveModelId(target.stages.worker);
    }
    ctx.setRouting({
      ...(ctx.getRouting() || {}),
      strategy: target.id,
      autoSpecialized: ctx.isAutoSpecializedEnabled(),
    });
    ctx.saveRegistry();
  }

  return {
    dryRun,
    profile: target,
    previous,
    next: {
      strategy: target.id,
      defaultModel: updateDefault ? target.defaultModel : ctx.getDefaultModelId(),
      stages: { ...target.stages },
      specialized: updateSpecialized ? { ...target.specialized } : { ...ctx.getSpecialized() },
    },
  };
}

export interface PresetContext {
  models: Map<string, any>;
  getPresets(): any[];
  addModel(id: string, spec: any): any;
  setActiveModel(id: string): void;
  setDefaultModel(id: string): string;
}

export function applyPresetToState(ctx: PresetContext, presetIndexOrId: string | number) {
  const presets = ctx.getPresets();
  const target = findPresetByIndexOrQuery(presets, presetIndexOrId);

  if (!target) {
    throw new Error(`Preset '${presetIndexOrId}' not found. Available presets: [1..${presets.length}]`);
  }

  if (!ctx.models.has(target.id)) {
    ctx.addModel(target.id, {
      endpoint: target.endpoint,
      modelName: target.modelName,
      tier: target.tier,
      contextWindow: target.contextWindow,
      ...(typeof target.isLocal === 'boolean' ? { isLocal: target.isLocal } : {}),
      ...(target.capabilities ? { capabilities: target.capabilities } : {}),
      ...(target.pricing ? { pricing: target.pricing } : {}),
    });
  }

  ctx.setActiveModel(target.id);
  ctx.setDefaultModel(target.id);

  const hasKey = !target.apiKeyEnv || target.apiKeyEnv.startsWith('None') || Boolean(process.env[target.apiKeyEnv]);
  return {
    preset: target,
    hasKey,
  };
}

export interface PipelinePresetContext {
  models: Map<string, any>;
  getPipelinePresets(): any[];
  getStages(): Record<string, string>;
  setStages(stages: Record<string, string>): void;
  setActiveModel(id: string): void;
  getRouting(): RoutingConfig;
  setRouting(routing: RoutingConfig): void;
  isAutoSpecializedEnabled(): boolean;
  saveRegistry(): boolean;
}

export function applyPipelinePresetToState(ctx: PipelinePresetContext, presetNoOrId: string | number) {
  const presets = ctx.getPipelinePresets();
  const target = findPresetByIndexOrQuery(presets, presetNoOrId);

  if (!target) {
    throw new Error(`Pipeline preset '${presetNoOrId}' not found. Available presets: [1..${presets.length}]`);
  }

  const stages = ctx.getStages() || {};
  for (const [stg, mdl] of Object.entries(target.stages || {})) {
    if (ctx.models.has(mdl as string)) {
      stages[stg] = mdl as string;
    }
  }
  ctx.setStages(stages);

  if (target.stages?.worker && ctx.models.has(target.stages.worker)) {
    ctx.setActiveModel(target.stages.worker);
  }

  const strat = normalizeRoutingStrategy(target.id);
  if (strat) {
    ctx.setRouting({ ...(ctx.getRouting() || {}), strategy: strat, autoSpecialized: ctx.isAutoSpecializedEnabled() });
  }

  ctx.saveRegistry();
  return target;
}

export interface SessionModelHealContext {
  models: Map<string, any>;
  defaultModelId: string;
  normalizeModelId(id: string): string;
  isModelVendorAvailable(id: string): boolean;
  resolveHealthyModelId(id: string): string;
  isFallbackProviderAllowed(requestedId: string, candidateId: string): boolean;
}

export function resolveSessionActiveModel(
  ctx: SessionModelHealContext,
  session: any
): { modelId: string; healedFrom?: string } {
  const pinned = session?.context?.activeModel || session?.context?.model;
  if (!pinned || typeof pinned !== 'string') {
    return { modelId: ctx.defaultModelId };
  }
  const norm = ctx.normalizeModelId(pinned);
  if (ctx.models.has(norm) && ctx.isModelVendorAvailable(norm)) {
    return { modelId: norm };
  }
  // A session pin is a provider choice, even when the model was removed.
  // Do not rewrite it to a different endpoint unless the user enabled cross-provider fallback.
  const replacement = ctx.resolveHealthyModelId(norm);
  const eligible =
    replacement !== norm &&
    ctx.models.has(replacement) &&
    ctx.isModelVendorAvailable(replacement) &&
    ctx.isFallbackProviderAllowed(norm, replacement);
  if (!eligible) {
    const fallback = ctx.resolveHealthyModelId(ctx.defaultModelId);
    if (
      fallback === norm ||
      !ctx.models.has(fallback) ||
      !ctx.isModelVendorAvailable(fallback) ||
      !ctx.isFallbackProviderAllowed(norm, fallback)
    ) {
      return { modelId: norm };
    }
    if (session?.context) {
      session.context.activeModel = fallback;
      session.context.model = fallback;
    }
    logger.warn(`[ModelManager] Recovered unavailable session model [${norm}] -> [${fallback}].`);
    return { modelId: fallback, healedFrom: norm };
  }
  if (session?.context) {
    session.context.activeModel = replacement;
    session.context.model = replacement;
  }
  logger.warn(`[ModelManager] Recovered unavailable session model [${norm}] -> [${replacement}].`);
  return { modelId: replacement, healedFrom: norm };
}

export interface FallbackSelectionContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  activeModelId: string;
  defaultModelId: string;
  safetyFallbackChain: string[];
  fallbackRouter: FallbackRouter;
  normalizeModelId(id: string): string;
  buildDynamicFallbackHops(requestedId: string): string[];
  getEffectiveTpmLimit(id: string): number;
  getEffectiveRpmLimit(id: string): number;
  getModelCapabilities(id: string): ModelCapabilities;
  isModelVendorAvailable(id: string): boolean;
  isModelAutoRoutingEligible(id: string): boolean;
  isFallbackProviderAllowed(requestedId: string, candidateId: string): boolean;
  isChatModel(id: string): boolean;
  getModelTrustTier(id: string): number;
}

export function computeFallbackChainPreview(ctx: FallbackSelectionContext, modelId?: string): string[] {
  const requestedId = ctx.normalizeModelId(modelId || ctx.activeModelId);
  return ctx.fallbackRouter.buildCandidateChain({
    requestedId,
    configuredFallback: ctx.modelSettings[requestedId]?.fallback,
    defaultModelId: ctx.defaultModelId,
    registeredModelIds: Array.from(ctx.models.keys()),
    estimatedTokens: 0,
    normalizeModelId: (id) => ctx.normalizeModelId(id),
    safetyHops: ctx.safetyFallbackChain,
    extraFallbackHops: ctx.buildDynamicFallbackHops(requestedId),
    getTpmLimit: (id) => ctx.getEffectiveTpmLimit(id),
    getRpmLimit: (id) => ctx.getEffectiveRpmLimit(id),
    getContextWindow: (id) => Number(ctx.modelSettings[id]?.contextWindow || 0),
    isModelAvailable: (id) => ctx.isModelVendorAvailable(id),
    isFallbackEligible: (id) => ctx.isModelAutoRoutingEligible(id) && ctx.isFallbackProviderAllowed(requestedId, id),
    isChatModel: (id) => ctx.isChatModel(id),
    getTrustTier: (id) => ctx.getModelTrustTier(id),
    commitProbe: false,
  });
}

export function resolveHealthyModelChoice(
  ctx: FallbackSelectionContext,
  requestedId?: string | null,
  opts: { requiresVision?: boolean } = {}
): string {
  const normId = ctx.normalizeModelId(requestedId || ctx.activeModelId);
  if (!ctx.modelSettings[normId]?.endpoint) {
    return normId;
  }
  const chain = ctx.fallbackRouter.buildCandidateChain({
    requestedId: normId,
    configuredFallback: ctx.modelSettings[normId]?.fallback,
    defaultModelId: ctx.defaultModelId,
    registeredModelIds: Array.from(ctx.models.keys()),
    estimatedTokens: 0,
    normalizeModelId: (id) => ctx.normalizeModelId(id),
    safetyHops: ctx.safetyFallbackChain,
    extraFallbackHops: ctx.buildDynamicFallbackHops(normId),
    getTpmLimit: (id) => ctx.getEffectiveTpmLimit(id),
    getRpmLimit: (id) => ctx.getEffectiveRpmLimit(id),
    requiresVision: Boolean(opts.requiresVision),
    supportsVision: (id) => ctx.getModelCapabilities(id).supportsVision,
    getContextWindow: (id) => Number(ctx.modelSettings[id]?.contextWindow || 0),
    isModelAvailable: (id) => ctx.isModelVendorAvailable(id),
    isFallbackEligible: (id) => ctx.isModelAutoRoutingEligible(id) && ctx.isFallbackProviderAllowed(normId, id),
    isChatModel: (id) => ctx.isChatModel(id),
    getTrustTier: (id) => ctx.getModelTrustTier(id),
    commitProbe: false,
  });
  if (chain[0]) {
    return chain[0];
  }
  if (!ctx.isModelVendorAvailable(normId)) {
    const sameEndpointHealthy = Array.from(ctx.models.keys()).find(
      (id) =>
        id !== normId &&
        ctx.isChatModel(id) &&
        ctx.isModelVendorAvailable(id) &&
        ctx.isFallbackProviderAllowed(normId, id)
    );
    if (sameEndpointHealthy) {
      return sameEndpointHealthy;
    }
  }
  return normId;
}

export interface SlotAssignmentContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  getStages(): Record<string, string>;
  setStages(s: Record<string, string>): void;
  getSpecialized(): Record<string, string>;
  setSpecialized(s: Record<string, string>): void;
  features: Record<FeatureSlot, string>;
  getRouting(): RoutingConfig;
  setRouting(r: RoutingConfig): void;
  getActiveModelId(): string;
  getDefaultModelId(): string;
  normalizeModelId(id: string): string;
  isModelVendorAvailable(id: string): boolean;
  isAutoSpecializedEnabled(): boolean;
  resolveHealthyModelId(id: string, opts?: { requiresVision?: boolean }): string;
  saveRegistry(): boolean;
}

export function getStageModelId(ctx: SlotAssignmentContext, stage?: string): string {
  const key = normalizeStageKey(stage) || 'worker';
  const assigned = ctx.getStages()?.[key];
  if (assigned && ctx.models.has(assigned)) {
    return ctx.isModelVendorAvailable(assigned) ? assigned : ctx.resolveHealthyModelId(assigned);
  }
  return ctx.getActiveModelId() || ctx.getDefaultModelId();
}

export function setStageModelId(ctx: SlotAssignmentContext, stage: string, modelId: string) {
  const key = normalizeStageKey(stage);
  if (!key) throw new Error(`Invalid stage '${stage}'. Allowed stages: [planner, worker, verifier]`);
  if (!ctx.models.has(modelId)) throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
  const stages = ctx.getStages() || {};
  stages[key] = modelId;
  ctx.setStages(stages);
  ctx.setRouting({ ...(ctx.getRouting() || {}), strategy: 'custom', autoSpecialized: ctx.isAutoSpecializedEnabled() });
  ctx.saveRegistry();
  return { stage: key, modelId };
}

export function getSpecializedModelId(ctx: SlotAssignmentContext, taskCategory?: string): string {
  const raw = String(taskCategory || '').toLowerCase().trim();
  const key = SPECIALIZED_ALIAS_MAP[raw] || raw;
  const assigned = ctx.getSpecialized()?.[key];
  if (assigned && ctx.models.has(assigned)) {
    return ctx.isModelVendorAvailable(assigned)
      ? assigned
      : ctx.resolveHealthyModelId(assigned, { requiresVision: key === 'image' });
  }
  return ctx.getActiveModelId() || ctx.getDefaultModelId();
}

export function setSpecializedModelId(ctx: SlotAssignmentContext, taskCategory: string, modelId: string) {
  const raw = String(taskCategory || '').toLowerCase().trim();
  const key = SPECIALIZED_ALIAS_MAP[raw];
  if (!key) throw new Error(`Unsupported specialized category: '${taskCategory}'. Supported: [image, coding, reasoning, fast, blender]`);
  if (!ctx.models.has(modelId)) throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
  const spec = ctx.getSpecialized() || {};
  spec[key] = modelId;
  ctx.setSpecialized(spec);
  ctx.setRouting({ ...(ctx.getRouting() || {}), strategy: 'custom', autoSpecialized: ctx.isAutoSpecializedEnabled() });
  ctx.saveRegistry();
  return { category: key, modelId };
}

export function resolveFeatureModelId(ctx: SlotAssignmentContext, slot: FeatureSlot): string | null {
  const configured = ctx.features?.[slot];
  if (configured && configured !== 'auto') {
    const normId = ctx.normalizeModelId(configured);
    if (ctx.modelSettings[normId]) return normId;
  }
  const candidates = Object.keys(ctx.modelSettings).filter((id) => {
    const entry = ctx.modelSettings[id];
    return entry && isModelCompatibleWithFeature(entry, slot) && ctx.isModelVendorAvailable(id);
  });
  if (slot === 'decision') {
    const dedicated = candidates.find((id) => {
      const entry = ctx.modelSettings[id];
      return (
        entry?.kind === 'decision' ||
        (Array.isArray(entry?.modalities?.output) && entry.modalities.output.includes('decision'))
      );
    });
    if (dedicated) return dedicated;
    const fastId = getSpecializedModelId(ctx, 'fast');
    if (fastId) {
      const normFast = ctx.normalizeModelId(fastId);
      const fastEntry = ctx.modelSettings[normFast];
      if (fastEntry && isModelCompatibleWithFeature(fastEntry, 'decision') && ctx.isModelVendorAvailable(normFast)) {
        return normFast;
      }
    }
  }
  return candidates[0] || null;
}

export function setFeatureModelId(ctx: SlotAssignmentContext, slot: FeatureSlot, modelId: string): { feature: FeatureSlot; modelId: string } {
  const validSlots: FeatureSlot[] = ['stt', 'tts', 'embedding', 'imageGen', 'video', 'realtime', 'decision', 'worldModel'];
  if (!validSlots.includes(slot)) {
    throw new Error(`Unsupported feature slot '${slot}'. Supported: [${validSlots.join(', ')}]`);
  }
  const target = String(modelId || '').trim();
  if (!target) throw new Error('Target modelId or "auto" is required.');
  if (target.toLowerCase() === 'auto') {
    ctx.features[slot] = 'auto';
    ctx.saveRegistry();
    return { feature: slot, modelId: 'auto' };
  }
  const normId = ctx.normalizeModelId(target);
  const entry = ctx.modelSettings[normId];
  if (!entry) throw new Error(`Model '${target}' is not registered in ModelManager.`);
  if (!isModelCompatibleWithFeature(entry, slot)) {
    throw new Error(
      `Model '${normId}' (kind=${entry.kind || 'chat'}) is not compatible with feature '${slot}'. Use '/model set-type ${normId} <kind>' first if this model was misclassified.`
    );
  }
  ctx.features[slot] = normId;
  ctx.saveRegistry();
  return { feature: slot, modelId: normId };
}

export function setModelKindEntry(ctx: SlotAssignmentContext, modelId: string, kind: ModelKind): { id: string; kind: ModelKind } {
  const normId = ctx.normalizeModelId(modelId);
  const existing = ctx.modelSettings[normId];
  if (!existing) throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
  if (!ALL_MODEL_KINDS.includes(kind)) {
    throw new Error(`Unsupported model kind '${kind}'. Supported: [${ALL_MODEL_KINDS.join(', ')}]`);
  }
  ctx.modelSettings[normId] = applyModelSettingsPatch(existing, { kind });
  ctx.saveRegistry();
  return { id: normId, kind };
}

export interface HealSlotsContext {
  models: Map<string, any>;
  getDefaultModelId(): string;
  setDefaultModelId(id: string): void;
  getActiveModelId(): string;
  setActiveModelId(id: string): void;
  getStages(): Record<string, string>;
  setStages(s: Record<string, string>): void;
  getSpecialized(): Record<string, string>;
  setSpecialized(s: Record<string, string>): void;
  getRouting(): RoutingConfig;
  isModelVendorAvailable(id: string): boolean;
  isChatModel(id: string): boolean;
  getDynamicRoutingProfiles(): DynamicRoutingProfile[];
}

export function healUnavailableRoutingSlots(
  ctx: HealSlotsContext
): Array<{ slot: string; from: string; to: string }> {
  const isHealthy = (id?: string) =>
    Boolean(id && ctx.models.has(id) && ctx.isChatModel(id) && ctx.isModelVendorAvailable(id));

  const strategy = normalizeRoutingStrategy(ctx.getRouting()?.strategy || 'balanced') || 'balanced';
  const profiles = ctx.getDynamicRoutingProfiles();
  const profile = profiles.find((p) => p.id === strategy) || profiles[0];
  if (!profile) return [];

  const healed: Array<{ slot: string; from: string; to: string }> = [];

  const curDefault = ctx.getDefaultModelId();
  if (!isHealthy(curDefault) && isHealthy(profile.defaultModel) && profile.defaultModel !== curDefault) {
    ctx.setDefaultModelId(profile.defaultModel);
    if (!isHealthy(ctx.getActiveModelId())) ctx.setActiveModelId(profile.defaultModel);
    healed.push({ slot: 'default', from: curDefault, to: profile.defaultModel });
  }

  const stages = { ...(ctx.getStages() || {}) };
  let stagesChanged = false;
  for (const key of ['planner', 'worker', 'verifier'] as const) {
    const cur = stages[key];
    const target = profile.stages[key];
    if (!isHealthy(cur) && isHealthy(target) && target !== cur) {
      stages[key] = target;
      stagesChanged = true;
      healed.push({ slot: `stages.${key}`, from: cur || 'unset', to: target });
    }
  }
  if (stagesChanged) ctx.setStages(stages);

  const spec = { ...(ctx.getSpecialized() || {}) };
  let specChanged = false;
  for (const key of ['image', 'coding', 'reasoning', 'fast', 'blender'] as const) {
    const cur = spec[key];
    const target = profile.specialized[key];
    if (!isHealthy(cur) && isHealthy(target) && target !== cur) {
      spec[key] = target;
      specChanged = true;
      healed.push({ slot: `specialized.${key}`, from: cur || 'unset', to: target });
    }
  }
  if (specChanged) ctx.setSpecialized(spec);

  return healed;
}
