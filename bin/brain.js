#!/usr/bin/env node

/**
 * Brain — Enterprise Autonomous Agent Harness & Recursive Execution Framework
 * Binary Entrypoint
 */

const path = require('path');
const fs = require('fs');

// 1. If compiled dist/src/main.js exists, execute via pure Node.js
const distMain = path.join(__dirname, '..', 'dist', 'src', 'main.js');
const tsMain = path.join(__dirname, '..', 'src', 'main.ts');

if (fs.existsSync(distMain)) {
  const { main } = require(distMain);
  main().catch((err) => {
    console.error('Fatal Brain CLI Error:', err);
    process.exit(1);
  });
} else {
  // 2. Otherwise load via tsx for development/source environments
  try {
    require('tsx/cjs');
  } catch (e) {
    console.error('Missing tsx runtime dependency. Please run: npm install -g tsx');
    process.exit(1);
  }
  const { main } = require(tsMain);
  main().catch((err) => {
    console.error('Fatal Brain CLI Error:', err);
    process.exit(1);
  });
}

