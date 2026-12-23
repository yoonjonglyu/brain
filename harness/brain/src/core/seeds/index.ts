// src/core/seeds/index.ts
// Central Registry for all Baseline Seeds, Templates, and Runtime Constants

export * from './intent-seeds.js';
export * from './domain-seeds.js';
export * from './memory-seeds.js';
export * from './character-seeds.js';
export * from './recipe-seeds.js';
export * from './runtime-constants.js';
export { PROTOCOL_VERSION, PACKAGE_VERSION } from '../../infra/version.js';

// CJS & Default dual-export bridge
import * as intentSeeds from './intent-seeds.js';
import * as domainSeeds from './domain-seeds.js';
import * as memorySeeds from './memory-seeds.js';
import * as characterSeeds from './character-seeds.js';
import * as recipeSeeds from './recipe-seeds.js';
import * as runtimeConstants from './runtime-constants.js';

const seeds = {
  ...intentSeeds,
  ...domainSeeds,
  ...memorySeeds,
  ...characterSeeds,
  ...recipeSeeds,
  ...runtimeConstants,
};

export default seeds;
