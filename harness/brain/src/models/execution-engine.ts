// src/models/execution-engine.ts
// Extracted ModelManager candidate preparation, usage finalization, multi-hop fallback generate/stream, and failure recording

import logger from '../infra/log/index.js';
import config from '../infra/config/index.js';
import { isTestEnvironment } from '../infra/paths.js';
import type { CircuitBreaker } from './circuit-breaker.js';
import type { TpmPacer } from './tpm-pacer.js';
import type { FallbackRouter } from './fallback-router.js';
import type { ModelCapabilities } from './capabilities.js';
import { parseRateLimitHeaders } from './rate-limit-observer.js';
import {
  isOverloadedProviderError,
  isPermanentModelError,
  isTemporaryProviderError,
  isTimeoutOrAbortError,
  parseRateLimitRetryMs,
} from './providers/base.js';
import { estimateModelTokens, getModelCostHooks } from './runtime-hooks.js';
import modelHealthStore, {
  extractHttpStatusCode,
  isAccountUnavailableError,
  isNonChatModelError,
} from './model-health.js';

export interface PrepareExecutionContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  activeModelId: string;
  defaultModelId: string;
  safetyFallbackChain: string[];
  fallbackRouter: FallbackRouter;
  normalizeModelId(id?: string | null): string;
  isChatModel(id: string): boolean;
  isModelEndpointConfigured(id: string, includeLocal: boolean): boolean;
  isModelAutoRoutingEligible(id: string): boolean;
  isFallbackProviderAllowed(requestedId: string, candidateId: string): boolean;
  buildDynamicFallbackHops(requestedId: string): string[];
  getEffectiveTpmLimit(id: string): number;
  getEffectiveRpmLimit(id: string): number;
  getModelCapabilities(id: string): ModelCapabilities;
  isModelVendorAvailable(id: string): boolean;
  getModelTrustTier(id: string): number;
}

export function prepareModelExecution(
  ctx: PrepareExecutionContext,
  prompt: string,
  options: any
): { requestedId: string; candidateChain: string[] } {
  let requestedId = ctx.normalizeModelId(options?.modelOverride || options?.model || ctx.activeModelId);
  const excludedIds = Array.isArray(options?.excludeModelIds) ? new Set<string>(options.excludeModelIds.map(String)) : null;
  const configuredAvailable = Array.from(ctx.models.keys()).filter(
    (id) =>
      ctx.isChatModel(id) &&
      ctx.isModelEndpointConfigured(id, false) &&
      ctx.isModelAutoRoutingEligible(id) &&
      ctx.isFallbackProviderAllowed(requestedId, id) &&
      (!excludedIds || !excludedIds.has(id))
  );
  const guardCandidates =
    configuredAvailable.length > 0
      ? configuredAvailable
      : Array.from(ctx.models.keys()).filter((id) => ctx.isChatModel(id) && ctx.isFallbackProviderAllowed(requestedId, id));
  const costHooks = getModelCostHooks();
  if (costHooks) {
    const guard = costHooks.checkBudgetGuard(requestedId, guardCandidates);
    if (!guard.allowed) {
      throw new Error(`Budget Guardrail Blocked: ${guard.reason}`);
    }
    if (guard.downgradeModelId) {
      if (!ctx.isFallbackProviderAllowed(requestedId, guard.downgradeModelId)) {
        throw new Error('Budget guard cannot switch providers without explicit permission.');
      }
      requestedId = guard.downgradeModelId;
    }
  }
  const imageCount = Array.isArray(options?.images) ? options.images.filter((img: any) => img && img.base64).length : 0;
  const outputReserve = Math.max(
    512,
    Number(
      options?.config?.maxTokens ||
        options?.config?.max_tokens ||
        options?.config?.max_completion_tokens ||
        options?.config?.maxOutputTokens ||
        1024
    ) || 1024
  );
  const estimatedInputTokens =
    estimateModelTokens(prompt) +
    estimateModelTokens(options?.system || '') +
    imageCount * 1024;
  const estimatedTokens = estimatedInputTokens + outputReserve;

  const candidateChain = ctx.fallbackRouter.buildCandidateChain({
    requestedId,
    configuredFallback: ctx.modelSettings[requestedId]?.fallback,
    defaultModelId: ctx.defaultModelId,
    registeredModelIds: Array.from(ctx.models.keys()),
    estimatedTokens,
    normalizeModelId: (id) => ctx.normalizeModelId(id),
    safetyHops: ctx.safetyFallbackChain,
    extraFallbackHops: ctx.buildDynamicFallbackHops(requestedId),
    getTpmLimit: (id) => ctx.getEffectiveTpmLimit(id),
    getRpmLimit: (id) => ctx.getEffectiveRpmLimit(id),
    requiresVision: imageCount > 0,
    supportsVision: (id) => ctx.getModelCapabilities(id).supportsVision,
    getContextWindow: (id) => Number(ctx.modelSettings[id]?.contextWindow || 0),
    isModelAvailable: (id) => ctx.isModelVendorAvailable(id) && (!excludedIds || !excludedIds.has(id)),
    isFallbackEligible: (id) =>
      ctx.isModelAutoRoutingEligible(id) &&
      ctx.isFallbackProviderAllowed(requestedId, id) &&
      (!excludedIds || !excludedIds.has(id)),
    isChatModel: (id) => ctx.isChatModel(id),
    getTrustTier: (id) => ctx.getModelTrustTier(id),
  });
  const fittingChain = candidateChain.filter((id) => {
    const win = Number(ctx.modelSettings[id]?.contextWindow || 0);
    return win <= 0 || estimatedTokens <= win;
  });
  const effectiveChain = fittingChain.length > 0 ? fittingChain : candidateChain;
  if (effectiveChain.length === 0) {
    throw new Error(`No eligible model for '${requestedId}'. Check provider, capability, quota and fallback settings.`);
  }
  if (fittingChain.length === 0) {
    const maxWin = Math.max(...candidateChain.map((id) => Number(ctx.modelSettings[id]?.contextWindow || 0)));
    if (maxWin > 0 && estimatedInputTokens > maxWin) {
      throw new Error(
        `ContextWindowExceededError: Estimated input (${estimatedInputTokens} tokens, +${outputReserve} reserve) exceeds maximum candidate context window (${maxWin} tokens).`
      );
    }
  }
  return { requestedId, candidateChain: effectiveChain };
}

