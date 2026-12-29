// apps/yongyeon/src/world-model/rollout.js
// Compatibility barrel — canonical rollout sandbox lives in src/kernel/rollout.js.

export {
  WorldBranch,
  defaultPresetCandidatePlans,
  simulateRollout,
  computePredictionError,
} from '../kernel/rollout.js';
