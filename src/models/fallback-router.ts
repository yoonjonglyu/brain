// src/models/fallback-router.ts
// Single Responsibility: Multi-Hop Fallback Mesh Routing for Model Resilience

import logger from '../infra/log';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker';
import tpmPacer, { TpmPacer } from './tpm-pacer';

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
  }): string[] {
    const {
      requestedId,
      configuredFallback,
      defaultModelId,
      registeredModelIds,
      estimatedTokens,
      normalizeModelId,
      safetyHops: customSafetyHops,
    } = params;

    const candidateChain: string[] = [];

    // 1차 후보 (서킷 브레이커 & TPM 선제적 한도 검사)
    if (!this._cb.isOpen(requestedId) && !this._pacer.isQuotaExceeded(requestedId, estimatedTokens)) {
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
        registeredModelIds.includes(normFb)
      ) {
        candidateChain.push(normFb);
      }
    }

    // 안전망 후보 (선언적 safetyHops 또는 기본값)
    const safetyHops = (customSafetyHops && customSafetyHops.length > 0)
      ? [...customSafetyHops, defaultModelId]
      : ['gemini-3.8-flash', 'gemma-4-31b', defaultModelId];

    for (const hop of safetyHops) {
      const normHop = normalizeModelId(hop);
      if (
        !candidateChain.includes(normHop) &&
        !this._cb.isOpen(normHop) &&
        registeredModelIds.includes(normHop)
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

