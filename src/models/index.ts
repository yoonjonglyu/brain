import fs from 'fs';
import path from 'path';
import logger from '../infra/log';
import config from '../infra/config';
import PATHS, { isTestEnvironment, isDevRepository } from '../infra/paths';
import { readJson, writeJsonAtomic } from '../infra/fs-utils';
import {
  DEFAULT_MODEL_PRESETS,
  DEFAULT_PIPELINE_PRESETS,
  SPECIALIZED_ALIAS_MAP,
  MODEL_ID_ALIAS_MAP,
  findPresetByIndexOrQuery,
} from './presets';
import {
  detectSpecializedTask as classifySpecializedTask,
  detectSpecializedTaskAsync as classifySpecializedTaskAsync,
} from './task-classifier';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker';
import tpmPacer, { TpmPacer } from './tpm-pacer';
import fallbackRouter, { FallbackRouter } from './fallback-router';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_MODEL_STAGES,
  DEFAULT_SPECIALIZED_MODELS,
  DEFAULT_SAFETY_FALLBACK_CHAIN,
} from './defaults';
import { createModelProvider, modelProviderRegistry } from './provider-registry';
import { resolveModelCapabilities, type ModelCapabilities } from './capabilities';
import costLedger from '../core/budget/cost-ledger';