export interface FinalizeUsageContext {
  setLastUsage(usage: { prompt: number; completion: number; total: number }): void;
  recordTpmUsage(modelId: string, tokens: number): void;
}

export async function finalizeModelUsage(
  ctx: FinalizeUsageContext,
  modelId: string,
  prompt: string,
  options: any,
  res: any
): Promise<string> {
  let text = '';
  let tokens = null;

  if (typeof res === 'string') {
    text = res;
  } else if (res && typeof res === 'object') {
    text = typeof res.text === 'string' ? res.text : JSON.stringify(res);
    tokens = res.metrics?.tokens || res.tokens || null;
  }

  // Normalize token metrics (use model-provided counts or injected/heuristic estimates)
  const promptTokens = tokens && tokens.prompt ? tokens.prompt : estimateModelTokens(prompt + (options?.system || ''));
  const completionTokens = tokens && tokens.completion ? tokens.completion : estimateModelTokens(text);
  const totalTokens = tokens && tokens.total ? tokens.total : promptTokens + completionTokens;

  const normalizedUsage = {
    prompt: promptTokens,
    completion: completionTokens,
    total: totalTokens,
  };
  ctx.setLastUsage(normalizedUsage);
  if (options?._callMeta && typeof options._callMeta === 'object') {
    options._callMeta.modelId = modelId;
    options._callMeta.usage = normalizedUsage;
  }

  // Record actual consumed tokens (prompt + completion) in TPM tracker, observed provider rate limits, and CostLedger
  ctx.recordTpmUsage(modelId, totalTokens);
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

export interface ExecutionLoopContext {
  models: Map<string, any>;
  prepareExecutionWithMeta(prompt: string, options: any): { requestedId: string; candidateChain: string[] };
  getEffectiveTimeoutMs(modelId: string, isFallbackHop: boolean, remainingBudgetMs: number): number;
  invokeModel(modelId: string, prompt: string, options: any): Promise<any>;
  finalizeUsage(modelId: string, prompt: string, options: any, res: any): Promise<string>;
  recordSuccess(modelId: string, durationMs: number): void;
  recordFailure(modelId: string, err?: any): void;
}

export async function executeGenerateWithFallback(
  ctx: ExecutionLoopContext,
  prompt: string,
  options: any = { system: '', config: {}, modelOverride: null }
) {
  const prepared = ctx.prepareExecutionWithMeta(prompt, options);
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
    const hopTimeoutMs = ctx.getEffectiveTimeoutMs(currentModelId, i > 0, remainingMs);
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
      const result = await ctx.invokeModel(currentModelId, prompt, hopOptions);
      ctx.recordSuccess(currentModelId, Date.now() - startTime);
      if (i > 0) {
        logger.info(`[ModelManager] Fallback hop ${i} succeeded using model: [${currentModelId}]`);
      }
      return result;
    } catch (err: any) {
      lastError = err;
      if (options?.signal?.aborted) {
        throw err;
      }
      ctx.recordFailure(currentModelId, err);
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
        const recoveryResult = await ctx.invokeModel(retryModelId, prompt, {
          ...options,
          timeoutMs: ctx.getEffectiveTimeoutMs(retryModelId, true, Math.max(5000, turnDeadline - Date.now())),
        });
        ctx.recordSuccess(retryModelId, Date.now() - retryStart);
        return recoveryResult;
      } catch (retryErr: any) {
        ctx.recordFailure(retryModelId, retryErr);
        if (!firstTransientError && !isPermanentModelError(retryErr)) {
          firstTransientError = retryErr;
        }
        logger.warn(`[ModelManager] Recovery retry failed on [${retryModelId}]: ${retryErr?.message || retryErr}`);
      }
    }
  }

  throw firstTransientError || lastError;
}

