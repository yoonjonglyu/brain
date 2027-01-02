// src/core/engine/fatigue-monitor.ts
// Zone B (Atomic Functional — Nociception / Fatigue Monitor):
// Pure deterministic accumulator for multi-step session fatigue, error-category drift,
// compaction pressure, and low-yield churn. Complements short-term loop breakers in
// tool-guardrail-evaluator.ts without LLM calls or external side effects.

export type FatigueLevel = 'fresh' | 'elevated' | 'fatigued' | 'critical';

export type FatigueRecommendation =
  | 'continue'
  | 'compact_and_refocus'
  | 'switch_model_or_pause'
  | 'force_refresh';

export type FatiguePainSource =
  | 'tool_failure'
  | 'compaction_pressure'
  | 'xml_retry'
  | 'security_breach'
  | 'duplicate_churn';

export type FatigueSignalEvent =
  | { kind: 'tool_success'; mutating?: boolean }
  | { kind: 'tool_failure'; errorCategory?: string }
  | { kind: 'xml_retry' }
  | { kind: 'security_breach' }
  | { kind: 'compaction'; level?: number }
  | { kind: 'duplicate_warning' }
  | { kind: 'turn_completed'; clean?: boolean };

export interface FatigueThresholds {
  elevatedScore: number;
  fatiguedScore: number;
  criticalScore: number;
  maxScore: number;
}

export interface FatigueDecayOptions {
  /** Idle period before decay starts (active multi-turn work stays untouched). */
  graceMs: number;
  /** Half-life for score, source weights, and error-category counts once idle past graceMs. */
  halfLifeMs: number;
  /** Idle period after which fatigue resets cleanly to fresh state. */
  resetAfterMs: number;
}

export const DEFAULT_FATIGUE_DECAY: Readonly<FatigueDecayOptions> = Object.freeze({
  graceMs: 5 * 60 * 1000,
  halfLifeMs: 30 * 60 * 1000,
  resetAfterMs: 2 * 60 * 60 * 1000,
});

export const DEFAULT_FATIGUE_THRESHOLDS: Readonly<FatigueThresholds> = Object.freeze({
  elevatedScore: 30,
  fatiguedScore: 60,
  criticalScore: 85,
  maxScore: 100,
});

export interface FatigueState {
  score: number;
  totalSteps: number;
  totalFailures: number;
  compactionEvents: number;
  highCompactionEvents: number;
  xmlRetries: number;
  securityBreaches: number;
  duplicateWarnings: number;
  turnsCompleted: number;
  errorCategoryCounts: Record<string, number>;
  sourceWeights: Record<FatiguePainSource, number>;
  lastUpdatedAt?: string;
}

export interface FatigueSnapshot {
  score: number;
  level: FatigueLevel;
  recommendation: FatigueRecommendation;
  totalSteps: number;
  totalFailures: number;
  failureRate: number;
  compactionEvents: number;
  xmlRetries: number;
  securityBreaches: number;
  duplicateWarnings: number;
  turnsCompleted: number;
  dominantPainSource: FatiguePainSource | null;
  repeatedErrorCategory: { category: string; count: number } | null;
  reasons: string[];
}

export function createInitialFatigueState(): FatigueState {
  return {
    score: 0,
    totalSteps: 0,
    totalFailures: 0,
    compactionEvents: 0,
    highCompactionEvents: 0,
    xmlRetries: 0,
    securityBreaches: 0,
    duplicateWarnings: 0,
    turnsCompleted: 0,
    errorCategoryCounts: {},
    sourceWeights: {
      tool_failure: 0,
      compaction_pressure: 0,
      xml_retry: 0,
      security_breach: 0,
      duplicate_churn: 0,
    },
  };
}

function clampScore(value: number, maxScore: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(maxScore, Math.round(value * 10) / 10);
}

/**
 * Pure timestamp-driven lazy decay — safe across Gateway downtime, PC sleep, and cold CLI runs.
 */
