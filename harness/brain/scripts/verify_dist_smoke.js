// scripts/verify_dist_smoke.js
// Hermetic smoke test for the compiled production dist/ CLI bundle and runtime assets.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

const BUILT_ENTRYPOINTS = [
  'dist/src/main.js',
  'dist/src/runtime.js',
  'scripts/app-launcher.js',
  'scripts/gateway/os-service.js',
  'scripts/run_api.js',
  'scripts/run_gateway.js',
];

const BUILT_AGENT_TOOLS = [
  'clarify',
  'cron',
  'editor',
  'file',
  'git',
  'memory',
  'self',
  'shell',
  'skill',
  'system',
  'task',
  'voice',
  'web',
];

const BUILT_WEB_ASSETS = [
  'index.html',
  'style.css',
  'aria-logo.svg',
  'aria-logo.png',
  'aria-2d.png',
  'aria-sd.png',
  'stickers/manifest.json',
  'stickers/idle.png',
  'stickers/working.png',
  'stickers/observing.png',
  'stickers/awaiting.png',
  'stickers/sweating.png',
  'stickers/success.png',
  'stickers/resting.png',
  'stickers/idle.webp',
  'stickers/working.webp',
  'stickers/observing.webp',
  'stickers/awaiting.webp',
  'stickers/sweating.webp',
  'stickers/success.webp',
  'stickers/resting.webp',
  'store.js',
  'app.js',
  'modals.js',
  'modals-memory.js',
  'modals-profiles.js',
  'i18n.js',
  'companion-ui.js',
  'remote-desktop.js',
  'cockpit-views.js',
  'doll-view.js',
];

