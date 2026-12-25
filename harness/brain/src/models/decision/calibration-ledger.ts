// src/models/decision/calibration-ledger.ts
// Tracks System 1 decisions, confidence calibration (Brier Score & ECE), gate rates, and estimated token savings.

import { randomUUID } from 'node:crypto';
import type { DecisionGateTier, DecisionSource } from './types.js';

export interface CalibrationEntry {
  id: string;
  task: string;
  source: DecisionSource;
  confidence: number;
  gateTier: DecisionGateTier;
  predictedPositive?: boolean;
  actualPositive?: boolean;
  estimatedTokensSaved: number;
  latencyMs: number;
  createdAt: string;
}

export interface CalibrationMetricsSummary {
  totalDecisions: number;
  resolvedOutcomes: number;
  system1HitRate: number;
  system2EscalationRate: number;
  hitlRate: number;
  brierScore: number | null;
  ece: number | null;
  estimatedTokensSaved: number;
  bySource: Record<DecisionSource, number>;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

export class CalibrationLedger {
  private readonly maxEntries: number;
  private readonly entries: CalibrationEntry[] = [];
  private readonly byId = new Map<string, CalibrationEntry>();

  constructor(maxEntries = 1000) {
    this.maxEntries = Math.max(50, maxEntries);
  }

  public recordDecision(input: {
    id?: string;
    task: string;
    source: DecisionSource;
    confidence: number;
    gateTier: DecisionGateTier;
    predictedPositive?: boolean;
    estimatedTokensSaved?: number;
    latencyMs?: number;
  }): CalibrationEntry {
    const entry: CalibrationEntry = {
      id: input.id || `dec-${randomUUID()}`,
      task: input.task,
      source: input.source,
      confidence: clamp01(input.confidence),
      gateTier: input.gateTier,
      ...(typeof input.predictedPositive === 'boolean' ? { predictedPositive: input.predictedPositive } : {}),
      estimatedTokensSaved: Math.max(0, Math.round(input.estimatedTokensSaved || 0)),
      latencyMs: Math.max(0, Number(input.latencyMs || 0)),
      createdAt: new Date().toISOString(),
    };

    if (this.entries.length >= this.maxEntries) {
      const removed = this.entries.shift();
      if (removed) this.byId.delete(removed.id);
    }
    this.entries.push(entry);
    this.byId.set(entry.id, entry);
    return entry;
  }

  public recordOutcome(id: string, actualPositive: boolean): boolean {
    const entry = this.byId.get(id);
    if (!entry) return false;
    entry.actualPositive = Boolean(actualPositive);
    return true;
  }

  private getResolved(): CalibrationEntry[] {
    return this.entries.filter((e) => typeof e.actualPositive === 'boolean');
  }

  /**
   * Brier Score = mean((p - y)^2), where p is the predicted probability of positive outcome (y=1).
   * If `predictedPositive === false`, p = 1 - confidence. Lower is better (0 = perfect calibration).
   */
  public computeBrierScore(): number | null {
    const resolved = this.getResolved();
    if (resolved.length === 0) return null;
    let sumSq = 0;
    for (const e of resolved) {
      const p = e.predictedPositive === false ? 1 - e.confidence : e.confidence;
      const y = e.actualPositive ? 1 : 0;
      const diff = p - y;
      sumSq += diff * diff;
    }
    return Number((sumSq / resolved.length).toFixed(6));
  }

  /**
   * Expected Calibration Error (ECE) over equal-width confidence bins.
   * Lower is better (0 = perfectly calibrated).
   */
  public computeECE(bins = 10): number | null {
    const resolved = this.getResolved();
    if (resolved.length === 0) return null;
    const binCount = Math.max(2, Math.min(50, Math.floor(bins)));
    const counts = new Array<number>(binCount).fill(0);
    const confSums = new Array<number>(binCount).fill(0);
    const accSums = new Array<number>(binCount).fill(0);

    for (const e of resolved) {
      const c = clamp01(e.confidence);
      const idx = Math.min(binCount - 1, Math.floor(c * binCount));
      const correct = typeof e.predictedPositive === 'boolean'
        ? (e.predictedPositive === e.actualPositive ? 1 : 0)
        : (e.actualPositive ? 1 : 0);
      counts[idx] += 1;
      confSums[idx] += c;
      accSums[idx] += correct;
    }

    let ece = 0;
    for (let i = 0; i < binCount; i++) {
      if (counts[i] === 0) continue;
      const avgConf = confSums[i] / counts[i];
      const avgAcc = accSums[i] / counts[i];
      ece += (counts[i] / resolved.length) * Math.abs(avgAcc - avgConf);
    }
    return Number(ece.toFixed(6));
  }

  public getMetricsSummary(): CalibrationMetricsSummary {
    const total = this.entries.length;
    const resolved = this.getResolved().length;
    const bySource: Record<DecisionSource, number> = {
      jev: 0,
      'small-llm': 0,
      heuristic: 0,
    };
    let execCount = 0;
    let escCount = 0;
    let hitlCount = 0;
    let saved = 0;

    for (const e of this.entries) {
      bySource[e.source] = (bySource[e.source] || 0) + 1;
      if (e.gateTier === 'execute') execCount++;
      else if (e.gateTier === 'escalate') escCount++;
      else hitlCount++;
      saved += e.estimatedTokensSaved;
    }

    return {
      totalDecisions: total,
      resolvedOutcomes: resolved,
      system1HitRate: total > 0 ? Number((execCount / total).toFixed(4)) : 0,
      system2EscalationRate: total > 0 ? Number((escCount / total).toFixed(4)) : 0,
      hitlRate: total > 0 ? Number((hitlCount / total).toFixed(4)) : 0,
      brierScore: this.computeBrierScore(),
      ece: this.computeECE(),
      estimatedTokensSaved: saved,
      bySource,
    };
  }

  public listRecent(limit = 20): CalibrationEntry[] {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
    return this.entries.slice(-safeLimit).reverse().map((e) => ({ ...e }));
  }
}