export function applyFatigueTimeDecay(
  state: FatigueState,
  nowMs: number = Date.now(),
  opts: {
    fallbackLastUpdatedAt?: string;
    decay?: Partial<FatigueDecayOptions>;
    maxScore?: number;
  } = {}
): FatigueState {
  const decay = { ...DEFAULT_FATIGUE_DECAY, ...(opts.decay || {}) };
  const maxScore = opts.maxScore ?? DEFAULT_FATIGUE_THRESHOLDS.maxScore;
  const refIso = state.lastUpdatedAt || opts.fallbackLastUpdatedAt;
  if (!refIso) return state;

  const refMs = Date.parse(refIso);
  if (!Number.isFinite(refMs)) return state;
  const elapsedMs = nowMs - refMs;
  if (elapsedMs < decay.graceMs) return state;

  const nowIso = new Date(nowMs).toISOString();
  if (elapsedMs >= decay.resetAfterMs) {
    return { ...createInitialFatigueState(), lastUpdatedAt: nowIso };
  }

  const factor = Math.pow(0.5, elapsedMs / decay.halfLifeMs);
  const nextWeights: Record<FatiguePainSource, number> = {
    tool_failure: Math.round((state.sourceWeights.tool_failure || 0) * factor * 10) / 10,
    compaction_pressure: Math.round((state.sourceWeights.compaction_pressure || 0) * factor * 10) / 10,
    xml_retry: Math.round((state.sourceWeights.xml_retry || 0) * factor * 10) / 10,
    security_breach: Math.round((state.sourceWeights.security_breach || 0) * factor * 10) / 10,
    duplicate_churn: Math.round((state.sourceWeights.duplicate_churn || 0) * factor * 10) / 10,
  };
  const nextErrCounts: Record<string, number> = {};
  for (const [cat, count] of Object.entries(state.errorCategoryCounts || {})) {
    const decayed = Math.floor(count * factor);
    if (decayed > 0) nextErrCounts[cat] = decayed;
  }

  return {
    ...state,
    score: clampScore(state.score * factor, maxScore),
    sourceWeights: nextWeights,
    errorCategoryCounts: nextErrCounts,
    lastUpdatedAt: nowIso,
  };
}

/**
 * Pure reducer: applies a single fatigue signal event and returns the next state.
 */
export function reduceFatigueState(
  prev: FatigueState,
  event: FatigueSignalEvent,
  thresholds: FatigueThresholds = DEFAULT_FATIGUE_THRESHOLDS,
  nowMs: number = Date.now()
): FatigueState {
  const next: FatigueState = {
    ...prev,
    errorCategoryCounts: { ...prev.errorCategoryCounts },
    sourceWeights: { ...prev.sourceWeights },
    lastUpdatedAt: new Date(nowMs).toISOString(),
  };

  switch (event.kind) {
    case 'tool_success': {
      next.totalSteps += 1;
      const recovery = event.mutating ? 8 : 4;
      next.score = clampScore(next.score - recovery, thresholds.maxScore);
      break;
    }
    case 'tool_failure': {
      next.totalSteps += 1;
      next.totalFailures += 1;
      const cat = (event.errorCategory || 'unknown').trim().toLowerCase() || 'unknown';
      const catCount = (next.errorCategoryCounts[cat] || 0) + 1;
      next.errorCategoryCounts[cat] = catCount;
      // Escalate slightly when the same error category recurs repeatedly
      const delta = catCount >= 3 ? 18 : 12;
      next.score = clampScore(next.score + delta, thresholds.maxScore);
      next.sourceWeights.tool_failure += delta;
      break;
    }
    case 'xml_retry': {
      next.xmlRetries += 1;
      const delta = 15;
      next.score = clampScore(next.score + delta, thresholds.maxScore);
      next.sourceWeights.xml_retry += delta;
      break;
    }
    case 'security_breach': {
      next.securityBreaches += 1;
      const delta = 25;
      next.score = clampScore(next.score + delta, thresholds.maxScore);
      next.sourceWeights.security_breach += delta;
      break;
    }
    case 'compaction': {
      next.compactionEvents += 1;
      const level = typeof event.level === 'number' && Number.isFinite(event.level) ? event.level : 1;
      const isHigh = level >= 3;
      if (isHigh) next.highCompactionEvents += 1;
      const delta = isHigh ? 16 : 7;
      next.score = clampScore(next.score + delta, thresholds.maxScore);
      next.sourceWeights.compaction_pressure += delta;
      break;
    }
    case 'duplicate_warning': {
      next.duplicateWarnings += 1;
      const delta = 14;
      next.score = clampScore(next.score + delta, thresholds.maxScore);
      next.sourceWeights.duplicate_churn += delta;
      break;
    }
    case 'turn_completed': {
      next.turnsCompleted += 1;
      if (event.clean) {
        next.score = clampScore(next.score - 10, thresholds.maxScore);
      }
      break;
    }
  }

  return next;
}

/**
 * Pure projection: evaluates a FatigueState into an immutable FatigueSnapshot DTO.
 */
