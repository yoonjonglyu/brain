#!/usr/bin/env node

/**
 * Brain — Enterprise Autonomous Agent Harness & Recursive Execution Framework
 * Binary Entrypoint (Native ESM)
 */

import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';

// Gateway, Yongyeon, and unified API launchers run outside the CLI entrypoint.
const _firstArg = process.argv[2]?.toLowerCase();
if (_firstArg === 'gateway') {
  await import('../scripts/run_gateway.js');
} else if (_firstArg === 'yongyeon') {
  await import('../scripts/run_yongyeon.js');
} else if (_firstArg === 'serve' || _firstArg === 'web' || _firstArg === 'api') {
  await import('../scripts/run_api.js');
} else {
// 1. Check whether to run TypeScript source (live dev) or compiled dist (production)
const distMain = path.join(import.meta.dirname, '..', 'dist', 'src', 'main.js');
const tsMain = path.join(import.meta.dirname, '..', 'src', 'main.ts');

let useTs = false;
if (fs.existsSync(tsMain)) {
  if (!fs.existsSync(distMain)) {
    useTs = true;
  } else {
    try {
      const distStat = fs.statSync(distMain);
      const tsStat = fs.statSync(tsMain);
      // If TypeScript source has been modified after dist, or BRAIN_DEV is set, prefer live TS source
      if (tsStat.mtimeMs > distStat.mtimeMs || process.env.BRAIN_DEV === '1') {
        useTs = true;
      }
    } catch (_) {}
  }
}

async function bootMain(entryFile) {
  const mod = await import(pathToFileURL(entryFile).href);
  const mainFn = mod.main || mod.default;
  await mainFn();
}

if (useTs) {
  try {
    const { register } = await import('tsx/esm/api');
    register();
    await bootMain(tsMain);
  } catch (e) {
    if (fs.existsSync(distMain)) {
      await bootMain(distMain).catch((err) => {
        console.error('Fatal Brain CLI Error:', err);
        process.exit(1);
      });
    } else {
      console.error('Missing tsx runtime dependency or startup error:', e?.message || e);
      process.exit(1);
    }
  }
} else if (fs.existsSync(distMain)) {
  await bootMain(distMain).catch((err) => {
    console.error('Fatal Brain CLI Error:', err);
    process.exit(1);
  });
} else {
  try {
    const { register } = await import('tsx/esm/api');
    register();
    await bootMain(tsMain);
  } catch (e) {
    console.error('Missing tsx runtime dependency or startup error:', e?.message || e);
    process.exit(1);
  }
}
}
