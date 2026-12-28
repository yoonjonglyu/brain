// src/models/fallback-router.ts
// Single Responsibility: Multi-Hop Fallback Mesh Routing for Model Resilience
// Enforces invariants:
// 1. CLOSED healthy models strictly outrank degraded CLOSED models and HALF_OPEN probes.
// 2. HALF_OPEN probes are NEVER health-sticky promoted over any healthy/degraded CLOSED candidate.
// 3. Fallback pool eligibility (isFallbackEligible) separates unverified catalog entries from active fallbacks.

import logger from '../infra/log/index.js';
import circuitBreaker, { CircuitBreaker } from './circuit-breaker.js';
import tpmPacer, { TpmPacer } from './tpm-pacer.js';
import { DEFAULT_SAFETY_FALLBACK_CHAIN } from './defaults.js';
import modelHealthStore from './model-health.js';

export interface FallbackRouterOptions {
  circuitBreaker?: CircuitBreaker;
  tpmPacer?: TpmPacer;
  halfOpenProbeIntervalMs?: number;
  getHalfOpenProbeAt?: (modelId: string) => number | null;
  recordHalfOpenProbe?: (modelId: string, ts: number) => void;
  clearHalfOpenProbe?: (modelId: string) => void;
  persistHalfOpenProbes?: boolean;
}

const DEFAULT_HALF_OPEN_PROBE_INTERVAL_MS = 10 * 60 * 1000;

export class FallbackRouter {
  private _cb: CircuitBreaker;
  private _pacer: TpmPacer;
  private _halfOpenProbeIntervalMs: number;
  private _halfOpenLastSeenAt = new Map<string, number>();
  private _getPersistedHalfOpenProbeAt?: (modelId: string) => number | null;
  private _recordPersistedHalfOpenProbe?: (modelId: string, ts: number) => void;
  private _clearPersistedHalfOpenProbe?: (modelId: string) => void;

  constructor(options?: FallbackRouterOptions) {
    this._cb = options?.circuitBreaker || circuitBreaker;
    this._pacer = options?.tpmPacer || tpmPacer;
    this._halfOpenProbeIntervalMs = options?.halfOpenProbeIntervalMs ?? DEFAULT_HALF_OPEN_PROBE_INTERVAL_MS;
    const useStore =
      options?.persistHalfOpenProbes === true ||
      (options?.persistHalfOpenProbes !== false && !options?.circuitBreaker);
    this._getPersistedHalfOpenProbeAt = options?.getHalfOpenProbeAt
      ?? (useStore ? (id) => modelHealthStore.getHalfOpenProbeAt(id) : undefined);
    this._recordPersistedHalfOpenProbe = options?.recordHalfOpenProbe
      ?? (useStore ? (id, ts) => modelHealthStore.recordHalfOpenProbe(id, ts) : undefined);
    this._clearPersistedHalfOpenProbe = options?.clearHalfOpenProbe
      ?? (useStore ? (id) => modelHealthStore.clearHalfOpenProbe(id) : undefined);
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
    getRpmLimit?: (modelId: string) => number;
    requiresVision?: boolean;
    supportsVision?: (modelId: string) => boolean;
    isChatModel?: (modelId: string) => boolean;
    getContextWindow?: (modelId: string) => number;
    isModelAvailable?: (modelId: string) => boolean;
    isFallbackEligible?: (modelId: string) => boolean;
    getTrustTier?: (modelId: string) => number;
    /** When false (read-only preview/routing check), do not consume or clear HALF_OPEN probe timestamps. */
    commitProbe?: boolean;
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
      getRpmLimit,
      requiresVision = false,
      supportsVision,
      isChatModel,
      getContextWindow,
      isModelAvailable,
      isFallbackEligible,
      getTrustTier,
      commitProbe = true,
    } = params;

    const quotaCheckCache = new Map<string, boolean>();
    const isTpmAvailable = (id: string): boolean => {
      if (quotaCheckCache.has(id)) {
        return quotaCheckCache.get(id)!;
      }
      const tpmLimit = getTpmLimit ? getTpmLimit(id) : 0;
      const rpmLimit = getRpmLimit ? getRpmLimit(id) : 0;
      const available =
        (!tpmLimit || tpmLimit <= 0) && (!rpmLimit || rpmLimit <= 0)
          ? true
          : !this._pacer.isQuotaExceeded(id, estimatedTokens, tpmLimit, rpmLimit);
      quotaCheckCache.set(id, available);
      return available;
    };

