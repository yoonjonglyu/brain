// src/models/decision/jev-adapter.ts
// TypeSafe AI Jev-compatible REST System 1 DecisionModelAdapter with strict timeout & schema validation.

import type {
  CalibratedResult,
  DecisionBatchQuery,
  DecisionContext,
  DecisionModelAdapter,
  DecisionOption,
} from './types.js';

export interface JevAdapterOptions {
  baseUrl?: string;
  apiKeyEnv?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function clamp01(v: unknown, fallback = 0.5): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

export class JevDecisionAdapter implements DecisionModelAdapter {
  private readonly baseUrl: string;
  private readonly apiKeyEnv: string;
  private readonly explicitKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: JevAdapterOptions = {}) {
    this.baseUrl = String(opts.baseUrl || process.env.JEV_API_URL || '').trim().replace(/\/+$/, '');
    this.apiKeyEnv = opts.apiKeyEnv || 'JEV_API_KEY';
    this.explicitKey = opts.apiKey;
    this.timeoutMs = Math.max(100, Math.min(10_000, Number(opts.timeoutMs) || 800));
    this.fetchImpl = opts.fetchImpl || globalThis.fetch;
  }

  private resolveKey(): string {
    if (this.explicitKey && this.explicitKey.trim()) return this.explicitKey.trim();
    const envVal = process.env[this.apiKeyEnv];
    return typeof envVal === 'string' ? envVal.trim() : '';
  }

  public isAvailable(): boolean {
    return Boolean(this.baseUrl && this.resolveKey() && typeof this.fetchImpl === 'function');
  }

  private async postJson<T>(endpoint: string, body: Record<string, unknown>, ctx: DecisionContext): Promise<T> {
    if (!this.isAvailable()) {
      throw new Error('JevDecisionAdapter is not configured (missing baseUrl or API key).');
    }
    const timeout = Math.max(100, Math.min(10_000, Number(ctx?.timeoutMs) || this.timeoutMs));
    const timeoutSignal = AbortSignal.timeout(timeout);
    const signal = ctx?.signal
      ? AbortSignal.any([ctx.signal, timeoutSignal])
      : timeoutSignal;

    const res = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.resolveKey()}`,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      throw new Error(`Jev HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  public async choice(
    ctx: DecisionContext,
    question: string,
    options: DecisionOption[]
  ): Promise<CalibratedResult<string>> {
    const started = performance.now();
    const raw = await this.postJson<any>('/v1/decision/choice', {
      task: ctx.task,
      state: ctx.state,
      question,
      options,
    }, ctx);
    const validIds = new Set(options.map((o) => o.id));
    if (typeof raw?.value !== 'string' || !validIds.has(raw.value)) {
      throw new Error('Invalid Jev choice response value.');
    }
    return {
      value: raw.value,
      confidence: clamp01(raw.confidence, 0.5),
      probabilities: raw.probabilities && typeof raw.probabilities === 'object' ? raw.probabilities : undefined,
      source: 'jev',
      latencyMs: Number((performance.now() - started).toFixed(2)),
      inputTokens: typeof raw.inputTokens === 'number' ? raw.inputTokens : undefined,
    };
  }

  public async score(
    ctx: DecisionContext,
    question: string,
    rubric: string[]
  ): Promise<CalibratedResult<number>> {
    const started = performance.now();
    const raw = await this.postJson<any>('/v1/decision/score', {
      task: ctx.task,
      state: ctx.state,
      question,
      rubric,
    }, ctx);
    if (typeof raw?.value !== 'number' || !Number.isFinite(raw.value)) {
      throw new Error('Invalid Jev score response value.');
    }
    return {
      value: clamp01(raw.value, 0.5),
      confidence: clamp01(raw.confidence, 0.5),
      source: 'jev',
      latencyMs: Number((performance.now() - started).toFixed(2)),
      inputTokens: typeof raw.inputTokens === 'number' ? raw.inputTokens : undefined,
    };
  }

  public async noul(
    ctx: DecisionContext,
    statement: string
  ): Promise<CalibratedResult<boolean>> {
    const started = performance.now();
    const raw = await this.postJson<any>('/v1/decision/noul', {
      task: ctx.task,
      state: ctx.state,
      statement,
    }, ctx);
    if (typeof raw?.value !== 'boolean') {
      throw new Error('Invalid Jev noul response value.');
    }
    return {
      value: raw.value,
      confidence: clamp01(raw.confidence, 0.5),
      probabilities: raw.probabilities && typeof raw.probabilities === 'object' ? raw.probabilities : undefined,
      source: 'jev',
      latencyMs: Number((performance.now() - started).toFixed(2)),
      inputTokens: typeof raw.inputTokens === 'number' ? raw.inputTokens : undefined,
    };
  }

  public async batchEvaluate(
    ctx: DecisionContext,
    queries: DecisionBatchQuery[]
  ): Promise<Record<string, CalibratedResult<unknown>>> {
    const started = performance.now();
    const raw = await this.postJson<any>('/v1/decision/batch', {
      task: ctx.task,
      state: ctx.state,
      queries,
    }, ctx);
    if (!raw?.results || typeof raw.results !== 'object') {
      throw new Error('Invalid Jev batch response.');
    }
    const latencyMs = Number((performance.now() - started).toFixed(2));
    const out: Record<string, CalibratedResult<unknown>> = {};
    for (const q of queries) {
      const r = raw.results[q.id];
      if (!r || typeof r !== 'object') continue;
      out[q.id] = {
        value: r.value,
        confidence: clamp01(r.confidence, 0.5),
        probabilities: r.probabilities && typeof r.probabilities === 'object' ? r.probabilities : undefined,
        source: 'jev',
        latencyMs,
        inputTokens: typeof r.inputTokens === 'number' ? r.inputTokens : undefined,
      };
    }
    return out;
  }
}