export function evaluateFatigueSnapshot(
  state: FatigueState,
  thresholds: FatigueThresholds = DEFAULT_FATIGUE_THRESHOLDS
): FatigueSnapshot {
  const score = clampScore(state.score, thresholds.maxScore);
  const failureRate = state.totalSteps > 0
    ? Math.round((state.totalFailures / state.totalSteps) * 1000) / 1000
    : 0;

  let level: FatigueLevel = 'fresh';
  let recommendation: FatigueRecommendation = 'continue';
  if (score >= thresholds.criticalScore) {
    level = 'critical';
    recommendation = 'force_refresh';
  } else if (score >= thresholds.fatiguedScore) {
    level = 'fatigued';
    recommendation = 'switch_model_or_pause';
  } else if (score >= thresholds.elevatedScore) {
    level = 'elevated';
    recommendation = 'compact_and_refocus';
  }

  let dominantPainSource: FatiguePainSource | null = null;
  let maxWeight = 0;
  for (const [src, weight] of Object.entries(state.sourceWeights) as Array<[FatiguePainSource, number]>) {
    if (weight > maxWeight) {
      maxWeight = weight;
      dominantPainSource = src;
    }
  }

  let repeatedErrorCategory: { category: string; count: number } | null = null;
  for (const [category, count] of Object.entries(state.errorCategoryCounts)) {
    if (count >= 2 && (!repeatedErrorCategory || count > repeatedErrorCategory.count)) {
      repeatedErrorCategory = { category, count };
    }
  }

  const reasons: string[] = [];
  if (state.totalFailures > 0) {
    reasons.push(`tool failures: ${state.totalFailures}/${state.totalSteps} (${Math.round(failureRate * 100)}%)`);
  }
  if (repeatedErrorCategory) {
    reasons.push(`repeated error category '${repeatedErrorCategory.category}' (${repeatedErrorCategory.count}x)`);
  }
  if (state.compactionEvents > 0) {
    reasons.push(`context compactions: ${state.compactionEvents}${state.highCompactionEvents > 0 ? ` (${state.highCompactionEvents} high-level)` : ''}`);
  }
  if (state.xmlRetries > 0) {
    reasons.push(`XML format retries: ${state.xmlRetries}`);
  }
  if (state.securityBreaches > 0) {
    reasons.push(`security guardrail breaches: ${state.securityBreaches}`);
  }
  if (state.duplicateWarnings > 0) {
    reasons.push(`duplicate-call churn warnings: ${state.duplicateWarnings}`);
  }

  return {
    score,
    level,
    recommendation,
    totalSteps: state.totalSteps,
    totalFailures: state.totalFailures,
    failureRate,
    compactionEvents: state.compactionEvents,
    xmlRetries: state.xmlRetries,
    securityBreaches: state.securityBreaches,
    duplicateWarnings: state.duplicateWarnings,
    turnsCompleted: state.turnsCompleted,
    dominantPainSource,
    repeatedErrorCategory,
    reasons,
  };
}

/**
 * Stateful per-session/per-turn nociception monitor backed by pure reducers.
 */
export class SessionFatigueMonitor {
  private state: FatigueState;
  private readonly thresholds: FatigueThresholds;
  private turnPainEvents: number = 0;

  constructor(
    thresholds: Partial<FatigueThresholds> = {},
    initialState?: Partial<FatigueState> | null,
    opts: { nowMs?: number; fallbackLastUpdatedAt?: string } = {}
  ) {
    this.thresholds = { ...DEFAULT_FATIGUE_THRESHOLDS, ...thresholds };
    const base = createInitialFatigueState();
    if (initialState && typeof initialState === 'object') {
      const merged: FatigueState = {
        ...base,
        ...initialState,
        errorCategoryCounts: { ...base.errorCategoryCounts, ...(initialState.errorCategoryCounts || {}) },
        sourceWeights: { ...base.sourceWeights, ...(initialState.sourceWeights || {}) },
      };
      this.state = applyFatigueTimeDecay(merged, opts.nowMs, {
        fallbackLastUpdatedAt: opts.fallbackLastUpdatedAt,
        maxScore: this.thresholds.maxScore,
      });
    } else {
      this.state = base;
    }
  }

  public static fromState(
    savedState: Partial<FatigueState> | null | undefined,
    thresholds: Partial<FatigueThresholds> = {},
    opts: { nowMs?: number; fallbackLastUpdatedAt?: string } = {}
  ): SessionFatigueMonitor {
    return new SessionFatigueMonitor(thresholds, savedState, opts);
  }

  public record(event: FatigueSignalEvent, nowMs: number = Date.now()): FatigueSnapshot {
    if (
      event.kind === 'tool_failure' ||
      event.kind === 'xml_retry' ||
      event.kind === 'security_breach' ||
      event.kind === 'compaction' ||
      event.kind === 'duplicate_warning'
    ) {
      this.turnPainEvents += 1;
    }
    this.state = reduceFatigueState(this.state, event, this.thresholds, nowMs);
    return this.getSnapshot();
  }

  public getTurnPainEvents(): number {
    return this.turnPainEvents;
  }

  public getSnapshot(): FatigueSnapshot {
    return evaluateFatigueSnapshot(this.state, this.thresholds);
  }

  public toState(): FatigueState {
    return {
      ...this.state,
      errorCategoryCounts: { ...this.state.errorCategoryCounts },
      sourceWeights: { ...this.state.sourceWeights },
    };
  }

  public reset(): void {
    this.state = createInitialFatigueState();
    this.turnPainEvents = 0;
  }
}
