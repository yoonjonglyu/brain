// src/core/seeds/index.ts
// Central registry for baseline seeds, initial templates, and domain knowledge

export * from './intent-seeds.js';
export * from './domain-seeds.js';
export * from './memory-seeds.js';

// CJS dual-export bridge
import * as intentSeeds from './intent-seeds.js';
import * as domainSeeds from './domain-seeds.js';
import * as memorySeeds from './memory-seeds.js';

const seeds = {
  ...intentSeeds,
  ...domainSeeds,
  ...memorySeeds,
};

export default seeds;
