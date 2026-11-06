// src/models/circuit-breaker.ts
// Single Responsibility: Circuit Breaker for Model Availability & Fault Isolation

import logger from '../infra/log';

export interface CircuitBreakerConfig {
  maxFailures?: number;
  cooldownMs?: number;
}

export class CircuitBreaker {
  private _failureCounts = new Map<string, number>();
  private _circuitCooldowns = new Map<string, number>();
  private _maxFailures: number;
  private _cooldownMs: number;

  constructor(config?: CircuitBreakerConfig) {
    this._maxFailures = config?.maxFailures ?? 2;
    this._cooldownMs = config?.cooldownMs ?? 60000; // 60초 기본 쿨다운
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
    this._circuitCooldowns.delete(modelId);
    if (durationMs !== undefined) {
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

  reset(): void {
    this._failureCounts.clear();
    this._circuitCooldowns.clear();
  }
}

export const defaultCircuitBreaker = new CircuitBreaker();
export default defaultCircuitBreaker;

