// src/kernel/constants.ts
// Pure Layer-0 constants shared by infra, guards, and core (zero upward imports)

export const RBAC_ADMIN_ONLY_COMMANDS = new Set([
  '/env',
  '/setup',
  '/key',
  '/mcp',
  '/budget',
  '/sandbox',
  '/approve',
  '/rewind',
  '/undo',
  '/rollback',
  '/yolo',
  '/workspace',
  '/cd',
  '/desktop',
  '/cu',
  '/remote',
  '/skill-install',
  '/plugin',
  '/plugins',
  '/config',
  '/model',
  '/update',
  '/rsi',
  '/cron',
  '/task',
  '/self',
]);

export const CRON_ALIASES: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

export const CRON_WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

// ── Model & Pricing Defaults (Layer-0 SSOT) ──────────────────────────────────
export const DEFAULT_MODEL_ID = 'gemma-4-26b';

export const DEFAULT_MODEL_STAGES = {
  planner: 'gemma-4-31b',
  worker: 'gemma-4-26b',
  verifier: 'gemma-4-31b',
};

export const DEFAULT_SPECIALIZED_MODELS = {
  image: 'gemma-4-31b',
  coding: 'gemma-4-31b',
  reasoning: 'gemma-4-31b',
  fast: 'gemma-4-26b',
  blender: 'gemma-4-26b',
};

export const DEFAULT_SAFETY_FALLBACK_CHAIN = ['gemini-3.8-flash', 'gemma-4-31b'];

export const FALLBACK_PRICING_PER_1M: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /^(ollama|local)\/|^(ollama|local)-|gemma.*local/i, input: 0, output: 0 },
  { match: /:free$/i, input: 0, output: 0 },
  { match: /claude-3-5-haiku|claude-haiku/i, input: 0.8, output: 4.0 },
  { match: /claude-3-7-sonnet|claude-sonnet-4|claude-3-5-sonnet/i, input: 3.0, output: 15.0 },
  { match: /claude-opus-4|claude-3-opus/i, input: 15.0, output: 75.0 },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash|gemini-flash/i, input: 0.15, output: 0.6 },
  { match: /gemini-2\.5-pro|gemini-pro/i, input: 1.25, output: 10.0 },
  { match: /gemma/i, input: 0.05, output: 0.1 },
  { match: /gpt-4o-mini|o4-mini|o3-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4o|gpt-4\.1/i, input: 2.5, output: 10.0 },
  { match: /o3|o1/i, input: 10.0, output: 40.0 },
  { match: /deepseek/i, input: 0.27, output: 1.1 },
];
