// src/models/reasoning-effort.ts
// Zone B (Atomic Functional): Unified cross-provider Thinking / Reasoning Effort normalization,
// role-based auto mapping, provider payload translation, and 400-rejection detection.

export type ResolvedReasoningEffort = 'minimal' | 'low' | 'medium' | 'high';
export type ReasoningEffortLevel = 'auto' | ResolvedReasoningEffort;

export const REASONING_EFFORT_LEVELS: readonly ReasoningEffortLevel[] = [
  'auto',
  'minimal',
  'low',
  'medium',
  'high',
] as const;

export function normalizeReasoningEffort(raw?: unknown): ReasoningEffortLevel | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === 'auto' || s === 'default') return 'auto';
  if (s === 'minimal' || s === 'min' || s === 'off' || s === 'none') return 'minimal';
  if (s === 'low' || s === 'light') return 'low';
  if (s === 'medium' || s === 'med' || s === 'balanced') return 'medium';
  if (s === 'high' || s === 'xhigh' || s === 'max' || s === 'deep') return 'high';
  return null;
}

export function resolveEffectiveReasoningEffort(params: {
  explicit?: unknown;
  modelSetting?: unknown;
  globalDefault?: unknown;
  roleHint?: string;
}): ResolvedReasoningEffort | null {
  const level =
    normalizeReasoningEffort(params.explicit) ??
    normalizeReasoningEffort(params.modelSetting) ??
    normalizeReasoningEffort(params.globalDefault);

  if (!level) return null;
  if (level !== 'auto') return level;

  const role = String(params.roleHint || '').trim().toLowerCase();
  if (!role) return null;
  if (role === 'probe' || role === 'fast' || role === 'summary') return 'minimal';
  if (role === 'heartbeat' || role === 'doll') return 'low';
  if (role === 'worker' || role === 'default' || role === 'blender' || role === 'image') return 'medium';
  if (role === 'planner' || role === 'verifier' || role === 'reasoning' || role === 'coding') return 'high';
  return null;
}

/**
 * Google Gemini thinkingConfig mapper:
 * - Gemini 2.5 series: thinkingBudget (0 / 1024 / 4096 / 16384)
 * - Gemini 3.x / 4.x / helium / rolling aliases: thinkingLevel (MINIMAL / LOW / MEDIUM / HIGH)
 * - Non-thinking models (e.g. Gemma): undefined (safe no-op)
 */
export function buildGoogleThinkingConfig(
  modelName: string,
  effort: ResolvedReasoningEffort | null
): Record<string, any> | undefined {
  if (!effort) return undefined;
  const clean = String(modelName || '').trim().toLowerCase().replace(/^models\//i, '');
  if (!/^gemini-(?:2\.5|3|4|helium|pro-latest|flash-latest)/i.test(clean)) return undefined;
  if (/(?:tts|transcribe|embedding|imagen|image|veo|live)/i.test(clean)) return undefined;

  if (/^gemini-2\.5-/i.test(clean)) {
    const budgetMap: Record<ResolvedReasoningEffort, number> = {
      minimal: 0,
      low: 1024,
      medium: 4096,
      high: 16384,
    };
    return { thinkingBudget: budgetMap[effort] };
  }

  return { thinkingLevel: effort.toUpperCase() };
}

/**
 * OpenAI & OpenAI-compatible reasoning parameter mapper:
 * - OpenRouter: { reasoning: { effort: 'low' | 'medium' | 'high' } }
 * - Official OpenAI (o-series / gpt-5 / gpt-6): { reasoning_effort: 'minimal' | 'low' | 'medium' | 'high' }
 * - Other OpenAI-compatible hubs: only when supportsReasoning === true
 */
export function buildOpenAiReasoningParams(params: {
  modelName: string;
  baseURL?: string;
  effort: ResolvedReasoningEffort | null;
  supportsReasoning?: boolean;
  isOllama?: boolean;
}): Record<string, any> {
  if (!params.effort) return {};
  const clean = String(params.modelName || '').trim().toLowerCase();
  const base = String(params.baseURL || '').trim().toLowerCase();

  if (base.includes('openrouter.ai')) {
    const eligible =
      params.supportsReasoning === true ||
      /(?:o[134]|gpt-[56]|claude|gemini-[234]|deepseek-r1|qwq|grok)/i.test(clean);
    if (!eligible) return {};
    return { reasoning: { effort: params.effort === 'minimal' ? 'low' : params.effort } };
  }

  const isOfficialOpenAi = !base || base.includes('api.openai.com');
  if (isOfficialOpenAi) {
    const eligible = params.supportsReasoning === true || /^(?:o[134]|gpt-[56])(?:$|[-.])/i.test(clean);
    if (!eligible) return {};
    return { reasoning_effort: params.effort };
  }

  const isOllama = params.isOllama === true || /:11434(?:\/|$)/i.test(base);
  if (isOllama) {
    if (params.supportsReasoning !== true) return {};
    return { reasoning_effort: params.effort === 'minimal' ? 'none' : params.effort };
  }

  if (params.supportsReasoning === true) {
    return { reasoning_effort: params.effort === 'minimal' ? 'low' : params.effort };
  }
  return {};
}

/**
 * Anthropic native Messages API thinking mapper:
 * - minimal: omit thinking block (disabled)
 * - low / medium / high: extended thinking budget_tokens with max_tokens headroom & temperature=1
 */
export function buildAnthropicThinkingParams(params: {
  modelName: string;
  effort: ResolvedReasoningEffort | null;
  maxTokens: number;
  supportsReasoning?: boolean;
}): { thinking?: Record<string, any>; maxTokens?: number; forceTemperatureOne?: boolean } {
  if (!params.effort || params.effort === 'minimal') return {};
  const clean = String(params.modelName || '').trim().toLowerCase();
  const eligible =
    params.supportsReasoning === true ||
    /claude-(?:3[.-]7|4|5|sonnet-[45]|opus-[45])/i.test(clean);
  if (!eligible) return {};

  const budgetMap: Record<'low' | 'medium' | 'high', number> = {
    low: 1024,
    medium: 4096,
    high: 10000,
  };
  const budgetTokens = budgetMap[params.effort];
  const minMaxTokens = budgetTokens + 1024;
  return {
    thinking: { type: 'enabled', budget_tokens: budgetTokens },
    maxTokens: Math.max(Number(params.maxTokens) || 0, minMaxTokens),
    forceTemperatureOne: true,
  };
}

/**
 * Detects HTTP 400 / invalid-argument rejections specifically caused by thinking/reasoning parameters,
 * allowing providers to disable the parameter at runtime and retry once transparently.
 */
export function isThinkingParamRejectedError(err: unknown): boolean {
  if (!err) return false;
  const status = Number((err as any)?.status ?? (err as any)?.statusCode ?? (err as any)?.code ?? NaN);
  const msg = String((err as any)?.message || err || '');
  const mentionsParam =
    /(?:thinkingConfig|thinking_config|thinkingLevel|thinking_level|thinkingBudget|thinking_budget|reasoning_effort|reasoning\.effort|"reasoning"|invalid.*thinking|unknown.*thinking|unsupported.*thinking|unsupported.*reasoning|not support.*thinking|not support.*reasoning|\bthinking\b.*(?:not support|unsupported|invalid|unknown)|\breasoning\b.*(?:not support|unsupported|invalid|unknown))/i.test(
      msg
    );
  if (!mentionsParam) return false;
  if (Number.isFinite(status) && status !== 400 && status !== 422) return false;
  return true;
}
