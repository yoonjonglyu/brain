// src/models/decision/small-llm-adapter.ts
// Structured JSON fallback adapter backed by an injectable lightweight/local LLM (e.g. Ollama / Flash-Lite).

import type {
  CalibratedResult,
  DecisionBatchQuery,
  DecisionContext,
  DecisionModelAdapter,
  DecisionOption,
} from './types.js';

export interface SmallLlmAdapterOptions {
  completeJson: (prompt: string, signal?: AbortSignal) => Promise<string>;
  timeoutMs?: number;
}

function clamp01(v: unknown, fallback = 0.5): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

function extractJsonObject(text: string): Record<string, any> {
  const raw = String(text || '').trim();
  const directStart = raw.indexOf('{');
  const directEnd = raw.lastIndexOf('}');
  if (directStart < 0 || directEnd <= directStart) {
    throw new Error('SmallLlmDecisionAdapter response did not contain JSON.');
  }
  const parsed = JSON.parse(raw.slice(directStart, directEnd + 1));
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('SmallLlmDecisionAdapter JSON was not an object.');
  }
  return parsed;
}

export class SmallLlmDecisionAdapter implements DecisionModelAdapter {
  private readonly completeJson: (prompt: string, signal?: AbortSignal) => Promise<string>;
  private readonly timeoutMs: number;

  constructor(opts: SmallLlmAdapterOptions) {
    this.completeJson = opts.completeJson;
    this.timeoutMs = Math.max(100, Math.min(15_000, Number(opts.timeoutMs) || 800));
  }

  private buildSignal(ctx: DecisionContext): AbortSignal {
    const timeout = Math.max(100, Math.min(15_000, Number(ctx?.timeoutMs) || this.timeoutMs));
    const timeoutSignal = AbortSignal.timeout(timeout);
    return ctx?.signal ? AbortSignal.any([ctx.signal, timeoutSignal]) : timeoutSignal;
  }

  public async choice(
    ctx: DecisionContext,
    question: string,
    options: DecisionOption[]
  ): Promise<CalibratedResult<string>> {
    const started = performance.now();
    const prompt = [
      'Return ONLY compact JSON: {"value":"<option_id>","confidence":0..1,"probabilities":{"<id>":0..1}}',
      `Task: ${ctx.task}`,
      `Question: ${question}`,
      `Options: ${JSON.stringify(options)}`,
      `State: ${JSON.stringify(ctx.state)}`,
    ].join('\n');
    const parsed = extractJsonObject(await this.completeJson(prompt, this.buildSignal(ctx)));
    const validIds = new Set(options.map((o) => o.id));
    if (typeof parsed.value !== 'string' || !validIds.has(parsed.value)) {
      throw new Error('SmallLlmDecisionAdapter returned invalid choice option.');
    }
    return {
      value: parsed.value,
      confidence: clamp01(parsed.confidence, 0.6),
      probabilities: parsed.probabilities && typeof parsed.probabilities === 'object' ? parsed.probabilities : undefined,
      source: 'small-llm',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async score(
    ctx: DecisionContext,
    question: string,
    rubric: string[]
  ): Promise<CalibratedResult<number>> {
    const started = performance.now();
    const prompt = [
      'Return ONLY compact JSON: {"value":0..1,"confidence":0..1}',
      `Task: ${ctx.task}`,
      `Question: ${question}`,
      `Rubric: ${JSON.stringify(rubric)}`,
      `State: ${JSON.stringify(ctx.state)}`,
    ].join('\n');
    const parsed = extractJsonObject(await this.completeJson(prompt, this.buildSignal(ctx)));
    if (typeof parsed.value !== 'number' || !Number.isFinite(parsed.value)) {
      throw new Error('SmallLlmDecisionAdapter returned invalid numeric score.');
    }
    return {
      value: clamp01(parsed.value, 0.5),
      confidence: clamp01(parsed.confidence, 0.6),
      source: 'small-llm',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async noul(
    ctx: DecisionContext,
    statement: string
  ): Promise<CalibratedResult<boolean>> {
    const started = performance.now();
    const prompt = [
      'Return ONLY compact JSON: {"value":true|false,"confidence":0..1}',
      `Task: ${ctx.task}`,
      `Statement: ${statement}`,
      `State: ${JSON.stringify(ctx.state)}`,
    ].join('\n');
    const parsed = extractJsonObject(await this.completeJson(prompt, this.buildSignal(ctx)));
    if (typeof parsed.value !== 'boolean') {
      throw new Error('SmallLlmDecisionAdapter returned invalid boolean value.');
    }
    return {
      value: parsed.value,
      confidence: clamp01(parsed.confidence, 0.6),
      source: 'small-llm',
      latencyMs: Number((performance.now() - started).toFixed(2)),
    };
  }

  public async batchEvaluate(
    ctx: DecisionContext,
    queries: DecisionBatchQuery[]
  ): Promise<Record<string, CalibratedResult<unknown>>> {
    const entries = await Promise.all(
      queries.map(async (q) => {
        if (q.kind === 'choice') return [q.id, await this.choice(ctx, q.question, q.options)] as const;
        if (q.kind === 'score') return [q.id, await this.score(ctx, q.question, q.rubric)] as const;
        return [q.id, await this.noul(ctx, q.statement)] as const;
      })
    );
    return Object.fromEntries(entries);
  }
}
