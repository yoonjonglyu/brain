// src/gateway.js
// Universal ESM bridge for Windows NSSM daemon and systemd
// Transparently compiles and runs TypeScript gateway (gateway.ts) via tsx/esm.

import { register } from 'tsx/esm/api';

register();
const gateway = await import('./gateway.ts');
const mainFn = gateway.main || gateway.default?.main;

if (typeof mainFn === 'function') {
  mainFn().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}
