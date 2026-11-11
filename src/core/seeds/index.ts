// src/core/seeds/index.ts
// Central registry for baseline seeds, initial templates, and domain knowledge

export * from './intent-seeds';
export * from './domain-seeds';
export * from './memory-seeds';

// CJS dual-export bridge
import * as intentSeeds from './intent-seeds';
import * as domainSeeds from './domain-seeds';
import * as memorySeeds from './memory-seeds';

const seeds = {
  ...intentSeeds,
  ...domainSeeds,
  ...memorySeeds,
};

export default seeds;
module.exports = seeds;
Object.assign(module.exports, seeds);