function main() {
  console.log('🧪 [Dist Smoke] Verifying compiled dist/ bundle & production CLI...\n');

  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.version, 'package.json version must be present');

  for (const rel of BUILT_ENTRYPOINTS) {
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, rel)), `Missing built entrypoint: ${rel}`);
  }
  for (const toolName of BUILT_AGENT_TOOLS) {
    const manifestRel = path.join('dist', 'src', 'agent-tools', toolName, 'skill.json');
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, manifestRel)), `Missing synced manifest: ${manifestRel}`);
  }
  for (const assetName of BUILT_WEB_ASSETS) {
    const assetRel = path.join('dist', 'bundled-apps', 'cockpit', 'public', assetName);
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, assetRel)), `Missing Cockpit UI asset: ${assetRel}`);
  }
  assert.ok(
    fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'bundled-apps', 'cockpit', 'src', 'server.js')),
    'Missing bundled Cockpit server: dist/bundled-apps/cockpit/src/server.js'
  );
  assert.ok(
    fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'bundled-apps', 'api', 'dist', 'server.js')),
    'Missing bundled Unified API server: dist/bundled-apps/api/dist/server.js'
  );
  assert.ok(
    fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'bundled-apps', 'gateway', 'dist', 'daemon.js')),
    'Missing bundled Gateway daemon: dist/bundled-apps/gateway/dist/daemon.js'
  );
  for (const name of ['sdk', 'code-graph', 'markdown-vault', 'rss-briefing', 'env-doctor', 'sqlite-explorer', 'git-insights', 'api-inspector', 'clipboard-tools', 'data-table', 'yongyeon-bridge']) {
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'bundled-plugins', name, 'index.js')), 'Missing bundled plugin: ' + name);
  }
  for (const yyRel of ['dist/bundled-apps/yongyeon/src/cli.js', 'dist/bundled-apps/yongyeon/src/renderers/web-play/stage-3d.js', 'dist/bundled-apps/yongyeon/src/renderers/web-play/aria-avatar.js', 'dist/bundled-apps/yongyeon/src/renderers/web-play/vrm-avatar.js', 'scripts/run_yongyeon.js']) {
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, yyRel)), `Missing bundled Yongyeon asset: ${yyRel}`);
  }
  const pkgFiles = Array.isArray(pkg.files) ? pkg.files : [];
  for (const reqFile of ['docs', 'CHANGELOG.md', 'README.ko.md', 'assets/dolls', 'skills', 'scripts/app-launcher.js', 'scripts/gateway', 'scripts/gateway-service-config.js', 'scripts/run_api.js', 'scripts/run_yongyeon.js', 'tools/nssm.exe']) {
    assert.ok(pkgFiles.includes(reqFile), `package.json "files" must include '${reqFile}'`);
  }
  for (const reqRel of ['CHANGELOG.md', 'README.ko.md', 'config/methodology-rules.json', 'docs/STATE.md', 'docs/GATEWAY_OPERATIONS.md', 'scripts/gateway-service-config.js', 'tools/nssm.exe', 'skills/brain-self-guide/SKILL.md', 'assets/dolls/stickers/manifest.json']) {
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, reqRel)), `Missing required release/self-knowledge asset: ${reqRel}`);
  }
  console.log(`  ✅ 1. Built entrypoints, ${BUILT_AGENT_TOOLS.length} tool manifests, ${BUILT_WEB_ASSETS.length} web UI assets & self-knowledge package files verified`);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dist-smoke-'));
  const tmpHome = path.join(tmpRoot, 'home');
  const tmpData = path.join(tmpRoot, 'data');

  try {
    const smokeEnv = {
      ...process.env,
      BRAIN_DEV: '0',
      BRAIN_HOME: tmpHome,
      BRAIN_DATA_DIR: tmpData,
      NODE_ENV: 'production',
    };
    delete smokeEnv.BRAIN_TEST_RUN;

    const verRes = spawnSync(process.execPath, [path.join(PROJECT_ROOT, 'bin', 'brain.js'), '--version'], {
      cwd: PROJECT_ROOT,
      env: smokeEnv,
      encoding: 'utf8',
    });
    assert.strictEqual(
      verRes.status,
      0,
      `brain --version failed (status=${verRes.status}): ${verRes.stderr || verRes.stdout}`
    );
    assert.ok(
      String(verRes.stdout || '').includes(pkg.version),
      `brain --version output must include ${pkg.version}, got: ${verRes.stdout}`
    );
    console.log(`  ✅ 2. bin/brain.js --version verified (${String(verRes.stdout).trim()})`);

    const docRes = spawnSync(process.execPath, [path.join(PROJECT_ROOT, 'bin', 'brain.js'), 'doctor'], {
      cwd: PROJECT_ROOT,
      env: smokeEnv,
      encoding: 'utf8',
    });
    assert.strictEqual(
      docRes.status,
      0,
      `brain doctor failed (status=${docRes.status}): ${docRes.stderr || docRes.stdout}`
    );
    const out = String(docRes.stdout || '');
    assert.ok(out.includes('Brain Diagnostics & Doctor Report'), 'Doctor output header missing');
    assert.ok(out.includes('SQLite (better-sqlite3) functional'), 'Doctor SQLite check failed');
    assert.ok(out.includes('Workspace Root:'), 'Doctor output missing Workspace Root');
    assert.ok(out.includes('Loaded Tools: 13'), `Expected Loaded Tools: 13, got:\n${out}`);
    assert.ok(
      !out.includes('register, unregister, listSkills'),
      'Doctor output must NOT leak facade methods in Loaded Tools'
    );
    console.log('  ✅ 3. bin/brain.js doctor in clean production BRAIN_HOME verified');

    const yyDbPath = path.join(tmpData, 'yongyeon', 'yongyeon.db');
    const yyRes = spawnSync(
      process.execPath,
      [path.join(PROJECT_ROOT, 'bin', 'brain.js'), 'yongyeon', 'inspect', '--db', yyDbPath],
      { cwd: PROJECT_ROOT, env: smokeEnv, encoding: 'utf8' }
    );
    assert.strictEqual(
      yyRes.status,
      0,
      `brain yongyeon inspect failed (status=${yyRes.status}): ${yyRes.stderr || yyRes.stdout}`
    );
    const yyOut = String(yyRes.stdout || '');
    assert.ok(yyOut.includes('용연(龍淵)'), `Expected Yongyeon banner, got:\n${yyOut}`);
    assert.ok(yyOut.includes('<world_observation'), `Expected <world_observation digest, got:\n${yyOut}`);
    console.log('  ✅ 4. bin/brain.js yongyeon inspect (bundled dist) verified');
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log('\n🎉 [Dist Smoke] Production dist CLI & asset verification passed!\n');
}

main();
