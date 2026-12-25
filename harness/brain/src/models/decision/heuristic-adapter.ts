// src/models/decision/heuristic-adapter.ts
// Zero-cost, deterministic offline System 1 fallback adapter.

import type {
  CalibratedResult,
  DecisionBatchQuery,
  DecisionContext,
  DecisionModelAdapter,
  DecisionOption,
} from './types.js';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

function tokenize(text: string): Set<string> {
  const matches = String(text || '')
    .toLowerCase()
    .match(/[a-z0-9가-힣_]+/g);
  return new Set(matches ? matches.filter((t) => t.length >= 2) : []);
}

function softmax(scores: number[]): number[] {
  if (scores.length === 0) return [];
  const maxVal = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(clamp(s - maxVal, -20, 20)));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / sum);
}

function readNum(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

function readBool(obj: Record<string, unknown>, keys: string[]): boolean | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'boolean') return v;
  }
  return null;
}

export class HeuristicDecisionAdapter implements DecisionModelAdapter {
  public async choice(
    ctx: DecisionContext,
    question: string,
    options: DecisionOption[]
  ): Promise<CalibratedResult<string>> {
    const started = performance.now();
    if (!Array.isArray(options) || options.length === 0) {
      throw new Error('Decision choice requires at least one option.');
    }

    const state = ctx?.state || {};
    const scoreMap = (state.scores || state.weights) as Record<string, number> | undefined;
    const contextTokens = tokenize(`${question} ${JSON.stringify(state)}`);

    const rawScores = options.map((opt) => {
      if (scoreMap && typeof scoreMap === 'object' && typeof scoreMap[opt.id] === 'number' && Number.isFinite(scoreMap[opt.id])) {
        return scoreMap[opt.id];
      }
      const optTokens = tokenize(`${opt.id} ${opt.description}`);
      let overlap = 0;
      for (const t of optTokens) {
        if (contextTokens.has(t)) overlap += 1;
      }
      return optTokens.size > 0 ? (overlap / optTokens.size) * 2.5 : 0;
    });

    const probs = softmax(rawScores);
    const probabilities: Record<string, number> = {};
    let bestIdx = 0;
    for (let i = 0; i < options.length; i++) {
      probabilities[options[i].id] = Number(probs[i].toFixed(4));
      if (probs[i] > probs[bestIdx]) bestIdx = i;
    }

    const topProb = probs[bestIdx] ?? 1 / options.length;
    const uniform = 1 / options.length;
    const spread = options.length > 1 ? (topProb - uniform) / (1 - uniform) : 1;
    const confidence = Number(clamp(0.45 + spread * 0.49, 0.45, 0.94).toFixed(4));

    return {
      value: options[bestIdx].id,
      confidence,
      probabilities,
      source: 'heuristic',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async score(
    ctx: DecisionContext,
    _question: string,
    rubric: string[]
  ): Promise<CalibratedResult<number>> {
    const started = performance.now();
    const state = ctx?.state || {};
    const dims: number[] = [];

    const valid = readBool(state, ['valid']);
    if (valid === false) {
      return {
        value: 0,
        confidence: 0.92,
        source: 'heuristic',
        latencyMs: Number((performance.now() - started).toFixed(2)),
      };
    }

    const utility = readNum(state, ['utility', 'driveUtilityScore', 'score']);
    if (utility !== null) {
      dims.push(clamp(utility > 1 ? utility / 20 : utility, 0, 1));
    }
    const progress = readNum(state, ['progress', 'goalProgress', 'goalFit']);
    if (progress !== null) {
      dims.push(clamp(progress, 0, 1));
    }
    const risk = readNum(state, ['risk', 'riskScore', 'driftSeverity']);
    if (risk !== null) {
      dims.push(clamp(1 - risk, 0, 1));
    }
    const errorCount = readNum(state, ['errorCount', 'errors']);
    if (errorCount !== null) {
      dims.push(clamp(1 - errorCount * 0.25, 0, 1));
    }
    if (valid === true) dims.push(0.85);

    const value =
      dims.length > 0
        ? Number(clamp(dims.reduce((a, b) => a + b, 0) / dims.length, 0, 1).toFixed(4))
        : 0.5;
    const confidence = Number(
      clamp(0.5 + Math.min(0.38, dims.length * 0.1 + (rubric?.length ? 0.04 : 0)), 0.5, 0.9).toFixed(4)
    );

    return {
      value,
      confidence,
      source: 'heuristic',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async noul(
    ctx: DecisionContext,
    _statement: string
  ): Promise<CalibratedResult<boolean>> {
    const started = performance.now();
    const state = ctx?.state || {};
    const task = String(ctx?.task || '').toLowerCase();

    let prob = 0.5;

    if (task === 'should_ping_user') {
      const quietHours = readBool(state, ['quietHours']) === true;
      const unanswered = readNum(state, ['unansweredPingCount', 'unansweredPings']) ?? 0;
      const urgency = readNum(state, ['urgency']) ?? 0.5;
      const summary = String(state.summary || '').trim();
      if (quietHours || unanswered >= 2) {
        prob = 0.08;
      } else if (urgency >= 0.72 && summary.length >= 12) {
        prob = 0.88;
      } else if (urgency < 0.35 || summary.length < 8) {
        prob = 0.12;
      } else {
        prob = 0.52;
      }
    } else if (task === 'goal_progressed') {
      const stagnant = readBool(state, ['stagnant']) === true;
      const repeatedFailure = readBool(state, ['repeatedFailure']) === true;
      const errorCount = readNum(state, ['errorCount', 'errors']) ?? 0;
      const progress = readNum(state, ['progress', 'goalProgress']);
      if (stagnant || repeatedFailure || errorCount >= 2) prob = 0.14;
      else if (progress !== null) prob = clamp(progress, 0.05, 0.95);
      else if (readBool(state, ['success']) === true) prob = 0.86;
      else prob = 0.55;
    } else if (task === 'needs_escalation') {
      const repeatedFailure = readBool(state, ['repeatedFailure']) === true;
      const risk = readNum(state, ['risk', 'riskScore']) ?? 0;
      const errorCount = readNum(state, ['errorCount', 'errors']) ?? 0;
      if (repeatedFailure || risk >= 0.75 || errorCount >= 2) prob = 0.9;
      else if (risk >= 0.45) prob = 0.62;
      else prob = 0.18;
    } else {
      const explicitFlag = readBool(state, ['value', 'flag', 'ok', 'valid', 'success']);
      if (explicitFlag !== null) prob = explicitFlag ? 0.82 : 0.18;
      const stagnant = readBool(state, ['stagnant']) === true;
      const risk = readNum(state, ['risk', 'riskScore']);
      if (stagnant) prob = Math.min(prob, 0.2);
      if (risk !== null) prob = clamp(1 - risk, 0.05, 0.95);
    }

    const value = prob >= 0.5;
    const confidence = Number(clamp(value ? prob : 1 - prob, 0.5, 0.95).toFixed(4));

    return {
      value,
      confidence,
      probabilities: {
        true: Number(prob.toFixed(4)),
        false: Number((1 - prob).toFixed(4)),
      },
      source: 'heuristic',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async batchEvaluate(
    ctx: DecisionContext,
    queries: DecisionBatchQuery[]
  ): Promise<Record<string, CalibratedResult<unknown>>> {
    const entries = await Promise.all(
      queries.map(async (q) => {
        if (q.kind === 'choice') {
          return [q.id, await this.choice(ctx, q.question, q.options)] as const;
        }
        if (q.kind === 'score') {
          return [q.id, await this.score(ctx, q.question, q.rubric)] as const;
        }
        return [q.id, await this.noul(ctx, q.statement)] as const;
      })
    );
    return Object.fromEntries(entries);
  }
}
