// src/models/circuit-breaker.ts
// Single Responsibility: Circuit Breaker for Model Availability & Fault Isolation

import logger from '../infra/log/index.js';
import configManager from '../infra/config/index.js';

export interface CircuitBreakerConfig {
  maxFailures?: number;
  cooldownMs?: number;
}

export class CircuitBreaker {
  private _failureCounts = new Map<string, number>();
  private _circuitCooldowns = new Map<string, number>();
  private _overloadCounts = new Map<string, number>();
  private _avgLatencyMs = new Map<string, number>();
  private _maxFailures: number;
  private _cooldownMs: number;

  constructor(cfg?: CircuitBreakerConfig) {
    const configuredThreshold = (configManager as any)?.get
      ? (configManager as any).get('harness.circuitBreakerThreshold', 3)
      : 3;
    const configuredCooldown = (configManager as any)?.get
      ? (configManager as any).get('harness.circuitBreakerCooldownMs', 60000)
      : 60000;

    this._maxFailures = cfg?.maxFailures ?? configuredThreshold ?? 3;
    this._cooldownMs = cfg?.cooldownMs ?? configuredCooldown ?? 60000;
  }

  get failureCounts(): Map<string, number> {
    return this._failureCounts;
  }

  get circuitCooldowns(): Map<string, number> {
    return this._circuitCooldowns;
  }

  isOpen(modelId: string): boolean {
    const cooldownUntil = this._circuitCooldowns.get(modelId);
    if (!cooldownUntil) return false;

    if (Date.now() > cooldownUntil) {
      // Cooldown expired -> HALF-OPEN
      this._circuitCooldowns.delete(modelId);
      this._failureCounts.set(modelId, 0);
      logger.info(`[CircuitBreaker] HALF-OPEN: Model [${modelId}] cooldown expired. Probing next request.`);
      return false;
    }
    return true;
  }

  recordSuccess(modelId: string, durationMs?: number): void {
    this._failureCounts.set(modelId, 0);
    this._overloadCounts.delete(modelId);
    this._circuitCooldowns.delete(modelId);
    if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0) {
      const prev = this._avgLatencyMs.get(modelId);
      const next = prev === undefined ? durationMs : Math.round(prev * 0.7 + durationMs * 0.3);
      this._avgLatencyMs.set(modelId, next);
      logger.recordMetrics('turn_duration', durationMs);
    }
  }

  recordFailure(modelId: string): void {
    const count = (this._failureCounts.get(modelId) || 0) + 1;
    this._failureCounts.set(modelId, count);

    if (count >= this._maxFailures) {
      this._circuitCooldowns.set(modelId, Date.now() + this._cooldownMs);
      logger.warn(
        `[CircuitBreaker] OPEN: Model [${modelId}] failed ${count} consecutive times. Cooldown for ${this._cooldownMs / 1000}s.`
      );
      logger.recordMetrics('circuit_breaker', 'OPEN');
    }
  }

  recordRateLimit(modelId: string, retryAfterMs?: number | null): void {
    const cooldownMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.min(Math.max(retryAfterMs, 5000), 120000)
        : this._cooldownMs;
    this._circuitCooldowns.set(modelId, Date.now() + cooldownMs);
    logger.warn(
      `[CircuitBreaker] RATE_LIMITED: Model [${modelId}] exceeded quota. Cooldown for ${Math.ceil(cooldownMs / 1000)}s.`
    );
    logger.recordMetrics('circuit_breaker', 'RATE_LIMITED');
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
    this._circuitCooldowns.set(modelId, Date.now() + safeMs);
    logger.warn(
      `[CircuitBreaker] OVERLOADED: Model [${modelId}] experiencing upstream demand/timeout (streak=${nextOverloads}). Cooldown for ${Math.ceil(safeMs / 1000)}s.`
    );
    logger.recordMetrics('circuit_breaker', 'OVERLOADED');
  }

  /**
   * Returns a dynamic penalty score combining recent overload/failure instability and observed latency.
   * Lower score means healthier & faster model; >= 1000 indicates currently open circuit.
   */
  getHealthPenalty(modelId: string): number {
    if (this.isOpen(modelId)) return 10000;
    const overloads = this._overloadCounts.get(modelId) || 0;
    const failures = this._failureCounts.get(modelId) || 0;
    const avgMs = this._avgLatencyMs.get(modelId) || 0;
    return overloads * 100 + failures * 25 + Math.round(avgMs / 1000);
  }

  /**
   * Immediately quarantines a model experiencing permanent structural failures (401/403/404/410)
   * on the very first failure so broken fallback candidates do not poison subsequent turns.
   */
  recordPermanentFailure(
    modelId: string,
    reason: string = 'permanent_error',
    cooldownMs: number = 30 * 60 * 1000
  ): void {
    const safeMs = Math.min(Math.max(cooldownMs, 60000), 24 * 60 * 60 * 1000);
    this._failureCounts.set(modelId, this._maxFailures);
    this._circuitCooldowns.set(modelId, Date.now() + safeMs);
    logger.warn(
      `[CircuitBreaker] QUARANTINED: Model [${modelId}] hit permanent error (${reason}). Skipping for ${Math.ceil(safeMs / 60000)}m.`
    );
    logger.recordMetrics('circuit_breaker', 'QUARANTINED');
  }

  reset(): void {
    this._failureCounts.clear();
    this._circuitCooldowns.clear();
    this._overloadCounts.clear();
    this._avgLatencyMs.clear();
  }
}

export const defaultCircuitBreaker = new CircuitBreaker();
export default defaultCircuitBreaker;