export * from './defaults';
export * from './provider-registry';
export * from './capabilities';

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
  public endpoints: Record<string, any>;
  public presets: any[];
  public pipelinePresets: any[];
  public safetyFallbackChain: string[];
  public lastUsage: any;
  public circuitBreaker: CircuitBreaker;
  public tpmPacer: TpmPacer;
  public fallbackRouter: FallbackRouter;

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
    this.endpoints = {};
    this.presets = [];
    this.pipelinePresets = [];
    this.safetyFallbackChain = [];
    this.init();
  }

  init() {
    try {
      const registry = readJson<any>(this.registryPath) || {};
      this.defaultModelId = registry.default || DEFAULT_MODEL_ID;
      this.stages = registry.stages || { ...DEFAULT_MODEL_STAGES };
      this.specialized = registry.specialized || { ...DEFAULT_SPECIALIZED_MODELS };
      this.endpoints = registry.endpoints || {};
      this.presets = Array.isArray(registry.presets) && registry.presets.length > 0 ? registry.presets : [];
      this.pipelinePresets = Array.isArray(registry.pipelinePresets) && registry.pipelinePresets.length > 0 ? registry.pipelinePresets : [];
      this.safetyFallbackChain = Array.isArray(registry.safetyFallbackChain) && registry.safetyFallbackChain.length > 0 ? registry.safetyFallbackChain : [...DEFAULT_SAFETY_FALLBACK_CHAIN];

      (Object.entries(registry.models || {}) as [string, any][]).forEach(([id, settings]: [string, any]) => {
        try {
          let providerType = settings.provider;
          let providerConfig = { ...settings };

          // 엔드포인트 참조가 있는 경우 (OpenRouter, Google, Nvidia 등)
          if (settings.endpoint && this.endpoints[settings.endpoint]) {
            const ep = this.endpoints[settings.endpoint];
            providerType = ep.type;
            const apiKey = ep.apiKeyConfig ? config.get(ep.apiKeyConfig) : undefined;
            providerConfig = {
              ...settings,
              baseURL: ep.baseURL,
              apiKey: apiKey,
            };
          }

          // 1. SPI Provider Registry를 통한 인스턴스 생성
          let providerInstance = createModelProvider(providerType, providerConfig);

          // 2. 동적 프로바이더 폴백 로드 (외부 커스텀 프로바이더 호환성 지원)
          if (!providerInstance) {
            const providerPathTs = path.join(__dirname, 'providers', `${providerType}.ts`);
            const providerPathJs = path.join(__dirname, 'providers', `${providerType}.js`);
            if (fs.existsSync(providerPathTs) || fs.existsSync(providerPathJs)) {
              const ProviderClass = require(path.join(__dirname, 'providers', providerType));
              providerInstance = new (ProviderClass.default || ProviderClass)(providerConfig);
            }
          }

          if (providerInstance) {
            this.models.set(id, providerInstance);
            this.modelSettings[id] = settings;
          } else {
            logger.warn(`[ModelManager] Provider implementation not found for type [${providerType}] (model: ${id})`);
          }
        } catch (err: any) {
          logger.warn(`[ModelManager] Failed to load provider for ${id}: ${err.message}`);
        }
      });

      this.activeModelId = this.defaultModelId;
    } catch (err: any) {
      logger.error(`[ModelManager] Registry load error: ${err.message}`);
    }
  }

  saveRegistry() {
    try {
      const persistentModels: Record<string, any> = {};
      for (const [id, settings] of Object.entries(this.modelSettings)) {
        if (settings.endpoint || settings.provider) {
          persistentModels[id] = settings;
        }
      }

      const payload = {
        default: this.defaultModelId,
        stages: this.stages || { ...DEFAULT_MODEL_STAGES },
        specialized: this.specialized || { ...DEFAULT_SPECIALIZED_MODELS },
        endpoints: this.endpoints || {},
        safetyFallbackChain: this.safetyFallbackChain,
        presets: this.presets,
        pipelinePresets: this.pipelinePresets,
        models: persistentModels,
      };

      let targetPath = this.registryPath;
      if (process.env.BRAIN_DATA_DIR || process.env.NODE_ENV === 'test') {
        targetPath = path.join(PATHS.data, 'models.json');
      } else if (!isTestEnvironment() && !isDevRepository()) {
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

    const ep = this.endpoints[endpoint];
    const providerType = ep.type;
    const settings = {
      endpoint,
      modelName: spec.modelName || id,
      tier: spec.tier || 2,
      temperature: spec.temperature ?? 0.7,
      contextWindow: spec.contextWindow || 128000,
      fallback: spec.fallback || this.defaultModelId,
      ...(spec.pricing ? { pricing: spec.pricing } : {}),
    };

    const apiKey = ep.apiKeyConfig ? config.get(ep.apiKeyConfig) : undefined;
    const providerConfig = {
      ...settings,
      baseURL: ep.baseURL,
      apiKey: apiKey,
    };

    const instance = createModelProvider(providerType, providerConfig);
    if (!instance) {
      throw new Error(`Provider implementation '${providerType}' not found.`);
    }
    this.models.set(id, instance);
    this.modelSettings[id] = settings;
    this.saveRegistry();
    return settings;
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

  getPresets() {
    if (Array.isArray(this.presets) && this.presets.length > 0) {
      return this.presets;
    }
    return DEFAULT_MODEL_PRESETS;
  }

  applyPreset(presetIndexOrId: string | number) {
    const presets = this.getPresets();
    const target = findPresetByIndexOrQuery(presets, presetIndexOrId);

    if (!target) {
      throw new Error(`Preset '${presetIndexOrId}' not found. Available presets: [1..${presets.length}]`);
    }

    // 이미 등록되어 있지 않다면 등록
    if (!this.models.has(target.id)) {
      this.addModel(target.id, {
        endpoint: target.endpoint,
        modelName: target.modelName,
        tier: target.tier,
        contextWindow: target.contextWindow,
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
    const s = String(stage || '').toLowerCase().trim();
    const key = (s === 'plan' || s === 'planner') ? 'planner'
      : (s === 'work' || s === 'worker' || s === 'exec') ? 'worker'
      : (s === 'verify' || s === 'verifier' || s === 'test' || s === 'tester') ? 'verifier'
      : 'worker';

    const assigned = this.stages?.[key];
    if (assigned && this.models.has(assigned)) {
      return assigned;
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
    const s = String(stage || '').toLowerCase().trim();
    const key = (s === 'plan' || s === 'planner') ? 'planner'
      : (s === 'work' || s === 'worker' || s === 'exec') ? 'worker'
      : (s === 'verify' || s === 'verifier' || s === 'test' || s === 'tester') ? 'verifier'
      : null;

    if (!key) {
      throw new Error(`Invalid stage '${stage}'. Allowed stages: [planner, worker, verifier]`);
    }

    if (!this.models.has(modelId)) {
      throw new Error(`Model '${modelId}' is not registered in ModelManager.`);
    }

    if (!this.stages) this.stages = {};
    this.stages[key] = modelId;
    this.saveRegistry();
    return { stage: key, modelId };
  }

  getPipelinePresets() {
    if (Array.isArray(this.pipelinePresets) && this.pipelinePresets.length > 0) {
      return this.pipelinePresets;
    }
    return DEFAULT_PIPELINE_PRESETS;
  }

  applyPipelinePreset(presetNoOrId: string | number) {
    const presets = this.getPipelinePresets();
    const target = findPresetByIndexOrQuery(presets, presetNoOrId);

    if (!target) {
      throw new Error(`Pipeline preset '${presetNoOrId}' not found. Available presets: [1..${presets.length}]`);
    }

    if (!this.stages) this.stages = {};
    for (const [stg, mdl] of Object.entries(target.stages)) {
      if (this.models.has(mdl as string)) {
        this.stages[stg] = mdl as string;
      }
    }

    // Worker 모델을 활성 기본 모델로도 동기화
    if (target.stages.worker && this.models.has(target.stages.worker)) {
      this.setActiveModel(target.stages.worker);
    }

    this.saveRegistry();
    return target;
  }

  getSpecializedModel(taskCategory?: string) {
    const raw = String(taskCategory || '').toLowerCase().trim();
    const key = SPECIALIZED_ALIAS_MAP[raw] || raw;
    const assigned = this.specialized?.[key];
    if (assigned && this.models.has(assigned)) {
      return assigned;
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
    this.saveRegistry();
    return { category: key, modelId };
  }

  detectSpecializedTask(input: string) {
    return classifySpecializedTask(input, (task) => this.getSpecializedModel(task));
  }

  async detectSpecializedTaskAsync(userInput: string) {
    return classifySpecializedTaskAsync(userInput, (task) => this.getSpecializedModel(task));
  }

  upsertEndpoint(name: string, epConfig: any = {}) {
    if (!name) throw new Error('Endpoint name is required.');
    if (!this.endpoints) this.endpoints = {};
    this.endpoints[name] = {
      type: epConfig.type || 'openai',
      description: epConfig.description || `Custom endpoint ${name}`,
      baseURL: epConfig.baseURL || undefined,
      apiKeyConfig: epConfig.apiKeyConfig || null,
    };
    this.saveRegistry();
    return this.endpoints[name];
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
   * 60초 슬라이딩 윈도우 기반 TPM(Tokens Per Minute) 소모량 추적 및 선제적 한도 초과 판정
   */
  isTpmQuotaExceeded(modelId: string, estimatedNewTokens: number = 2000): boolean {
    const settings = this.modelSettings[modelId] || {};
    const tpmLimit = settings.tpmLimit || (modelId.includes('gemma-4') ? 14000 : 0);
    if (!tpmLimit) return false;
    return this.tpmPacer.isQuotaExceeded(modelId, estimatedNewTokens, tpmLimit);
  }

  recordTpmUsage(modelId: string, tokens: number) {
    this.tpmPacer.recordUsage(modelId, tokens);
  }

  /**
   * 모델 실행 및 다단 장애 복구망(Multi-Hop Fallback Mesh) 가동
   */
  async generate(prompt: string, options: any = { system: '', config: {}, modelOverride: null }) {
    let requestedId = this.normalizeModelId(options.modelOverride || this.activeModelId);
    const guard = costLedger.checkBudgetGuard(requestedId, Array.from(this.models.keys()));
    if (!guard.allowed) {
      throw new Error(`Budget Guardrail Blocked: ${guard.reason}`);
    }
    if (guard.downgradeModelId) {
      requestedId = guard.downgradeModelId;
    }
    const estimatedTokens = Math.ceil((prompt.length + (options.system || '').length) / 3.5);

    const candidateChain = this.fallbackRouter.buildCandidateChain({
      requestedId,
      configuredFallback: this.modelSettings[requestedId]?.fallback,
      defaultModelId: this.defaultModelId,
      registeredModelIds: Array.from(this.models.keys()),
      estimatedTokens,
      normalizeModelId: (id) => this.normalizeModelId(id),
      safetyHops: this.safetyFallbackChain,
    });

    let lastError: any = null;
    for (let i = 0; i < candidateChain.length; i++) {
      const currentModelId = candidateChain[i];
      const startTime = Date.now();
      try {
        if (i > 0) {
          logger.info(`[ModelManager] Fallback hop ${i}/${candidateChain.length - 1} calling model: [${currentModelId}]`);
          logger.recordMetrics('model_fallback');
        }
        const result = await this._invokeModel(currentModelId, prompt, options);
        this._recordSuccess(currentModelId, Date.now() - startTime);
        return result;
      } catch (err: any) {
        lastError = err;
        this._recordFailure(currentModelId);
        logger.warn(`[ModelManager] Model [${currentModelId}] failed (hop ${i + 1}/${candidateChain.length}): ${err.message}`);
      }
    }

    throw lastError;
  }

  /**
   * 실시간 스트리밍 생성 (Multi-Hop Fallback 지원)
   */
  async generateStream(prompt: string, options: any = { system: '', config: {}, modelOverride: null, signal: null }, onChunk: any = null) {
    let requestedId = this.normalizeModelId(options.modelOverride || this.activeModelId);
    const guard = costLedger.checkBudgetGuard(requestedId, Array.from(this.models.keys()));
    if (!guard.allowed) {
      throw new Error(`Budget Guardrail Blocked: ${guard.reason}`);
    }
    if (guard.downgradeModelId) {
      requestedId = guard.downgradeModelId;
    }
    const estimatedTokens = Math.ceil((prompt.length + (options.system || '').length) / 3.5);
    const candidateChain = this.fallbackRouter.buildCandidateChain({
      requestedId,
      configuredFallback: this.modelSettings[requestedId]?.fallback,
      defaultModelId: this.defaultModelId,
      registeredModelIds: Array.from(this.models.keys()),
      estimatedTokens,
      normalizeModelId: (id) => this.normalizeModelId(id),
      safetyHops: this.safetyFallbackChain,
    });

    let lastError: any = null;
    for (let i = 0; i < candidateChain.length; i++) {
      const currentModelId = candidateChain[i];
      const startTime = Date.now();
      try {
        const provider = this.models.get(currentModelId);
        if (!provider) throw new Error(`Model [${currentModelId}] missing.`);
        if (i > 0) {
          logger.info(`[ModelManager] Fallback stream hop ${i}/${candidateChain.length - 1}: [${currentModelId}]`);
          logger.recordMetrics('model_fallback');
        }
        if (typeof provider.generateStream === 'function') {
          const result = await provider.generateStream(prompt, options, onChunk);
          this._recordSuccess(currentModelId, Date.now() - startTime);
          return result;
        }
        const text = await this._invokeModel(currentModelId, prompt, options);
        if (typeof onChunk === 'function') (onChunk as any)(text);
        this._recordSuccess(currentModelId, Date.now() - startTime);
        return { text, modelId: currentModelId, metrics: { durationMs: Date.now() - startTime } };
      } catch (err: any) {
        lastError = err;
        this._recordFailure(currentModelId);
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
    return resolveModelCapabilities(this.modelSettings[targetId]);
  }

  async _invokeModel(modelId: string, prompt: string, options: any) {
    const provider = this.models.get(modelId);
    if (!provider) {
      throw new Error(`Model [${modelId}] not registered or provider missing.`);
    }

    const res = await provider.generate(prompt, options);

    let text = '';
    let tokens = null;

    if (typeof res === 'string') {
      text = res;
    } else {
      text = res.text || JSON.stringify(res);
      tokens = res.metrics?.tokens || res.tokens || null;
    }

    // 토큰 메트릭 정규화 (모델 제공 토큰 또는 정확한 토큰 추정치 산출)
    const budgetManager = require('../core/context/budget');
    const promptTokens = (tokens && tokens.prompt) ? tokens.prompt : budgetManager.estimateTokens(prompt + (options.system || ''));
    const completionTokens = (tokens && tokens.completion) ? tokens.completion : budgetManager.estimateTokens(text);
    const totalTokens = (tokens && tokens.total) ? tokens.total : (promptTokens + completionTokens);

    this.lastUsage = {
      prompt: promptTokens,
      completion: completionTokens,
      total: totalTokens,
    };

    // TPM 트래커 및 비용 원장(CostLedger)에 실제 소모 토큰 반영
    this.recordTpmUsage(modelId, promptTokens);
    costLedger.recordUsage({
      modelId,
      sessionId: options?.sessionId || '',
      promptTokens,
      completionTokens,
      cachedTokens: tokens?.cached || 0,
    });

    return text;
  }

  /**
   * 로컬 Ollama 엔드포인트 자동 탐지 (http://127.0.0.1:11434/api/tags)
   */
  async discoverLocalOllamaModels(baseUrl: string = 'http://127.0.0.1:11434'): Promise<string[]> {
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
    this.circuitBreaker.recordSuccess(modelId, durationMs);
  }

  _recordFailure(modelId: string) {
    this.circuitBreaker.recordFailure(modelId);
  }
}

const defaultModelManager = ModelManager.getInstance();
(defaultModelManager as any).default = defaultModelManager;
(defaultModelManager as any).ModelManager = ModelManager;
(defaultModelManager as any).resolveModelCapabilities = resolveModelCapabilities;
export default defaultModelManager;
module.exports = defaultModelManager;