// src/models/defaults.ts
// Centralized default configurations and fallback chains for ModelManager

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

