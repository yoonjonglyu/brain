// src/models/presets.ts
// Model presets, pipeline presets, and alias mapping tables

export interface ModelPreset {
  id: string;
  name: string;
  desc: string;
  endpoint: string;
  modelName: string;
  tier: number;
  contextWindow: number;
  apiKeyProvider: string | null;
  apiKeyEnv: string;
  isLocal?: boolean;
  capabilities?: {
    capacityClass?: 'compact' | 'standard' | 'flagship';
    supportsSystemInstruction?: boolean;
    tpmLimit?: number;
    timeoutMs?: number;
    maxRetries?: number;
  };
  pricing?: {
    inputPer1M: number;
    outputPer1M: number;
  };
}

export interface PipelinePreset {
  id: string;
  name: string;
  desc: string;
  stages: {
    planner: string;
    worker: string;
    verifier: string;
  };
}

export const DEFAULT_MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'gemma-4-26b',
    name: 'Google Gemma 4 26B MoE (Recommended)',
    desc: 'Ultra-lightweight, ultra-low-cost test-optimized (token-saving default model)',
    endpoint: 'google',
    modelName: 'gemma-4-26b-a4b-it',
    tier: 2,
    contextWindow: 262144,
    apiKeyProvider: 'gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
    capabilities: {
      capacityClass: 'compact',
      supportsSystemInstruction: false,
      tpmLimit: 16000,
      timeoutMs: 45000,
      maxRetries: 1,
    },
    pricing: { inputPer1M: 0.03, outputPer1M: 0.08 },
  },
  {
    id: 'gemma-4-31b',
    name: 'Google Gemma 4 31B Dense',
    desc: 'Top open-weight flagship for deep design, coding, and verification (Google AI Studio)',
    endpoint: 'google',
    modelName: 'gemma-4-31b-it',
    tier: 1,
    contextWindow: 262144,
    apiKeyProvider: 'gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
    capabilities: {
      capacityClass: 'compact',
      supportsSystemInstruction: false,
      tpmLimit: 16000,
      timeoutMs: 45000,
      maxRetries: 1,
    },
    pricing: { inputPer1M: 0.04, outputPer1M: 0.1 },
  },
  {
    id: 'gemini-4-argon',
    name: 'Google Gemini 4 Argon (Antigravity Flagship)',
    desc: 'Google Antigravity official ultra-high-intelligence autonomous coding & complex reasoning model (Google AI Studio)',
    endpoint: 'google',
    modelName: 'gemini-4-argon',
    tier: 1,
    contextWindow: 1048576,
    apiKeyProvider: 'gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
    pricing: { inputPer1M: 2.5, outputPer1M: 10 },
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Google Gemini 3.8 Flash',
    desc: 'Ultra-fast response, 1M tokens, autonomous agent flagship',
    endpoint: 'google',
    modelName: 'gemini-3.8-flash',
    tier: 2,
    contextWindow: 1048576,
    apiKeyProvider: 'gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
    pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
  },
  {
    id: 'openrouter/claude-sonnet-5.5',
    name: 'Anthropic Claude Sonnet 5.5',
    desc: 'Top tier for long-horizon agentic coding and high-intelligence system refactoring (OpenRouter)',
    endpoint: 'openrouter',
    modelName: 'anthropic/claude-sonnet-5-5',
    tier: 1,
    contextWindow: 1000000,
    apiKeyProvider: 'openrouter',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    pricing: { inputPer1M: 2, outputPer1M: 10 },
  },
  {
    id: 'gpt-6-astra',
    name: 'OpenAI GPT-6 Astra',
    desc: 'OpenAI next-gen autonomous agentic complex reasoning flagship',
    endpoint: 'openai',
    modelName: 'gpt-6-astra',
    tier: 1,
    contextWindow: 256000,
    apiKeyProvider: 'openai',
    apiKeyEnv: 'OPENAI_API_KEY',
    pricing: { inputPer1M: 2.5, outputPer1M: 10 },
  },
  {
    id: 'ollama/gemma4',
    name: 'Ollama Gemma 4 (Local)',
    desc: 'Completely free local offline execution (no API key required, 0 token cost)',
    endpoint: 'ollama',
    modelName: 'gemma4:26b',
    tier: 2,
    contextWindow: 65536,
    apiKeyProvider: null,
    apiKeyEnv: 'None (Local)',
    isLocal: true,
    pricing: { inputPer1M: 0, outputPer1M: 0 },
  },
];

export const DEFAULT_PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: 'balanced',
    name: 'Gemma Economical Pipeline (Recommended)',
    desc: 'Gemma 31B (Plan) + Gemma 26B (Work) + Gemma 31B (Verify) - minimizes test token cost',
    stages: {
      planner: 'gemma-4-31b',
      worker: 'gemma-4-26b',
      verifier: 'gemma-4-31b',
    },
  },
  {
    id: 'speed',
    name: 'Ultra-Fast / Minimal-Cost Gemma',
    desc: 'Gemma 26B + Gemma 26B + Gemma 26B - fastest response speed and lowest cost',
    stages: {
      planner: 'gemma-4-26b',
      worker: 'gemma-4-26b',
      verifier: 'gemma-4-26b',
    },
  },
  {
    id: 'premium',
    name: 'Premium High-Intelligence (Production)',
    desc: 'Claude Opus 5.5 (Plan) + GPT-6 Astra (Work) + Claude Sonnet 5.5 (Verify)',
    stages: {
      planner: 'openrouter/claude-opus-5.5',
      worker: 'gpt-6-astra',
      verifier: 'openrouter/claude-sonnet-5.5',
    },
  },
  {
    id: 'local',
    name: 'Local Offline',
    desc: 'Ollama Gemma 4 - completely free local pipeline with zero external data leakage',
    stages: {
      planner: 'ollama/gemma4',
      worker: 'ollama/gemma4',
      verifier: 'ollama/gemma4',
    },
  },
];

export const SPECIALIZED_ALIAS_MAP: Record<string, string> = {
  image: 'image',
  vision: 'image',
  screen: 'image',
  screenshot: 'image',
  photo: 'image',
  coding: 'coding',
  code: 'coding',
  refactor: 'coding',
  reasoning: 'reasoning',
  math: 'reasoning',
  logic: 'reasoning',
  fast: 'fast',
  quick: 'fast',
  summary: 'fast',
  blender: 'blender',
  '3d': 'blender',
};

export const MODEL_ID_ALIAS_MAP: Record<string, string> = {
  'gemma4-26b': 'gemma-4-26b',
  'gemma4-31b': 'gemma-4-31b',
  'gemini-flash': 'gemini-3.8-flash',
  'gemini-pro': 'gemini-3.1-pro',
  'claude-sonnet': 'openrouter/claude-sonnet-5.5',
};

/**
 * Find a preset entry by 1-based index or partial ID/name match.
 */
export function findPresetByIndexOrQuery<T extends { id: string; name: string; aliases?: string[] }>(
  presets: T[],
  presetIndexOrId: string | number
): T | null {
  const raw = String(presetIndexOrId).trim();
  if (/^\d+$/.test(raw)) {
    const idx = parseInt(raw, 10) - 1;
    return presets[idx] || null;
  }
  const q = raw.toLowerCase();
  return (
    presets.find(
      (p) =>
        p.id.toLowerCase() === q ||
        (Array.isArray(p.aliases) && p.aliases.some((a) => a.toLowerCase() === q)) ||
        p.name.toLowerCase().includes(q)
    ) || null
  );
}
