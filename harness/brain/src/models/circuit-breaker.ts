// src/models/circuit-breaker.ts
// Single Responsibility: 4-State Circuit Breaker FSM for Model Availability & Fault Isolation
// States: CLOSED | OPEN | HALF_OPEN | QUARANTINED
// Invariant: HALF_OPEN probes NEVER outrank healthy CLOSED models during health-sticky rerouting.

import logger from '../infra/log/index.js';
import configManager from '../infra/config/index.js';
import type { CircuitState, ModelBreakerSnapshot } from './model-health.js';

export interface CircuitBreakerConfig {
  maxFailures?: number;
  cooldownMs?: number;
  onStateChange?: (modelId: string, snapshot: ModelBreakerSnapshot, meta?: { errorSummary?: string; immediate?: boolean }) => void;
}

const QUARANTINE_STEPS_MS = [
  30 * 60 * 1000,       // 1st permanent error -> 30m
  6 * 60 * 60 * 1000,   // 2nd -> 6h
  24 * 60 * 60 * 1000,  // 3rd+ -> 24h
];

export class CircuitBreaker {
  private _states = new Map<string, CircuitState>();
  private _failureCounts = new Map<string, number>();
  private _circuitCooldowns = new Map<string, number>();
  private _overloadCounts = new Map<string, number>();
  private _quarantineStreaks = new Map<string, number>();
  private _lastStatusCodes = new Map<string, number | null>();
  private _avgLatencyMs = new Map<string, number>();
  private _maxFailures: number;
  private _cooldownMs: number;
  private _onStateChange?: CircuitBreakerConfig['onStateChange'];

  constructor(cfg?: CircuitBreakerConfig) {
    const configuredThreshold = (configManager as any)?.get
      ? (configManager as any).get('harness.circuitBreakerThreshold', 3)
      : 3;
    const configuredCooldown = (configManager as any)?.get
      ? (configManager as any).get('harness.circuitBreakerCooldownMs', 60000)
      : 60000;

    this._maxFailures = cfg?.maxFailures ?? configuredThreshold ?? 3;
    this._cooldownMs = cfg?.cooldownMs ?? configuredCooldown ?? 60000;
    this._onStateChange = cfg?.onStateChange;
  }

  setStateChangeListener(cb?: CircuitBreakerConfig['onStateChange']): void {
    this._onStateChange = cb;
  }

  get failureCounts(): Map<string, number> {
    return this._failureCounts;
  }

  get circuitCooldowns(): Map<string, number> {
    return this._circuitCooldowns;
  }

  getState(modelId: string): CircuitState {
    const state = this._states.get(modelId) || 'CLOSED';
    const cooldownUntil = this._circuitCooldowns.get(modelId);

    if ((state === 'OPEN' || state === 'QUARANTINED') && (!cooldownUntil || Date.now() > cooldownUntil)) {
      // Transition to HALF_OPEN while PRESERVING failure/quarantine/overload streaks!
      // Only recordSuccess() clears penalty and returns to CLOSED.
      this._circuitCooldowns.delete(modelId);
      this._states.set(modelId, 'HALF_OPEN');
      logger.info(`[CircuitBreaker] HALF-OPEN: Model [${modelId}] cooldown expired. Kept penalty until probe succeeds.`);
      this._emitChange(modelId, false);
      return 'HALF_OPEN';
    }
    return state;
  }

  isOpen(modelId: string): boolean {
    const state = this.getState(modelId);
    return state === 'OPEN' || state === 'QUARANTINED';
  }

  isHalfOpen(modelId: string): boolean {
    return this.getState(modelId) === 'HALF_OPEN';
  }

  hasQuarantineStreak(modelId: string): boolean {
    return (this._quarantineStreaks.get(modelId) || 0) > 0;
  }

  recordSuccess(modelId: string, durationMs?: number): void {
    const prevState = this._states.get(modelId) || 'CLOSED';
    const hadPenalty =
      prevState !== 'CLOSED' ||
      (this._failureCounts.get(modelId) || 0) > 0 ||
      (this._overloadCounts.get(modelId) || 0) > 0 ||
      (this._quarantineStreaks.get(modelId) || 0) > 0;

    this._states.set(modelId, 'CLOSED');
    this._failureCounts.set(modelId, 0);
    this._overloadCounts.delete(modelId);
    this._quarantineStreaks.delete(modelId);
    this._circuitCooldowns.delete(modelId);
    this._lastStatusCodes.delete(modelId);

    if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0) {
      const prev = this._avgLatencyMs.get(modelId);
      const next = prev === undefined ? durationMs : Math.round(prev * 0.7 + durationMs * 0.3);
      this._avgLatencyMs.set(modelId, next);
      logger.recordMetrics('turn_duration', durationMs);
    }

