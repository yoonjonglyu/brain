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

  const forcedMode = String(process.env.BRAIN_RUNTIME_MODE || '').trim().toLowerCase();
  let useTs = false;
  if (forcedMode === 'source') {
    useTs = true;
  } else if (forcedMode === 'dist') {
    useTs = false;
  } else if (fs.existsSync(tsMain)) {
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

  async function loadMainFn(entryFile) {
    const mod = await import(pathToFileURL(entryFile).href);
    const mainFn = mod.main || mod.default;
    if (typeof mainFn !== 'function') {
      throw new Error(`Entrypoint '${entryFile}' does not export a callable main function.`);
    }
    return mainFn;
  }

  async function runResolvedMain(mainFn, mode, entryFile) {
    process.env.BRAIN_RUNTIME_MODE = mode;
    process.env.BRAIN_RUNTIME_ENTRY = entryFile;
    try {
      await mainFn();
    } catch (err) {
      console.error(`Fatal Brain CLI Error (${mode}: ${path.relative(pkgRoot, entryFile)}):`, err);
      process.exit(1);
    }
  }

  let resolvedMain = null;
  let resolvedMode = 'dist';
  let resolvedEntry = distMain;

  if (useTs) {
    // Only loader/module preparation may fall back to dist; once main() starts, never re-enter.
    try {
      const { register } = await import('tsx/esm/api');
      register();
      resolvedMain = await loadMainFn(tsMain);
      resolvedMode = 'source';
      resolvedEntry = tsMain;
    } catch (loaderErr) {
      if (forcedMode !== 'source' && fs.existsSync(distMain)) {
        console.warn(
          `[Brain CLI] Source loader failed before main() started (${loaderErr?.message || loaderErr}); falling back to dist build.`
        );
        try {
          resolvedMain = await loadMainFn(distMain);
          resolvedMode = 'dist';
          resolvedEntry = distMain;
        } catch (distLoaderErr) {
          console.error('Fatal Brain CLI loader error (dist fallback):', distLoaderErr);
          process.exit(1);
        }
      } else {
        console.error('Missing tsx runtime dependency or source loader error:', loaderErr?.message || loaderErr);
        process.exit(1);
      }
    }
  } else if (fs.existsSync(distMain)) {
    try {
      resolvedMain = await loadMainFn(distMain);
      resolvedMode = 'dist';
      resolvedEntry = distMain;
    } catch (distLoaderErr) {
      console.error('Fatal Brain CLI loader error (dist):', distLoaderErr);
      process.exit(1);
    }
  } else {
    try {
      const { register } = await import('tsx/esm/api');
      register();
      resolvedMain = await loadMainFn(tsMain);
      resolvedMode = 'source';
      resolvedEntry = tsMain;
    } catch (loaderErr) {
      console.error('Missing tsx runtime dependency or source loader error:', loaderErr?.message || loaderErr);
      process.exit(1);
    }
  }

  await runResolvedMain(resolvedMain, resolvedMode, resolvedEntry);
}
