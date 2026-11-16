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
    getTpmLimit?: (modelId: string) => number;
  }): string[] {
    const {
      requestedId,
      configuredFallback,
      defaultModelId,
      registeredModelIds,
      estimatedTokens,
      normalizeModelId,
      safetyHops: customSafetyHops,
      getTpmLimit,
    } = params;

    const isTpmAvailable = (id: string): boolean => {
      const limit = getTpmLimit ? getTpmLimit(id) : 0;
      if (!limit || limit <= 0) return true;
      return !this._pacer.isQuotaExceeded(id, estimatedTokens, limit);
    };

    const candidateChain: string[] = [];

    // 1차 후보 (서킷 브레이커 & TPM 선제적 한도 검사)
    if (!this._cb.isOpen(requestedId) && isTpmAvailable(requestedId)) {
      candidateChain.push(requestedId);
    } else {
      logger.warn(`[FallbackRouter] Primary model [${requestedId}] is currently cooled down or at TPM limit. Skipping to fallbacks.`);
    }

    // 2차/3차 폴백 체인 구성
    if (configuredFallback) {
      const normFb = normalizeModelId(configuredFallback);
      if (
        !candidateChain.includes(normFb) &&
        !this._cb.isOpen(normFb) &&
        registeredModelIds.includes(normFb) &&
        isTpmAvailable(normFb)
      ) {
        candidateChain.push(normFb);
      }
    }

    // 안전망 후보 (설정 파일의 safetyFallbackChain 우선, 미설정 시 defaults 폴백)
    const baseSafety =
      customSafetyHops && customSafetyHops.length > 0
        ? customSafetyHops
        : DEFAULT_SAFETY_FALLBACK_CHAIN;
    const safetyHops = [...baseSafety, defaultModelId];

    for (const hop of safetyHops) {
      const normHop = normalizeModelId(hop);
      if (
        !candidateChain.includes(normHop) &&
        !this._cb.isOpen(normHop) &&
        registeredModelIds.includes(normHop) &&
        isTpmAvailable(normHop)
      ) {
        candidateChain.push(normHop);
      }
    }

    if (candidateChain.length === 0) {
      // 모든 서킷이 차단된 경우 최후 수단으로 기본 모델 강제 시도
      candidateChain.push(defaultModelId);
    }

    return candidateChain;
  }
}

export const defaultFallbackRouter = new FallbackRouter();
export default defaultFallbackRouter;
