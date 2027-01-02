// src/models/decision/index.ts
// Composite System 1 Decision Engine (Jev -> Small-LLM -> Heuristic) with turn budget & calibration tracking.

import { CalibrationLedger } from './calibration-ledger.js';
import { DryRunWorldModel } from './dry-run-world-model.js';
import { HeuristicDecisionAdapter } from './heuristic-adapter.js';
import { JevDecisionAdapter } from './jev-adapter.js';
import { SmallLlmDecisionAdapter } from './small-llm-adapter.js';
import {
  DEFAULT_DECISION_THRESHOLDS,
  evaluateConfidenceGate,
  type CalibratedResult,
  type DecisionBatchQuery,
  type DecisionContext,
  type DecisionModelAdapter,
  type DecisionModelConfig,
  type DecisionOption,
  type DecisionThresholds,
} from './types.js';

export * from './types.js';
export * from './heuristic-adapter.js';
export * from './jev-adapter.js';
export * from './small-llm-adapter.js';
export * from './calibration-ledger.js';
export * from './dry-run-world-model.js';

const DEFAULT_TOKENS_SAVED_ESTIMATE = 650;

export class CompositeDecisionEngine implements DecisionModelAdapter {
  public readonly ledger: CalibrationLedger;
  public readonly thresholds: DecisionThresholds;
  private readonly enabled: boolean;
  private readonly maxCallsPerTurn: number;
  private jevAdapter: JevDecisionAdapter | null;
  private smallLlmAdapter: SmallLlmDecisionAdapter | null;
  private readonly heuristicAdapter: HeuristicDecisionAdapter;
  private callsThisTurn = 0;

  constructor(config: Partial<DecisionModelConfig> = {}) {
    this.enabled = config.enabled !== false;
    this.maxCallsPerTurn = Math.max(1, Number(config.maxCallsPerTurn) || 8);
    this.thresholds = config.thresholds || DEFAULT_DECISION_THRESHOLDS;
    this.ledger = new CalibrationLedger();
    this.heuristicAdapter = new HeuristicDecisionAdapter();
    this.jevAdapter = config.jev
      ? new JevDecisionAdapter({ timeoutMs: config.timeoutMs, ...config.jev })
      : null;
    this.smallLlmAdapter = config.smallLlm
      ? new SmallLlmDecisionAdapter({ timeoutMs: config.timeoutMs, ...config.smallLlm })
      : null;
  }

  public setSmallLlmAdapter(adapter: SmallLlmDecisionAdapter | null): void {
    this.smallLlmAdapter = adapter;
  }

  public setJevAdapter(adapter: JevDecisionAdapter | null): void {
    this.jevAdapter = adapter;
  }

  public hasModelBackend(): boolean {
    return Boolean((this.jevAdapter && this.jevAdapter.isAvailable()) || this.smallLlmAdapter);
  }

  public resetTurnBudget(): void {
    this.callsThisTurn = 0;
  }

  public getTurnCallCount(): number {
    return this.callsThisTurn;
  }

  private async runWithFallback<T>(
    ctx: DecisionContext,
    invoke: (adapter: DecisionModelAdapter) => Promise<CalibratedResult<T>>,
    toPositive?: (val: T) => boolean | undefined
  ): Promise<CalibratedResult<T>> {
    const budgetExceeded = !this.enabled || this.callsThisTurn >= this.maxCallsPerTurn;
    this.callsThisTurn += 1;

    let result: CalibratedResult<T> | null = null;
    if (!budgetExceeded) {
      if (this.jevAdapter && this.jevAdapter.isAvailable()) {
        try {
          result = await invoke(this.jevAdapter);
        } catch {
          result = null;
        }
      }
      if (!result && this.smallLlmAdapter) {
        try {
          result = await invoke(this.smallLlmAdapter);
        } catch {
          result = null;
        }
      }
    }
    if (!result) {
      result = await invoke(this.heuristicAdapter);
    }

    const isHighRisk = Boolean(ctx?.state?.highRisk === true || ctx?.state?.isHighRisk === true);
    const gateTier = evaluateConfidenceGate(result.confidence, isHighRisk, this.thresholds);
    this.ledger.recordDecision({
      task: ctx.task,
      source: result.source,
      confidence: result.confidence,
      gateTier,
      predictedPositive: toPositive ? toPositive(result.value) : undefined,
      estimatedTokensSaved: gateTier === 'execute' ? DEFAULT_TOKENS_SAVED_ESTIMATE : 0,
      latencyMs: result.latencyMs,
    });
    return result;
  }

  public async choice(
    ctx: DecisionContext,
    question: string,
    options: DecisionOption[]
  ): Promise<CalibratedResult<string>> {
    return this.runWithFallback(ctx, (adapter) => adapter.choice(ctx, question, options));
  }

  public async score(
    ctx: DecisionContext,
    question: string,
    rubric: string[]
  ): Promise<CalibratedResult<number>> {
    return this.runWithFallback(
      ctx,
      (adapter) => adapter.score(ctx, question, rubric),
      (v) => v >= 0.5
    );
  }

  public async noul(
    ctx: DecisionContext,
    statement: string
  ): Promise<CalibratedResult<boolean>> {
    return this.runWithFallback(
      ctx,
      (adapter) => adapter.noul(ctx, statement),
      (v) => v
    );
  }

  public async batchEvaluate(
    ctx: DecisionContext,
    queries: DecisionBatchQuery[]
  ): Promise<Record<string, CalibratedResult<unknown>>> {
    const budgetExceeded = !this.enabled || this.callsThisTurn >= this.maxCallsPerTurn;
    this.callsThisTurn += 1;

    let results: Record<string, CalibratedResult<unknown>> | null = null;
    if (!budgetExceeded) {
      if (this.jevAdapter && this.jevAdapter.isAvailable()) {
        try {
          results = await this.jevAdapter.batchEvaluate(ctx, queries);
        } catch {
          results = null;
        }
      }
      if (!results && this.smallLlmAdapter) {
        try {
          results = await this.smallLlmAdapter.batchEvaluate(ctx, queries);
        } catch {
          results = null;
        }
      }
    }
    if (!results) {
      results = await this.heuristicAdapter.batchEvaluate(ctx, queries);
    }

    const isHighRisk = Boolean(ctx?.state?.highRisk === true || ctx?.state?.isHighRisk === true);
    for (const r of Object.values(results)) {
      const gateTier = evaluateConfidenceGate(r.confidence, isHighRisk, this.thresholds);
      this.ledger.recordDecision({
        task: ctx.task,
        source: r.source,
        confidence: r.confidence,
        gateTier,
        predictedPositive: typeof r.value === 'boolean' ? r.value : undefined,
        estimatedTokensSaved: gateTier === 'execute' ? DEFAULT_TOKENS_SAVED_ESTIMATE : 0,
        latencyMs: r.latencyMs,
      });
    }
    return results;
  }
}

export function createDecisionEngine(config?: Partial<DecisionModelConfig>): CompositeDecisionEngine {
  return new CompositeDecisionEngine(config);
}

export const defaultDecisionEngine = createDecisionEngine();
export const defaultDryRunWorldModel = new DryRunWorldModel();
