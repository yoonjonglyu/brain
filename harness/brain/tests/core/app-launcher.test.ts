// tests/core/app-launcher.test.ts
// Verifies unified app-launcher registry, alias resolution, entry resolution,
// JS script syntax integrity, and run_gateway.js modularization size cap.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  APP_REGISTRY,
  resolveAppEntry,
  resolveSubcommandApp,
} from '../../scripts/app-launcher.js';

const PKG_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SCRIPTS_DIR = path.join(PKG_ROOT, 'scripts');

function collectJsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

async function run() {
  console.log('🧪 [App Launcher] Testing unified registry, aliases, entries & script modularity...\n');

  // 1. Registry covers all 5 companion surfaces
  for (const name of ['api', 'cockpit', 'gateway', 'yongyeon', 'live-control'] as const) {
    assert.ok(APP_REGISTRY[name], `Missing APP_REGISTRY entry: ${name}`);
  }
  console.log('  ✅ 1. APP_REGISTRY covers api, cockpit, gateway, yongyeon, live-control');

  // 2. Alias resolution
  assert.equal(resolveSubcommandApp('api'), 'api');
  assert.equal(resolveSubcommandApp('serve'), 'api');
  assert.equal(resolveSubcommandApp('web'), 'api');
  assert.equal(resolveSubcommandApp('LIVE'), 'live-control');
  assert.equal(resolveSubcommandApp('yongyeon'), 'yongyeon');
  assert.equal(resolveSubcommandApp('gateway'), 'gateway');
  assert.equal(resolveSubcommandApp('doctor'), null);
  assert.equal(resolveSubcommandApp(''), null);
  console.log('  ✅ 2. resolveSubcommandApp alias & unknown-token mapping verified');

  // 3. Entry resolution finds real files for every registered app
  for (const name of ['api', 'cockpit', 'gateway', 'yongyeon', 'live-control']) {
    const entry = resolveAppEntry(name, PKG_ROOT);
    assert.ok(entry && fs.existsSync(entry.file), `resolveAppEntry('${name}') must point to an existing file`);
  }
  console.log('  ✅ 3. resolveAppEntry resolved existing entrypoints for all 5 apps');

  // 4. Every JS script under harness/brain/scripts/ passes node --check and stays < 1,000 lines
  const jsFiles = collectJsFiles(SCRIPTS_DIR);
  assert.ok(jsFiles.length >= 6, 'Expected launcher & gateway script modules');
  for (const file of jsFiles) {
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(check.status, 0, `node --check failed for ${file}: ${check.stderr}`);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).length;
    assert.ok(lines < 1000, `Script ${path.relative(PKG_ROOT, file)} exceeds 1,000 lines (${lines})`);
  }
  const runGwLines = fs.readFileSync(path.join(SCRIPTS_DIR, 'run_gateway.js'), 'utf8').split(/\r?\n/).length;
  assert.ok(runGwLines < 550, `run_gateway.js should stay modular (< 550 lines), got ${runGwLines}`);
  console.log(`  ✅ 4. All ${jsFiles.length} JS script(s) passed node --check & size cap (run_gateway.js=${runGwLines} lines)`);

  console.log('\n🎉 [App Launcher] All checks passed!');
}

run().catch((err) => {
  console.error('❌ app-launcher.test.ts failed:', err);
  process.exit(1);
});
