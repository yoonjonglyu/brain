#!/usr/bin/env node

/**
 * Brain — Enterprise Autonomous Agent Harness & Recursive Execution Framework
 * Binary Entrypoint
 */

const path = require('path');
const fs = require('fs');

// 1. Check whether to run TypeScript source (live dev) or compiled dist (production)
const distMain = path.join(__dirname, '..', 'dist', 'src', 'main.js');
const tsMain = path.join(__dirname, '..', 'src', 'main.ts');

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

if (useTs) {
  try {
    require('tsx/cjs');
    const { main } = require(tsMain);
    main().catch((err) => {
      console.error('Fatal Brain CLI Error:', err);
      process.exit(1);
    });
  } catch (e) {
    if (fs.existsSync(distMain)) {
      const { main } = require(distMain);
      main().catch((err) => {
        console.error('Fatal Brain CLI Error:', err);
        process.exit(1);
      });
    } else {
      console.error('Missing tsx runtime dependency. Please run: npm install -g tsx');
      process.exit(1);
    }
  }
} else if (fs.existsSync(distMain)) {
  const { main } = require(distMain);
  main().catch((err) => {
    console.error('Fatal Brain CLI Error:', err);
    process.exit(1);
  });
} else {
  try {
    require('tsx/cjs');
    const { main } = require(tsMain);
    main().catch((err) => {
      console.error('Fatal Brain CLI Error:', err);
      process.exit(1);
    });
  } catch (e) {
    console.error('Missing tsx runtime dependency. Please run: npm install -g tsx');
    process.exit(1);
  }
}

