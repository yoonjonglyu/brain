// src/gateway.js
// CommonJS runner bridge for NSSM Windows Service & systemd daemons
// Automatically hooks 'tsx/cjs' to execute TypeScript gateway natively.

require('tsx/cjs');
const gateway = require('./gateway.ts');

if (typeof gateway.main === 'function') {
  gateway.main().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}
