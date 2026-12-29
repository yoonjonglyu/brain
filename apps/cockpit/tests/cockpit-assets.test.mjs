// apps/cockpit/tests/cockpit-assets.test.mjs
// Standalone verification for @ryuis-brain/cockpit static assets, i18n, DOM parity & /v1/* proxy

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { COCKPIT_PUBLIC_DIR, createCockpitServer } from '../src/server.js';

const WEB_JS_FILES = [
  'locales/en.js',
  'locales/ko.js',
  'i18n.js',
  'store.js',
  'companion-ui.js',
  'chat-renderer.js',
  'static-i18n.js',
  'app.js',
  'modals.js',
  'modals-memory.js',
  'modals-profiles.js',
  'resource-monitor.js',
  'remote-desktop.js',
  'cockpit-rsi.js',
  'cockpit-inspector.js',
  'cockpit-views.js',
  'doll-view.js',
];

function rawGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => {
        body += c;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(body);
        } catch {}
        resolve({ statusCode: res.statusCode || 0, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function collectDictKeys(obj, prefix = '', out = new Set()) {
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      collectDictKeys(v, key, out);
    } else {
      out.add(key);
    }
  }
  return out;
}

async function run() {
  console.log('🧪 [@ryuis-brain/cockpit] Verifying standalone assets, DOM/i18n parity & proxy...');

  // 1. JS syntax + classic script parse (no ESM exports)
  const allJs = [];
  for (const file of WEB_JS_FILES) {
    const full = path.join(COCKPIT_PUBLIC_DIR, file);
    assert.ok(fs.existsSync(full), `Missing asset: ${file}`);
    const check = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
    assert.equal(check.status, 0, `Syntax error in ${file}: ${check.stderr || check.stdout}`);
    const src = fs.readFileSync(full, 'utf8');
    new vm.Script(src, { filename: file });
    assert.ok(!/^\s*export\b/m.test(src), `${file} must remain a classic browser script`);
    allJs.push(src);
  }
  console.log(`  ✅ 1. ${WEB_JS_FILES.length} classic JS scripts passed syntax & parse checks`);

  // 2. index.html local asset reference integrity
  const html = fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'index.html'), 'utf8');
  const scriptRefs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
  const linkRefs = [...html.matchAll(/<link[^>]+href=["']([^"']+)["']/g)].map((m) => m[1]);
  for (const ref of [...scriptRefs, ...linkRefs]) {
    if (/^https?:\/\//i.test(ref)) continue;
    const cleanRel = ref.replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(COCKPIT_PUBLIC_DIR, cleanRel)), `Missing ref in index.html: ${ref}`);
  }
  console.log('  ✅ 2. index.html local script/stylesheet references verified');

  // 3. DOM ID parity
  const htmlIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
  const combinedJs = allJs.join('\n');
  const missingIds = [];
  for (let i = 0; i < WEB_JS_FILES.length; i++) {
    for (const m of allJs[i].matchAll(/getElementById\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
      const id = m[1];
      const createdInJs = new RegExp(`id=["']${id}["']|\\.id\\s*=\\s*['"]${id}['"]`).test(combinedJs);
      if (!htmlIds.has(id) && !createdInJs) missingIds.push(`${WEB_JS_FILES[i]}: #${id}`);
    }
  }
  assert.deepEqual(missingIds, [], `Missing DOM IDs: ${missingIds.join(', ')}`);
  console.log(`  ✅ 3. DOM ID parity verified (${htmlIds.size} static IDs)`);

  // 4. EN/KO i18n dictionary key parity
  const g = {};
  const sandbox = { window: g, globalThis: g };
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/en.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/ko.js'), 'utf8'), sandbox);
  const enKeys = collectDictKeys(g.__BRAIN_LOCALES?.en);
  const koKeys = collectDictKeys(g.__BRAIN_LOCALES?.ko);
  assert.ok(enKeys.size > 0 && koKeys.size > 0, 'Both EN and KO dictionaries must be non-empty');
  const enOnly = [...enKeys].filter((k) => !koKeys.has(k));
  const koOnly = [...koKeys].filter((k) => !enKeys.has(k));
  assert.deepEqual(enOnly, [], `EN keys missing in KO: ${enOnly.join(', ')}`);
  assert.deepEqual(koOnly, [], `KO keys missing in EN: ${koOnly.join(', ')}`);
  console.log(`  ✅ 4. EN/KO i18n parity verified (${enKeys.size} keys)`);

  // 5. Standalone HTTP static server + path traversal guard + /v1/* reverse proxy
  const upstream = http.createServer((req, res) => {
    if (req.url === '/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', source: 'mock-upstream' }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;

  const cockpit = createCockpitServer({ apiUrl: `http://127.0.0.1:${upstreamPort}` });
  await new Promise((r) => cockpit.listen(0, '127.0.0.1', r));
  const port = cockpit.address().port;

  try {
    const htmlRes = await rawGet(port, '/');
    assert.equal(htmlRes.statusCode, 200);
    assert.ok(String(htmlRes.headers['content-type']).includes('text/html'));

    const cssRes = await rawGet(port, '/style.css');
    assert.equal(cssRes.statusCode, 200);
    assert.ok(String(cssRes.headers['content-type']).includes('text/css'));

    const logoRes = await rawGet(port, '/aria-logo.svg');
    assert.equal(logoRes.statusCode, 200);
    assert.ok(String(logoRes.headers['content-type']).includes('image/svg+xml'));

    const manifestRes = await rawGet(port, '/stickers/manifest.json');
    assert.equal(manifestRes.statusCode, 200);
    assert.equal(manifestRes.json?.transparent, true);

    const travRes = await rawGet(port, '/../../package.json');
    assert.equal(travRes.statusCode, 403, 'Path traversal must be rejected with 403');
    const encTravRes = await rawGet(port, '/%2e%2e/%2e%2e/package.json');
    assert.equal(encTravRes.statusCode, 403, 'Encoded path traversal must be rejected with 403');

    const proxyRes = await rawGet(port, '/v1/health');
    assert.equal(proxyRes.statusCode, 200);
    assert.equal(proxyRes.json?.source, 'mock-upstream');
    console.log('  ✅ 5. Standalone HTTP server, 403 traversal guard & /v1/* proxy verified');
  } finally {
    await new Promise((r) => cockpit.close(r));
    await new Promise((r) => upstream.close(r));
  }

  console.log('\n🎉 ALL @ryuis-brain/cockpit tests PASSED!\n');
}

run().catch((err) => {
  console.error('❌ @ryuis-brain/cockpit test failed:', err);
  process.exit(1);
});