    if (hadPenalty) {
      this._emitChange(modelId, false);
    }
  }

  recordFailure(modelId: string, statusCode?: number | null): void {
    const count = (this._failureCounts.get(modelId) || 0) + 1;
    this._failureCounts.set(modelId, count);
    if (statusCode !== undefined) this._lastStatusCodes.set(modelId, statusCode);

    const prevState = this._states.get(modelId) || 'CLOSED';
    if (count >= this._maxFailures || prevState === 'HALF_OPEN') {
      this._states.set(modelId, 'OPEN');
      this._circuitCooldowns.set(modelId, Date.now() + this._cooldownMs);
      logger.warn(
        `[CircuitBreaker] OPEN: Model [${modelId}] failed (count=${count}, prev=${prevState}). Cooldown for ${this._cooldownMs / 1000}s.`
      );
      logger.recordMetrics('circuit_breaker', 'OPEN');
      this._emitChange(modelId, false);
    }
  }

  recordRateLimit(modelId: string, retryAfterMs?: number | null): void {
    const cooldownMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.min(Math.max(retryAfterMs, 5000), 120000)
        : this._cooldownMs;
    this._states.set(modelId, 'OPEN');
    this._lastStatusCodes.set(modelId, 429);
    this._circuitCooldowns.set(modelId, Date.now() + cooldownMs);
    logger.warn(
      `[CircuitBreaker] RATE_LIMITED: Model [${modelId}] exceeded quota. Cooldown for ${Math.ceil(cooldownMs / 1000)}s.`
    );
    logger.recordMetrics('circuit_breaker', 'RATE_LIMITED');
    this._emitChange(modelId, false);
  }

  recordOverload(modelId: string, cooldownMs?: number): void {
    const nextOverloads = (this._overloadCounts.get(modelId) || 0) + 1;
    this._overloadCounts.set(modelId, nextOverloads);
    // Exponential backoff on repeated 503/overload bursts (30s -> 60s -> 120s, max 180s)
    const computedMs =
      typeof cooldownMs === 'number' && Number.isFinite(cooldownMs)
        ? cooldownMs
        : 30_000 * Math.pow(2, Math.min(2, nextOverloads - 1));
    const safeMs = Math.min(Math.max(computedMs, 5000), 180_000);
    this._states.set(modelId, 'OPEN');
    this._lastStatusCodes.set(modelId, 503);
    this._circuitCooldowns.set(modelId, Date.now() + safeMs);
    logger.warn(
      `[CircuitBreaker] OVERLOADED: Model [${modelId}] experiencing upstream demand/timeout (streak=${nextOverloads}). Cooldown for ${Math.ceil(safeMs / 1000)}s.`
    );
    logger.recordMetrics('circuit_breaker', 'OVERLOADED');
    this._emitChange(modelId, false);
  }

  /**
   * Returns a strict tiered penalty score:
   * - CLOSED healthy: 0..99 (latency tie-breaker)
   * - CLOSED degraded (overloads/failures): 100..499
   * - HALF_OPEN (probe candidate only): 1000..4999 (NEVER outranks CLOSED)
   * - OPEN / QUARANTINED: 10000+
   */
  getHealthPenalty(modelId: string): number {
    const state = this.getState(modelId);
    if (state === 'OPEN' || state === 'QUARANTINED') return 10000;

    const overloads = this._overloadCounts.get(modelId) || 0;
    const failures = this._failureCounts.get(modelId) || 0;
    const qStreak = this._quarantineStreaks.get(modelId) || 0;
    const avgMs = this._avgLatencyMs.get(modelId) || 0;
    const latencyScore = Math.min(99, Math.round(avgMs / 1000));

    if (state === 'HALF_OPEN') {
      return 1000 + Math.min(3999, qStreak * 500 + overloads * 100 + failures * 50 + latencyScore);
    }

    if (overloads === 0 && failures === 0) {
      return latencyScore;
    }

    return Math.min(499, 100 + (overloads - 1 > 0 ? (overloads - 1) * 50 : 0) + failures * 25 + latencyScore);
  }

  /**
   * Immediately quarantines a model experiencing permanent structural failures (401/403/404/410)
   * with exponential backoff (30m -> 6h -> 24h) persisted across restarts via onStateChange.
   */
  recordPermanentFailure(
    modelId: string,
    reason: string = 'permanent_error',
    cooldownMs?: number,
    statusCode?: number | null
  ): { quarantineStreak: number; cooldownMs: number } {
    const streak = (this._quarantineStreaks.get(modelId) || 0) + 1;
    this._quarantineStreaks.set(modelId, streak);
    const defaultMs = QUARANTINE_STEPS_MS[Math.min(streak - 1, QUARANTINE_STEPS_MS.length - 1)];
    const targetMs = typeof cooldownMs === 'number' && Number.isFinite(cooldownMs) ? cooldownMs : defaultMs;
    const safeMs = Math.min(Math.max(targetMs, 60000), 24 * 60 * 60 * 1000);

    this._states.set(modelId, 'QUARANTINED');
    this._failureCounts.set(modelId, Math.max(this._failureCounts.get(modelId) || 0, this._maxFailures));
    if (statusCode !== undefined) this._lastStatusCodes.set(modelId, statusCode);
    this._circuitCooldowns.set(modelId, Date.now() + safeMs);

    logger.warn(
      `[CircuitBreaker] QUARANTINED: Model [${modelId}] hit permanent error (streak=${streak}, ${reason}). Skipping for ${Math.ceil(safeMs / 60000)}m.`
    );
    logger.recordMetrics('circuit_breaker', 'QUARANTINED');
    this._emitChange(modelId, true, reason);
    return { quarantineStreak: streak, cooldownMs: safeMs };
  }

  exportSnapshot(modelId: string): ModelBreakerSnapshot {
    return {
      state: this._states.get(modelId) || 'CLOSED',
      failureCount: this._failureCounts.get(modelId) || 0,
      overloadStreak: this._overloadCounts.get(modelId) || 0,
      quarantineStreak: this._quarantineStreaks.get(modelId) || 0,
      cooldownUntil: this._circuitCooldowns.get(modelId) ?? null,
      lastStatusCode: this._lastStatusCodes.get(modelId) ?? null,
      ...(this._avgLatencyMs.has(modelId) ? { avgLatencyMs: this._avgLatencyMs.get(modelId) } : {}),
    };
  }

  loadSnapshot(modelId: string, snap?: ModelBreakerSnapshot | null): void {
    if (!snap) return;
    const state = snap.state || 'CLOSED';
    this._states.set(modelId, state);
    this._failureCounts.set(modelId, Number(snap.failureCount || 0));
    if (snap.overloadStreak) this._overloadCounts.set(modelId, Number(snap.overloadStreak));
    if (snap.quarantineStreak) this._quarantineStreaks.set(modelId, Number(snap.quarantineStreak));
    if (typeof snap.cooldownUntil === 'number' && snap.cooldownUntil > 0) {
      this._circuitCooldowns.set(modelId, snap.cooldownUntil);
    }
    if (snap.lastStatusCode !== undefined) this._lastStatusCodes.set(modelId, snap.lastStatusCode);
    if (typeof snap.avgLatencyMs === 'number' && Number.isFinite(snap.avgLatencyMs)) {
      this._avgLatencyMs.set(modelId, snap.avgLatencyMs);
    }
  }

  private _emitChange(modelId: string, immediate: boolean, errorSummary?: string): void {
    if (!this._onStateChange) return;
    try {
      this._onStateChange(modelId, this.exportSnapshot(modelId), { immediate, errorSummary });
    } catch {
      // Never break breaker transitions on observer errors
    }
  }

  reset(modelId?: string): void {
    if (modelId) {
      this._states.delete(modelId);
      this._failureCounts.delete(modelId);
      this._circuitCooldowns.delete(modelId);
      this._overloadCounts.delete(modelId);
      this._quarantineStreaks.delete(modelId);
      this._lastStatusCodes.delete(modelId);
      this._avgLatencyMs.delete(modelId);
      return;
    }
    this._states.clear();
    this._failureCounts.clear();
    this._circuitCooldowns.clear();
    this._overloadCounts.clear();
    this._quarantineStreaks.clear();
    this._lastStatusCodes.clear();
    this._avgLatencyMs.clear();
  }
}

export const defaultCircuitBreaker = new CircuitBreaker();
export default defaultCircuitBreaker;
