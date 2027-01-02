// apps/cockpit/tests/cockpit-assets.test.mjs
// Standalone verification for @ryuis-brain/cockpit static assets, i18n, DOM parity & /v1/* proxy

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { COCKPIT_PUBLIC_DIR, createCockpitServer } from '../src/server.js';
import { loadMergedLocalesFromJson } from '../scripts/sync-locales.mjs';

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
  'cockpit-models.js',
  'cockpit-deck.js',
  'doll-view.js',
  'companion-settings.js',
  'doll-bots-panel.js',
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

  // 4. Pure-JSON namespace catalogs + generated classic script drift check + i18n runtime check
  const localeDataDir = path.join(COCKPIT_PUBLIC_DIR, 'locales/data');
  const expectedNamespaces = ['core', 'chat-doll', 'ops'];
  const htmlTagRe = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;
  for (const ns of expectedNamespaces) {
    const enPath = path.join(localeDataDir, `${ns}.en.json`);
    const koPath = path.join(localeDataDir, `${ns}.ko.json`);
    assert.ok(fs.existsSync(enPath), `Missing pure-JSON catalog: ${ns}.en.json`);
    assert.ok(fs.existsSync(koPath), `Missing pure-JSON catalog: ${ns}.ko.json`);
    const enNs = JSON.parse(fs.readFileSync(enPath, 'utf8'));
    const koNs = JSON.parse(fs.readFileSync(koPath, 'utf8'));
    const nsEnOnly = Object.keys(enNs).filter((k) => !Object.prototype.hasOwnProperty.call(koNs, k));
    const nsKoOnly = Object.keys(koNs).filter((k) => !Object.prototype.hasOwnProperty.call(enNs, k));
    assert.deepEqual(nsEnOnly, [], `${ns}: EN keys missing in KO: ${nsEnOnly.join(', ')}`);
    assert.deepEqual(nsKoOnly, [], `${ns}: KO keys missing in EN: ${nsKoOnly.join(', ')}`);
    for (const [loc, dict] of [['en', enNs], ['ko', koNs]]) {
      for (const [k, v] of Object.entries(dict)) {
        assert.ok(!htmlTagRe.test(v), `HTML tag disallowed in ${ns}.${loc}.json -> ${k}`);
      }
    }
  }

  const mergedJson = loadMergedLocalesFromJson(localeDataDir);
  const g = {};
  const sandbox = { window: g, globalThis: g };
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/en.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/ko.js'), 'utf8'), sandbox);
  // Compare plain clones to avoid vm realm Object.prototype mismatch in deepStrictEqual
  assert.deepEqual({ ...(g.__BRAIN_LOCALES?.en || {}) }, mergedJson.en, 'locales/en.js is out of sync with locales/data/*.en.json (run sync:locales)');
  assert.deepEqual({ ...(g.__BRAIN_LOCALES?.ko || {}) }, mergedJson.ko, 'locales/ko.js is out of sync with locales/data/*.ko.json (run sync:locales)');

  const enKeys = collectDictKeys(g.__BRAIN_LOCALES?.en);
  const koKeys = collectDictKeys(g.__BRAIN_LOCALES?.ko);
  assert.ok(enKeys.size > 0 && koKeys.size > 0, 'Both EN and KO dictionaries must be non-empty');
  const enOnly = [...enKeys].filter((k) => !koKeys.has(k));
  const koOnly = [...koKeys].filter((k) => !enKeys.has(k));
  assert.deepEqual(enOnly, [], `EN keys missing in KO: ${enOnly.join(', ')}`);
  assert.deepEqual(koOnly, [], `KO keys missing in EN: ${koOnly.join(', ')}`);

  // Runtime check for i18n.js (SUPPORTED_LOCALES, onLocaleChange, formatNumber, uiEnumLabel)
  const memStore = new Map();
  const docEl = { lang: '' };
  const rtSandbox = {
    globalThis: {},
    document: { documentElement: docEl },
    localStorage: {
      getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => memStore.set(k, String(v)),
    },
    Intl,
  };
  rtSandbox.window = rtSandbox.globalThis;
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/en.js'), 'utf8'), rtSandbox);
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'locales/ko.js'), 'utf8'), rtSandbox);
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'i18n.js'), 'utf8'), rtSandbox);
  const rt = rtSandbox.globalThis.BrainI18n;
  assert.ok(rt && Array.isArray(rt.SUPPORTED_LOCALES) && rt.SUPPORTED_LOCALES.includes('en') && rt.SUPPORTED_LOCALES.includes('ko'));
  const seenLocales = [];
  const unsub = rt.onLocaleChange((loc) => seenLocales.push(loc));
  assert.equal(rt.setLocale('ko-KR'), true);
  assert.equal(docEl.lang, 'ko');
  assert.equal(memStore.get('brain_locale'), 'ko');
  assert.deepEqual(seenLocales, ['ko']);
  assert.equal(rt.uiEnumLabel('pressure', 'nominal'), '정상');
  assert.equal(rt.formatNumber(12345), '12,345');
  assert.equal(rt.setLocale('xx-YY'), false);
  unsub();
  assert.equal(rt.setLocale('en'), true);
  assert.deepEqual(seenLocales, ['ko']);
  console.log(`  ✅ 4. Pure-JSON catalogs, sync parity & i18n runtime verified (${enKeys.size} keys, 0 HTML tags)`);

  // Action Deck UI: native catalog, live locale switch, immutable operation values, escaped server strings.
  const deckNodes = new Map();
  const deckNode = (id) => {
    if (!deckNodes.has(id)) deckNodes.set(id, {
      innerHTML: '', textContent: '', style: {}, value: '', checked: false,
      listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; },
    });
    return deckNodes.get(id);
  };
  rtSandbox.document.getElementById = deckNode;
  const mockAction = { id: '<id>', slug: 'demo', revision: 1, state: 'enabled', executionKind: 'direct', display: { label: '<script>unsafe</script>' } };
  const mockInv = { invocationId: 'inv-1', actionSlug: 'demo', actionRevision: 1, status: 'awaiting_approval', errorCode: 'APPROVAL_REQUIRED', summary: '<b>unsafe</b>' };
  const postedBodies = [];
  rtSandbox.fetch = async (url, opts) => {
    if (opts?.method === 'POST') postedBodies.push(JSON.parse(opts.body));
    return { status: 200, json: async () => ({
      ok: true,
      action: { id: 'act-easy', slug: 'url-chatgpt-com', revision: 1, state: 'enabled' },
      actions: url.includes('/actions') ? [mockAction] : [],
      handlers: [{ id: 'sys.health', category: 'builtin.read', riskTier: 1 }],
      invocations: [mockInv],
      apps: [{ name: 'Google Chrome', executablePath: 'C:\\chrome.exe', source: 'registry' }],
    }) };
  };
  vm.runInNewContext(fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'cockpit-deck.js'), 'utf8'), rtSandbox);
  const deck = rtSandbox.window.BrainDeckView;
  deck.initBindings();
  await deck.refreshDeck();
  assert.match(deckNode('deck-tiles-grid').innerHTML, /Run/);
  assert.match(deckNode('deck-tiles-grid').innerHTML, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.match(deckNode('deck-history-list').innerHTML, /Approve/);
  assert.match(deckNode('deck-history-list').innerHTML, /APPROVAL_REQUIRED/);
  assert.match(deckNode('deck-history-list').innerHTML, /&lt;b&gt;unsafe&lt;\/b&gt;/);
  deckNode('deck-reg-input').value = '{bad';
  await deckNode('deck-register-form').listeners.submit({ preventDefault() {}, target: {} });
  assert.match(deckNode('deck-status-banner').textContent, /valid JSON/);
  rt.setLocale('ko');
  assert.match(deckNode('deck-tiles-grid').innerHTML, /실행/);
  assert.match(deckNode('deck-history-list').innerHTML, /승인/);
  assert.match(deckNode('deck-history-list').innerHTML, /awaiting_approval/);
  assert.match(deckNode('deck-history-list').innerHTML, /data-deck-inv="approve"/);
  assert.match(deckNode('deck-status-banner').textContent, /올바른 JSON/);
  rt.setLocale('en');
  assert.match(deckNode('deck-tiles-grid').innerHTML, /Run/);
  // Beginner Quick Add (zero JSON): switches to URL mode and auto-prepends https://
  deckNode('btn-deck-mode-url').listeners.click();
  assert.match(deckNode('deck-preset-chips').innerHTML, /ChatGPT/);
  deckNode('deck-easy-label').value = 'ChatGPT';
  deckNode('deck-easy-url').value = 'chatgpt.com';
  await deckNode('deck-easy-form').listeners.submit({ preventDefault() {} });
  assert.equal(postedBodies.length, 1);
  assert.equal(postedBodies[0].handlerId, 'builtin.control.open-url');
  assert.equal(postedBodies[0].input.url, 'https://chatgpt.com');
  assert.equal(postedBodies[0].display.label, 'ChatGPT');
  assert.equal(postedBodies[0].enableImmediately, true);
  assert.match(deckNode('deck-easy-title').textContent, /Quick Add/);
  for (const match of html.matchAll(/data-i18n-(?:target|aria|placeholder)="(deck[^"]+)"/g)) {
    assert.ok(enKeys.has(match[1]) && koKeys.has(match[1]), 'Missing deck HTML translation: ' + match[1]);
  }
  console.log('  ✅ Action Deck live locale switch and safe dynamic markup verified');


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
    for (const sheet of [
      '/vendor/asharyu/tokens.css',
      '/vendor/asharyu/asharyu-design-web.css',
      '/styles/01-tokens-base.css',
      '/styles/02-layout-shell.css',
      '/styles/03-chat-composer.css',
      '/styles/04-modals-forms.css',
      '/styles/05-companion-remote.css',
      '/styles/06-views-dolls.css',
    ]) {
      const sRes = await rawGet(port, sheet);
      assert.equal(sRes.statusCode, 200, `Expected 200 for ${sheet}`);
      assert.ok(String(sRes.headers['content-type']).includes('text/css'), `Expected text/css for ${sheet}`);
      if (sheet === '/vendor/asharyu/tokens.css') {
        assert.ok(sRes.body.includes('--asharyu-color-semantic-background'));
      }
    }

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

  // 6. A07 Auth scope guard in public/app.js (same-origin /v1/* only)
  const appJsSrc = fs.readFileSync(path.join(COCKPIT_PUBLIC_DIR, 'app.js'), 'utf8');
  assert.ok(appJsSrc.includes('function isSameOriginApiUrl('), 'app.js must define isSameOriginApiUrl');
  assert.ok(!appJsSrc.includes("url.includes('/v1/')"), 'app.js must not use loose substring url.includes("/v1/") for auth');
  const fnMatch = appJsSrc.match(/function isSameOriginApiUrl\(rawUrl\)[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isSameOriginApiUrl implementation must be extractable');
  const origin = ['http:', '//127.0.0.1:3199'].join('');
  const foreignOrigin = ['https:', '//other-host.invalid'].join('');
  const evalOriginCheck = new Function('window', `${fnMatch[0]}; return isSameOriginApiUrl;`)({
    location: { origin },
  });
  assert.equal(evalOriginCheck('/v1/sessions'), true);
  assert.equal(evalOriginCheck(`${origin}/v1/health`), true);
  assert.equal(evalOriginCheck(`${foreignOrigin}/v1/sessions`), false, 'Cross-origin /v1/ must never receive auth');
  assert.equal(evalOriginCheck('//other-host.invalid/v1/sessions'), false, 'Protocol-relative cross-origin /v1/ must be rejected');
  assert.equal(evalOriginCheck('/other/v1/sessions'), false, 'Non-/v1/ prefix path must be rejected');
  assert.equal(evalOriginCheck('/v1/../escape'), false, 'Path traversal out of /v1/ must be rejected');
  console.log('  ✅ 6. A07 same-origin /v1/ auth scope guard verified');

  console.log('\n🎉 ALL @ryuis-brain/cockpit tests PASSED!\n');
}

run().catch((err) => {
  console.error('❌ @ryuis-brain/cockpit test failed:', err);
  process.exit(1);
});
