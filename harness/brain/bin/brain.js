#!/usr/bin/env node

/**
 * Brain — Enterprise Autonomous Agent Harness & Recursive Execution Framework
 * Binary Entrypoint (Native ESM)
 */

import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';
import { launchApp, resolveSubcommandApp } from '../scripts/app-launcher.js';

const pkgRoot = path.resolve(import.meta.dirname, '..');
const delegatedApp = resolveSubcommandApp(process.argv[2]);

if (delegatedApp) {
  await launchApp(delegatedApp, process.argv.slice(2), pkgRoot);
} else {
  const distMain = path.join(pkgRoot, 'dist', 'src', 'main.js');
  const tsMain = path.join(pkgRoot, 'src', 'main.ts');

  let useTs = false;
  if (fs.existsSync(tsMain)) {
    if (!fs.existsSync(distMain)) {
      useTs = true;
    } else {
      try {
        const distStat = fs.statSync(distMain);
        const tsStat = fs.statSync(tsMain);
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
