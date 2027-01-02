import config from '../infra/config/index.js';
import PATHS from '../infra/paths.js';
import { getScopedModelOverride } from '../infra/model-context.js';
import { DEFAULT_MODEL_PRESETS, MODEL_ID_ALIAS_MAP } from './presets.js';
import {
  detectSpecializedTask as classifySpecializedTask,
  detectSpecializedTaskAsync as classifySpecializedTaskAsync,
  SPECIALIZED_TASK_CRITERIA,
  type DetectSpecializedTaskOptions,
} from './task-classifier.js';
import {
  buildDynamicModelPresets,
  buildDynamicRoutingProfiles,
  resolveMergedProviderDefaults,
  type DynamicRoutingProfile,
  type RoutingConfig,
  type RoutingResolverInput,
} from './routing-profiles.js';
import {
  runRoutingAdvisor,
  type RoutingAdvisorOptions,
  type RoutingAdvisorResult,
} from './routing-advisor.js';
import { compareCatalogModels } from './model-scoring.js';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker.js';
import tpmPacer, { TpmPacer } from './tpm-pacer.js';
import fallbackRouter, { FallbackRouter } from './fallback-router.js';
import { DEFAULT_MODEL_ID } from './defaults.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../infra/defaults.js';
import { createModelProvider } from './provider-registry.js';
import { DEFAULT_PROVIDER_DEFAULTS, MODELS_REGISTRY_SCHEMA_VERSION } from '../infra/config/migrations.js';
import { resolveModelCapabilities, type ModelCapabilities } from './capabilities.js';
import { isChatModel as isChatModelEntry, type FeatureSlot, type ModelKind } from './taxonomy.js';
import type { ModelCompletenessReport } from './metadata-enricher.js';
import { resolveModelPricingRates, setModelMetadataProvider } from './pricing.js';
import {
  isEndpointConfiguredForModel,
  isLocalOllamaModelInstalled,
  normalizeLocalOllamaNames,
  resolveEndpointApiKeyValue,
} from './endpoint-helpers.js';
import type {
  VendorEndpointConfig,
  VendorProbeResult,
  VendorSyncOptions,
  VendorSyncReport,
} from './vendor-sync.js';
import modelHealthStore, { type RuntimeModelStatus } from './model-health.js';
import {
  applyDollOutputCapOptions,
  buildEndpointSummaries,
  buildHealthSummaries,
  computeEffectiveTimeoutMs,
  pickEndpointModelId,
  rankDynamicFallbackHops,
  resolveConfiguredProviderName,
} from './model-registry-helpers.js';
import {
  addModelEntry,
  discoverLocalOllamaModelNames,
  ensureCatalogFreshIfStale,
  getIncompleteModelsList,
  loadModelRegistryIntoState,
  persistModelRegistry,
  reloadAllProviders,
  removeEndpointEntry,
  removeModelEntry,
  runModelMetadataEnrichment,
  runModelProbe,
  runVendorCatalogSync,
  updateModelEntrySettings,
  upsertEndpointEntry,
} from './catalog-sync-ops.js';
import {
  applyPipelinePresetToState,
  applyPresetToState,
  applyProviderDefaultsToState,
  applyRoutingStrategyToState,
  computeFallbackChainPreview,
  getSpecializedModelId,
  getStageModelId,
  healUnavailableRoutingSlots,
  resolveFeatureModelId,
  resolveHealthyModelChoice,
  resolveSessionActiveModel,
  setFeatureModelId,
  setModelKindEntry,
  setSpecializedModelId,
  setStageModelId,
} from './routing-controls.js';
import {
  executeGenerateWithFallback,
  executeStreamWithFallback,
  finalizeModelUsage,
  prepareModelExecution,
  recordModelFailure,
} from './execution-engine.js';

