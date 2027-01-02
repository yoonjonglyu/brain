// models/providers/google.ts
import { GoogleGenAI } from '@google/genai';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import { resolveModelCapabilities, type ModelCapabilities } from '../capabilities.js';
import {
  buildGoogleThinkingConfig,
  isThinkingParamRejectedError,
  resolveEffectiveReasoningEffort,
} from '../reasoning-effort.js';
import {
  executeWithRetry,
  recordProviderMetrics,
  type ModelProvider,
  type ProviderOptions,
  type ProviderResponse,
  type ProviderStreamChunkCallback,
  type ProviderTokens,
} from './base.js';

export type { ProviderOptions, ProviderResponse, ModelProvider } from './base.js';

export class GoogleProvider implements ModelProvider {
  public isVertex: boolean;
  public ai: any;
  public modelName: string;
  public temperature: number;
  public capabilities: ModelCapabilities;
  private _runtimeSupportsSystemInstruction: boolean;
  private _runtimeSupportsThinkingConfig: boolean = true;
  private _defaultReasoningEffort?: string;
  private _hasApiKey: boolean;

  constructor(_config: Record<string, any>) {
    this.isVertex = config.get('googleModels.useVertex', false);
    const resolvedKey =
      _config.apiKey ||
      config.get('keys.gemini') ||
      config.get('keys.google') ||
      process.env.GEMINI_API_KEY ||
      '';
    this._hasApiKey = this.isVertex || Boolean(resolvedKey);
    const apiKey = resolvedKey || (isTestEnvironment() ? 'test-dummy-gemini-key' : '');

    this.ai = new GoogleGenAI(
      this.isVertex
        ? {
            vertexai: true,
            project: config.get('googleModels.project'),
            location: config.get('googleModels.location'),
          }
        : {
            vertexai: false,
            apiKey: apiKey || 'missing-api-key',
          }
    );

    this.modelName = _config.modelName;
    this.temperature = _config.temperature ?? 0.7;
    this.capabilities = resolveModelCapabilities(_config);
    this._runtimeSupportsSystemInstruction = this.capabilities.supportsSystemInstruction;
    this._defaultReasoningEffort = _config.reasoningEffort;
  }

  private buildRequestPayload(prompt: string, options: ProviderOptions, abortSignal: AbortSignal) {
    const { system = '', config: customConfig = {}, images = [] } = options;
    const { timeoutMs: _ignoredTimeout, maxTokens, response_format, reasoningEffort, ...rawSdkConfig } = customConfig as Record<string, any>;
    const sdkConfig: Record<string, any> = { ...rawSdkConfig };
    if (typeof maxTokens === 'number' && sdkConfig.maxOutputTokens === undefined) {
      sdkConfig.maxOutputTokens = maxTokens;
    }
    if (
      response_format &&
      (response_format.type === 'json_object' || response_format.type === 'json_schema') &&
      sdkConfig.responseMimeType === undefined
    ) {
      sdkConfig.responseMimeType = 'application/json';
    }
    let usedThinkingConfig = false;
    if (this._runtimeSupportsThinkingConfig && sdkConfig.thinkingConfig === undefined) {
      const resolvedEffort = resolveEffectiveReasoningEffort({
        explicit: reasoningEffort,
        modelSetting: this._defaultReasoningEffort,
        roleHint: (options as any).roleHint || ((options as any).dollOutputCap ? 'doll' : undefined),
      });
      const thinkingCfg = buildGoogleThinkingConfig(this.modelName, resolvedEffort);
      if (thinkingCfg) {
        sdkConfig.thinkingConfig = thinkingCfg;
        usedThinkingConfig = true;
      }
    }
    const useSystemField = this._runtimeSupportsSystemInstruction;
    const userText = !useSystemField && system ? `${system}\n\n${prompt}` : prompt;
    const validImages = Array.isArray(images) ? images.filter((img) => img && img.base64) : [];
    const contents: any =
      validImages.length > 0
        ? [
            {
              role: 'user',
              parts: [
                { text: userText },
                ...validImages.map((img) => ({
                  inlineData: {
                    mimeType: img.mimeType || 'image/jpeg',
                    data: img.base64.replace(/^data:[^;]+;base64,/, ''),
                  },
                })),
              ],
            },
          ]
        : [userText];
    const systemInstruction = useSystemField ? (system || undefined) : undefined;

    return {
      useSystemField,
      usedThinkingConfig,
      request: {
        model: this.modelName,
        config: {
          systemInstruction,
          temperature: this.temperature,
          ...sdkConfig,
          abortSignal,
        },
        contents,
      },
    };
  }

  private handleSystemInstructionFallback(err: any, useSystemField: boolean, usedThinkingConfig: boolean = false): 'retry' | void {
    const msg = String(err?.message || err);
    if (usedThinkingConfig && this._runtimeSupportsThinkingConfig && isThinkingParamRejectedError(err)) {
      this._runtimeSupportsThinkingConfig = false;
      logger.warn(`[GoogleProvider] Model [${this.modelName}] rejected thinkingConfig; disabling and retrying.`);
      return 'retry';
    }
    if (useSystemField && /developer instruction is not enabled|system_instruction/i.test(msg)) {
      this._runtimeSupportsSystemInstruction = false;
      logger.warn(`[GoogleProvider] Model [${this.modelName}] rejected systemInstruction; falling back to inline merge.`);
      return 'retry';
    }
  }

