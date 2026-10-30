// core/index.ts
// Backward-compatibility bridge to src/core
export * from '../src/core';
import core from '../src/core';
export default core;
module.exports = core;
