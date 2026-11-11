import fs from 'fs';
import path from 'path';
import logger from '../infra/log';
import config from '../infra/config';
import PATHS from '../infra/paths';
import { readJson, writeJsonAtomic } from '../infra/fs-utils';
import FlagParser from '../core/utils/flag-parser';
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

export * from './defaults';
export * from './provider-registry';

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

      const targetPath =
        process.env.BRAIN_DATA_DIR || process.env.NODE_ENV === 'test'
          ? path.join(PATHS.data, 'models.json')
          : this.registryPath;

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

    const providerPathTs = path.join(__dirname, 'providers', `${providerType}.ts`);
    const providerPathJs = path.join(__dirname, 'providers', `${providerType}.js`);
    if (!fs.existsSync(providerPathTs) && !fs.existsSync(providerPathJs)) {
      throw new Error(`Provider implementation '${providerType}' not found.`);
    }

    const apiKey = ep.apiKeyConfig ? config.get(ep.apiKeyConfig) : undefined;
    const providerConfig = {
      ...settings,
      baseURL: ep.baseURL,
      apiKey: apiKey,
    };

    const ProviderClass = require(path.join(__dirname, 'providers', providerType));
    this.models.set(id, new (ProviderClass.default || ProviderClass)(providerConfig));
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
    return [
      {
        id: 'gemma-4-26b',
        name: 'Google Gemma 4 26B MoE (기본 추천)',
        desc: '초경량·초저비용 테스트 최적화 (토큰 절약 기본 모델)',
        endpoint: 'google',
        modelName: 'gemma-4-26b-a4b-it',
        tier: 2,
        contextWindow: 262144,
        apiKeyProvider: 'gemini',
        apiKeyEnv: 'GEMINI_API_KEY',
      },
      {
        id: 'gemma-4-31b',
        name: 'Google Gemma 4 31B Dense',
        desc: '최상위 오픈 가중치, 심층 설계/코딩/검증 플래그십 (Google AI Studio)',
        endpoint: 'google',
        modelName: 'gemma-4-31b-it',
        tier: 1,
        contextWindow: 262144,
        apiKeyProvider: 'gemini',
        apiKeyEnv: 'GEMINI_API_KEY',
      },
      {
        id: 'gemini-4-argon',
        name: 'Google Gemini 4 Argon (Antigravity 플래그십)',
        desc: '구글 안티그래비티 공식 초고지능 자율 코딩·복합 추론 모델 (Google AI Studio)',
        endpoint: 'google',
        modelName: 'gemini-4-argon',
        tier: 1,
        contextWindow: 1048576,
        apiKeyProvider: 'gemini',
        apiKeyEnv: 'GEMINI_API_KEY',
      },
      {
        id: 'gemini-3.8-flash',
        name: 'Google Gemini 3.8 Flash',
        desc: '초고속 반응, 100만 토큰, 자율 에이전트 플래그십',
        endpoint: 'google',
        modelName: 'gemini-3.8-flash',
        tier: 2,
        contextWindow: 1048576,
        apiKeyProvider: 'gemini',
        apiKeyEnv: 'GEMINI_API_KEY',
      },
      {
        id: 'openrouter/claude-sonnet-5.5',
        name: 'Anthropic Claude Sonnet 5.5',
        desc: '장기 에이전틱 코딩 및 고지능 시스템 리팩토링 최상위 (OpenRouter)',
        endpoint: 'openrouter',
        modelName: 'anthropic/claude-sonnet-5-5',
        tier: 1,
        contextWindow: 1000000,
        apiKeyProvider: 'openrouter',
        apiKeyEnv: 'OPENROUTER_API_KEY',
      },
      {
        id: 'gpt-6-astra',
        name: 'OpenAI GPT-6 Astra',
        desc: 'OpenAI 차세대 자율 에이전틱 복합 추론 플래그십',
        endpoint: 'openai',
        modelName: 'gpt-6-astra',
        tier: 1,
        contextWindow: 256000,
        apiKeyProvider: 'openai',
        apiKeyEnv: 'OPENAI_API_KEY',
      },
      {
        id: 'ollama/gemma4',
        name: 'Ollama Gemma 4 (Local)',
        desc: '완전 무료 로컬 오프라인 구동 (API 키 불필요, 0 토큰 비용)',
        endpoint: 'ollama',
        modelName: 'gemma4:26b',
        tier: 2,
        contextWindow: 65536,
        apiKeyProvider: null,
        apiKeyEnv: 'None (Local)',
      },
    ];
  }

  applyPreset(presetIndexOrId: string | number) {
    const presets = this.getPresets();
    let target: any = null;
    if (/^\d+$/.test(String(presetIndexOrId).trim())) {
      const idx = parseInt(String(presetIndexOrId).trim(), 10) - 1;
      target = presets[idx];
    } else {
      const q = String(presetIndexOrId).trim().toLowerCase();
      target = presets.find((p) => p.id === q || p.name.toLowerCase().includes(q));
    }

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
    return [
      {
        id: 'balanced',
        name: '감마 경제형 파이프라인 (기본 추천)',
        desc: 'Gemma 31B(플랜) + Gemma 26B(워크) + Gemma 31B(검증) - 테스트 토큰 비용 극최소화',
        stages: {
          planner: 'gemma-4-31b',
          worker: 'gemma-4-26b',
          verifier: 'gemma-4-31b',
        },
      },
      {
        id: 'speed',
        name: '초고속 / 최소 비용 감마',
        desc: 'Gemma 26B + Gemma 26B + Gemma 26B - 가장 빠른 반응 속도와 최소 비용',
        stages: {
          planner: 'gemma-4-26b',
          worker: 'gemma-4-26b',
          verifier: 'gemma-4-26b',
        },
      },
      {
        id: 'premium',
        name: '프리미엄 지능형 (실운영용)',
        desc: 'Claude Opus 5.5(플랜) + GPT-6 Astra(워크) + Claude Sonnet 5.5(검증)',
        stages: {
          planner: 'openrouter/claude-opus-5.5',
          worker: 'gpt-6-astra',
          verifier: 'openrouter/claude-sonnet-5.5',
        },
      },
      {
        id: 'local',
        name: '로컬 오프라인형',
        desc: 'Ollama Gemma 4 - 외부 유출 없는 완전 무료 로컬 파이프라인',
        stages: {
          planner: 'ollama/gemma4',
          worker: 'ollama/gemma4',
          verifier: 'ollama/gemma4',
        },
      },
    ];
  }

  applyPipelinePreset(presetNoOrId: string | number) {
    const presets = this.getPipelinePresets();
    let target: any = null;
    if (/^\d+$/.test(String(presetNoOrId).trim())) {
      const idx = parseInt(String(presetNoOrId).trim(), 10) - 1;
      target = presets[idx];
    } else {
      const q = String(presetNoOrId).trim().toLowerCase();
      target = presets.find((p) => p.id === q || p.name.toLowerCase().includes(q));
    }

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
    const aliasMap: Record<string, string> = {
      image: 'image',
      vision: 'image',
      screen: 'image',
      screenshot: 'image',
      photo: 'image',
      coding: 'coding',
      code: 'coding',
      refactor: 'coding',
      reasoning: 'reasoning',
      math: 'reasoning',
      logic: 'reasoning',
      fast: 'fast',
      quick: 'fast',
      summary: 'fast',
      blender: 'blender',
      '3d': 'blender',
    };
    const key = aliasMap[raw] || raw;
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
    const aliasMap: Record<string, string> = {
      image: 'image',
      vision: 'image',
      screen: 'image',
      screenshot: 'image',
      coding: 'coding',
      code: 'coding',
      refactor: 'coding',
      reasoning: 'reasoning',
      math: 'reasoning',
      logic: 'reasoning',
      fast: 'fast',
      quick: 'fast',
      summary: 'fast',
      blender: 'blender',
      '3d': 'blender',
    };
    const key = aliasMap[raw];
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
    if (!input || typeof input !== 'string') return null;
    const text = input.trim();

    // 1. 범용 FlagParser를 통한 명시적 지시 태그 및 플래그 감지: [image], [coding], [reasoning], [fast], [blender], --task xxx 등
    const parsed = FlagParser.parse(text);
    if (parsed.flags.task) {
      const task = String(parsed.flags.task).toLowerCase();
      return {
        task,
        modelId: this.getSpecializedModel(task),
        cleanInput: parsed.cleanInput,
        explicit: true,
      };
    }

    const tagMatch = text.match(/^\[(image|vision|coding|code|reasoning|math|fast|blender|3d)\]\s*/i);
    if (tagMatch) {
      const task = tagMatch[1].toLowerCase();
      const cleanInput = text.replace(tagMatch[0], '').trim();
      return {
        task,
        modelId: this.getSpecializedModel(task),
        cleanInput,
        explicit: true,
      };
    }

    // 2. IntentDictionary 0ms 고속 사전 조회 (시드 및 학습된 변형 키워드)
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const intentDict = require('../core/intent/intent-dictionary').default || require('../core/intent/intent-dictionary');
      const dictMatch = intentDict.lookup('specialized_model', text);
      if (dictMatch && dictMatch.matched && dictMatch.targetKey) {
        return {
          task: dictMatch.targetKey,
          modelId: this.getSpecializedModel(dictMatch.targetKey),
          cleanInput: text,
          explicit: false,
        };
      }
    } catch (_) {}

    // 3. 맥락 키워드 정규식 기반 폴백 라우팅
    // 이미지/비전 작업
    if (/(이미지|스크린샷|화면\s*캡처|사진|그림|\bimage\b|\bscreenshot\b|\bvisual\b|\bvision\b|\bdiagram\b)/i.test(text)) {
      return {
        task: 'image',
        modelId: this.getSpecializedModel('image'),
        cleanInput: text,
        explicit: false,
      };
    }

    // 3D/블렌더 작업
    if (/(blender|3d\s*에셋|\bmesh\b|\bobj\b|\bfbx\b|블렌더|3d\s*메시|3d\s*모델링)/i.test(text)) {
      return {
        task: 'blender',
        modelId: this.getSpecializedModel('blender'),
        cleanInput: text,
        explicit: false,
      };
    }

    // 심층 수학/추론/증명 작업
    if (/(심층\s*추론|수학\s*문제|알고리즘\s*증명|\bproof\b|\bdeep reasoning\b|\btheorem\b)/i.test(text)) {
      return {
        task: 'reasoning',
        modelId: this.getSpecializedModel('reasoning'),
        cleanInput: text,
        explicit: false,
      };
    }

    return null;
  }

  async detectSpecializedTaskAsync(userInput: string) {
    const fast = this.detectSpecializedTask(userInput);
    if (fast) return fast;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const semanticMatcher = require('../core/intent/semantic-matcher').default || require('../core/intent/semantic-matcher');
      const task = await semanticMatcher.matchSpecializedModelAsync(userInput);
      if (task) {
        return {
          task,
          modelId: this.getSpecializedModel(task),
          cleanInput: (userInput || '').trim(),
          explicit: false,
        };
      }
    } catch (_) {}

    return null;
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
    const aliasMap: Record<string, string> = {
      'gemma4-26b': 'gemma-4-26b',
      'gemma4-31b': 'gemma-4-31b',
      'gemini-flash': 'gemini-3.8-flash',
      'gemini-pro': 'gemini-3.1-pro',
      'claude-sonnet': 'openrouter/claude-sonnet-5.5',
    };
    const mapped = aliasMap[clean.toLowerCase()] || clean;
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
    const requestedId = this.normalizeModelId(options.modelOverride || this.activeModelId);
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
    const requestedId = this.normalizeModelId(options.modelOverride || this.activeModelId);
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

    // TPM 트래커에 실제 소모 토큰 반영
    this.recordTpmUsage(modelId, promptTokens);

    return text;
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
export default defaultModelManager;
module.exports = defaultModelManager;