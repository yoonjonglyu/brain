// scripts/verify_dist_smoke.js
// Hermetic smoke test for the compiled production dist/ CLI bundle and runtime assets.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { createRequire } from 'node:module';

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
  'deck',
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
  'cockpit-models.js',
  'doll-view.js',
  'companion-settings.js',
  'doll-bots-panel.js',
];

// These entries must resolve the single published package, without a workspace junction.
const BUNDLED_APP_ENTRIES = [
  'dist/bundled-apps/api/dist/server.js',
  'dist/bundled-apps/gateway/dist/daemon.js',
  'dist/bundled-apps/cockpit/src/server.js',
  'dist/bundled-apps/yongyeon/src/cli.js',
];

function assertSinglePackageScope(root, entries) {
  const expected = fs.realpathSync(path.join(root, 'dist/src/runtime.js'));
  for (const rel of entries) {
    const entry = path.join(root, rel);
    let dir = path.dirname(entry);
    while (dir !== root) {
      assert.ok(!fs.existsSync(path.join(dir, 'package.json')), 'Unexpected nested package scope: ' + dir);
      const parent = path.dirname(dir);
      assert.notStrictEqual(parent, dir, 'Entry outside package root');
      dir = parent;
    }
    assert.strictEqual(fs.realpathSync(createRequire(entry).resolve('ryuis-brain/runtime')), expected,
      'Wrong core runtime for ' + rel);
  }
}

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
    const tmpWorkspace = path.join(tmpRoot, 'workspace');
    smokeEnv.BRAIN_WORKSPACE = tmpWorkspace;
    smokeEnv.WORKSPACE_ROOT = tmpWorkspace;
    fs.mkdirSync(tmpWorkspace, { recursive: true });

    // Prove self-reference resolution in a relocated package with NO node_modules,
    // and on the real compiled distribution (which also rejects nested manifests).
    assertSinglePackageScope(PROJECT_ROOT, BUNDLED_APP_ENTRIES);
    const isolatedRoot = path.join(tmpRoot, 'relocated-package');
    for (const rel of ['package.json', 'dist/src/runtime.js', ...BUNDLED_APP_ENTRIES]) {
      const dest = path.join(isolatedRoot, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(PROJECT_ROOT, rel), dest);
    }
    assertSinglePackageScope(isolatedRoot, BUNDLED_APP_ENTRIES);
    console.log('  OK: all four bundled apps resolve the same runtime without workspace links');

    // Import real ESM modules without calling their entrypoint or opening listeners.
    const importProbe = [
      "import assert from 'node:assert/strict';",
      "import { pathToFileURL } from 'node:url';",
      "const [gateway, api, cockpit] = await Promise.all(process.argv.slice(1).map(p => import(pathToFileURL(p).href)));",
      "assert.equal(typeof gateway.main, 'function');",
      "assert.equal(typeof api.BrainApiServer, 'function');",
      "assert.equal(typeof cockpit.createCockpitServer, 'function');",
      "process.exit(0);",
    ].join('\n');
    const importRes = spawnSync(process.execPath, [
      '--input-type=module', '-e', importProbe,
      ...BUNDLED_APP_ENTRIES.slice(1, 2).concat(BUNDLED_APP_ENTRIES[0], BUNDLED_APP_ENTRIES[2]).map(rel => path.join(PROJECT_ROOT, rel)),
    ], { cwd: tmpRoot, env: smokeEnv, encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(importRes.status, 0, 'Bundled app import failed: ' + (importRes.error || importRes.stderr || importRes.stdout));
    console.log('  OK: production Gateway, API and Cockpit module imports');

    // Official plugins deliberately keep independent package scopes: their installer
    // must copy the SDK into each plugin so it can load outside the monorepo.
    const pluginProbe = [
      "import assert from 'node:assert/strict';",
      "import path from 'node:path';",
      "import { pathToFileURL } from 'node:url';",
      "const [catalogFile, source, dest] = process.argv.slice(1);",
      "const { OFFICIAL_PLUGIN_CATALOG, installBundledPlugin } = await import(pathToFileURL(catalogFile).href);",
      "for (const entry of OFFICIAL_PLUGIN_CATALOG) {",
      "  const result = installBundledPlugin(entry.name, { targetRoot: dest, bundledRoot: source });",
      "  assert.equal(result.success, true, JSON.stringify(result));",
      "  const mod = await import(pathToFileURL(path.join(result.installDir, 'index.js')).href);",
      "  assert.ok(mod.default, 'Missing plugin export: ' + entry.name);",
      "}",
      "console.log('Verified ' + OFFICIAL_PLUGIN_CATALOG.length + ' installed official plugins');",
    ].join('\n');
    const pluginRes = spawnSync(process.execPath, [
      '--input-type=module', '-e', pluginProbe,
      path.join(PROJECT_ROOT, 'dist/src/plugins/catalog.js'),
      path.join(PROJECT_ROOT, 'dist/bundled-plugins'), path.join(tmpRoot, 'plugins'),
    ], { cwd: tmpRoot, env: smokeEnv, encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(pluginRes.status, 0, 'Bundled plugin import failed: ' + (pluginRes.error || pluginRes.stderr || pluginRes.stdout));
    console.log('  OK: ' + String(pluginRes.stdout).trim());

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
    assert.ok(out.includes('Loaded Tools: 14'), `Expected Loaded Tools: 14, got:\n${out}`);
    assert.ok(
      !out.includes('register, unregister, listSkills'),
      'Doctor output must NOT leak facade methods in Loaded Tools'
    );
    console.log('  ✅ 3. bin/brain.js doctor in clean production BRAIN_HOME verified');

    // Exercise the real packaged CLI, not only the in-process dispatcher.
    const runBrain = (...args) => {
      const result = spawnSync(process.execPath, [path.join(PROJECT_ROOT, 'bin', 'brain.js'), ...args], {
        cwd: PROJECT_ROOT, env: smokeEnv, encoding: 'utf8', timeout: 60000,
      });
      assert.strictEqual(result.status, 0, `brain ${args[0]} failed: ${result.stderr || result.stdout}`);
      return String(result.stdout || '');
    };
    assert.match(runBrain('--help'), /brain deck/);
    assert.match(runBrain('help', 'deck'), /\/deck register/);
    assert.match(runBrain('help', 'deck'), /\/deck setup/);
    assert.match(runBrain('wizard', 'list'), /brain deck setup/);
    const input = JSON.stringify({ verification: '[plan] "quoted"', path: 'C:\\test\\deck' });
    assert.match(runBrain('deck', 'register', 'dist-deck-smoke', 'builtin.read.system-status',
      '--label', 'Smoke test', '--input', input, '--enable'), /state=enabled/);
    const shown = runBrain('deck', 'show', 'dist-deck-smoke');
    const shownInput = shown.match(/^[^\r\n]*• Input\s*:\s*([^\r\n]+)$/m)?.[1];
    assert.ok(shownInput, 'Packaged CLI must show persisted input');
    assert.deepEqual(JSON.parse(shownInput), JSON.parse(input), 'Packaged CLI must preserve JSON, quotes, and bracket tags');
    assert.match(runBrain('deck', 'run', 'dist-deck-smoke', '--rev', '1', '--key', 'dist-smoke'), /succeeded/);
    assert.match(runBrain('deck', 'run', 'dist-deck-smoke', '--rev', '1', '--key', 'dist-smoke'), /deduped/);
    assert.match(runBrain('deck', 'unregister', 'dist-deck-smoke'), /revoked/);
    console.log('  ✅ Packaged help and Action Deck registration/invocation/deduplication verified in isolated home');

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
