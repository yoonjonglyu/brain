import fs from 'fs';
import path from 'path';
import logger from '../infra/log/index.js';
import config from '../infra/config/index.js';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import {
  DEFAULT_MODEL_PRESETS,
  DEFAULT_PIPELINE_PRESETS,
  SPECIALIZED_ALIAS_MAP,
  MODEL_ID_ALIAS_MAP,
  findPresetByIndexOrQuery,
} from './presets.js';
import {
  detectSpecializedTask as classifySpecializedTask,
  detectSpecializedTaskAsync as classifySpecializedTaskAsync,
  SPECIALIZED_TASK_CRITERIA,
  type DetectSpecializedTaskOptions,
} from './task-classifier.js';
import {
  buildDynamicModelPresets,
  buildDynamicRoutingProfiles,
  normalizeRoutingStrategy,
  type DynamicRoutingProfile,
  type RoutingConfig,
  type RoutingResolverInput,
} from './routing-profiles.js';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker.js';
import tpmPacer, { TpmPacer } from './tpm-pacer.js';
import fallbackRouter, { FallbackRouter } from './fallback-router.js';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_MODEL_STAGES,
  DEFAULT_SPECIALIZED_MODELS,
  DEFAULT_SAFETY_FALLBACK_CHAIN,
} from './defaults.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../infra/defaults.js';
import { createModelProvider, modelProviderRegistry } from './provider-registry.js';
import {
  DEFAULT_PROVIDER_DEFAULTS,
  MODELS_REGISTRY_MIGRATIONS,
  MODELS_REGISTRY_SCHEMA_VERSION,
  runSchemaMigrations,
} from '../infra/config/migrations.js';
import { resolveModelCapabilities, type ModelCapabilities } from './capabilities.js';
import {
  ALL_MODEL_KINDS,
  isChatModel as isChatModelEntry,
  isModelCompatibleWithFeature,
  type FeatureSlot,
  type ModelKind,
} from './taxonomy.js';
import { parseRateLimitHeaders } from './rate-limit-observer.js';
import {
  applyEnrichmentPatch,
  assessModelMetadataCompleteness,
  enrichModelMetadataFromWeb,
  fetchHuggingFaceModelMetadata,
  loadMultiOpenCatalogs,
  type ModelCompletenessReport,
} from './metadata-enricher.js';
import {
  isOverloadedProviderError,
  isPermanentModelError,
  isTemporaryProviderError,
  isTimeoutOrAbortError,
  parseRateLimitRetryMs,
} from './providers/base.js';
import { resolveModelPricingRates, setModelMetadataProvider } from './pricing.js';
import { estimateModelTokens, getModelCostHooks } from './runtime-hooks.js';
import {
  isEndpointConfiguredForModel,
  isLocalOllamaModelInstalled,
  normalizeLocalOllamaNames,
  resolveEndpointApiKeyValue,
} from './endpoint-helpers.js';
import {
  syncVendorCatalogEngine,
  type VendorEndpointConfig,
  type VendorProbeResult,
  type VendorSyncOptions,
  type VendorSyncReport,
} from './vendor-sync.js';
import modelHealthStore, {
  extractHttpStatusCode,
  isAccountUnavailableError,
  isNonChatModelError,
  type RuntimeModelStatus,
} from './model-health.js';
import {
  applyDollOutputCapOptions,
  applyModelSettingsPatch,
  buildEndpointSummaries,
  buildHealthSummaries,
  buildModelSettingsFromSpec,
  buildRegistryPayload,
  computeEffectiveTimeoutMs,
  mergeEndpointConfig,
  normalizeStageKey,
  pickEndpointModelId,
  rankDynamicFallbackHops,
  resolveConfiguredProviderName,
} from './model-registry-helpers.js';

export * from './defaults.js';
export * from './provider-registry.js';
export * from './capabilities.js';
export * from './taxonomy.js';
export * from './metadata-enricher.js';
export * from './rate-limit-observer.js';
export * from './vendor-sync.js';
export * from './routing-profiles.js';
export * from './task-classifier.js';
export * from './model-health.js';
export * from './decision/index.js';

export class ModelManager {
  private static instance: ModelManager | null = null;

  public static getInstance(): ModelManager {
    if (!ModelManager.instance) {
      ModelManager.instance = new ModelManager();
    }
    return ModelManager.instance;
  }

  public models: Map<string, any>;
  public modelSettings: Record<string, any>;
  public registryPath: string;
  public defaultModelId: string;
  public activeModelId: string;
  public stages: Record<string, string>;
  public specialized: Record<string, string>;
  public features: Record<FeatureSlot, string>;
  public endpoints: Record<string, any>;
  public providerDefaults: Record<string, Record<string, string>>;
  public schemaVersion: number;
  public presets: any[];
  public pipelinePresets: any[];
  public safetyFallbackChain: string[];
  public modelDefaults: Record<string, any>;
  public routing: RoutingConfig;
  public lastUsage: any;
  public lastSucceededModelId: string | null = null;
  public circuitBreaker: CircuitBreaker;
  public tpmPacer: TpmPacer;
  public fallbackRouter: FallbackRouter;
  private _verifiedLocalModels: Set<string> | null = null;

  get failureCounts(): Map<string, number> {
    return this.circuitBreaker.failureCounts;
  }
  get circuitCooldowns(): Map<string, number> {
    return this.circuitBreaker.circuitCooldowns;
  }
  get tpmWindow(): Map<string, Array<{ time: number; tokens: number }>> {
    return this.tpmPacer.tpmWindow;
  }

  constructor() {
    this.models = new Map();
    this.modelSettings = {};
    this.registryPath = PATHS.models;
    this.circuitBreaker = circuitBreaker;
    this.tpmPacer = tpmPacer;
    this.fallbackRouter = fallbackRouter;
    this.defaultModelId = DEFAULT_MODEL_ID;
    this.activeModelId = DEFAULT_MODEL_ID;
    this.stages = {};
    this.specialized = {};
    this.features = {
      stt: 'auto',
      tts: 'auto',
      embedding: 'auto',
      imageGen: 'auto',
      video: 'auto',
      realtime: 'auto',
      decision: 'auto',
      worldModel: 'auto',
    };
    this.endpoints = {};
    this.providerDefaults = JSON.parse(JSON.stringify(DEFAULT_PROVIDER_DEFAULTS));
    this.schemaVersion = MODELS_REGISTRY_SCHEMA_VERSION;
    this.presets = [];
    this.pipelinePresets = [];
    this.safetyFallbackChain = [];
    this.modelDefaults = {};
    this.routing = { strategy: 'balanced', autoSpecialized: true };
    this.circuitBreaker.setStateChangeListener((modelId, snapshot, meta) => {
      modelHealthStore.updateBreakerSnapshot(modelId, snapshot, meta);
    });
    setModelMetadataProvider((id: string) => this.modelSettings[this.normalizeModelId(id)] || null);
    config.onReload(() => {
      this.init();
    });
    this.init();
  }

  private _instantiateProvider(settings: Record<string, any>) {
    let providerType = settings.provider;
    let providerConfig: Record<string, any> = {
      ...settings,
      _globalDefaults: this.modelDefaults,
    };

    if (settings.endpoint && this.endpoints[settings.endpoint]) {
      const ep = this.endpoints[settings.endpoint];
      providerType = ep.type;
      const resolvedKey = ep.apiKeyConfig ? config.get(ep.apiKeyConfig) : undefined;
      providerConfig = {
        ...providerConfig,
        baseURL: ep.baseURL,
        apiKey: resolvedKey || 'EMPTY',
        _disableDefaultApiKeyFallback: settings.endpoint !== 'openai',
      };
    }

    return {
      providerType,
      instance: createModelProvider(providerType, providerConfig),
    };
  }