export * from './defaults.js';
export * from './provider-registry.js';
export * from './capabilities.js';
export * from './taxonomy.js';
export * from './metadata-enricher.js';
export * from './rate-limit-observer.js';
export * from './vendor-sync.js';
export * from './routing-profiles.js';
export * from './routing-advisor.js';
export * from './model-scoring.js';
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
    loadModelRegistryIntoState({
      registryPath: this.registryPath,
      models: this.models,
      modelSettings: this.modelSettings,
      circuitBreaker: this.circuitBreaker,
      setState: (patch) => {
        this.schemaVersion = patch.schemaVersion;
        this.endpoints = patch.endpoints;
        this.providerDefaults = patch.providerDefaults;
        this.presets = patch.presets;
        this.pipelinePresets = patch.pipelinePresets;
        this.safetyFallbackChain = patch.safetyFallbackChain;
        this.routing = patch.routing;
        this.modelDefaults = patch.modelDefaults;
        this.defaultModelId = patch.defaultModelId;
        this.activeModelId = patch.activeModelId;
        this.stages = patch.stages;
        this.specialized = patch.specialized;
        this.features = patch.features;
      },
      instantiateProvider: (settings) => this._instantiateProvider(settings),
      resolveConfiguredProvider: () => this.resolveConfiguredProvider(),
      getProviderDefaults: (endpoint) => this.getProviderDefaults(endpoint),
      pickEndpointModel: (endpoint, candidate, fallback) => this._pickEndpointModel(endpoint, candidate, fallback),
      refreshLocalOllamaCache: () => this._refreshLocalOllamaCache(),
    });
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
    const fallback = this.providerDefaults[target] || DEFAULT_PROVIDER_DEFAULTS[target] || DEFAULT_PROVIDER_DEFAULTS.ollama;
    if (Object.keys(this.modelSettings).length === 0) return fallback;
    return resolveMergedProviderDefaults(target, fallback, this._buildRoutingResolverInput(), (id) => this.isModelVendorAvailable(id));
  }

  applyProviderDefaults(endpoint: string): {
    endpoint: string;
    defaultModel: string;
    stages: Record<string, string>;
    specialized: Record<string, string>;
  } {
    return applyProviderDefaultsToState(
      {
        models: this.models,
        modelSettings: this.modelSettings,
        getDefaultModelId: () => this.defaultModelId,
        getProviderDefaults: (ep) => this.getProviderDefaults(ep),
        pickEndpointModel: (ep, cand, fb) => this._pickEndpointModel(ep, cand, fb),
        applySelection: (defaultModel, stages, specialized) => {
          this.defaultModelId = defaultModel;
          this.activeModelId = defaultModel;
          this.stages = stages;
          this.specialized = specialized;
        },
        saveRegistry: () => this.saveRegistry(),
      },
      endpoint
    );
  }

  private _crudCtx() {
    return {
      models: this.models,
      modelSettings: this.modelSettings,
      endpoints: this.endpoints,
      getRegistryPath: () => this.registryPath,
      setRegistryPath: (p: string) => { this.registryPath = p; },
      getDefaultModelId: () => this.defaultModelId,
      getActiveModelId: () => this.activeModelId,
      setActiveModelId: (id: string) => { this.activeModelId = id; },
      modelDefaults: this.modelDefaults,
      providerDefaults: this.providerDefaults,
      stages: this.stages,
      specialized: this.specialized,
      features: this.features,
      safetyFallbackChain: this.safetyFallbackChain,
      routing: this.routing,
      presets: this.presets,
      pipelinePresets: this.pipelinePresets,
      instantiateProvider: (s: Record<string, any>) => this._instantiateProvider(s),
      normalizeModelId: (id: string) => this.normalizeModelId(id),
      getModelCapabilities: (id: string) => this.getModelCapabilities(id),
      saveRegistry: () => this.saveRegistry(),
    };
  }

  private _slotCtx() {
    return {
      models: this.models,
      modelSettings: this.modelSettings,
      getStages: () => this.stages,
      setStages: (s: Record<string, string>) => { this.stages = s; },
      getSpecialized: () => this.specialized,
      setSpecialized: (s: Record<string, string>) => { this.specialized = s; },
      features: this.features,
      getRouting: () => this.routing,
      setRouting: (r: RoutingConfig) => { this.routing = r; },
      getActiveModelId: () => this.activeModelId,
      getDefaultModelId: () => this.defaultModelId,
      normalizeModelId: (id: string) => this.normalizeModelId(id),
      isModelVendorAvailable: (id: string) => this.isModelVendorAvailable(id),
      isAutoSpecializedEnabled: () => this.isAutoSpecializedEnabled(),
      resolveHealthyModelId: (id: string, opts?: { requiresVision?: boolean }) => this.resolveHealthyModelId(id, opts),
      saveRegistry: () => this.saveRegistry(),
    };
  }

  reloadProviders(): number {
    return reloadAllProviders(this._crudCtx());
  }

  saveRegistry() {
    return persistModelRegistry(this._crudCtx());
  }

  addModel(id: string, spec: any = {}) {
    return addModelEntry(this._crudCtx(), id, spec);
  }

  updateModelSettings(id: string, patchOrKey: Record<string, any> | string, value?: any) {
    return updateModelEntrySettings(this._crudCtx(), id, patchOrKey, value);
  }

  removeModel(id: string) {
    return removeModelEntry(this._crudCtx(), id);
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
      allowPreview: this.routing?.allowPreview,
    };
  }

  getDynamicRoutingProfiles(): DynamicRoutingProfile[] {
    return buildDynamicRoutingProfiles(this._buildRoutingResolverInput());
  }

  isAutoSpecializedEnabled(): boolean {
    return this.routing?.autoSpecialized !== false;
  }

  setAutoSpecialized(enabled: boolean): RoutingConfig {
    this.routing = { ...(this.routing || { strategy: 'balanced' }), autoSpecialized: Boolean(enabled) };
    this.saveRegistry();
    return this.routing;
  }

  setAllowPreview(allowPreview: boolean | undefined): RoutingConfig {
    const next: RoutingConfig = { ...(this.routing || { strategy: 'balanced' }) };
    if (typeof allowPreview === 'boolean') next.allowPreview = allowPreview; else delete next.allowPreview;
    this.routing = next; this.saveRegistry(); return this.routing;
  }

  async adviseRoutingAsync(options: RoutingAdvisorOptions = {}): Promise<RoutingAdvisorResult> {
    return runRoutingAdvisor(
      {
        modelSettings: this.modelSettings,
        endpoints: this.endpoints || {},
        defaultModelId: this.defaultModelId,
        stages: this.stages,
        specialized: this.specialized,
        routing: this.routing,
        isEndpointConfigured: (id, includeLocal) => this._isModelEndpointConfigured(id, includeLocal),
        isLocalInstalled: (modelName) => this._isLocalModelInstalled(modelName),
        isModelEligible: (id) => this.isModelAutoRoutingEligible(id),
        isCrossProviderFallbackAllowed: () =>
          process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK === 'true' ||
          (process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK === undefined &&
            config.get('models.allowCrossProviderFallback') === true),
        getCapabilities: (id) => this.getModelCapabilities(id),
        getCombinedCost: (id) => {
          const s = this.modelSettings[id];
          const has = Boolean(s?.pricing && (Number.isFinite(Number(s.pricing.inputPer1M)) || Number.isFinite(Number(s.pricing.outputPer1M))));
          if (!has) return Number.POSITIVE_INFINITY;
          const r = resolveModelPricingRates(id, s.pricing);
          return r.input + r.output;
        },
        getHealthRecord: (id) => modelHealthStore.getRecord(id),
        getRuntimeStatus: (id) => this.getModelRuntimeStatus(id),
        getCircuitState: (id) => this.circuitBreaker.getState(id),
        getDynamicRoutingProfiles: () => this.getDynamicRoutingProfiles(),
        invokeModelForJudge: async (judgeId, prompt, opts) => {
          const provider = this.models.get(judgeId);
          if (!provider) throw new Error(`Judge model '${judgeId}' is not registered.`);
          const res = await provider.generate(prompt, {
            system: opts.system,
            config: { temperature: 0.1, maxOutputTokens: 1200, maxTokens: 1200 },
            timeoutMs: opts.timeoutMs,
          });
          return typeof res === 'string' ? res : String(res?.text || '');
        },
        applyAdvisorSelection: (rec, meta) => {
          this.defaultModelId = rec.defaultModel;
          this.activeModelId = rec.defaultModel;
          this.stages = { ...rec.stages };
          this.specialized = { ...rec.specialized };
          this.routing = { ...(this.routing || {}), strategy: 'advisor', advisorMeta: meta };
          this.saveRegistry();
        },
      },
      options
    );
  }

  applyRoutingStrategy(
    strategyOrIndex: string | number = 'balanced',
    opts: { dryRun?: boolean; updateDefault?: boolean; updateSpecialized?: boolean } = {}
  ) {
    return applyRoutingStrategyToState(
      {
        models: this.models,
        getRouting: () => this.routing,
        setRouting: (r) => { this.routing = r; },
        getDefaultModelId: () => this.defaultModelId,
        setDefaultModelId: (id) => { this.defaultModelId = id; },
        setActiveModelId: (id) => { this.activeModelId = id; },
        getStages: () => this.stages,
        setStages: (s) => { this.stages = s; },
        getSpecialized: () => this.specialized,
        setSpecialized: (s) => { this.specialized = s; },
        getDynamicRoutingProfiles: () => this.getDynamicRoutingProfiles(),
        isAutoSpecializedEnabled: () => this.isAutoSpecializedEnabled(),
        saveRegistry: () => this.saveRegistry(),
      },
      strategyOrIndex,
      opts
    );
  }

  getRoutingSummary() {
    return {
      strategy: this.routing?.strategy || 'balanced',
      autoSpecialized: this.isAutoSpecializedEnabled(),
      allowPreview: this.routing?.allowPreview,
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
    return applyPresetToState(
      {
        models: this.models,
        getPresets: () => this.getPresets(),
        addModel: (id, spec) => this.addModel(id, spec),
        setActiveModel: (id) => this.setActiveModel(id),
        setDefaultModel: (id) => this.setDefaultModel(id),
      },
      presetIndexOrId
    );
  }

  getStageModel(stage?: string) {
    return getStageModelId(this._slotCtx(), stage);
  }

  getStageModels() {
    return { planner: this.getStageModel('planner'), worker: this.getStageModel('worker'), verifier: this.getStageModel('verifier') };
  }

  setStageModel(stage: string, modelId: string) {
    return setStageModelId(this._slotCtx(), stage, modelId);
  }

  getPipelinePresets() {
    if (Array.isArray(this.pipelinePresets) && this.pipelinePresets.length > 0) return this.pipelinePresets;
    return this.getDynamicRoutingProfiles();
  }

  applyPipelinePreset(presetNoOrId: string | number) {
    return applyPipelinePresetToState(
      {
        models: this.models,
        getPipelinePresets: () => this.getPipelinePresets(),
        getStages: () => this.stages,
        setStages: (s) => { this.stages = s; },
        setActiveModel: (id) => this.setActiveModel(id),
        getRouting: () => this.routing,
        setRouting: (r) => { this.routing = r; },
        isAutoSpecializedEnabled: () => this.isAutoSpecializedEnabled(),
        saveRegistry: () => this.saveRegistry(),
      },
      presetNoOrId
    );
  }

  getSpecializedModel(taskCategory?: string) {
    return getSpecializedModelId(this._slotCtx(), taskCategory);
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
    return setSpecializedModelId(this._slotCtx(), taskCategory, modelId);
  }

  isChatModel(modelId: string): boolean {
    const normId = this.normalizeModelId(modelId);
    const entry = this.modelSettings[normId];
    return entry ? isChatModelEntry(entry) : true;
  }

  getFeatureModels(): Record<FeatureSlot, string> {
    return { ...this.features };
  }

  resolveFeatureModel(slot: FeatureSlot): string | null {
    return resolveFeatureModelId(this._slotCtx(), slot);
  }

  setFeatureModel(slot: FeatureSlot, modelId: string): { feature: FeatureSlot; modelId: string } {
    return setFeatureModelId(this._slotCtx(), slot, modelId);
  }

  setModelKind(modelId: string, kind: ModelKind): { id: string; kind: ModelKind } {
    return setModelKindEntry(this._slotCtx(), modelId, kind);
  }

  detectSpecializedTask(input: string, options: DetectSpecializedTaskOptions = {}) {
    return classifySpecializedTask(input, (task) => this.getSpecializedModel(task), { allowAuto: this.isAutoSpecializedEnabled(), ...options });
  }

  async detectSpecializedTaskAsync(userInput: string, options: DetectSpecializedTaskOptions = {}) {
    return classifySpecializedTaskAsync(userInput, (task) => this.getSpecializedModel(task), { allowAuto: this.isAutoSpecializedEnabled(), ...options });
  }

  upsertEndpoint(name: string, epConfig: Partial<VendorEndpointConfig> = {}) {
    return upsertEndpointEntry({ endpoints: this.endpoints, setEndpoints: (e) => { this.endpoints = e; }, saveRegistry: () => this.saveRegistry() }, name, epConfig);
  }

  private _resolveEndpointApiKey(ep?: VendorEndpointConfig): string | undefined {
    return resolveEndpointApiKeyValue(ep);
  }

  removeEndpoint(name: string, opts: { force?: boolean } = {}) {
    return removeEndpointEntry(this._crudCtx(), name, opts);
  }

  listEndpoints() {
    return buildEndpointSummaries(this.endpoints, this.modelSettings, (ep) => this._resolveEndpointApiKey(ep));
  }

  async syncVendorCatalog(options: VendorSyncOptions = {}): Promise<VendorSyncReport> {
    return runVendorCatalogSync(
      {
        defaultModelId: this.defaultModelId,
        getActiveModelId: () => this.activeModelId,
        setActiveModelId: (id) => { this.activeModelId = id; },
        stages: this.stages,
        specialized: this.specialized,
        endpoints: this.endpoints || {},
        models: this.models,
        modelSettings: this.modelSettings,
        circuitBreaker: this.circuitBreaker,
        resolveEndpointApiKey: (ep) => this._resolveEndpointApiKey(ep),
        instantiateProvider: (settings) => this._instantiateProvider(settings),
        probeModel: (modelId, opts) => this.probeModel(modelId, opts),
        healUnavailableSlots: () => healUnavailableRoutingSlots({
          models: this.models, getDefaultModelId: () => this.defaultModelId, setDefaultModelId: (id) => { this.defaultModelId = id; },
          getActiveModelId: () => this.activeModelId, setActiveModelId: (id) => { this.activeModelId = id; },
          getStages: () => this.stages, setStages: (s) => { this.stages = s; },
          getSpecialized: () => this.specialized, setSpecialized: (s) => { this.specialized = s; },
          getRouting: () => this.routing, isModelVendorAvailable: (id) => this.isModelVendorAvailable(id),
          isChatModel: (id) => this.isChatModel(id), getDynamicRoutingProfiles: () => this.getDynamicRoutingProfiles(),
        }),
        setVerifiedLocalModels: (names) => this.setVerifiedLocalModels(names),
        saveRegistry: () => this.saveRegistry(),
      },
      options
    );
  }

  ensureCatalogFreshAsync(options: { maxAgeMs?: number; probeLimit?: number; timeoutMs?: number } = {}) {
    return ensureCatalogFreshIfStale({ modelSettings: this.modelSettings, endpoints: this.endpoints || {}, resolveEndpointApiKey: (ep) => this._resolveEndpointApiKey(ep), syncVendorCatalog: (o) => this.syncVendorCatalog(o) }, options);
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
    const scoped = getScopedModelOverride();
    if (scoped && this.models.has(scoped)) {
      return scoped;
    }
    return this.activeModelId;
  }

  getModelSettings(modelId: string | null = null) {
    const id = modelId || this.getActiveModelId();
    return this.modelSettings[id] || { contextWindow: 32768 };
  }

  normalizeModelId(modelId?: string | null): string {
    if (!modelId || typeof modelId !== 'string') return this.getActiveModelId() || this.defaultModelId;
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
    return getIncompleteModelsList(this.modelSettings);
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
    return runModelMetadataEnrichment(
      {
        modelSettings: this.modelSettings,
        normalizeModelId: (id) => this.normalizeModelId(id),
        saveRegistry: () => this.saveRegistry(),
      },
      options
    );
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
    return runModelProbe(
      {
        models: this.models,
        modelSettings: this.modelSettings,
        circuitBreaker: this.circuitBreaker,
        normalizeModelId: (id) => this.normalizeModelId(id),
        recordSuccess: (id, durationMs) => this._recordSuccess(id, durationMs),
      },
      modelId,
      opts
    );
  }

  /**
   * Self-heals a session's pinned active_model if it became deprecated, account_unavailable, or non_chat.
   */
  resolveActiveSessionModel(session: any): { modelId: string; healedFrom?: string } {
    return resolveSessionActiveModel(
      {
        models: this.models,
        defaultModelId: this.defaultModelId,
        normalizeModelId: (id) => this.normalizeModelId(id),
        isModelVendorAvailable: (id) => this.isModelVendorAvailable(id),
        resolveHealthyModelId: (id) => this.resolveHealthyModelId(id),
        isFallbackProviderAllowed: (reqId, candId) => this.isFallbackProviderAllowed(reqId, candId),
      },
      session
    );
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

  private _fallbackSelectionCtx() {
    return {
      models: this.models,
      modelSettings: this.modelSettings,
      activeModelId: this.activeModelId,
      defaultModelId: this.defaultModelId,
      safetyFallbackChain: this.safetyFallbackChain,
      fallbackRouter: this.fallbackRouter,
      normalizeModelId: (id: string) => this.normalizeModelId(id),
      buildDynamicFallbackHops: (requestedId: string) => this._buildDynamicFallbackHops(requestedId),
      getEffectiveTpmLimit: (id: string) => this.getEffectiveTpmLimit(id),
      getEffectiveRpmLimit: (id: string) => this.getEffectiveRpmLimit(id),
      getModelCapabilities: (id: string) => this.getModelCapabilities(id),
      isModelVendorAvailable: (id: string) => this.isModelVendorAvailable(id),
      isModelAutoRoutingEligible: (id: string) => this.isModelAutoRoutingEligible(id),
      isFallbackProviderAllowed: (reqId: string, candId: string) => this.isFallbackProviderAllowed(reqId, candId),
      isChatModel: (id: string) => this.isChatModel(id),
      getModelTrustTier: (id: string) => this.getModelTrustTier(id),
    };
  }

  getFallbackChainPreview(modelId?: string): string[] {
    return computeFallbackChainPreview(this._fallbackSelectionCtx(), modelId);
  }

  resolveHealthyModelId(requestedId?: string | null, opts: { requiresVision?: boolean } = {}): string {
    return resolveHealthyModelChoice(this._fallbackSelectionCtx(), requestedId, opts);
  }

  private _prepareExecutionWithMeta(prompt: string, options: any): { requestedId: string; candidateChain: string[]; reservationId?: string } {
    return prepareModelExecution(
      {
        models: this.models,
        modelSettings: this.modelSettings,
        activeModelId: this.activeModelId,
        defaultModelId: this.defaultModelId,
        safetyFallbackChain: this.safetyFallbackChain,
        fallbackRouter: this.fallbackRouter,
        normalizeModelId: (id) => this.normalizeModelId(id),
        isChatModel: (id) => this.isChatModel(id),
        isModelEndpointConfigured: (id, includeLocal) => this._isModelEndpointConfigured(id, includeLocal),
        isModelAutoRoutingEligible: (id) => this.isModelAutoRoutingEligible(id),
        isFallbackProviderAllowed: (reqId, candId) => this.isFallbackProviderAllowed(reqId, candId),
        buildDynamicFallbackHops: (requestedId) => this._buildDynamicFallbackHops(requestedId),
        getEffectiveTpmLimit: (id) => this.getEffectiveTpmLimit(id),
        getEffectiveRpmLimit: (id) => this.getEffectiveRpmLimit(id),
        getModelCapabilities: (id) => this.getModelCapabilities(id),
        isModelVendorAvailable: (id) => this.isModelVendorAvailable(id),
        getModelTrustTier: (id) => this.getModelTrustTier(id),
      },
      prompt,
      options
    );
  }

  private _prepareExecution(prompt: string, options: any): string[] {
    return this._prepareExecutionWithMeta(prompt, options).candidateChain;
  }

  private async _finalizeUsage(modelId: string, prompt: string, options: any, res: any): Promise<string> {
    return finalizeModelUsage(
      {
        setLastUsage: (u) => { this.lastUsage = u; },
        recordTpmUsage: (id, tokens) => this.recordTpmUsage(id, tokens),
      },
      modelId,
      prompt,
      options,
      res
    );
  }

  getEffectiveTimeoutMs(modelId: string, isFallbackHop: boolean, remainingBudgetMs: number): number {
    const baseCap = this.getModelCapabilities(modelId).timeoutMs || 45000;
    return computeEffectiveTimeoutMs(baseCap, isFallbackHop, remainingBudgetMs);
  }

  private _executionLoopCtx() {
    return {
      models: this.models,
      prepareExecutionWithMeta: (p: string, o: any) => this._prepareExecutionWithMeta(p, o),
      getEffectiveTimeoutMs: (id: string, isFb: boolean, rem: number) => this.getEffectiveTimeoutMs(id, isFb, rem),
      invokeModel: (id: string, p: string, o: any) => this._invokeModel(id, p, o),
      finalizeUsage: (id: string, p: string, o: any, res: any) => this._finalizeUsage(id, p, o, res),
      recordSuccess: (id: string, d: number) => this._recordSuccess(id, d),
      recordFailure: (id: string, e?: any) => this._recordFailure(id, e),
    };
  }

  /**
   * Execute model with Multi-Hop Fallback Mesh resilience & shared turn timeout budget
   */
  async generate(prompt: string, options: any = { system: '', config: {}, modelOverride: null }) {
    return executeGenerateWithFallback(this._executionLoopCtx(), prompt, options);
  }

  /**
   * Real-time streaming generation (with Multi-Hop Fallback support)
   */
  async generateStream(prompt: string, options: any = { system: '', config: {}, modelOverride: null, signal: null }, onChunk: any = null) {
    return executeStreamWithFallback(this._executionLoopCtx(), prompt, options, onChunk);
  }

  listModels() {
    return Array.from(this.models.keys())
      .map((id) => ({ id, ...this.modelSettings[id] }))
      .sort((a: any, b: any) => compareCatalogModels(
        { id: a.id, modelName: a.modelName, kind: a.kind, vendorStatus: a.vendorStatus, runtimeStatus: this.getModelRuntimeStatus(a.id), tier: a.tier, createdAt: a.createdAt, contextWindow: a.contextWindow },
        { id: b.id, modelName: b.modelName, kind: b.kind, vendorStatus: b.vendorStatus, runtimeStatus: this.getModelRuntimeStatus(b.id), tier: b.tier, createdAt: b.createdAt, contextWindow: b.contextWindow }
      ));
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
    return discoverLocalOllamaModelNames(baseUrl);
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
    recordModelFailure(this.circuitBreaker, this.tpmPacer, modelId, err);
  }
}

const defaultModelManager = ModelManager.getInstance();
export default defaultModelManager;