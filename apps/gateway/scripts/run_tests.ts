// apps/gateway/scripts/run_tests.ts
// Hermetic sequential test runner for @ryuis-brain/gateway (isolated temp BRAIN_HOME/BRAIN_DATA_DIR per suite).

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const TESTS_DIR = path.join(PROJECT_ROOT, 'tests');
const TSX_BIN = path.resolve(PROJECT_ROOT, 'node_modules/tsx/dist/cli.mjs');

function discoverSuites(): string[] {
  if (!fs.existsSync(TESTS_DIR)) return [];
  return fs
    .readdirSync(TESTS_DIR)
    .filter((name) => name.endsWith('.test.ts') || name.endsWith('.test.js'))
    .sort()
    .map((name) => path.join(TESTS_DIR, name));
}

function runSuite(file: string): Promise<{ name: string; ok: boolean; ms: number; output: string }> {
  const name = path.basename(file);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `brain-gw-test-${name.replace(/[^a-z0-9]/gi, '-')}-`));
  const tmpHome = path.join(tmpRoot, 'home');
  const tmpData = path.join(tmpRoot, 'data');
  const tmpWorkspace = path.join(tmpRoot, 'workspace');
  fs.mkdirSync(tmpHome, { recursive: true });
  fs.mkdirSync(tmpData, { recursive: true });
  fs.mkdirSync(tmpWorkspace, { recursive: true });

  const start = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TSX_BIN, file], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        BRAIN_TEST_RUN: 'true',
        BRAIN_HOME: tmpHome,
        BRAIN_DATA_DIR: tmpData,
        BRAIN_WORKSPACE: tmpWorkspace,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (c) => (output += c.toString()));
    child.stderr.on('data', (c) => (output += c.toString()));
    child.on('close', (code) => {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {}
      resolve({ name, ok: code === 0, ms: Date.now() - start, output });
    });
    child.on('error', (err) => {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {}
      resolve({ name, ok: false, ms: Date.now() - start, output: String(err?.message || err) });
    });
  });
}

async function main() {
  const suites = discoverSuites();
  console.log(`\n🧪 [@ryuis-brain/gateway] Running ${suites.length} test suite(s) sequentially...\n`);
  let failed = 0;
  for (const file of suites) {
    const res = await runSuite(file);
    if (res.ok) {
      console.log(`  ✅ PASS  ${res.name} (${res.ms}ms)`);
    } else {
      failed++;
      console.error(`  ❌ FAIL  ${res.name} (${res.ms}ms)`);
      console.error(res.output);
    }
  }
  console.log(`\nSummary: ${suites.length - failed}/${suites.length} passed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Runner error:', err);
  process.exit(1);
});
