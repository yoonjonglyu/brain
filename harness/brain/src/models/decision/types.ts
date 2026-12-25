// src/models/decision/types.ts
// Vendor-neutral System 1 Decision Model (Jev / Small-LLM / Heuristic) & World Model Port contracts.

export type DecisionSource = 'jev' | 'small-llm' | 'heuristic';

export type DecisionGateTier = 'execute' | 'escalate' | 'hitl';

export const DEFAULT_DECISION_THRESHOLDS = {
  exec: 0.85,
  hitl: 0.55,
} as const;

export interface DecisionThresholds {
  exec: number;
  hitl: number;
}

/**
 * Safety-preserving confidence gate.
 * High-risk decisions ALWAYS route to 'hitl' regardless of model confidence.
 */
export function evaluateConfidenceGate(
  confidence: number,
  isHighRisk = false,
  thresholds: DecisionThresholds = DEFAULT_DECISION_THRESHOLDS
): DecisionGateTier {
  if (isHighRisk) return 'hitl';
  const c = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
  if (c >= thresholds.exec) return 'execute';
  if (c >= thresholds.hitl) return 'escalate';
  return 'hitl';
}

export interface CalibratedResult<T> {
  value: T;
  confidence: number; // 0..1 calibrated confidence
  probabilities?: Record<string, number>;
  source: DecisionSource;
  latencyMs: number;
  inputTokens?: number;
}

export interface DecisionOption {
  id: string;
  description: string;
}

export interface DecisionContext {
  task: string; // e.g. 'route_tier', 'step_verify', 'doll_drive', 'should_ping_user', 'needs_escalation'
  state: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number; // default 800ms
}

export type DecisionBatchQuery =
  | { kind: 'choice'; id: string; question: string; options: DecisionOption[] }
  | { kind: 'score'; id: string; question: string; rubric: string[] }
  | { kind: 'noul'; id: string; statement: string };

export interface DecisionModelAdapter {
  choice(ctx: DecisionContext, question: string, options: DecisionOption[]): Promise<CalibratedResult<string>>;
  score(ctx: DecisionContext, question: string, rubric: string[]): Promise<CalibratedResult<number>>;
  noul(ctx: DecisionContext, statement: string): Promise<CalibratedResult<boolean>>;
  batchEvaluate(
    ctx: DecisionContext,
    queries: DecisionBatchQuery[]
  ): Promise<Record<string, CalibratedResult<unknown>>>;
}

export interface WorldSimulationResult {
  valid: boolean;
  violations: string[];
  predictedDeltas: Record<string, number | string>;
  riskHints: string[];
  stepTrace: Array<{ step: number; action: string; ok: boolean; effects: string[] }>;
}

export interface WorldModelPort<TState = unknown, TAction = unknown> {
  readonly kind: 'symbolic-yongyeon' | 'dry-run-harness' | 'latent-visual';
  simulate(baseState: TState, actions: TAction[], maxSteps?: number): Promise<WorldSimulationResult>;
  computeError?(predicted: WorldSimulationResult, before: TState, after: TState): number;
}

export interface DecisionModelConfig {
  enabled: boolean;
  maxCallsPerTurn: number;
  timeoutMs: number;
  thresholds: DecisionThresholds;
  jev?: {
    baseUrl?: string;
    apiKeyEnv?: string;
    apiKey?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  };
  smallLlm?: {
    completeJson: (prompt: string, signal?: AbortSignal) => Promise<string>;
    timeoutMs?: number;
  };
}
