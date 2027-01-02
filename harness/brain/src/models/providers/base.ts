// src/models/providers/base.ts
// Unified Model Provider Contract, Shared Timeout/Retry Execution & OpenAI-Compatible Base

import OpenAI from 'openai';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { resolveModelCapabilities, type ModelCapabilities } from '../capabilities.js';
import {
  buildOpenAiReasoningParams,
  isThinkingParamRejectedError,
  resolveEffectiveReasoningEffort,
} from '../reasoning-effort.js';
import { parseRateLimitHeaders, type ObservedRateLimits } from '../rate-limit-observer.js';

export interface ProviderTokens {
  prompt: number;
  completion: number;
  total: number;
  cached?: number;
}

export interface ProviderImageInput {
  mimeType: string;
  base64: string;
  label?: string;
}

export interface ProviderOptions {
  system?: string;
  config?: Record<string, any>;
  signal?: AbortSignal | null;
  images?: ProviderImageInput[];
  disableRetries?: boolean;
  /** Per-attempt / hop timeout budget in ms (overrides config.timeoutMs & capability default). */
  timeoutMs?: number;
}

export interface ProviderResponse {
  text: string;
  modelId: string;
  metrics: {
    durationMs: number;
    tokens: ProviderTokens;
  };
  rateLimits?: ObservedRateLimits;
}

export type ProviderStreamChunkCallback = (chunk: string) => void;

export interface ModelProvider {
  modelName: string;
  temperature: number;
  capabilities: ModelCapabilities;
  generate(prompt: string, options?: ProviderOptions): Promise<ProviderResponse>;
  generateStream?(
    prompt: string,
    options?: ProviderOptions,
    onChunk?: ProviderStreamChunkCallback | null
  ): Promise<ProviderResponse>;
}

/**
 * Combine capability-based timeout and external AbortSignal into a single AbortController.
 */
export function createAbortTimeoutContext(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): { signal: AbortSignal; cleanup: () => void } {
  const abortCtrl = new AbortController();
  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000;
  const timer = setTimeout(() => {
    abortCtrl.abort(new Error(`Inference timed out after ${safeTimeout}ms`));
  }, safeTimeout);

  const onExternalAbort = () => {
    abortCtrl.abort((externalSignal as any)?.reason || new Error('Aborted by caller'));
  };

  if (externalSignal && typeof externalSignal.addEventListener === 'function') {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: abortCtrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function parseRateLimitRetryMs(err: any): number | null {
  const msg = String(err?.message || err || '');
  const retryDelayMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryDelayMatch) {
    return Math.ceil(Number(retryDelayMatch[1]) * 1000);
  }
  const retryInMatch = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (retryInMatch) {
    return Math.ceil(Number(retryInMatch[1]) * 1000);
  }
  return null;
}

export function isTimeoutOrAbortError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const name = String(err?.name || '').toLowerCase();
  return (
    name === 'aborterror' ||
    msg.includes('abort') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  );
}