  /**
   * Single inference generation (capability-based timeout + runtime auto-fallback for endpoints without systemInstruction support)
   */
  async generate(prompt: string, options: ProviderOptions = {}): Promise<ProviderResponse> {
    if (!this._hasApiKey && !isTestEnvironment()) {
      throw new Error("GEMINI_API_KEY is not configured. Set it via '/key gemini <YOUR_API_KEY>' or .env before calling Google models.");
    }
    const startTime = Date.now();
    let lastUsedSystemField = this._runtimeSupportsSystemInstruction;
    let lastUsedThinkingConfig = false;

    try {
      return await executeWithRetry(
        'GoogleProvider',
        this.capabilities,
        options,
        async ({ signal }) => {
          const built = this.buildRequestPayload(prompt, options, signal);
          lastUsedSystemField = built.useSystemField;
          lastUsedThinkingConfig = built.usedThinkingConfig;
          const response = await this.ai.models.generateContent(built.request);

          const text = response.text || '';
          const finishReason = response?.candidates?.[0]?.finishReason;
          if (finishReason === 'MAX_TOKENS') {
            logger.warn(`[GoogleProvider] Model [${this.modelName}] response truncated (finishReason=MAX_TOKENS).`);
          }
          const durationMs = Date.now() - startTime;
          const usageMetadata = response.usageMetadata || {};
          const tokens: ProviderTokens = {
            prompt: usageMetadata.promptTokenCount || 0,
            completion: usageMetadata.candidatesTokenCount || 0,
            total: usageMetadata.totalTokenCount || 0,
            cached: (usageMetadata as any).cachedContentTokenCount || 0,
          };

          recordProviderMetrics(tokens, durationMs);
          return {
            text,
            modelId: this.modelName,
            metrics: { durationMs, tokens },
          };
        },
        (err) => this.handleSystemInstructionFallback(err, lastUsedSystemField, lastUsedThinkingConfig)
      );
    } catch (err: any) {
      const errMsg = String(err?.message || err || '');
      const isTransientUpstream =
        err?.name === 'AbortError' ||
        /\b(500|502|503|504|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|AbortError|aborted|timed out|timeout|high demand|overloaded|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|InternalServerError|Internal error encountered/i.test(errMsg);
      if (options?.signal?.aborted) {
        logger.debug(`[GoogleProvider] Request aborted by caller signal: ${errMsg}`);
      } else if (isTransientUpstream) {
        logger.warn(`[GoogleProvider] Transient upstream error on [${this.modelName}]: ${errMsg}`);
      } else {
        logger.error(`[GoogleProvider] Inference error: ${errMsg}`, { error: err } as any);
      }
      throw err;
    }
  }

  /**
   * Real-time streaming inference generation
   */
  async generateStream(
    prompt: string,
    options: ProviderOptions = {},
    onChunk: ProviderStreamChunkCallback | null = null
  ): Promise<ProviderResponse> {
    if (typeof this.ai?.models?.generateContentStream !== 'function') {
      const res = await this.generate(prompt, options);
      if (typeof onChunk === 'function' && res.text) onChunk(res.text);
      return res;
    }

    const startTime = Date.now();
    let lastUsedSystemField = this._runtimeSupportsSystemInstruction;
    let lastUsedThinkingConfig = false;

    try {
      return await executeWithRetry(
        'GoogleProvider',
        this.capabilities,
        options,
        async ({ signal, markOutputEmitted }) => {
          const built = this.buildRequestPayload(prompt, options, signal);
          lastUsedSystemField = built.useSystemField;
          lastUsedThinkingConfig = built.usedThinkingConfig;
          const stream = await this.ai.models.generateContentStream(built.request);

          let fullText = '';
          let tokens: ProviderTokens = { prompt: 0, completion: 0, total: 0, cached: 0 };
          let lastFinishReason: string | undefined;

          for await (const chunk of stream) {
            const delta = chunk?.text || '';
            if (delta) {
              fullText += delta;
              markOutputEmitted();
              if (typeof onChunk === 'function') onChunk(delta);
            }
            if (chunk?.candidates?.[0]?.finishReason) {
              lastFinishReason = chunk.candidates[0].finishReason;
            }
            if (chunk?.usageMetadata) {
              tokens = {
                prompt: chunk.usageMetadata.promptTokenCount || tokens.prompt,
                completion: chunk.usageMetadata.candidatesTokenCount || tokens.completion,
                total: chunk.usageMetadata.totalTokenCount || tokens.total,
                cached: (chunk.usageMetadata as any).cachedContentTokenCount ?? tokens.cached ?? 0,
              };
            }
          }

          if (lastFinishReason === 'MAX_TOKENS') {
            logger.warn(`[GoogleProvider] Streamed response [${this.modelName}] truncated (finishReason=MAX_TOKENS).`);
          }
          const durationMs = Date.now() - startTime;
          recordProviderMetrics(tokens, durationMs);
          return {
            text: fullText,
            modelId: this.modelName,
            metrics: { durationMs, tokens },
          };
        },
        (err) => this.handleSystemInstructionFallback(err, lastUsedSystemField, lastUsedThinkingConfig)
      );
    } catch (err: any) {
      const errMsg = String(err?.message || err || '');
      const isTransientUpstream =
        err?.name === 'AbortError' ||
        /\b(500|502|503|504|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|AbortError|aborted|timed out|timeout|high demand|overloaded|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|InternalServerError|Internal error encountered/i.test(errMsg);
      if (options?.signal?.aborted) {
        logger.debug(`[GoogleProvider] Stream aborted by caller signal: ${errMsg}`);
      } else if (isTransientUpstream) {
        logger.warn(`[GoogleProvider] Transient upstream stream error on [${this.modelName}]: ${errMsg}`);
      } else {
        logger.error(`[GoogleProvider] Stream error: ${errMsg}`, { error: err } as any);
      }
      throw err;
    }
  }
}

export default GoogleProvider;
