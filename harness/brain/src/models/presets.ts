// src/models/presets.ts
// Re-export pure Layer-0 model presets from kernel (zero upward dependencies)

export {
  DEFAULT_MODEL_PRESETS,
  DEFAULT_PIPELINE_PRESETS,
  SPECIALIZED_ALIAS_MAP,
  MODEL_ID_ALIAS_MAP,
  findPresetByIndexOrQuery,
  type ModelPreset,
  type PipelinePreset,
} from '../kernel/presets.js';