  init() {
    try {
      const rawRegistry = readJson<any>(this.registryPath) || {};
      const mig = runSchemaMigrations(rawRegistry, MODELS_REGISTRY_MIGRATIONS, MODELS_REGISTRY_SCHEMA_VERSION);
      const registry = mig.doc;
      this.schemaVersion = mig.toVersion;
      if (
        mig.changed &&
        !isTestEnvironment() &&
        path.resolve(this.registryPath) !== path.resolve(path.join(PATHS.packageRoot, 'config', 'models.json'))
      ) {
        try {
          writeJsonAtomic(this.registryPath, registry);
        } catch {}
      }

      this.endpoints = registry.endpoints || {};
      this.providerDefaults =
        registry.providerDefaults && typeof registry.providerDefaults === 'object'
          ? registry.providerDefaults
          : JSON.parse(JSON.stringify(DEFAULT_PROVIDER_DEFAULTS));
      this.presets = Array.isArray(registry.presets) && registry.presets.length > 0 ? registry.presets : [];
      this.pipelinePresets = Array.isArray(registry.pipelinePresets) && registry.pipelinePresets.length > 0 ? registry.pipelinePresets : [];
      this.safetyFallbackChain = Array.isArray(registry.safetyFallbackChain) && registry.safetyFallbackChain.length > 0 ? registry.safetyFallbackChain : [...DEFAULT_SAFETY_FALLBACK_CHAIN];
      this.routing =
        registry.routing && typeof registry.routing === 'object'
          ? {
              strategy: registry.routing.strategy || 'balanced',
              autoSpecialized: registry.routing.autoSpecialized !== false,
            }
          : { strategy: 'balanced', autoSpecialized: true };
      const cfgDefaults = config.get('models.defaults', {});
      this.modelDefaults = {
        ...(cfgDefaults && typeof cfgDefaults === 'object' ? cfgDefaults : {}),
        ...(registry.defaults && typeof registry.defaults === 'object' ? registry.defaults : {}),
      };

      (Object.entries(registry.models || {}) as [string, any][]).forEach(([id, settings]: [string, any]) => {
        try {
          const { providerType, instance: providerInstance } = this._instantiateProvider(settings);

          if (providerInstance) {
            this.models.set(id, providerInstance);
            this.modelSettings[id] = settings;
            const healthRec = modelHealthStore.getRecord(id);
            if (healthRec?.breaker) {
              this.circuitBreaker.loadSnapshot(id, healthRec.breaker);
            }
          } else {
            logger.warn(`[ModelManager] Provider implementation not found for type [${providerType}] (model: ${id})`);
          }
        } catch (err: any) {
          logger.warn(`[ModelManager] Failed to load provider for ${id}: ${err.message}`);
        }
      });

      const rawDefault = registry.default;
      const autoProvider = (rawDefault && rawDefault !== 'auto' && this.modelSettings[rawDefault]?.endpoint) || this.resolveConfiguredProvider();
      const autoDefaults = this.getProviderDefaults(autoProvider);
      this.defaultModelId =
        !rawDefault || rawDefault === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.default)
          : rawDefault;

      const rawStages = registry.stages && typeof registry.stages === 'object' ? registry.stages : {};
      this.stages = {
        planner: !rawStages.planner || rawStages.planner === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.planner, this.defaultModelId)
          : rawStages.planner,
        worker: !rawStages.worker || rawStages.worker === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.worker, this.defaultModelId)
          : rawStages.worker,
        verifier: !rawStages.verifier || rawStages.verifier === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.verifier, this.defaultModelId)
          : rawStages.verifier,
      };

      const rawSpec = registry.specialized && typeof registry.specialized === 'object' ? registry.specialized : {};
      this.specialized = {
        image: !rawSpec.image || rawSpec.image === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.image, this.defaultModelId)
          : rawSpec.image,
        coding: !rawSpec.coding || rawSpec.coding === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.coding, this.defaultModelId)
          : rawSpec.coding,
        reasoning: !rawSpec.reasoning || rawSpec.reasoning === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.reasoning, this.defaultModelId)
          : rawSpec.reasoning,
        fast: !rawSpec.fast || rawSpec.fast === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.fast, this.defaultModelId)
          : rawSpec.fast,
        blender: !rawSpec.blender || rawSpec.blender === 'auto'
          ? this._pickEndpointModel(autoProvider, autoDefaults.blender, this.defaultModelId)
          : rawSpec.blender,
      };

      const rawFeatures = registry.features && typeof registry.features === 'object' ? registry.features : {};
      this.features = {
        stt: typeof rawFeatures.stt === 'string' && rawFeatures.stt.trim() ? rawFeatures.stt.trim() : 'auto',
        tts: typeof rawFeatures.tts === 'string' && rawFeatures.tts.trim() ? rawFeatures.tts.trim() : 'auto',
        embedding: typeof rawFeatures.embedding === 'string' && rawFeatures.embedding.trim() ? rawFeatures.embedding.trim() : 'auto',
        imageGen: typeof rawFeatures.imageGen === 'string' && rawFeatures.imageGen.trim() ? rawFeatures.imageGen.trim() : 'auto',
        video: typeof rawFeatures.video === 'string' && rawFeatures.video.trim() ? rawFeatures.video.trim() : 'auto',
        realtime: typeof rawFeatures.realtime === 'string' && rawFeatures.realtime.trim() ? rawFeatures.realtime.trim() : 'auto',
        decision: typeof rawFeatures.decision === 'string' && rawFeatures.decision.trim() ? rawFeatures.decision.trim() : 'auto',
        worldModel: typeof rawFeatures.worldModel === 'string' && rawFeatures.worldModel.trim() ? rawFeatures.worldModel.trim() : 'auto',
      };

      this.activeModelId = this.defaultModelId;
      if (!isTestEnvironment()) {
        this._refreshLocalOllamaCache();
      }
    } catch (err: any) {
      logger.error(`[ModelManager] Registry load error: ${err.message}`);
    }
  }

  private _pickEndpointModel(endpoint: string, candidate?: string, fallback?: string): string {
    return pickEndpointModelId((id) => this.models.has(id), this.modelSettings, endpoint, candidate, fallback);
  }

  /**
   * Detect the first configured AI provider endpoint based on live env/config API keys (provider-agnostic).
   * Falls back to 'ollama' when no cloud API key is configured.
   */
  resolveConfiguredProvider(): string {
    return resolveConfiguredProviderName(this.endpoints, (k) => config.get(k), process.env);
  }

  getProviderDefaults(endpoint?: string): Record<string, string> {
    const target = endpoint || this.resolveConfiguredProvider();
    return (
      this.providerDefaults[target] ||
      DEFAULT_PROVIDER_DEFAULTS[target] ||
      DEFAULT_PROVIDER_DEFAULTS.ollama
    );
  }

  applyProviderDefaults(endpoint: string): {
    endpoint: string;
    defaultModel: string;
    stages: Record<string, string>;
    specialized: Record<string, string>;
  } {
    const ep = String(endpoint || '').toLowerCase();
    const mapped = this.getProviderDefaults(ep);
    const defaultModel = this._pickEndpointModel(ep, mapped.default, this.defaultModelId);
    if (this.modelSettings[defaultModel]?.endpoint !== ep || !this.models.has(defaultModel)) throw new Error(`No registered models for provider '${ep}'.`);
    const stages = {
      planner: this._pickEndpointModel(ep, mapped.planner, defaultModel),
      worker: this._pickEndpointModel(ep, mapped.worker, defaultModel),
      verifier: this._pickEndpointModel(ep, mapped.verifier, defaultModel),
    };
    const specialized = {
      image: this._pickEndpointModel(ep, mapped.image, defaultModel),
      coding: this._pickEndpointModel(ep, mapped.coding, defaultModel),
      reasoning: this._pickEndpointModel(ep, mapped.reasoning, defaultModel),
      fast: this._pickEndpointModel(ep, mapped.fast, defaultModel),
      blender: this._pickEndpointModel(ep, mapped.blender, defaultModel),
    };

    this.defaultModelId = defaultModel;
    this.activeModelId = defaultModel;
    this.stages = stages;
    this.specialized = specialized;
    this.saveRegistry();
    return { endpoint: ep, defaultModel, stages, specialized };
  }

  /**
   * Re-instantiate configured endpoint providers cleanly after API key or .env changes,
   * preserving active selection and any non-endpoint custom/mock models.
   */
  reloadProviders(): number {
    let reloaded = 0;
    for (const [id, settings] of Object.entries(this.modelSettings)) {
      if (!settings || (!settings.endpoint && !settings.provider)) continue;
      try {
        const { instance } = this._instantiateProvider(settings);
        if (instance) {
          this.models.set(id, instance);
          reloaded++;
        }
      } catch (err: any) {
        logger.warn(`[ModelManager] Provider reload failed for ${id}: ${err?.message || err}`);
      }
    }
    return reloaded;
  }

  saveRegistry() {
    try {
      const payload = buildRegistryPayload({
        defaultModelId: this.defaultModelId,
        modelDefaults: this.modelDefaults,
        providerDefaults: this.providerDefaults,
        stages: this.stages,
        specialized: this.specialized,
        features: this.features,
        endpoints: this.endpoints,
        safetyFallbackChain: this.safetyFallbackChain,
        routing: this.routing,
        presets: this.presets,
        pipelinePresets: this.pipelinePresets,
        modelSettings: this.modelSettings,
      });

      let targetPath = this.registryPath;
      if (isTestEnvironment()) {
        targetPath = path.join(PATHS.data, 'models.json');
      } else {
        targetPath = path.join(PATHS.userHome, 'config', 'models.json');
        this.registryPath = targetPath;
      }

      writeJsonAtomic(targetPath, payload);
      return true;
    } catch (err: any) {
      logger.error(`[ModelManager] Failed to persist registry: ${err.message}`);
      throw err;
    }
  }

  addModel(id: string, spec: any = {}) {
    if (!id || typeof id !== 'string') throw new Error('Model ID is required.');
    const endpoint = spec.endpoint || 'google';
    if (!this.endpoints[endpoint]) {
      throw new Error(`Endpoint '${endpoint}' not found. Available endpoints: [${Object.keys(this.endpoints).join(', ')}]`);
    }

    const settings = buildModelSettingsFromSpec(id, endpoint, spec, this.defaultModelId);

    const { providerType, instance } = this._instantiateProvider(settings);
    if (!instance) {
      throw new Error(`Provider implementation '${providerType}' not found.`);
    }
    this.models.set(id, instance);
    this.modelSettings[id] = settings;
    this.saveRegistry();
    return settings;
  }

  /**
   * Dynamically update registered model settings (capabilities, pricing, tier, contextWindow, etc.) and apply immediately
   */
  updateModelSettings(id: string, patchOrKey: Record<string, any> | string, value?: any) {
    const targetId = this.modelSettings[id] ? id : this.normalizeModelId(id);
    const current = this.modelSettings[targetId];
    if (!current) {
      throw new Error(`Model '${id}' not found in registry.`);
    }

    const updated = applyModelSettingsPatch(current, patchOrKey, value);

    if (updated.endpoint || updated.provider) {
      const { providerType, instance } = this._instantiateProvider(updated);
      if (!instance) {
        throw new Error(`Provider implementation '${providerType}' not found.`);
      }
      this.models.set(targetId, instance);
    }

    this.modelSettings[targetId] = updated;
    if (updated.endpoint || updated.provider) {
      this.saveRegistry();
    }

    return {
      id: targetId,
      settings: updated,
      capabilities: this.getModelCapabilities(targetId),
    };
  }

  removeModel(id: string) {
    if (!this.modelSettings[id]) {
      throw new Error(`Model '${id}' not found in registry.`);
    }
    if (this.defaultModelId === id) {
      throw new Error(`Cannot delete the default model '${id}'. Change default model first.`);
    }

    this.models.delete(id);
    delete this.modelSettings[id];

    if (this.activeModelId === id) {
      this.activeModelId = this.defaultModelId;
    }
    this.saveRegistry();
    return true;
  }

  setDefaultModel(id: string) {
    if (!this.models.has(id)) {
      throw new Error(`Model '${id}' is not registered.`);
    }
    this.defaultModelId = id;
    this.saveRegistry();
    return id;
  }

  private _buildRoutingResolverInput(): RoutingResolverInput {
    return {
      modelSettings: this.modelSettings,
      endpoints: this.endpoints || {},
      defaultModelId: this.defaultModelId,
      isEndpointConfigured: (id, includeLocal) => this._isModelEndpointConfigured(id, includeLocal),
      isLocalInstalled: (modelName) => this._isLocalModelInstalled(modelName),
      getCapabilities: (id) => this.getModelCapabilities(id),
      getCombinedCost: (id) => {
        const s = this.modelSettings[id];
        const hasKnownPricing = Boolean(
          s?.pricing &&
            (Number.isFinite(Number(s.pricing.inputPer1M)) ||
              Number.isFinite(Number(s.pricing.outputPer1M)))
        );
        if (!hasKnownPricing) return Number.POSITIVE_INFINITY;
        const rates = resolveModelPricingRates(id, s.pricing);
        return rates.input + rates.output;
      },
      isModelEligible: (id) => this.isModelAutoRoutingEligible(id),
      getTrustTier: (id) => this.getModelTrustTier(id),
    };
  }

  getDynamicRoutingProfiles(): DynamicRoutingProfile[] {
    return buildDynamicRoutingProfiles(this._buildRoutingResolverInput());
  }

  isAutoSpecializedEnabled(): boolean {
    return this.routing?.autoSpecialized !== false;
  }

  setAutoSpecialized(enabled: boolean): RoutingConfig {
    this.routing = {
      ...(this.routing || { strategy: 'balanced' }),
      autoSpecialized: Boolean(enabled),
    };
    this.saveRegistry();
    return this.routing;
  }

  applyRoutingStrategy(
    strategyOrIndex: string | number = 'balanced',
    opts: { dryRun?: boolean; updateDefault?: boolean; updateSpecialized?: boolean } = {}
  ) {
    const strategyId = normalizeRoutingStrategy(strategyOrIndex);
    const profiles = this.getDynamicRoutingProfiles();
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
      strategy: this.routing?.strategy || 'balanced',
      defaultModel: this.defaultModelId,
      stages: { ...this.stages },
      specialized: { ...this.specialized },
    };

    if (!dryRun) {
      this.stages = { ...target.stages };
      if (updateSpecialized) {
        this.specialized = { ...target.specialized };
      }
      if (updateDefault && this.models.has(target.defaultModel)) {
        this.defaultModelId = target.defaultModel;
        this.activeModelId = target.defaultModel;
      } else if (this.models.has(target.stages.worker)) {
        this.activeModelId = target.stages.worker;
      }
      this.routing = {
        ...(this.routing || {}),
        strategy: target.id,
        autoSpecialized: this.isAutoSpecializedEnabled(),
      };
      this.saveRegistry();
    }

    return {
      dryRun,
      profile: target,
      previous,
      next: {
        strategy: target.id,
        defaultModel: updateDefault ? target.defaultModel : this.defaultModelId,
        stages: { ...target.stages },
        specialized: updateSpecialized ? { ...target.specialized } : { ...this.specialized },
      },
    };
  }

  getRoutingSummary() {
    return {
      strategy: this.routing?.strategy || 'balanced',
      autoSpecialized: this.isAutoSpecializedEnabled(),
      defaultModel: this.defaultModelId,
      activeModel: this.activeModelId,
      stages: this.getStageModels(),
      specialized: this.getSpecializedModels(),
      fallbackPreview: this.getFallbackChainPreview(this.activeModelId),
      profiles: this.getDynamicRoutingProfiles(),
      criteria: SPECIALIZED_TASK_CRITERIA,
    };
  }

  getPresets() {
    if (Array.isArray(this.presets) && this.presets.length > 0) {
      return this.presets;
    }
    const dynamicPresets = buildDynamicModelPresets(this._buildRoutingResolverInput());
    return dynamicPresets.length > 0 ? dynamicPresets : DEFAULT_MODEL_PRESETS;
  }

  applyPreset(presetIndexOrId: string | number) {
    const presets = this.getPresets();
    const target = findPresetByIndexOrQuery(presets, presetIndexOrId);

    if (!target) {
      throw new Error(`Preset '${presetIndexOrId}' not found. Available presets: [1..${presets.length}]`);
    }

    // Register if not already registered
    if (!this.models.has(target.id)) {
      this.addModel(target.id, {
        endpoint: target.endpoint,
        modelName: target.modelName,
        tier: target.tier,
        contextWindow: target.contextWindow,
        ...(typeof target.isLocal === 'boolean' ? { isLocal: target.isLocal } : {}),
        ...(target.capabilities ? { capabilities: target.capabilities } : {}),
        ...(target.pricing ? { pricing: target.pricing } : {}),
      });
    }

    this.setActiveModel(target.id);
    this.setDefaultModel(target.id);

    const hasKey = !target.apiKeyEnv || target.apiKeyEnv.startsWith('None') || Boolean(process.env[target.apiKeyEnv]);
    return {
      preset: target,
      hasKey,
    };
  }

  getStageModel(stage?: string) {
    const key = normalizeStageKey(stage) || 'worker';
    const assigned = this.stages?.[key];
    if (assigned && this.models.has(assigned)) {
      if (this.isModelVendorAvailable(assigned)) {
        return assigned;
      }
      return this.resolveHealthyModelId(assigned);
    }
    return this.activeModelId || this.defaultModelId;
  }

  getStageModels() {
    return {
      planner: this.getStageModel('planner'),
      worker: this.getStageModel('worker'),
      verifier: this.getStageModel('verifier'),
    };
  }

  setStageModel(stage: string, modelId: string) {
    const key = normalizeStageKey(stage);
    if (!key) {
      throw new Error(`Invalid stage '${stage}'. Allowed stages: [planner, worker, verifier]`);
    }

    if (!this.models.has(modelId)) {
      throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
    }

    if (!this.stages) this.stages = {};
    this.stages[key] = modelId;
    this.routing = { ...(this.routing || {}), strategy: 'custom', autoSpecialized: this.isAutoSpecializedEnabled() };
    this.saveRegistry();
    return { stage: key, modelId };
  }

  getPipelinePresets() {
    if (Array.isArray(this.pipelinePresets) && this.pipelinePresets.length > 0) {
      return this.pipelinePresets;
    }
    return this.getDynamicRoutingProfiles();
  }

  applyPipelinePreset(presetNoOrId: string | number) {
    const presets = this.getPipelinePresets();
    const target = findPresetByIndexOrQuery(presets, presetNoOrId);

    if (!target) {
      throw new Error(`Pipeline preset '${presetNoOrId}' not found. Available presets: [1..${presets.length}]`);
    }

    if (!this.stages) this.stages = {};
    for (const [stg, mdl] of Object.entries(target.stages || {})) {
      if (this.models.has(mdl as string)) {
        this.stages[stg] = mdl as string;
      }
    }

    // Sync Worker model to active default model as well
    if (target.stages?.worker && this.models.has(target.stages.worker)) {
      this.setActiveModel(target.stages.worker);
    }

    const strat = normalizeRoutingStrategy(target.id);
    if (strat) {
      this.routing = { ...(this.routing || {}), strategy: strat, autoSpecialized: this.isAutoSpecializedEnabled() };
    }

    this.saveRegistry();
    return target;
  }

  getSpecializedModel(taskCategory?: string) {
    const raw = String(taskCategory || '').toLowerCase().trim();
    const key = SPECIALIZED_ALIAS_MAP[raw] || raw;
    const assigned = this.specialized?.[key];
    if (assigned && this.models.has(assigned)) {
      if (this.isModelVendorAvailable(assigned)) {
        return assigned;
      }
      return this.resolveHealthyModelId(assigned, {
        requiresVision: key === 'image',
      });
    }
    return this.activeModelId || this.defaultModelId;
  }

  getSpecializedModels() {
    return {
      image: this.getSpecializedModel('image'),
      coding: this.getSpecializedModel('coding'),
      reasoning: this.getSpecializedModel('reasoning'),
      fast: this.getSpecializedModel('fast'),
      blender: this.getSpecializedModel('blender'),
    };
  }

  setSpecializedModel(taskCategory: string, modelId: string) {
    const raw = String(taskCategory || '').toLowerCase().trim();
    const key = SPECIALIZED_ALIAS_MAP[raw];
    if (!key) {
      throw new Error(`Unsupported specialized category: '${taskCategory}'. Supported: [image, coding, reasoning, fast, blender]`);
    }

    if (!this.models.has(modelId)) {
      throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
    }

    if (!this.specialized) this.specialized = {};
    this.specialized[key] = modelId;
    this.routing = { ...(this.routing || {}), strategy: 'custom', autoSpecialized: this.isAutoSpecializedEnabled() };
    this.saveRegistry();
    return { category: key, modelId };
  }

  isChatModel(modelId: string): boolean {
    const normId = this.normalizeModelId(modelId);
    const entry = this.modelSettings[normId];
    if (!entry) return true;
    return isChatModelEntry(entry);
  }

  getFeatureModels(): Record<FeatureSlot, string> {
    return { ...this.features };
  }

  resolveFeatureModel(slot: FeatureSlot): string | null {
    const configured = this.features?.[slot];
    if (configured && configured !== 'auto') {
      const normId = this.normalizeModelId(configured);
      if (this.modelSettings[normId]) return normId;
    }
    const candidates = Object.keys(this.modelSettings).filter((id) => {
      const entry = this.modelSettings[id];
      return entry && isModelCompatibleWithFeature(entry, slot) && this.isModelVendorAvailable(id);
    });
    return candidates[0] || null;
  }

  setFeatureModel(slot: FeatureSlot, modelId: string): { feature: FeatureSlot; modelId: string } {
    const validSlots: FeatureSlot[] = ['stt', 'tts', 'embedding', 'imageGen', 'video', 'realtime', 'decision', 'worldModel'];
    if (!validSlots.includes(slot)) {
      throw new Error(`Unsupported feature slot '${slot}'. Supported: [${validSlots.join(', ')}]`);
    }
    const target = String(modelId || '').trim();
    if (!target) throw new Error('Target modelId or "auto" is required.');
    if (target.toLowerCase() === 'auto') {
      this.features[slot] = 'auto';
      this.saveRegistry();
      return { feature: slot, modelId: 'auto' };
    }
    const normId = this.normalizeModelId(target);
    const entry = this.modelSettings[normId];
    if (!entry) {
      throw new Error(`Model '${target}' is not registered in ModelManager.`);
    }
    if (!isModelCompatibleWithFeature(entry, slot)) {
      throw new Error(
        `Model '${normId}' (kind=${entry.kind || 'chat'}) is not compatible with feature '${slot}'. Use '/model set-type ${normId} <kind>' first if this model was misclassified.`
      );
    }
    this.features[slot] = normId;
    this.saveRegistry();
    return { feature: slot, modelId: normId };
  }

  setModelKind(modelId: string, kind: ModelKind): { id: string; kind: ModelKind } {
    const normId = this.normalizeModelId(modelId);
    const existing = this.modelSettings[normId];
    if (!existing) {
      throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
    }
    if (!ALL_MODEL_KINDS.includes(kind)) {
      throw new Error(`Unsupported model kind '${kind}'. Supported: [${ALL_MODEL_KINDS.join(', ')}]`);
    }
    const updated = applyModelSettingsPatch(existing, { kind });
    this.modelSettings[normId] = updated;
    this.saveRegistry();
    return { id: normId, kind };
  }

  detectSpecializedTask(input: string, options: DetectSpecializedTaskOptions = {}) {
    return classifySpecializedTask(input, (task) => this.getSpecializedModel(task), {
      allowAuto: this.isAutoSpecializedEnabled(),
      ...options,
    });
  }

  async detectSpecializedTaskAsync(userInput: string, options: DetectSpecializedTaskOptions = {}) {
    return classifySpecializedTaskAsync(userInput, (task) => this.getSpecializedModel(task), {
      allowAuto: this.isAutoSpecializedEnabled(),
      ...options,
    });
  }

  upsertEndpoint(name: string, epConfig: Partial<VendorEndpointConfig> = {}) {
    if (!name || typeof name !== 'string') throw new Error('Endpoint name is required.');
    const cleanName = name.trim();
    if (!this.endpoints) this.endpoints = {};
    const existing = this.endpoints[cleanName] || {};
    this.endpoints[cleanName] = mergeEndpointConfig(cleanName, existing, epConfig);
    this.saveRegistry();
    return this.endpoints[cleanName];
  }

  private _resolveEndpointApiKey(ep?: VendorEndpointConfig): string | undefined {
    return resolveEndpointApiKeyValue(ep);
  }

  removeEndpoint(name: string, opts: { force?: boolean } = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName || !this.endpoints?.[cleanName]) {
      throw new Error(`Endpoint '${name}' not found.`);
    }

    const referencing = Object.entries(this.modelSettings)
      .filter(([, s]) => s?.endpoint === cleanName)
      .map(([id]) => id);

    if (referencing.length > 0 && !opts.force) {
      throw new Error(
        `Endpoint '${cleanName}' is referenced by ${referencing.length} model(s): [${referencing.slice(0, 8).join(', ')}]. Pass force=true (--force) to remove both endpoint and dependent models.`
      );
    }

    if (referencing.includes(this.defaultModelId)) {
      throw new Error(
        `Cannot remove endpoint '${cleanName}': default model '${this.defaultModelId}' uses it. Change default model first.`
      );
    }

    for (const modelId of referencing) {
      this.models.delete(modelId);
      delete this.modelSettings[modelId];
      if (this.activeModelId === modelId) {
        this.activeModelId = this.defaultModelId;
      }
    }

    delete this.endpoints[cleanName];
    this.saveRegistry();
    return { removed: cleanName, removedModels: referencing };
  }

  listEndpoints() {
    return buildEndpointSummaries(this.endpoints, this.modelSettings, (ep) => this._resolveEndpointApiKey(ep));
  }

  async syncVendorCatalog(options: VendorSyncOptions = {}): Promise<VendorSyncReport> {
    const { nextState, report } = await syncVendorCatalogEngine(
      {
        defaultModelId: this.defaultModelId,
        stages: this.stages,
        specialized: this.specialized,
        endpoints: this.endpoints || {},
        modelSettings: this.modelSettings,
      },
      (ep) => this._resolveEndpointApiKey(ep),
      options
    );

    if (!options.dryRun) {
      const nextSettings = nextState.modelSettings;

      for (const pruned of report.pruned) {
        this.models.delete(pruned.id);
        delete this.modelSettings[pruned.id];
        modelHealthStore.resetModel(pruned.id);
        this.circuitBreaker.reset(pruned.id);
        if (this.activeModelId === pruned.id) {
          this.activeModelId = this.defaultModelId;
        }
      }

      for (const [id, settings] of Object.entries(nextSettings)) {
        this.modelSettings[id] = settings;
        if (!this.models.has(id) || report.updated.some((u) => u.id === id) || report.added.some((a) => a.id === id)) {
          try {
            const { instance } = this._instantiateProvider(settings);
            if (instance) {
              this.models.set(id, instance);
            }
          } catch (err: any) {
            logger.warn(`[ModelManager] Provider instantiation failed during sync for '${id}': ${err?.message || err}`);
          }
        }
      }

      for (const added of report.added) {
        if (!modelHealthStore.getRecord(added.id)?.runtimeStatus) {
          modelHealthStore.markStatus(added.id, 'unverified', undefined, false);
        }
      }

      const probeLimit =
        typeof options.probeLimit === 'number' && Number.isFinite(options.probeLimit)
          ? Math.max(0, Math.floor(options.probeLimit))
          : options.probe === true
          ? 3
          : 0;
      if (probeLimit > 0) {
        const toProbeIds = Array.from(
          new Set([
            ...report.added.map((m) => m.id),
            ...(options.probe === true
              ? Object.keys(this.modelSettings).filter(
                  (id) =>
                    this.modelSettings[id]?.vendorStatus !== 'deprecated' &&
                    modelHealthStore.getRuntimeStatus(id, this.modelSettings[id]?.origin) === 'unverified'
                )
              : []),
          ])
        ).slice(0, probeLimit);

        if (toProbeIds.length > 0) {
          const probeResults: VendorProbeResult[] = [];
          const probeTimeoutMs = options.probeTimeoutMs ?? 8000;
          for (const modelId of toProbeIds) {
            probeResults.push(await this.probeModel(modelId, { timeoutMs: probeTimeoutMs }));
          }
          report.probed = probeResults;
        }
      }

      const ollamaResult = report.endpoints.find((e) => e.endpointId === 'ollama' && e.status === 'ok');
      if (ollamaResult) {
        this.setVerifiedLocalModels(ollamaResult.models.map((m) => m.modelName));
      }

      if (report.changed || report.endpoints.some((e) => e.status === 'ok')) {
        this.saveRegistry();
      }
    }

    return report;
  }

  registerModel(id: string, provider: any, settings: any = {}) {
    this.models.set(id, provider);
    this.modelSettings[id] = { contextWindow: 32768, ...settings };
  }

  setActiveModel(id: string) {
    if (this.models.has(id)) {
      this.activeModelId = id;
    } else if (this.models.has(this.defaultModelId)) {
      this.activeModelId = this.defaultModelId;
    } else {
      this.activeModelId = this.models.keys().next().value || this.defaultModelId;
    }
  }

  getActiveModelId() {
    return this.activeModelId;
  }

  getModelSettings(modelId: string | null = null) {
    const id = modelId || this.activeModelId;
    return this.modelSettings[id] || { contextWindow: 32768 };
  }

  normalizeModelId(modelId?: string | null): string {
    if (!modelId || typeof modelId !== 'string') return this.activeModelId || this.defaultModelId;
    const clean = modelId.trim();
    const mapped = MODEL_ID_ALIAS_MAP[clean.toLowerCase()] || clean;
    if (this.models.has(mapped)) return mapped;
    return clean;
  }

  isCircuitOpen(modelId: string): boolean {
    return this.circuitBreaker.isOpen(modelId);
  }

  /**
   * Track TPM (Tokens Per Minute) consumption over a 60-second sliding window and proactively detect quota exceedance
   */
  getEffectiveTpmLimit(modelId: string): number {
    return this.getModelCapabilities(modelId).tpmLimit || 0;
  }

  getEffectiveRpmLimit(modelId: string): number {
    return this.getModelCapabilities(modelId).rpmLimit || 0;
  }

  isTpmQuotaExceeded(modelId: string, estimatedNewTokens: number = 2000): boolean {
    const tpmLimit = this.getEffectiveTpmLimit(modelId);
    const rpmLimit = this.getEffectiveRpmLimit(modelId);
    if (!tpmLimit && !rpmLimit) return false;
    return this.tpmPacer.isQuotaExceeded(modelId, estimatedNewTokens, tpmLimit, rpmLimit);
  }

  getIncompleteModels(): Array<{ id: string; endpoint: string; kind: string; completeness: ModelCompletenessReport }> {
    return Object.entries(this.modelSettings)
      .map(([id, spec]) => ({
        id,
        endpoint: String(spec?.endpoint || 'unknown'),
        kind: String(spec?.kind || 'chat'),
        completeness: assessModelMetadataCompleteness(spec),
      }))
      .filter((row) => !row.completeness.complete);
  }

  async enrichModelMetadata(options: {
    modelId?: string;
    missingOnly?: boolean;
    useWeb?: boolean;
    dryRun?: boolean;
    forceRefresh?: boolean;
    fetchFn?: typeof fetch;
  } = {}): Promise<{
    checked: number;
    updated: Array<{ id: string; fields: string[]; source: string; sourceUrl?: string }>;
    dryRun: boolean;
  }> {
    const targetIds = options.modelId
      ? [this.normalizeModelId(options.modelId)].filter((id) => Boolean(this.modelSettings[id]))
      : Object.keys(this.modelSettings).filter((id) => {
          if (!options.missingOnly) return true;
          return !assessModelMetadataCompleteness(this.modelSettings[id]).complete;
        });

    const catalog = await loadMultiOpenCatalogs({
      fetchFn: options.fetchFn,
      forceRefresh: Boolean(options.forceRefresh),
    });

    const updated: Array<{ id: string; fields: string[]; source: string; sourceUrl?: string }> = [];
    let changed = false;

    for (const id of targetIds) {
      const existing = this.modelSettings[id];
      if (!existing) continue;
      const modelName = String(existing.modelName || id);
      const ep = String(existing.endpoint || '').toLowerCase();
      const cleanName = modelName.toLowerCase().replace(/^models\//i, '').replace(/:latest$/i, '');
      const bare = cleanName.includes('/') ? cleanName.slice(cleanName.indexOf('/') + 1) : cleanName;

      let patch: any =
        catalog.get(`${ep}/${cleanName}`) ||
        catalog.get(`${ep}/${bare}`) ||
        catalog.get(cleanName) ||
        catalog.get(bare) ||
        null;
      let source = 'multi-catalog';
      let sourceUrl: string | undefined;

      if (!patch && /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(modelName)) {
        patch = await fetchHuggingFaceModelMetadata(modelName, { fetchFn: options.fetchFn });
        if (patch) {
          source = 'huggingface';
          sourceUrl = `https://huggingface.co/${modelName}`;
        }
      }

      if (options.useWeb) {
        const afterCatalog = patch ? applyEnrichmentPatch(existing, { ...patch, source, sourceUrl }).next : existing;
        const comp = assessModelMetadataCompleteness(afterCatalog);
        if (!comp.complete) {
          const webPatch = await enrichModelMetadataFromWeb(modelName, ep);
          if (webPatch) {
            patch = { ...(patch || {}), ...webPatch };
            source = webPatch.source;
            sourceUrl = webPatch.sourceUrl;
          }
        }
      }

      if (!patch) continue;
      const applied = applyEnrichmentPatch(existing, { ...patch, source, sourceUrl });
      if (applied.updatedFields.length > 0) {
        updated.push({ id, fields: applied.updatedFields, source, ...(sourceUrl ? { sourceUrl } : {}) });
        if (!options.dryRun) {
          this.modelSettings[id] = applied.next;
          changed = true;
        }
      }
    }

    if (changed && !options.dryRun) {
      this.saveRegistry();
    }
    return { checked: targetIds.length, updated, dryRun: Boolean(options.dryRun) };
  }

  recordTpmUsage(modelId: string, tokens: number) {
    this.tpmPacer.recordUsage(modelId, tokens);
  }

  private _isModelEndpointConfigured(id: string, includeLocal: boolean = true): boolean {
    return isEndpointConfiguredForModel(this.modelSettings[id], this.endpoints, includeLocal);
  }

  private _refreshLocalOllamaCache(): void {
    const ollamaEp = this.endpoints?.ollama;
    const baseUrl = String(ollamaEp?.baseURL || DEFAULT_OLLAMA_BASE_URL);
    this.discoverLocalOllamaModels(baseUrl)
      .then((names) => {
        this._verifiedLocalModels = normalizeLocalOllamaNames(names);
      })
      .catch(() => {});
  }

  public setVerifiedLocalModels(names: string[] | null): void {
    this._verifiedLocalModels = names === null ? null : normalizeLocalOllamaNames(names);
  }

  private _isLocalModelInstalled(modelName?: string): boolean {
    return isLocalOllamaModelInstalled(this._verifiedLocalModels, modelName);
  }

  isModelVendorAvailable(id: string): boolean {
    const settings = this.modelSettings[id];
    if (!settings) return true;
    if (settings.vendorStatus === 'deprecated' || settings.vendorStatus === 'removed') return false;
    const rt = modelHealthStore.getRuntimeStatus(id, settings.origin);
    if (rt === 'account_unavailable' || rt === 'non_chat') return false;
    return true;
  }

  isModelAutoRoutingEligible(id: string): boolean {
    const settings = this.modelSettings[id];
    if (!settings) return false;
    return modelHealthStore.isAutoRoutingEligible(id, settings);
  }

  getModelTrustTier(id: string): number {
    return modelHealthStore.getTrustTier(id, this.modelSettings[id]);
  }

  getModelRuntimeStatus(id: string): RuntimeModelStatus {
    return modelHealthStore.getRuntimeStatus(id, this.modelSettings[id]?.origin);
  }

  recordModelSchemaBreach(id: string, reason: string): { streak: number; becameIncompatible: boolean } {
    return modelHealthStore.recordSchemaBreach(this.normalizeModelId(id), reason);
  }

  recordModelToolSuccess(id: string): void {
    modelHealthStore.recordToolComplianceSuccess(this.normalizeModelId(id));
  }

  getHealthSummary(): Array<{
    id: string;
    origin: string;
    vendorStatus: string;
    runtimeStatus: RuntimeModelStatus;
    circuitState: string;
    penalty: number;
    schemaBreachStreak: number;
    lastErrorSummary?: string;
  }> {
    return buildHealthSummaries({
      modelSettings: this.modelSettings,
      getHealthRecord: (id) => modelHealthStore.getRecord(id),
      getRuntimeStatus: (id, origin) => modelHealthStore.getRuntimeStatus(id, origin),
      getCircuitState: (id) => this.circuitBreaker.getState(id),
      getHealthPenalty: (id) => this.circuitBreaker.getHealthPenalty(id),
    });
  }

  resetModelHealth(modelId?: string): number {
    if (modelId) {
      const norm = this.normalizeModelId(modelId);
      this.circuitBreaker.reset(norm);
      return modelHealthStore.resetModel(norm);
    }
    this.circuitBreaker.reset();
    return modelHealthStore.resetModel();
  }

  /**
   * Lightweight capability probe: verifies chat completion works before promoting a vendor-sync model to 'verified'.
   */
  async probeModel(
    modelId: string,
    opts: { timeoutMs?: number } = {}
  ): Promise<VendorProbeResult> {
    const id = this.normalizeModelId(modelId);
    const settings = this.modelSettings[id];
    const endpoint = String(settings?.endpoint || 'unknown');
    const provider = this.models.get(id);
    if (!provider) {
      modelHealthStore.markStatus(id, 'non_chat', 'Provider not instantiated', true);
      return { id, endpoint, status: 'non_chat', durationMs: 0, reason: 'Provider not instantiated' };
    }

    const timeoutMs = opts.timeoutMs ?? 8000;
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await provider.generate('Reply with OK only.', {
        system: '',
        config: { maxOutputTokens: 16, maxTokens: 16, temperature: 0 },
        signal: controller.signal,
        timeoutMs,
      });
      const text = typeof res === 'string' ? res : String(res?.text || '');
      const durationMs = Date.now() - start;
      if (!text.trim()) {
        modelHealthStore.markStatus(id, 'non_chat', 'Empty probe response', true);
        return { id, endpoint, status: 'non_chat', durationMs, reason: 'Empty probe response' };
      }
      this._recordSuccess(id, durationMs);
      modelHealthStore.markStatus(id, 'verified', undefined, true);
      return { id, endpoint, status: 'verified', durationMs };
    } catch (err: any) {
      const durationMs = Date.now() - start;
      const msg = String(err?.message || err || 'probe error').slice(0, 140);
      const status = extractHttpStatusCode(err);
      if (isAccountUnavailableError(err) || status === 404 || status === 410) {
        modelHealthStore.markStatus(id, 'account_unavailable', msg, true);
        this.circuitBreaker.recordPermanentFailure(id, msg, undefined, status);
        return { id, endpoint, status: 'account_unavailable', durationMs, reason: msg };
      }
      if (isNonChatModelError(err) || status === 400) {
        modelHealthStore.markStatus(id, 'non_chat', msg, true);
        this.circuitBreaker.recordPermanentFailure(id, msg, undefined, status);
        return { id, endpoint, status: 'non_chat', durationMs, reason: msg };
      }
      modelHealthStore.markStatus(id, 'unverified', msg, false);
      return { id, endpoint, status: 'unverified', durationMs, reason: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Self-heals a session's pinned active_model if it became deprecated, account_unavailable, or non_chat.
   */
  resolveActiveSessionModel(session: any): { modelId: string; healedFrom?: string } {
    const pinned = session?.context?.activeModel || session?.context?.model;
    if (!pinned || typeof pinned !== 'string') {
      return { modelId: this.defaultModelId };
    }
    const norm = this.normalizeModelId(pinned);
    if (this.models.has(norm) && this.isModelVendorAvailable(norm)) {
      return { modelId: norm };
    }
    // A session pin is a provider choice, even when the model was removed.
    // Do not rewrite it to a different endpoint unless the user enabled cross-provider fallback.
    const replacement = this.resolveHealthyModelId(norm);
    const eligible = replacement !== norm && this.models.has(replacement) &&
      this.isModelVendorAvailable(replacement) && this.isFallbackProviderAllowed(norm, replacement);
    if (!eligible) {
      const fallback = this.resolveHealthyModelId(this.defaultModelId);
      if (fallback === norm || !this.models.has(fallback) || !this.isModelVendorAvailable(fallback) ||
          !this.isFallbackProviderAllowed(norm, fallback)) return { modelId: norm };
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

  /** Cross-endpoint automatic fallback is a separate, explicit data-transfer policy. */
  public isFallbackProviderAllowed(requestedId: string, candidateId: string): boolean {
    if (requestedId === candidateId) return true;
    const allow = process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK;
    if (allow === 'true' || (allow === undefined && config.get('models.allowCrossProviderFallback') === true)) return true;
    const requested = this.modelSettings[requestedId]?.endpoint;
    const candidate = this.modelSettings[candidateId]?.endpoint;
    return Boolean(requested && candidate && requested === candidate);
  }

  private _buildDynamicFallbackHops(requestedId: string): string[] {
    return rankDynamicFallbackHops({
      requestedId,
      modelSettings: this.modelSettings,
      hasModel: (id) => this.models.has(id),
      isAutoRoutingEligible: (id) => this.isModelAutoRoutingEligible(id),
      isFallbackProviderAllowed: (reqId, candId) => this.isFallbackProviderAllowed(reqId, candId),
      isCircuitBlocked: (id) => this.circuitBreaker.isOpen(id) || this.circuitBreaker.isHalfOpen(id),
      isEndpointConfigured: (id, includeLocal) => this._isModelEndpointConfigured(id, includeLocal),
      isLocalModelInstalled: (modelName) => this._isLocalModelInstalled(modelName),
      getTrustTier: (id) => this.getModelTrustTier(id),
    });
  }

  getFallbackChainPreview(modelId?: string): string[] {
    const requestedId = this.normalizeModelId(modelId || this.activeModelId);
    return this.fallbackRouter.buildCandidateChain({
      requestedId,
      configuredFallback: this.modelSettings[requestedId]?.fallback,
      defaultModelId: this.defaultModelId,
      registeredModelIds: Array.from(this.models.keys()),
      estimatedTokens: 0,
      normalizeModelId: (id) => this.normalizeModelId(id),
      safetyHops: this.safetyFallbackChain,
      extraFallbackHops: this._buildDynamicFallbackHops(requestedId),
      getTpmLimit: (id) => this.getEffectiveTpmLimit(id),
      getRpmLimit: (id) => this.getEffectiveRpmLimit(id),
      getContextWindow: (id) => Number(this.modelSettings[id]?.contextWindow || 0),
      isModelAvailable: (id) => this.isModelVendorAvailable(id),
      isFallbackEligible: (id) => this.isModelAutoRoutingEligible(id) && this.isFallbackProviderAllowed(requestedId, id),
      isChatModel: (id) => this.isChatModel(id),
      getTrustTier: (id) => this.getModelTrustTier(id),
      commitProbe: false,
    });
  }

  resolveHealthyModelId(requestedId?: string | null, opts: { requiresVision?: boolean } = {}): string {
    const normId = this.normalizeModelId(requestedId || this.activeModelId);
    if (!this.modelSettings[normId]?.endpoint) {
      return normId;
    }
    const chain = this.fallbackRouter.buildCandidateChain({
      requestedId: normId,
      configuredFallback: this.modelSettings[normId]?.fallback,
      defaultModelId: this.defaultModelId,
      registeredModelIds: Array.from(this.models.keys()),
      estimatedTokens: 0,
      normalizeModelId: (id) => this.normalizeModelId(id),
      safetyHops: this.safetyFallbackChain,
      extraFallbackHops: this._buildDynamicFallbackHops(normId),
      getTpmLimit: (id) => this.getEffectiveTpmLimit(id),
      getRpmLimit: (id) => this.getEffectiveRpmLimit(id),
      requiresVision: Boolean(opts.requiresVision),
      supportsVision: (id) => this.getModelCapabilities(id).supportsVision,
      getContextWindow: (id) => Number(this.modelSettings[id]?.contextWindow || 0),
      isModelAvailable: (id) => this.isModelVendorAvailable(id),
      isFallbackEligible: (id) => this.isModelAutoRoutingEligible(id) && this.isFallbackProviderAllowed(normId, id),
      isChatModel: (id) => this.isChatModel(id),
      getTrustTier: (id) => this.getModelTrustTier(id),
      commitProbe: false,
    });
    if (chain[0]) {
      return chain[0];
    }
    if (!this.isModelVendorAvailable(normId)) {
      const sameEndpointHealthy = Array.from(this.models.keys()).find(
        (id) =>
          id !== normId &&
          this.isChatModel(id) &&
          this.isModelVendorAvailable(id) &&
          this.isFallbackProviderAllowed(normId, id)
      );
      if (sameEndpointHealthy) {
        return sameEndpointHealthy;
      }
    }
    return normId;
  }

  private _prepareExecutionWithMeta(prompt: string, options: any): { requestedId: string; candidateChain: string[] } {
    let requestedId = this.normalizeModelId(options?.modelOverride || options?.model || this.activeModelId);
    const excludedIds = Array.isArray(options?.excludeModelIds) ? new Set<string>(options.excludeModelIds.map(String)) : null;
    const configuredAvailable = Array.from(this.models.keys()).filter((id) =>
      this.isChatModel(id) &&
      this._isModelEndpointConfigured(id, false) &&
      this.isModelAutoRoutingEligible(id) && this.isFallbackProviderAllowed(requestedId, id) &&
      (!excludedIds || !excludedIds.has(id))
    );
    const guardCandidates = configuredAvailable.length > 0
      ? configuredAvailable
      : Array.from(this.models.keys()).filter((id) => this.isChatModel(id) && this.isFallbackProviderAllowed(requestedId, id));
    const costHooks = getModelCostHooks();
    if (costHooks) {
      const guard = costHooks.checkBudgetGuard(requestedId, guardCandidates);
      if (!guard.allowed) {
        throw new Error(`Budget Guardrail Blocked: ${guard.reason}`);
      }
      if (guard.downgradeModelId) {
        if (!this.isFallbackProviderAllowed(requestedId, guard.downgradeModelId)) throw new Error('Budget guard cannot switch providers without explicit permission.');
        requestedId = guard.downgradeModelId;
      }
    }
    const estimatedTokens = Math.ceil((prompt.length + (options?.system || '').length) / 3.5);
    const candidateChain = this.fallbackRouter.buildCandidateChain({
      requestedId,
      configuredFallback: this.modelSettings[requestedId]?.fallback,
      defaultModelId: this.defaultModelId,
      registeredModelIds: Array.from(this.models.keys()),
      estimatedTokens,
      normalizeModelId: (id) => this.normalizeModelId(id),
      safetyHops: this.safetyFallbackChain,
      extraFallbackHops: this._buildDynamicFallbackHops(requestedId),
      getTpmLimit: (id) => this.getEffectiveTpmLimit(id),
      getRpmLimit: (id) => this.getEffectiveRpmLimit(id),
      requiresVision: Array.isArray(options?.images) && options.images.length > 0,
      supportsVision: (id) => this.getModelCapabilities(id).supportsVision,
      getContextWindow: (id) => Number(this.modelSettings[id]?.contextWindow || 0),
      isModelAvailable: (id) => this.isModelVendorAvailable(id) && (!excludedIds || !excludedIds.has(id)),
      isFallbackEligible: (id) => this.isModelAutoRoutingEligible(id) && this.isFallbackProviderAllowed(requestedId, id) && (!excludedIds || !excludedIds.has(id)),
      isChatModel: (id) => this.isChatModel(id),
      getTrustTier: (id) => this.getModelTrustTier(id),
    });
    if (candidateChain.length === 0) throw new Error(`No eligible model for '${requestedId}'. Check provider, capability, quota and fallback settings.`);
    return { requestedId, candidateChain };
  }

  private _prepareExecution(prompt: string, options: any): string[] {
    return this._prepareExecutionWithMeta(prompt, options).candidateChain;
  }

  private async _finalizeUsage(modelId: string, prompt: string, options: any, res: any): Promise<string> {
    let text = '';
    let tokens = null;

    if (typeof res === 'string') {
      text = res;
    } else if (res && typeof res === 'object') {
      text = typeof res.text === 'string' ? res.text : JSON.stringify(res);
      tokens = res.metrics?.tokens || res.tokens || null;
    }

    // Normalize token metrics (use model-provided counts or injected/heuristic estimates)
    const promptTokens = (tokens && tokens.prompt) ? tokens.prompt : estimateModelTokens(prompt + (options?.system || ''));
    const completionTokens = (tokens && tokens.completion) ? tokens.completion : estimateModelTokens(text);
    const totalTokens = (tokens && tokens.total) ? tokens.total : (promptTokens + completionTokens);

    const normalizedUsage = {
      prompt: promptTokens,
      completion: completionTokens,
      total: totalTokens,
    };
    this.lastUsage = normalizedUsage;
    if (options?._callMeta && typeof options._callMeta === 'object') {
      options._callMeta.modelId = modelId;
      options._callMeta.usage = normalizedUsage;
    }

    // Record actual consumed tokens (prompt + completion) in TPM tracker, observed provider rate limits, and CostLedger
    this.recordTpmUsage(modelId, totalTokens);
    if (res && typeof res === 'object' && (res as any).rateLimits) {
      modelHealthStore.recordObservedRateLimits(modelId, (res as any).rateLimits);
    } else {
      modelHealthStore.recordAimdSuccess(modelId);
    }
    getModelCostHooks()?.recordUsage({
      modelId,
      sessionId: options?.sessionId || '',
      promptTokens,
      completionTokens,
      cachedTokens: tokens?.cached || 0,
    });

    return text;
  }

  getEffectiveTimeoutMs(modelId: string, isFallbackHop: boolean, remainingBudgetMs: number): number {
    const baseCap = this.getModelCapabilities(modelId).timeoutMs || 45000;
    return computeEffectiveTimeoutMs(baseCap, isFallbackHop, remainingBudgetMs);
  }

  /**
   * Execute model with Multi-Hop Fallback Mesh resilience & shared turn timeout budget
   */
  async generate(prompt: string, options: any = { system: '', config: {}, modelOverride: null }) {
    const prepared = this._prepareExecutionWithMeta(prompt, options);
    const requestedId = prepared.requestedId;
    const boundedDoll = Number.isFinite(options?.dollOutputCap);
    const candidateChain = boundedDoll ? prepared.candidateChain.slice(0, 1) : prepared.candidateChain;
    if (candidateChain[0] && candidateChain[0] !== requestedId) {
      logger.info(`[ModelManager] Rerouted primary [${requestedId}] -> [${candidateChain[0]}] before dispatch.`);
    }

    const turnBudgetMs =
      typeof options?.turnTimeoutMs === 'number' && Number.isFinite(options.turnTimeoutMs) && options.turnTimeoutMs > 0
        ? options.turnTimeoutMs
        : Number(config.get('harness.turnTimeoutMs', 90000) || 90000);
    const turnDeadline = Date.now() + turnBudgetMs;

    let lastError: any = null;
    let firstTransientError: any = null;
    const transientCandidates: string[] = [];

    for (let i = 0; i < candidateChain.length; i++) {
      if (options?.signal?.aborted) {
        throw firstTransientError || lastError || new Error('Inference aborted by caller signal');
      }
      const remainingMs = turnDeadline - Date.now();
      if (i > 0 && remainingMs < 5000) {
        logger.warn(`[ModelManager] Turn timeout budget exhausted (${turnBudgetMs}ms). Stopping fallback chain at hop ${i}/${candidateChain.length - 1}.`);
        break;
      }
      const currentModelId = candidateChain[i];
      const hopTimeoutMs = this.getEffectiveTimeoutMs(currentModelId, i > 0, remainingMs);
      const hopOptions = {
        ...options,
        timeoutMs: Math.min(options?.timeoutMs || hopTimeoutMs, hopTimeoutMs),
      };
      const startTime = Date.now();
      try {
        if (i > 0) {
          logger.info(`[ModelManager] Fallback hop ${i}/${candidateChain.length - 1} calling model: [${currentModelId}] (budget=${hopOptions.timeoutMs}ms)`);
          logger.recordMetrics('model_fallback');
        }
        const result = await this._invokeModel(currentModelId, prompt, hopOptions);
        this._recordSuccess(currentModelId, Date.now() - startTime);
        if (i > 0) {
          logger.info(`[ModelManager] Fallback hop ${i} succeeded using model: [${currentModelId}]`);
        }
        return result;
      } catch (err: any) {
        lastError = err;
        if (options?.signal?.aborted) {
          throw err;
        }
        this._recordFailure(currentModelId, err);
        if (!isPermanentModelError(err) && (isTemporaryProviderError(err) || isTimeoutOrAbortError(err))) {
          if (!firstTransientError) firstTransientError = err;
          transientCandidates.push(currentModelId);
        }
        logger.warn(`[ModelManager] Model [${currentModelId}] failed (hop ${i + 1}/${candidateChain.length}): ${err.message}`);
      }
    }

    if (!boundedDoll && !isTestEnvironment() && !options?.signal?.aborted && transientCandidates.length > 0 && turnDeadline - Date.now() >= 8000) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      if (!options?.signal?.aborted) {
        const retryModelId = transientCandidates[0];
        const retryStart = Date.now();
        try {
          logger.info(`[ModelManager] Transient recovery retry calling [${retryModelId}] after 2500ms backoff...`);
          const recoveryResult = await this._invokeModel(retryModelId, prompt, {
            ...options,
            timeoutMs: this.getEffectiveTimeoutMs(retryModelId, true, Math.max(5000, turnDeadline - Date.now())),
          });
          this._recordSuccess(retryModelId, Date.now() - retryStart);
          return recoveryResult;
        } catch (retryErr: any) {
          this._recordFailure(retryModelId, retryErr);
          if (!firstTransientError && !isPermanentModelError(retryErr)) {
            firstTransientError = retryErr;
          }
          logger.warn(`[ModelManager] Recovery retry failed on [${retryModelId}]: ${retryErr?.message || retryErr}`);
        }
      }
    }

    throw firstTransientError || lastError;
  }

  /**
   * Real-time streaming generation (with Multi-Hop Fallback support)
   */
  async generateStream(prompt: string, options: any = { system: '', config: {}, modelOverride: null, signal: null }, onChunk: any = null) {
    const { requestedId, candidateChain } = this._prepareExecutionWithMeta(prompt, options);
    if (candidateChain[0] && candidateChain[0] !== requestedId) {
      logger.info(`[ModelManager] Rerouted stream primary [${requestedId}] -> [${candidateChain[0]}] before dispatch.`);
    }

    const turnBudgetMs =
      typeof options?.turnTimeoutMs === 'number' && Number.isFinite(options.turnTimeoutMs) && options.turnTimeoutMs > 0
        ? options.turnTimeoutMs
        : Number(config.get('harness.turnTimeoutMs', 90000) || 90000);
    const turnDeadline = Date.now() + turnBudgetMs;

    let lastError: any = null;
    let emittedAnyChunk = false;
    const trackedChunkCb = typeof onChunk === 'function'
      ? (chunk: any) => {
          emittedAnyChunk = true;
          onChunk(chunk);
        }
      : null;

    for (let i = 0; i < candidateChain.length; i++) {
      if (options?.signal?.aborted) {
        throw lastError || new Error('Stream aborted by caller signal');
      }
      const remainingMs = turnDeadline - Date.now();
      if (i > 0 && remainingMs < 5000) {
        logger.warn(`[ModelManager] Stream turn timeout budget exhausted (${turnBudgetMs}ms). Stopping fallback chain at hop ${i}/${candidateChain.length - 1}.`);
        break;
      }
      const currentModelId = candidateChain[i];
      const hopTimeoutMs = this.getEffectiveTimeoutMs(currentModelId, i > 0, remainingMs);
      const hopOptions = {
        ...options,
        timeoutMs: Math.min(options?.timeoutMs || hopTimeoutMs, hopTimeoutMs),
      };
      const startTime = Date.now();
      try {
        const provider = this.models.get(currentModelId);
        if (!provider) throw new Error(`Model [${currentModelId}] missing.`);
        if (i > 0) {
          logger.info(`[ModelManager] Fallback stream hop ${i}/${candidateChain.length - 1}: [${currentModelId}] (budget=${hopOptions.timeoutMs}ms)`);
          logger.recordMetrics('model_fallback');
        }
        if (typeof provider.generateStream === 'function') {
          const result = await provider.generateStream(prompt, hopOptions, trackedChunkCb);
          await this._finalizeUsage(currentModelId, prompt, hopOptions, result);
          this._recordSuccess(currentModelId, Date.now() - startTime);
          return result;
        }
        const text = await this._invokeModel(currentModelId, prompt, hopOptions);
        if (trackedChunkCb) trackedChunkCb(text);
        this._recordSuccess(currentModelId, Date.now() - startTime);
        return { text, modelId: currentModelId, metrics: { durationMs: Date.now() - startTime } };
      } catch (err: any) {
        lastError = err;
        if (options?.signal?.aborted || emittedAnyChunk) {
          throw err;
        }
        this._recordFailure(currentModelId, err);
        logger.warn(`[ModelManager] Stream failed on [${currentModelId}]: ${err.message}`);
      }
    }

    throw lastError;
  }

  listModels() {
    return Array.from(this.models.keys()).map((id) => ({
      id,
      ...this.modelSettings[id],
    }));
  }

  getModelInfo(id: string) {
    return this.modelSettings[id] || null;
  }

  getModelCapabilities(id?: string): ModelCapabilities {
    const targetId = this.normalizeModelId(id || this.activeModelId);
    const observed = modelHealthStore.getObservedRateLimits(targetId);
    return resolveModelCapabilities(this.modelSettings[targetId], this.modelDefaults, observed);
  }

  async _invokeModel(modelId: string, prompt: string, options: any) {
    const provider = this.models.get(modelId);
    if (!provider) {
      throw new Error(`Model [${modelId}] not registered or provider missing.`);
    }

    options = applyDollOutputCapOptions(modelId, this.modelSettings[modelId], this.endpoints, options);
    const res = await provider.generate(prompt, options);
    return this._finalizeUsage(modelId, prompt, options, res);
  }

  /**
   * Auto-discover local Ollama endpoint models (http://127.0.0.1:11434/api/tags)
   */
  async discoverLocalOllamaModels(baseUrl: string = DEFAULT_OLLAMA_BASE_URL): Promise<string[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      const res = await fetch(`${cleanUrl}/api/tags`, { signal: controller.signal });
      if (!res.ok) return [];
      const data: any = await res.json();
      const models = Array.isArray(data?.models) ? data.models : [];
      return models.map((m: any) => String(m?.name || m?.model || '')).filter(Boolean);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  getLastUsage() {
    return this.lastUsage || { prompt: 0, completion: 0, total: 0 };
  }

  _recordSuccess(modelId: string, durationMs: number) {
    this.lastSucceededModelId = modelId;
    this.circuitBreaker.recordSuccess(modelId, durationMs);
    if (modelHealthStore.getRuntimeStatus(modelId, this.modelSettings[modelId]?.origin) === 'unverified') {
      modelHealthStore.markStatus(modelId, 'verified', undefined, false);
    }
  }

  _recordFailure(modelId: string, err?: any) {
    const msg = String(err?.message || err || '');
    const status = extractHttpStatusCode(err);
    if (isAccountUnavailableError(err)) {
      modelHealthStore.markStatus(modelId, 'account_unavailable', msg.slice(0, 160), true);
      this.circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), 24 * 60 * 60 * 1000, status);
      return;
    }
    if (isNonChatModelError(err)) {
      modelHealthStore.markStatus(modelId, 'non_chat', msg.slice(0, 160), true);
      this.circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), 24 * 60 * 60 * 1000, status);
      return;
    }
    if (isPermanentModelError(err)) {
      this.circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), undefined, status);
      return;
    }
    const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('ResourceExhausted');
    if (isRateLimit) {
      const headerLimits = parseRateLimitHeaders(err?.headers || err?.response?.headers);
      if (headerLimits) {
        modelHealthStore.recordObservedRateLimits(modelId, headerLimits);
      } else {
        modelHealthStore.recordAimdRateLimit(modelId, this.tpmPacer.getConsumedTpm(modelId));
      }
      const retryMs = parseRateLimitRetryMs(err) ?? headerLimits?.retryAfterMs ?? null;
      this.circuitBreaker.recordRateLimit(modelId, retryMs);
      return;
    }
    if (isOverloadedProviderError(err)) {
      this.circuitBreaker.recordOverload(modelId, 30000);
      return;
    }
    if (isTimeoutOrAbortError(err)) {
      this.circuitBreaker.recordFailure(modelId, status);
      this.circuitBreaker.recordOverload(modelId, 20000);
      return;
    }
    this.circuitBreaker.recordFailure(modelId, status);
  }
}

const defaultModelManager = ModelManager.getInstance();
export default defaultModelManager;