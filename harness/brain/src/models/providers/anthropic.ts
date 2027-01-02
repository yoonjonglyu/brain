// src/models/providers/anthropic.ts
import { parseRateLimitHeaders } from '../rate-limit-observer.js';
// Native Anthropic Messages API Provider (/v1/messages) with Prompt Caching & SSE Streaming

import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { resolveModelCapabilities, type ModelCapabilities } from '../capabilities.js';
import {
  buildAnthropicThinkingParams,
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

export class AnthropicProvider implements ModelProvider {
  public apiKey: string;
  public baseURL: string;
  public modelName: string;
  public temperature: number;
  public maxTokens: number;
  public capabilities: ModelCapabilities;
  private _runtimeSupportsThinkingParam: boolean = true;
  private _defaultReasoningEffort?: string;

  constructor(_config: Record<string, any>) {
    this.apiKey =
      _config.apiKey ||
      config.get('keys.anthropic') ||
      process.env.ANTHROPIC_API_KEY ||
      '';
    this.baseURL = String(
      _config.baseURL ||
        config.get('anthropic.baseURL') ||
        process.env.ANTHROPIC_BASE_URL ||
        'https://api.anthropic.com'
    ).replace(/\/+$/, '');
    this.modelName = _config.modelName || 'claude-3-7-sonnet-latest';
    this.temperature = _config.temperature ?? 0.7;
    this.maxTokens = _config.maxTokens ?? 4096;
    this.capabilities = resolveModelCapabilities(_config);
    this._defaultReasoningEffort = _config.reasoningEffort;
  }

  private buildRequestBody(
    prompt: string,
    options: ProviderOptions,
    stream: boolean
  ): { body: Record<string, any>; usedThinking: boolean } {
    const { system = '', config: customConfig = {}, images = [] } = options;
    const validImages = Array.isArray(images) ? images.filter((img) => img && img.base64) : [];
    const userContent: any =
      validImages.length > 0
        ? [
            ...validImages.map((img) => ({
              type: 'image',
              source: {
                type: 'base64',
                media_type: img.mimeType || 'image/jpeg',
                data: img.base64.replace(/^data:[^;]+;base64,/, ''),
              },
            })),
            { type: 'text', text: prompt },
          ]
        : prompt;

    const baseMaxTokens = customConfig.maxTokens || customConfig.max_tokens || this.maxTokens;
    const body: Record<string, any> = {
      model: this.modelName,
      max_tokens: baseMaxTokens,
      temperature: customConfig.temperature ?? this.temperature,
      messages: [{ role: 'user', content: userContent }],
      stream,
    };

    let usedThinking = false;
    if (this._runtimeSupportsThinkingParam && customConfig.thinking === undefined) {
      const resolved = resolveEffectiveReasoningEffort({
        explicit: customConfig.reasoningEffort,
        modelSetting: this._defaultReasoningEffort,
        roleHint: (options as any).roleHint || ((options as any).dollOutputCap ? 'doll' : undefined),
      });
      const tParams = buildAnthropicThinkingParams({
        modelName: this.modelName,
        effort: resolved,
        maxTokens: baseMaxTokens,
        supportsReasoning: this.capabilities.supportsReasoning,
      });
      if (tParams.thinking) {
        body.thinking = tParams.thinking;
        if (tParams.maxTokens) body.max_tokens = tParams.maxTokens;
        if (tParams.forceTemperatureOne) body.temperature = 1;
        usedThinking = true;
      }
    }

    if (system && system.trim().length > 0) {
      // Automatically apply Anthropic Prompt Caching (ephemeral) for long system prompts
      if (system.length >= 1024 && customConfig.cacheSystem !== false) {
        body.system = [
          {
            type: 'text',
            text: system,
            cache_control: { type: 'ephemeral' },
          },
        ];
      } else {
        body.system = system;
      }
    }

    return { body, usedThinking };
  }

  private buildHeaders(): Record<string, string> {
    if (!this.apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured.');
    }
    return {
      'content-type': 'application/json',
      'x-api-key': this.apiKey,
      'anthropic-version': '2023-06-01',
    };
  }

  async generate(
    prompt: string,
    options: ProviderOptions = {}
  ): Promise<ProviderResponse> {
    const startTime = Date.now();
    let lastUsedThinking = false;
    return executeWithRetry('AnthropicProvider', this.capabilities, options, async ({ signal }) => {
      const built = this.buildRequestBody(prompt, options, false);
      lastUsedThinking = built.usedThinking;
      const res = await fetch(`${this.baseURL}/v1/messages`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(built.body),
        signal,
      });

      const rateLimits = parseRateLimitHeaders(res.headers);
      if (!res.ok) {
        let msg = `Anthropic API HTTP ${res.status}`;
        try {
          const rawBody = await res.text();
          const parsed = JSON.parse(rawBody);
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {}
        const err: any = new Error(msg);
        err.status = res.status;
        err.headers = res.headers;
        throw err;
      }

      const data: any = await res.json();
      if (data?.stop_reason === 'max_tokens') {
        logger.warn(`[AnthropicProvider] Model [${this.modelName}] response truncated (stop_reason=max_tokens).`);
      }

      const textBlocks = Array.isArray(data.content)
        ? data.content.filter((b: any) => b.type === 'text').map((b: any) => b.text || '')
        : [];
      const text = textBlocks.join('');
      const durationMs = Date.now() - startTime;

      const usage = data.usage || {};
      const promptTokens =
        (usage.input_tokens || 0) +
        (usage.cache_read_input_tokens || 0) +
        (usage.cache_creation_input_tokens || 0);
      const completionTokens = usage.output_tokens || 0;
      const cachedTokens = usage.cache_read_input_tokens || 0;
      const tokens: ProviderTokens = {
        prompt: promptTokens,
        completion: completionTokens,
        cached: cachedTokens,
        total: promptTokens + completionTokens,
      };

      recordProviderMetrics(tokens, durationMs);

      return {
        text,
        modelId: this.modelName,
        metrics: {
          durationMs,
          tokens,
        },
        ...(rateLimits ? { rateLimits } : {}),
      };
    }, (err) => {
      if (lastUsedThinking && this._runtimeSupportsThinkingParam && isThinkingParamRejectedError(err)) {
        this._runtimeSupportsThinkingParam = false;
        logger.warn(`[AnthropicProvider] Model [${this.modelName}] rejected thinking param; disabling and retrying.`);
        return 'retry';
      }
    });
  }

  async generateStream(
    prompt: string,
    options: ProviderOptions = {},
    onChunk: ProviderStreamChunkCallback | null = null
  ): Promise<ProviderResponse> {
    const startTime = Date.now();
    let lastUsedThinking = false;
    return executeWithRetry('AnthropicProvider', this.capabilities, options, async ({ signal, markOutputEmitted }) => {
      const built = this.buildRequestBody(prompt, options, true);
      lastUsedThinking = built.usedThinking;
      const res = await fetch(`${this.baseURL}/v1/messages`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(built.body),
        signal,
      });

      const rateLimits = parseRateLimitHeaders(res.headers);
      if (!res.ok || !res.body) {
        let errMsg = `Anthropic stream HTTP ${res.status}`;
        try {
          const errData: any = await res.json();
          if (errData?.error?.message) errMsg = errData.error.message;
        } catch {}
        const err: any = new Error(errMsg);
        err.status = res.status;
        err.headers = res.headers;
        throw err;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let fullText = '';
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedTokens = 0;
      let stopReason: string | undefined;
      let currentEventType = '';
      let receivedTerminal = false;

      const processLine = (rawLine: string) => {
        const line = rawLine.trimEnd();
        if (!line) {
          currentEventType = '';
          return;
        }
        if (line.startsWith('event:')) {
          currentEventType = line.slice(6).trim();
          return;
        }
        if (!line.startsWith('data:')) return;
        const payload = line.slice(5).trim();
        if (!payload) return;
        if (payload === '[DONE]') {
          receivedTerminal = true;
          return;
        }

        let evt: any;
        try {
          evt = JSON.parse(payload);
        } catch (parseErr: any) {
          const err: any = new Error(`Malformed Anthropic SSE JSON payload: ${parseErr?.message || parseErr}`);
          err.isMalformedSse = true;
          throw err;
        }

        if (currentEventType === 'error' || evt?.type === 'error') {
          const msg = evt?.error?.message || evt?.message || 'Unknown Anthropic SSE error';
          const err: any = new Error(`Anthropic stream error: ${msg}`);
          err.errorType = evt?.error?.type;
          throw err;
        }

        if (evt.type === 'message_start' && evt.message?.usage) {
          inputTokens =
            (evt.message.usage.input_tokens || 0) +
            (evt.message.usage.cache_read_input_tokens || 0) +
            (evt.message.usage.cache_creation_input_tokens || 0);
          cachedTokens = evt.message.usage.cache_read_input_tokens || 0;
        } else if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
          const deltaText = evt.delta.text || '';
          if (deltaText) {
            fullText += deltaText;
            markOutputEmitted();
            // Do NOT swallow callback exceptions inside SSE parsing
            if (typeof onChunk === 'function') onChunk(deltaText);
          }
        } else if (evt.type === 'message_delta') {
          if (evt.usage) {
            outputTokens = evt.usage.output_tokens || outputTokens;
          }
          if (evt.delta?.stop_reason) {
            stopReason = evt.delta.stop_reason;
          }
        } else if (evt.type === 'message_stop') {
          receivedTerminal = true;
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          processLine(line);
        }
      }

      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }

      if (!receivedTerminal && !stopReason) {
        const err: any = new Error('Anthropic SSE stream terminated prematurely without message_stop (abnormal EOF)');
        err.isAbnormalEof = true;
        throw err;
      }

      if (stopReason === 'max_tokens') {
        logger.warn(`[AnthropicProvider] Streamed response [${this.modelName}] truncated (stop_reason=max_tokens).`);
      }

      const durationMs = Date.now() - startTime;
      const tokens: ProviderTokens = {
        prompt: inputTokens,
        completion: outputTokens,
        cached: cachedTokens,
        total: inputTokens + outputTokens,
      };
      recordProviderMetrics(tokens, durationMs);

      return {
        text: fullText,
        modelId: this.modelName,
        metrics: {
          durationMs,
          tokens,
        },
      };
    }, (err) => {
      if (lastUsedThinking && this._runtimeSupportsThinkingParam && isThinkingParamRejectedError(err)) {
        this._runtimeSupportsThinkingParam = false;
        logger.warn(`[AnthropicProvider] Model [${this.modelName}] rejected thinking param in stream; disabling and retrying.`);
        return 'retry';
      }
    });
  }
}

export default AnthropicProvider;
