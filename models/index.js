const fs = require('fs');
const path = require('path');
const logger = require('../log');
const config = require('../config');

class ModelManager {
  constructor() {
    this.models = new Map();
    this.modelSettings = {};
    this.registryPath = path.join(__dirname, 'registry.json');
    this.failureCounts = new Map(); // For circuit breaker
    this.init();
  }

  init() {
    try {
      const raw = fs.readFileSync(this.registryPath, 'utf8');
      const registry = JSON.parse(raw);
      this.defaultModelId = registry.default || 'gemini-3.8-flash';
      const endpoints = registry.endpoints || {};

      Object.entries(registry.models).forEach(([id, settings]) => {
        try {
          let providerType = settings.provider;
          let providerConfig = { ...settings };

          // 엔드포인트 참조가 있는 경우 (OpenRouter, Google, Nvidia 등)
          if (settings.endpoint && endpoints[settings.endpoint]) {
            const ep = endpoints[settings.endpoint];
            providerType = ep.type;
            const apiKey = ep.apiKeyConfig ? config.get(ep.apiKeyConfig) : undefined;
            providerConfig = {
              ...settings,
              baseURL: ep.baseURL,
              apiKey: apiKey,
            };
          }

          const providerPath = path.join(__dirname, 'providers', `${providerType}.js`);
          if (fs.existsSync(providerPath)) {
            const ProviderClass = require(providerPath);
            this.models.set(id, new ProviderClass(providerConfig));
            this.modelSettings[id] = settings;
          } else {
            logger.warn(`[ModelManager] Provider implementation not found for type [${providerType}] (model: ${id})`);
          }
        } catch (err) {
          logger.warn(`[ModelManager] Failed to load provider for ${id}: ${err.message}`);
        }
      });

      this.activeModelId = this.defaultModelId;
    } catch (err) {
      logger.error(`[ModelManager] Registry load error: ${err.message}`);
    }
  }

  registerModel(id, provider, settings = {}) {
    this.models.set(id, provider);
    this.modelSettings[id] = { contextWindow: 32768, ...settings };
  }

  setActiveModel(id) {
    if (this.models.has(id)) {
      this.activeModelId = id;
    } else if (this.models.has(this.defaultModelId)) {
      this.activeModelId = this.defaultModelId;
    } else {
      this.activeModelId = this.models.keys().next().value;
    }
  }

  getActiveModelId() {
    return this.activeModelId;
  }

  getModelSettings(modelId = null) {
    const id = modelId || this.activeModelId;
    return this.modelSettings[id] || { contextWindow: 32768 };
  }

  /**
   * 모델 실행 및 장애 복구망(Fallback Mesh) 가동
   */
  async generate(prompt, options = { system: '', config: {}, modelOverride: null }) {
    const primaryId = options.modelOverride || this.activeModelId;
    const fallbackId = this.modelSettings[primaryId]?.fallback || this.defaultModelId;

    const startTime = Date.now();
    let currentModelId = primaryId;

    // 1차 호출 (Primary)
    try {
      const result = await this._invokeModel(currentModelId, prompt, options);
      this._recordSuccess(currentModelId, Date.now() - startTime);
      return result;
    } catch (primaryErr) {
      logger.warn(`[ModelManager] Primary model [${currentModelId}] failed: ${primaryErr.message}. Checking fallback.`);
      this._recordFailure(currentModelId);

      // 폴백 모델 존재 시 2차 호출 (Secondary)
      if (fallbackId && fallbackId !== currentModelId && this.models.has(fallbackId)) {
        logger.info(`[ModelManager] Falling back to secondary model: [${fallbackId}]`);
        logger.recordMetrics('model_fallback');
        try {
          const result = await this._invokeModel(fallbackId, prompt, options);
          this._recordSuccess(fallbackId, Date.now() - startTime);
          return result;
        } catch (fallbackErr) {
          logger.error(`[ModelManager] Fallback model [${fallbackId}] also failed: ${fallbackErr.message}`);
          throw fallbackErr;
        }
      }

      throw primaryErr;
    }
  }

  /**
   * 실시간 스트리밍 생성 (Fallback 지원)
   */
  async generateStream(prompt, options = { system: '', config: {}, modelOverride: null, signal: null }, onChunk = null) {
    const primaryId = options.modelOverride || this.activeModelId;
    const fallbackId = this.modelSettings[primaryId]?.fallback || this.defaultModelId;
    const startTime = Date.now();

    try {
      const provider = this.models.get(primaryId);
      if (!provider) throw new Error(`Model [${primaryId}] missing.`);
      
      if (typeof provider.generateStream === 'function') {
        const result = await provider.generateStream(prompt, options, onChunk);
        this._recordSuccess(primaryId, Date.now() - startTime);
        return result;
      }
      // 스트리밍 미지원 프로바이더의 경우 일반 생성 후 단일 청크 발송
      const text = await this._invokeModel(primaryId, prompt, options);
      if (typeof onChunk === 'function') onChunk(text);
      this._recordSuccess(primaryId, Date.now() - startTime);
      return { text, modelId: primaryId, metrics: { durationMs: Date.now() - startTime } };
    } catch (primaryErr) {
      logger.warn(`[ModelManager] Stream failed on [${primaryId}]: ${primaryErr.message}`);
      this._recordFailure(primaryId);

      if (fallbackId && fallbackId !== primaryId && this.models.has(fallbackId)) {
        logger.info(`[ModelManager] Falling back stream to: [${fallbackId}]`);
        logger.recordMetrics('model_fallback');
        const fallbackProvider = this.models.get(fallbackId);
        if (typeof fallbackProvider.generateStream === 'function') {
          return await fallbackProvider.generateStream(prompt, options, onChunk);
        }
        const text = await this._invokeModel(fallbackId, prompt, options);
        if (typeof onChunk === 'function') onChunk(text);
        return { text, modelId: fallbackId, metrics: { durationMs: Date.now() - startTime } };
      }

      throw primaryErr;
    }
  }

  listModels() {
    return Array.from(this.models.keys()).map((id) => ({
      id,
      ...this.modelSettings[id],
    }));
  }

  getModelInfo(id) {
    return this.modelSettings[id] || null;
  }

  async _invokeModel(modelId, prompt, options) {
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
    const budgetManager = require('../core/budget');
    const promptTokens = (tokens && tokens.prompt) ? tokens.prompt : budgetManager.estimateTokens(prompt + (options.system || ''));
    const completionTokens = (tokens && tokens.completion) ? tokens.completion : budgetManager.estimateTokens(text);
    const totalTokens = (tokens && tokens.total) ? tokens.total : (promptTokens + completionTokens);

    this.lastUsage = {
      prompt: promptTokens,
      completion: completionTokens,
      total: totalTokens,
    };

    return text;
  }

  getLastUsage() {
    return this.lastUsage || { prompt: 0, completion: 0, total: 0 };
  }

  _recordSuccess(modelId, durationMs) {
    this.failureCounts.set(modelId, 0);
    logger.recordMetrics('turn_duration', durationMs);
  }

  _recordFailure(modelId) {
    const count = (this.failureCounts.get(modelId) || 0) + 1;
    this.failureCounts.set(modelId, count);
    if (count >= 3) {
      logger.warn(`[ModelManager] Circuit Breaker Warning: Model [${modelId}] failed ${count} consecutive times.`);
      logger.recordMetrics('circuit_breaker', 'OPEN');
    }
  }
}

module.exports = new ModelManager();