    const isCapable = (id: string, isPrimaryRequest: boolean): boolean => {
      if (isModelAvailable && !isModelAvailable(id)) {
        return false;
      }
      if (isChatModel && !isChatModel(id)) {
        return false;
      }
      if (!isPrimaryRequest && isFallbackEligible && !isFallbackEligible(id)) {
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

    // 1st candidate: explicit requested model (allowed even if unverified, unless unavailable/open/TPM exceeded)
    evaluatedIds.add(requestedId);
    if (!this._cb.isOpen(requestedId) && isTpmAvailable(requestedId) && isCapable(requestedId, true)) {
      candidateChain.push(requestedId);
    } else {
      logger.warn(
        `[FallbackRouter] Primary model [${requestedId}] is cooled down, at TPM limit, or ineligible for request constraints. Skipping to fallbacks.`
      );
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
          isCapable(normFb, false)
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
    const safetyHops = [defaultModelId, ...(extraFallbackHops || []), ...baseSafety];

    for (const hop of safetyHops) {
      const normHop = normalizeModelId(hop);
      if (evaluatedIds.has(normHop)) continue;
      evaluatedIds.add(normHop);
      if (
        !candidateChain.includes(normHop) &&
        !this._cb.isOpen(normHop) &&
        registeredModelIds.includes(normHop) &&
        isTpmAvailable(normHop) &&
        isCapable(normHop, false)
      ) {
        candidateChain.push(normHop);
      }
    }

    // An empty candidate chain is an explicit policy/capability failure; never force
    // a model that was rejected above (e.g. disabled provider or missing vision).
    if (candidateChain.length > 1) {
      const originalFirst = candidateChain[0];
      const firstPenalty = this._cb.getHealthPenalty(originalFirst);
      const firstIsHalfOpen = this._cb.isHalfOpen(originalFirst);
      const hasClosedCandidate = candidateChain.some((id) => !this._cb.isHalfOpen(id) && !this._cb.isOpen(id));

      // Prevent permanent HALF_OPEN starvation for transient-overload primaries:
      // Keep CLOSED ahead immediately after cooldown, but allow 1 periodic recovery probe after halfOpenProbeIntervalMs.
      let grantHalfOpenProbe = false;
      if (firstIsHalfOpen && originalFirst === requestedId) {
        const hasQuarantine = typeof (this._cb as any).hasQuarantineStreak === 'function'
          ? (this._cb as any).hasQuarantineStreak(originalFirst)
          : false;
        if (!hasQuarantine && this._halfOpenProbeIntervalMs > 0) {
          const now = Date.now();
          const lastSeen =
            this._halfOpenLastSeenAt.get(originalFirst) ??
            this._getPersistedHalfOpenProbeAt?.(originalFirst) ??
            undefined;
          if (lastSeen === undefined) {
            if (commitProbe) {
              this._halfOpenLastSeenAt.set(originalFirst, now);
              this._recordPersistedHalfOpenProbe?.(originalFirst, now);
            }
          } else if (now - lastSeen >= this._halfOpenProbeIntervalMs) {
            grantHalfOpenProbe = true;
            if (commitProbe) {
              this._halfOpenLastSeenAt.set(originalFirst, now);
              this._recordPersistedHalfOpenProbe?.(originalFirst, now);
              logger.info(
                `[FallbackRouter] Granting periodic HALF_OPEN recovery probe to primary [${originalFirst}] after ${Math.round((now - lastSeen) / 1000)}s.`
              );
            }
          }
        }
      } else if (!firstIsHalfOpen && commitProbe) {
        this._halfOpenLastSeenAt.delete(originalFirst);
        this._clearPersistedHalfOpenProbe?.(originalFirst);
      }

      // Reroute if primary has degraded penalty (>=100) OR is a HALF_OPEN probe while a CLOSED candidate exists (unless periodic probe granted).
      if (!grantHalfOpenProbe && (firstPenalty >= 100 || (firstIsHalfOpen && hasClosedCandidate))) {
        const originalIndex = new Map(candidateChain.map((id, i) => [id, i]));
        candidateChain.sort((a, b) => {
          const aHalf = this._cb.isHalfOpen(a) ? 1 : 0;
          const bHalf = this._cb.isHalfOpen(b) ? 1 : 0;
          if (aHalf !== bHalf) return aHalf - bHalf;

          const pDiff = this._cb.getHealthPenalty(a) - this._cb.getHealthPenalty(b);
          if (pDiff !== 0) return pDiff;

          if (getTrustTier) {
            const tDiff = getTrustTier(a) - getTrustTier(b);
            if (tDiff !== 0) return tDiff;
          }

          return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
        });

        if (candidateChain[0] !== originalFirst) {
          logger.info(
            `[FallbackRouter] Health-sticky reroute: favoring [${candidateChain[0]}] over penalized primary [${originalFirst}] (penalty=${firstPenalty}).`
          );
        }
      }
    }

    return candidateChain;
  }
}

export const defaultFallbackRouter = new FallbackRouter();
export default defaultFallbackRouter;
