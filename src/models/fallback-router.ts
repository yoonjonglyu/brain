// src/models/fallback-router.ts
// Single Responsibility: Multi-Hop Fallback Mesh Routing for Model Resilience

import logger from '../infra/log/index.js';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker.js';
import tpmPacer, { TpmPacer } from './tpm-pacer.js';
import { DEFAULT_SAFETY_FALLBACK_CHAIN } from './defaults.js';

export interface FallbackRouterOptions {
  circuitBreaker?: CircuitBreaker;
  tpmPacer?: TpmPacer;
}

export class FallbackRouter {
  private _cb: CircuitBreaker;
  private _pacer: TpmPacer;

  constructor(options?: FallbackRouterOptions) {
    this._cb = options?.circuitBreaker || circuitBreaker;
    this._pacer = options?.tpmPacer || tpmPacer;
  }

  buildCandidateChain(params: {
    requestedId: string;
    configuredFallback?: string;
    defaultModelId: string;
    registeredModelIds: string[];
    estimatedTokens: number;
    normalizeModelId: (id: string) => string;
    safetyHops?: string[];
    extraFallbackHops?: string[];
    getTpmLimit?: (modelId: string) => number;
    requiresVision?: boolean;
    supportsVision?: (modelId: string) => boolean;
    getContextWindow?: (modelId: string) => number;
    isModelAvailable?: (modelId: string) => boolean;
  }): string[] {
    const {
      requestedId,
      configuredFallback,
      defaultModelId,
      registeredModelIds,
      estimatedTokens,
      normalizeModelId,
      safetyHops: customSafetyHops,
      extraFallbackHops,
      getTpmLimit,
      requiresVision = false,
      supportsVision,
      getContextWindow,
      isModelAvailable,
    } = params;

    const tpmCheckCache = new Map<string, boolean>();
    const isTpmAvailable = (id: string): boolean => {
      if (tpmCheckCache.has(id)) {
        return tpmCheckCache.get(id)!;
      }
      const limit = getTpmLimit ? getTpmLimit(id) : 0;
      const available = !limit || limit <= 0 ? true : !this._pacer.isQuotaExceeded(id, estimatedTokens, limit);
      tpmCheckCache.set(id, available);
      return available;
    };

    const isCapable = (id: string): boolean => {
      if (isModelAvailable && !isModelAvailable(id)) {
        return false;
      }
      if (requiresVision && supportsVision && supportsVision(id) === false) {
        return false;
      }
      if (estimatedTokens > 0 && getContextWindow) {
        const cw = getContextWindow(id);
        if (cw > 0 && cw < estimatedTokens) return false;
      }
      return true;
    };

    const candidateChain: string[] = [];
    const evaluatedIds = new Set<string>();

    // 1st candidate (circuit breaker & proactive TPM quota check)
    evaluatedIds.add(requestedId);
    if (!this._cb.isOpen(requestedId) && isTpmAvailable(requestedId) && isCapable(requestedId)) {
      candidateChain.push(requestedId);
    } else {
      logger.warn(`[FallbackRouter] Primary model [${requestedId}] is cooled down, at TPM limit, or ineligible for request constraints. Skipping to fallbacks.`);
    }

    // Build 2nd/3rd fallback chain
    if (configuredFallback) {
      const normFb = normalizeModelId(configuredFallback);
      if (!evaluatedIds.has(normFb)) {
        evaluatedIds.add(normFb);
        if (
          !candidateChain.includes(normFb) &&
          !this._cb.isOpen(normFb) &&
          registeredModelIds.includes(normFb) &&
          isTpmAvailable(normFb) &&
          isCapable(normFb)
        ) {
          candidateChain.push(normFb);
        }
      }
    }

    // Safety net candidates (prioritize safetyFallbackChain from config, fallback to defaults if unset)
    const baseSafety =
      customSafetyHops && customSafetyHops.length > 0
        ? customSafetyHops
        : DEFAULT_SAFETY_FALLBACK_CHAIN;
    const safetyHops = [...baseSafety, defaultModelId, ...(extraFallbackHops || [])];

    for (const hop of safetyHops) {
      const normHop = normalizeModelId(hop);
      if (evaluatedIds.has(normHop)) continue;
      evaluatedIds.add(normHop);
      if (
        !candidateChain.includes(normHop) &&
        !this._cb.isOpen(normHop) &&
        registeredModelIds.includes(normHop) &&
        isTpmAvailable(normHop) &&
        isCapable(normHop)
      ) {
        candidateChain.push(normHop);
      }
    }

    if (candidateChain.length === 0) {
      // Force default or requested model as a last resort if all circuits are open
      candidateChain.push(registeredModelIds.includes(defaultModelId) ? defaultModelId : requestedId);
    } else if (candidateChain.length > 1) {
      // Health-sticky ordering: if primary has active overload penalty (>=100), prefer healthier candidates first
      const primaryPenalty = this._cb.getHealthPenalty(candidateChain[0]);
      if (primaryPenalty >= 100) {
        candidateChain.sort((a, b) => this._cb.getHealthPenalty(a) - this._cb.getHealthPenalty(b));
        logger.info(
          `[FallbackRouter] Health-sticky reroute: favoring [${candidateChain[0]}] over penalized primary (penalty=${primaryPenalty}).`
        );
      }
    }

    return candidateChain;
  }
}

export const defaultFallbackRouter = new FallbackRouter();
export default defaultFallbackRouter;