export function isTemporaryProviderError(err: any): boolean {
  if (isTimeoutOrAbortError(err)) {
    return false;
  }
  const msg = String(err?.message || err || '');
  return /\b(500|502|503|504|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|InternalServerError|Internal error encountered/i.test(
    msg
  );
}

export function isOverloadedProviderError(err: any): boolean {
  if (isTimeoutOrAbortError(err)) {
    return false;
  }
  const msg = String(err?.message || err || '');
  return /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(msg);
}

/**
 * Classifies non-retryable structural/endpoint/model-availability errors (401/403/404/410, missing model, revoked key)
 * so fallback routing can fail fast and quarantine broken entries without hardcoding model IDs.
 */
export function isPermanentModelError(err: any): boolean {
  if (isTimeoutOrAbortError(err)) {
    return false;
  }
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.statusCode || 0);
  if (status === 401 || status === 403 || status === 404 || status === 410) {
    return true;
  }
  return /\b(401|403|404|410)\b|model\s+['"`]?[^'"`\s]+['"`]?\s+not\s+found|does not exist|\bdeprecated\b|\bdecommissioned\b|API_KEY_INVALID|PERMISSION_DENIED/i.test(
    msg
  );
}

export function recordProviderMetrics(tokens: ProviderTokens, durationMs: number): void {
  logger.recordMetrics('tokens', tokens);
  logger.recordMetrics('turn_duration', durationMs);
}

/**
 * Perform capability-based maxRetries, timeoutMs, and temporary error backoff retries in one place.
 */
export async function executeWithRetry<T>(
  label: string,
  capabilities: ModelCapabilities,
  options: ProviderOptions,
  executor: (ctx: {
    attempt: number;
    signal: AbortSignal;
    isExternalAbort: () => boolean;
    markOutputEmitted: () => void;
  }) => Promise<T>,
  onError?: (err: any, attempt: number, maxRetries: number) => 'retry' | void
): Promise<T> {
  let lastError: any = null;
  let outputEmitted = false;
  const maxRetries = options.disableRetries ? 0 : Math.max(0, Number(capabilities.maxRetries ?? 1));
  const customTimeoutMs = Number(options.timeoutMs || options.config?.timeoutMs || capabilities.timeoutMs);
  const hasDeadline = Number.isFinite(customTimeoutMs) && customTimeoutMs > 0;
  const deadlineAt = hasDeadline ? Date.now() + customTimeoutMs : Infinity;

  const sleepAbortable = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject((signal as any).reason || new Error('Aborted during retry backoff'));
        return;
      }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject((signal as any)?.reason || new Error('Aborted during retry backoff'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const remainingMs = hasDeadline ? deadlineAt - Date.now() : customTimeoutMs;
    if (hasDeadline && remainingMs <= 0) {
      throw lastError || new Error(`Inference deadline exceeded (${customTimeoutMs}ms)`);
    }
    const timeoutCtx = createAbortTimeoutContext(remainingMs, options.signal);
    const isExternalAbort = () => Boolean(options.signal?.aborted);
    let onAbortReject: (() => void) | null = null;
    try {
      const execPromise = Promise.resolve().then(() =>
        executor({
          attempt,
          signal: timeoutCtx.signal,
          isExternalAbort,
          markOutputEmitted: () => {
            outputEmitted = true;
          },
        })
      );
      const abortPromise = new Promise<never>((_resolve, reject) => {
        if (timeoutCtx.signal.aborted) {
          reject((timeoutCtx.signal as any).reason || new Error(`Inference timed out after ${customTimeoutMs}ms`));
          return;
        }
        onAbortReject = () => {
          reject((timeoutCtx.signal as any).reason || new Error(`Inference timed out after ${customTimeoutMs}ms`));
        };
        timeoutCtx.signal.addEventListener('abort', onAbortReject, { once: true });
      });
      // Prevent unhandled rejection if the underlying SDK settles after timeout/abort wins the race.
      execPromise.catch(() => {});
      const result = await Promise.race([execPromise, abortPromise]);
      timeoutCtx.cleanup();
      return result;
    } catch (err: any) {
      timeoutCtx.cleanup();
      lastError = err;

      if (isExternalAbort()) {
        logger.debug(`[${label}] Request aborted by caller signal: ${err?.message || err}`);
        throw err;
      }

      // M01: Never retry internally after streaming output has already been emitted to the caller
      if (outputEmitted) {
        if (err && typeof err === 'object') {
          err.partialOutputEmitted = true;
        }
        throw err;
      }

      if (hasDeadline && Date.now() >= deadlineAt) {
        throw err;
      }

      if (onError) {
        const decision = onError(err, attempt, maxRetries);
        if (decision === 'retry' && attempt < maxRetries) {
          continue;
        }
      }

      const retryDelayMs = parseRateLimitRetryMs(err);
      const shouldSkipShortBackoff = (retryDelayMs !== null && retryDelayMs >= 5000) || isOverloadedProviderError(err);

      if (isTemporaryProviderError(err) && !shouldSkipShortBackoff && attempt < maxRetries) {
        const backoffMs = (attempt + 1) * 600;
        if (hasDeadline && Date.now() + backoffMs >= deadlineAt) {
          throw err;
        }
        const msg = String(err?.message || err);
        logger.warn(
          `[${label}] Temporary error [${msg.substring(0, 80)}] on attempt ${attempt + 1}/${maxRetries + 1}. Backing off ${backoffMs}ms...`
        );
        await sleepAbortable(backoffMs, options.signal ?? undefined);
        continue;
      }

      throw err;
    } finally {
      if (onAbortReject) {
        timeoutCtx.signal.removeEventListener('abort', onAbortReject);
      }
    }
  }

  throw lastError;
}

export interface OpenAICompatibleDefaults {
  providerLabel: string;
  apiKeyConfigKey?: string;
  apiKeyEnvVar?: string;
  baseURLConfigKey?: string;
  baseURLEnvVar?: string;
  defaultBaseURL?: string;
}

/**
 * Shared implementation for OpenAI-compatible endpoints (OpenAI, OpenRouter, Ollama, NVIDIA NIM, etc.)
 */
export class OpenAICompatibleProvider implements ModelProvider {
  public ai: OpenAI;
  public apiKey: string;
  public baseURL?: string;
  public modelName: string;
  public temperature: number;
  public capabilities: ModelCapabilities;
  protected providerLabel: string;
  private _runtimeSupportsReasoningParam: boolean = true;
  private _defaultReasoningEffort?: string;
  private _isOllama: boolean;

  constructor(_config: Record<string, any>, defaults: OpenAICompatibleDefaults = { providerLabel: 'OpenAIProvider' }) {
    this.providerLabel = defaults.providerLabel;

    const baseURL =
      _config.baseURL ||
      (defaults.baseURLConfigKey ? config.get(defaults.baseURLConfigKey) : undefined) ||
      (defaults.baseURLEnvVar ? process.env[defaults.baseURLEnvVar] : undefined) ||
      defaults.defaultBaseURL;

    const isForeignBaseUrl =
      Boolean(_config.baseURL && defaults.defaultBaseURL && _config.baseURL !== defaults.defaultBaseURL) ||
      Boolean(_config.baseURL && !defaults.defaultBaseURL && defaults.apiKeyEnvVar === 'OPENAI_API_KEY');

    const allowDefaultFallback = !_config._disableDefaultApiKeyFallback && !isForeignBaseUrl;
    const apiKey =
      _config.apiKey ||
      (allowDefaultFallback && defaults.apiKeyConfigKey ? config.get(defaults.apiKeyConfigKey) : undefined) ||
      (allowDefaultFallback && defaults.apiKeyEnvVar ? process.env[defaults.apiKeyEnvVar] : undefined) ||
      'EMPTY';

    this.apiKey = apiKey;
    this.baseURL = baseURL;
    this.capabilities = resolveModelCapabilities(_config);

    this.ai = new OpenAI({
      apiKey,
      baseURL: baseURL || undefined,
      timeout: this.capabilities.timeoutMs,
      maxRetries: 0,
    });

    this.modelName = _config.modelName;
    this.temperature = _config.temperature ?? 0.7;
    this._defaultReasoningEffort = _config.reasoningEffort;
    this._isOllama = Boolean(
      String(_config.endpoint || '').toLowerCase() === 'ollama' ||
      _config.isLocal === true ||
      /:11434(?:\/|$)/i.test(String(baseURL || ''))
    );
  }

  private buildMessages(
    prompt: string,
    system?: string,
    images?: ProviderImageInput[]
  ): OpenAI.ChatCompletionMessageParam[] {
    const messages: OpenAI.ChatCompletionMessageParam[] = [];
    const validImages = Array.isArray(images) ? images.filter((img) => img && img.base64) : [];
    const effectivePrompt =
      !this.capabilities.supportsSystemInstruction && system
        ? `${system}\n\n${prompt}`
        : prompt;

    if (system && this.capabilities.supportsSystemInstruction) {
      messages.push({ role: 'system', content: system });
    }

    if (validImages.length > 0) {
      const parts: any[] = [{ type: 'text', text: effectivePrompt }];
      for (const img of validImages) {
        const mime = img.mimeType || 'image/jpeg';
        const url = img.base64.startsWith('data:') ? img.base64 : `data:${mime};base64,${img.base64}`;
        parts.push({
          type: 'image_url',
          image_url: { url, detail: 'high' },
        });
      }
      messages.push({ role: 'user', content: parts });
    } else {
      messages.push({ role: 'user', content: effectivePrompt });
    }
    return messages;
  }

  private normalizeSdkConfig(
    customConfig: Record<string, any>,
    options: ProviderOptions = {}
  ): { timeoutMs?: number; sdkConfig: Record<string, any>; usedReasoningParam: boolean } {
    const { timeoutMs, maxTokens, reasoningEffort, ...rest } = customConfig || {};
    const sdkConfig: Record<string, any> = { ...rest };
    if (
      typeof maxTokens === 'number' &&
      sdkConfig.max_tokens === undefined &&
      sdkConfig.max_completion_tokens === undefined
    ) {
      sdkConfig.max_tokens = maxTokens;
    }
    let usedReasoningParam = false;
    if (
      this._runtimeSupportsReasoningParam &&
      sdkConfig.reasoning_effort === undefined &&
      sdkConfig.reasoning === undefined
    ) {
      let resolved = resolveEffectiveReasoningEffort({
        explicit: reasoningEffort,
        modelSetting: this._defaultReasoningEffort,
        roleHint: (options as any).roleHint || ((options as any).dollOutputCap ? 'doll' : undefined),
      });
      if (!resolved && this._isOllama && this.capabilities.supportsReasoning && this.capabilities.capacityClass === 'compact') {
        resolved = 'minimal';
      }
      const rParams = buildOpenAiReasoningParams({
        modelName: this.modelName,
        baseURL: this.baseURL,
        effort: resolved,
        supportsReasoning: this.capabilities.supportsReasoning,
        isOllama: this._isOllama,
      });
      if (Object.keys(rParams).length > 0) {
        Object.assign(sdkConfig, rParams);
        usedReasoningParam = true;
      }
    }
    return { timeoutMs, sdkConfig, usedReasoningParam };
  }

  async generate(prompt: string, options: ProviderOptions = {}): Promise<ProviderResponse> {
    const { system = '', config: customConfig = {}, images = [] } = options;
    const startTime = Date.now();
    let lastUsedReasoning = false;

    return executeWithRetry(
      this.providerLabel,
      this.capabilities,
      options,
      async ({ signal }) => {
        const { timeoutMs, sdkConfig, usedReasoningParam } = this.normalizeSdkConfig(customConfig, options);
        lastUsedReasoning = usedReasoningParam;
        const apiPromise: any = this.ai.chat.completions.create(
          {
            model: this.modelName,
            messages: this.buildMessages(prompt, system, images),
            temperature: this.temperature,
            ...sdkConfig,
          },
          { signal, ...(timeoutMs ? { timeout: timeoutMs } : {}) }
        );
        let response: any;
        let rateLimits: ObservedRateLimits | null = null;
        if (typeof apiPromise?.withResponse === 'function') {
          const wrapped = await apiPromise.withResponse();
          response = wrapped.data;
          rateLimits = parseRateLimitHeaders(wrapped.response?.headers);
        } else {
          response = await apiPromise;
        }

        const choice = response.choices[0];
        if (choice?.finish_reason === 'length') {
          logger.warn(`[${this.providerLabel}] Model [${this.modelName}] response truncated (finish_reason=length).`);
        }
        const text = choice?.message?.content || '';
        const reasoningText = String(choice?.message?.reasoning || choice?.message?.reasoning_content || '');
        if (!text.trim() && reasoningText.trim()) {
          logger.warn(
            `[${this.providerLabel}] Model [${this.modelName}] emitted reasoning tokens without final content ` +
            `(finish_reason=${choice?.finish_reason || 'unknown'}, reasoningChars=${reasoningText.length}). ` +
            `Consider increasing max_tokens or setting reasoningEffort=minimal.`
          );
        }
        const durationMs = Date.now() - startTime;
        const usage = response.usage || ({} as any);
        const tokens: ProviderTokens = {
          prompt: usage.prompt_tokens || 0,
          completion: usage.completion_tokens || 0,
          total: usage.total_tokens || 0,
          cached: usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0,
        };

        recordProviderMetrics(tokens, durationMs);
        return {
          text,
          modelId: this.modelName,
          metrics: { durationMs, tokens },
          ...(rateLimits ? { rateLimits } : {}),
        };
      },
      (err) => {
        if (lastUsedReasoning && this._runtimeSupportsReasoningParam && isThinkingParamRejectedError(err)) {
          this._runtimeSupportsReasoningParam = false;
          logger.warn(`[${this.providerLabel}] Model [${this.modelName}] rejected reasoning param; disabling and retrying.`);
          return 'retry';
        }
      }
    );
  }

  async generateStream(
    prompt: string,
    options: ProviderOptions = {},
    onChunk: ProviderStreamChunkCallback | null = null
  ): Promise<ProviderResponse> {
    const { system = '', config: customConfig = {}, images = [] } = options;
    const startTime = Date.now();
    const supportsStreamUsage = !this.baseURL || /openai\.com|openrouter\.ai/i.test(this.baseURL);
    let lastUsedReasoning = false;

    return executeWithRetry(
      this.providerLabel,
      this.capabilities,
      options,
      async ({ signal, markOutputEmitted }) => {
        const { timeoutMs, sdkConfig, usedReasoningParam } = this.normalizeSdkConfig(customConfig, options);
        lastUsedReasoning = usedReasoningParam;
        const stream = (await this.ai.chat.completions.create(
        {
          model: this.modelName,
          messages: this.buildMessages(prompt, system, images),
          temperature: this.temperature,
          ...sdkConfig,
          stream: true,
          ...(supportsStreamUsage && !(sdkConfig as any).stream_options
            ? { stream_options: { include_usage: true } }
            : {}),
        } as any,
        { signal, ...(timeoutMs ? { timeout: timeoutMs } : {}) }
      )) as unknown as AsyncIterable<any>;

      let fullText = '';
      let reasoningChars = 0;
      let tokens: ProviderTokens = { prompt: 0, completion: 0, total: 0, cached: 0 };
      let lastFinishReason: string | undefined;

      for await (const chunk of stream) {
        const delta = chunk?.choices?.[0]?.delta?.content || '';
        if (delta) {
          fullText += delta;
          markOutputEmitted();
          if (typeof onChunk === 'function') onChunk(delta);
        }
        const reasoningDelta = chunk?.choices?.[0]?.delta?.reasoning || chunk?.choices?.[0]?.delta?.reasoning_content || '';
        if (reasoningDelta) {
          reasoningChars += String(reasoningDelta).length;
        }
        if (chunk?.choices?.[0]?.finish_reason) {
          lastFinishReason = chunk.choices[0].finish_reason;
        }
        if (chunk?.usage) {
          tokens = {
            prompt: chunk.usage.prompt_tokens || tokens.prompt,
            completion: chunk.usage.completion_tokens || tokens.completion,
            total: chunk.usage.total_tokens || tokens.total,
            cached:
              (chunk.usage as any).prompt_tokens_details?.cached_tokens ??
              (chunk.usage as any).cached_tokens ??
              tokens.cached ??
              0,
          };
        }
      }

      if (lastFinishReason === 'length') {
        logger.warn(`[${this.providerLabel}] Streamed response [${this.modelName}] truncated (finish_reason=length).`);
      }
      if (!fullText.trim() && reasoningChars > 0) {
        logger.warn(
          `[${this.providerLabel}] Streamed model [${this.modelName}] emitted reasoning tokens without final content ` +
          `(finish_reason=${lastFinishReason || 'unknown'}, reasoningChars=${reasoningChars}). ` +
          `Consider increasing max_tokens or setting reasoningEffort=minimal.`
        );
      }

      const durationMs = Date.now() - startTime;
      recordProviderMetrics(tokens, durationMs);
      return {
        text: fullText,
        modelId: this.modelName,
        metrics: { durationMs, tokens },
      };
    }, (err) => {
      if (lastUsedReasoning && this._runtimeSupportsReasoningParam && isThinkingParamRejectedError(err)) {
        this._runtimeSupportsReasoningParam = false;
        logger.warn(`[${this.providerLabel}] Model [${this.modelName}] rejected reasoning param in stream; disabling and retrying.`);
        return 'retry';
      }
    });
  }
}
