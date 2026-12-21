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
    id: 'openrouter/claude-sonnet-5.5',
    name: 'Anthropic Claude Sonnet 5.5 (OpenRouter)',
    desc: 'Top tier for long-horizon agentic coding and high-intelligence system refactoring',
    endpoint: 'openrouter',
    modelName: 'anthropic/claude-sonnet-5-5',
    tier: 1,
    contextWindow: 1000000,
    apiKeyProvider: 'openrouter',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    pricing: { inputPer1M: 2, outputPer1M: 10 },
  },
  {
    id: 'gpt-6.1-sol',
    name: 'OpenAI GPT-6.1 Sol',
    desc: 'Balanced flagship for coding, tools, and multi-turn autonomous workflows',
    endpoint: 'openai',
    modelName: 'gpt-6.1-sol',
    tier: 1,
    contextWindow: 256000,
    apiKeyProvider: 'openai',
    apiKeyEnv: 'OPENAI_API_KEY',
    pricing: { inputPer1M: 1, outputPer1M: 4 },
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    name: 'Anthropic Claude Sonnet (Direct API)',
    desc: 'Official Anthropic Messages API with prompt caching and SSE streaming',
    endpoint: 'anthropic',
    modelName: 'claude-sonnet-4-5',
    tier: 1,
    contextWindow: 200000,
    apiKeyProvider: 'anthropic',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    pricing: { inputPer1M: 3, outputPer1M: 15 },
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Google Gemini 3.8 Flash',
    desc: 'Ultra-fast response, 1M tokens, autonomous agent flagship (Google AI Studio)',
    endpoint: 'google',
    modelName: 'gemini-3.8-flash',
    tier: 2,
    contextWindow: 1048576,
    apiKeyProvider: 'gemini',
    apiKeyEnv: 'GEMINI_API_KEY',
    pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
  },
  {
    id: 'nvidia/deepseek-v4.1',
    name: 'DeepSeek V4.1 (NVIDIA NIM)',
    desc: 'Fast, cost-effective reasoning and coding via NVIDIA NIM endpoint',
    endpoint: 'nvidia',
    modelName: 'deepseek-ai/deepseek-v4.1-flash',
    tier: 1,
    contextWindow: 128000,
    apiKeyProvider: 'nvidia',
    apiKeyEnv: 'NVIDIA_API_KEY',
    pricing: { inputPer1M: 0.2, outputPer1M: 0.6 },
  },
  {
    id: 'gemma-4-26b',
    name: 'Google Gemma 4 26B MoE',
    desc: 'Ultra-lightweight low-cost compact model (Google AI Studio)',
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
    id: 'openrouter-balanced',
    name: 'OpenRouter Multi-Vendor (Recommended)',
    desc: 'Claude Opus 5.5 (Plan) + Claude Sonnet 5.5 (Work) + Claude Haiku 5.5 (Verify)',
    stages: {
      planner: 'openrouter/claude-opus-5.5',
      worker: 'openrouter/claude-sonnet-5.5',
      verifier: 'openrouter/claude-sonnet-5.5',
    },
  },
  {
    id: 'openai-balanced',
    name: 'OpenAI Official Pipeline',
    desc: 'GPT-6 Astra (Plan) + GPT-6.1 Sol (Work) + GPT-6 Astra (Verify)',
    stages: {
      planner: 'gpt-6-astra',
      worker: 'gpt-6.1-sol',
      verifier: 'gpt-6-astra',
    },
  },
  {
    id: 'google-balanced',
    name: 'Google Gemini / Gemma Economical',
    desc: 'Gemini 3.1 Pro (Plan) + Gemini 3.8 Flash (Work) + Gemini 3.1 Pro (Verify)',
    stages: {
      planner: 'gemini-3.1-pro',
      worker: 'gemini-3.8-flash',
      verifier: 'gemini-3.1-pro',
    },
  },
  {
    id: 'nvidia-balanced',
    name: 'NVIDIA NIM Open Models',
    desc: 'DeepSeek V4.1 (Plan/Work) + Llama 3.3 70B (Verify)',
    stages: {
      planner: 'nvidia/deepseek-v4.1',
      worker: 'nvidia/deepseek-v4.1',
      verifier: 'nvidia/llama-3.3-70b',
    },
  },
  {
    id: 'local',
    name: 'Local Offline (Ollama)',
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
