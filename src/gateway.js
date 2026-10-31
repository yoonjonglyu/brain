// src/gateway.js
// Universal CommonJS bridge for Windows NSSM daemon and systemd
// Transparently compiles and runs TypeScript gateway (gateway.ts) via tsx/cjs.

require('tsx/cjs');
const gateway = require('./gateway.ts');

if (typeof gateway.main === 'function') {
  gateway.main().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}
