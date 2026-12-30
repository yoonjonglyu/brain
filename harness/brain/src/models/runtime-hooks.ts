// src/models/runtime-hooks.ts
// Module-scoped downward-inverted hooks for src/models/ (eliminates all models -> core upward edges).

export interface ModelBudgetGuardDecision {
  allowed: boolean;
  downgradeModelId?: string;
  reason?: string;
  reservationId?: string;
}

export interface ModelUsageRecord {
  modelId: string;
  sessionId?: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
}

export interface ModelCostHooks {
  checkBudgetGuard(
    requestedId: string,
    candidateIds: string[],
    estimatedCostUsd?: number
  ): ModelBudgetGuardDecision;
  reserveBudget?(requestedId: string, estimatedCostUsd: number): string | null;
  releaseBudgetReservation?(reservationId: string): void;
  recordUsage(input: ModelUsageRecord): number | void;
}

export type TokenEstimatorFn = (text: string) => number;

export interface TaskClassifierHooks {
  lookupIntent?: (category: string, text: string) => { matched?: boolean; targetKey?: string | null } | null;
  matchSemanticAsync?: (userInput: string) => Promise<string | null>;
}

let _costHooks: ModelCostHooks | null = null;
let _tokenEstimator: TokenEstimatorFn | null = null;
let _classifierHooks: TaskClassifierHooks = {};

export function registerModelCostHooks(hooks: ModelCostHooks | null): void {
  _costHooks = hooks;
}

export function getModelCostHooks(): ModelCostHooks | null {
  return _costHooks;
}

export function registerTokenEstimator(fn: TokenEstimatorFn | null): void {
  _tokenEstimator = fn;
}

export function estimateModelTokens(text: string): number {
  const safe = String(text || '');
  if (_tokenEstimator) {
    try {
      return _tokenEstimator(safe);
    } catch {
      // Fall back to deterministic heuristic if injected estimator throws.
    }
  }
  return Math.ceil(safe.length / 4);
}

export function registerTaskClassifierHooks(patch: Partial<TaskClassifierHooks>): void {
  _classifierHooks = { ..._classifierHooks, ...patch };
}

export function clearTaskClassifierHooks(): void {
  _classifierHooks = {};
}

export function getTaskClassifierHooks(): TaskClassifierHooks {
  return _classifierHooks;
}

export interface WebEnrichHooks {
  searchWeb?: (q: string, limit?: number) => Promise<any>;
  fetchUrl?: (u: string, maxLen?: number) => Promise<any>;
}

let _webEnrichHooks: WebEnrichHooks | null = null;

export function registerWebEnrichHooks(hooks: WebEnrichHooks | null): void {
  _webEnrichHooks = hooks;
}

export function getWebEnrichHooks(): WebEnrichHooks | null {
  return _webEnrichHooks;
}
