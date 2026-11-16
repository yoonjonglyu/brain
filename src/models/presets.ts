// src/models/presets.ts
// 모델 프리셋, 파이프라인 프리셋 및 별칭 매핑 테이블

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
    name: 'Google Gemma 4 26B MoE (기본 추천)',
    desc: '초경량·초저비용 테스트 최적화 (토큰 절약 기본 모델)',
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
    desc: '최상위 오픈 가중치, 심층 설계/코딩/검증 플래그십 (Google AI Studio)',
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
    name: 'Google Gemini 4 Argon (Antigravity 플래그십)',
    desc: '구글 안티그래비티 공식 초고지능 자율 코딩·복합 추론 모델 (Google AI Studio)',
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
    desc: '초고속 반응, 100만 토큰, 자율 에이전트 플래그십',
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
    desc: '장기 에이전틱 코딩 및 고지능 시스템 리팩토링 최상위 (OpenRouter)',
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
    desc: 'OpenAI 차세대 자율 에이전틱 복합 추론 플래그십',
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
    desc: '완전 무료 로컬 오프라인 구동 (API 키 불필요, 0 토큰 비용)',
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
    name: '감마 경제형 파이프라인 (기본 추천)',
    desc: 'Gemma 31B(플랜) + Gemma 26B(워크) + Gemma 31B(검증) - 테스트 토큰 비용 극최소화',
    stages: {
      planner: 'gemma-4-31b',
      worker: 'gemma-4-26b',
      verifier: 'gemma-4-31b',
    },
  },
  {
    id: 'speed',
    name: '초고속 / 최소 비용 감마',
    desc: 'Gemma 26B + Gemma 26B + Gemma 26B - 가장 빠른 반응 속도와 최소 비용',
    stages: {
      planner: 'gemma-4-26b',
      worker: 'gemma-4-26b',
      verifier: 'gemma-4-26b',
    },
  },
  {
    id: 'premium',
    name: '프리미엄 지능형 (실운영용)',
    desc: 'Claude Opus 5.5(플랜) + GPT-6 Astra(워크) + Claude Sonnet 5.5(검증)',
    stages: {
      planner: 'openrouter/claude-opus-5.5',
      worker: 'gpt-6-astra',
      verifier: 'openrouter/claude-sonnet-5.5',
    },
  },
  {
    id: 'local',
    name: '로컬 오프라인형',
    desc: 'Ollama Gemma 4 - 외부 유출 없는 완전 무료 로컬 파이프라인',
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
 * 1-based 인덱스 또는 ID/이름 부분 일치로 프리셋 항목을 찾습니다.
 */
export function findPresetByIndexOrQuery<T extends { id: string; name: string }>(
  presets: T[],
  presetIndexOrId: string | number
): T | null {
  const raw = String(presetIndexOrId).trim();
  if (/^\d+$/.test(raw)) {
    const idx = parseInt(raw, 10) - 1;
    return presets[idx] || null;
  }
  const q = raw.toLowerCase();
  return presets.find((p) => p.id === q || p.name.toLowerCase().includes(q)) || null;
}
