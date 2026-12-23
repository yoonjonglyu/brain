// src/gateway.js
// Universal ESM bridge for Windows NSSM daemon, systemd, and `brain gateway foreground`
// Transparently loads built JS or compiles TypeScript gateway (gateway.ts) via tsx/esm.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { register } from 'tsx/esm/api';

register();
const gateway = await import('./gateway.ts');
const mainFn = gateway.main || gateway.default?.main;

export const main = mainFn;
export default { ...(gateway.default || {}), main: mainFn };

const isDirectExec = (() => {
  try {
    const argv1 = process.argv[1];
    if (!argv1) return false;
    return import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(argv1))).href;
  } catch {
    return false;
  }
})();

if (isDirectExec && typeof mainFn === 'function') {
  mainFn().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}