export async function executeStreamWithFallback(
  ctx: ExecutionLoopContext,
  prompt: string,
  options: any = { system: '', config: {}, modelOverride: null, signal: null },
  onChunk: any = null
) {
  const { requestedId, candidateChain } = ctx.prepareExecutionWithMeta(prompt, options);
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
  const trackedChunkCb =
    typeof onChunk === 'function'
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
    const hopTimeoutMs = ctx.getEffectiveTimeoutMs(currentModelId, i > 0, remainingMs);
    const hopOptions = {
      ...options,
      timeoutMs: Math.min(options?.timeoutMs || hopTimeoutMs, hopTimeoutMs),
    };
    const startTime = Date.now();
    try {
      const provider = ctx.models.get(currentModelId);
      if (!provider) throw new Error(`Model [${currentModelId}] missing.`);
      if (i > 0) {
        logger.info(`[ModelManager] Fallback stream hop ${i}/${candidateChain.length - 1}: [${currentModelId}] (budget=${hopOptions.timeoutMs}ms)`);
        logger.recordMetrics('model_fallback');
      }
      if (typeof provider.generateStream === 'function') {
        const result = await provider.generateStream(prompt, hopOptions, trackedChunkCb);
        await ctx.finalizeUsage(currentModelId, prompt, hopOptions, result);
        ctx.recordSuccess(currentModelId, Date.now() - startTime);
        return result;
      }
      const text = await ctx.invokeModel(currentModelId, prompt, hopOptions);
      if (trackedChunkCb) trackedChunkCb(text);
      ctx.recordSuccess(currentModelId, Date.now() - startTime);
      return { text, modelId: currentModelId, metrics: { durationMs: Date.now() - startTime } };
    } catch (err: any) {
      lastError = err;
      if (options?.signal?.aborted || emittedAnyChunk) {
        throw err;
      }
      ctx.recordFailure(currentModelId, err);
      logger.warn(`[ModelManager] Stream failed on [${currentModelId}]: ${err.message}`);
    }
  }

  throw lastError;
}

export function recordModelFailure(
  circuitBreaker: CircuitBreaker,
  tpmPacer: TpmPacer,
  modelId: string,
  err?: any
): void {
  const msg = String(err?.message || err || '');
  const status = extractHttpStatusCode(err);
  if (isAccountUnavailableError(err)) {
    modelHealthStore.markStatus(modelId, 'account_unavailable', msg.slice(0, 160), true);
    circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), 24 * 60 * 60 * 1000, status);
    return;
  }
  if (isNonChatModelError(err)) {
    modelHealthStore.markStatus(modelId, 'non_chat', msg.slice(0, 160), true);
    circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), 24 * 60 * 60 * 1000, status);
    return;
  }
  if (isPermanentModelError(err)) {
    circuitBreaker.recordPermanentFailure(modelId, msg.slice(0, 80), undefined, status);
    return;
  }
  const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('ResourceExhausted');
  if (isRateLimit) {
    const headerLimits = parseRateLimitHeaders(err?.headers || err?.response?.headers);
    if (headerLimits) {
      modelHealthStore.recordObservedRateLimits(modelId, headerLimits);
    } else {
      modelHealthStore.recordAimdRateLimit(modelId, tpmPacer.getConsumedTpm(modelId));
    }
    const retryMs = parseRateLimitRetryMs(err) ?? headerLimits?.retryAfterMs ?? null;
    circuitBreaker.recordRateLimit(modelId, retryMs);
    return;
  }
  if (isOverloadedProviderError(err)) {
    circuitBreaker.recordOverload(modelId, 30000);
    return;
  }
  if (isTimeoutOrAbortError(err)) {
    circuitBreaker.recordFailure(modelId, status);
    circuitBreaker.recordOverload(modelId, 20000);
    return;
  }
  circuitBreaker.recordFailure(modelId, status);
}
