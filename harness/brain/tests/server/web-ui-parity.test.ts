// tests/server/web-ui-parity.test.ts
// Automated Web Dashboard Asset Syntax, DOM ID Parity, EN/KO i18n Parity, and Server Bootstrap API Smoke Suite

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import http from 'http';
import path from 'path';
import vm from 'vm';
import { spawnSync } from 'child_process';
import BrainServer, { resolveCockpitStaticDir } from '../../src/server/server.js';

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');
const WEB_DIR = resolveCockpitStaticDir();
const WEB_JS_FILES = ['locales/en.js', 'locales/ko.js', 'i18n.js', 'store.js', 'companion-ui.js', 'chat-renderer.js', 'static-i18n.js', 'app.js', 'modals.js', 'modals-memory.js', 'modals-profiles.js', 'resource-monitor.js', 'remote-desktop.js', 'cockpit-rsi.js', 'cockpit-inspector.js', 'cockpit-views.js', 'doll-view.js'];

function fetchUrl(
  port: number,
  reqPath: string
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string; json: any }> {
  return new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}${reqPath}`, (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(body);
          } catch {}
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body,
            json,
          });
        });
      })
      .on('error', reject);
  });
}

async function runWebUiParityTests() {
  console.log('🧪 [Web UI Parity Suite] Auditing Web Dashboard syntax, DOM IDs, i18n & live server bootstrap...\n');

  const html = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
  const allJsContent = WEB_JS_FILES.map((f) => fs.readFileSync(path.join(WEB_DIR, f), 'utf8'));

  // ── 1. JS Syntax Check (node --check + classic browser script parse) ──────
  console.log('  ▶ 1. Checking syntax of all Web UI JS assets...');
  const distWebDir = path.join(PROJECT_ROOT, 'dist', 'bundled-apps', 'cockpit', 'public');
  const hasDistWeb = fs.existsSync(distWebDir);
  for (const file of WEB_JS_FILES) {
    const full = path.join(WEB_DIR, file);
    const res = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
    assert.strictEqual(
      res.status,
      0,
      `Web UI syntax error in ${file}: ${res.stderr || res.stdout}`
    );
    const srcCode = fs.readFileSync(full, 'utf8');
    new vm.Script(srcCode, { filename: file });
    assert.ok(
      !/^\s*export\b/m.test(srcCode),
      `Web UI classic script ${file} must not contain top-level export statements`
    );
    if (hasDistWeb) {
      const distFull = path.join(distWebDir, file);
      assert.ok(fs.existsSync(distFull), `Built Web UI script missing: dist/bundled-apps/cockpit/public/${file}`);
      const distCode = fs.readFileSync(distFull, 'utf8');
      new vm.Script(distCode, { filename: `dist/bundled-apps/cockpit/public/${file}` });
      assert.ok(
        !/^\s*export\b/m.test(distCode),
        `Built Web UI classic script dist/bundled-apps/cockpit/public/${file} must not contain top-level export statements (check post_build.js)`
      );
    }
  }
  console.log(
    `    ✅ All ${WEB_JS_FILES.length} Web UI JS files passed node --check + classic script parse${hasDistWeb ? ' (src + dist)' : ' (src)'}`
  );

  // ── 2. HTML Script/Stylesheet Asset Reference Integrity ───────────────────
  console.log('  ▶ 2. Verifying local <script> and <link> references in index.html...');
  const scriptRefs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
  const linkRefs = [...html.matchAll(/<link[^>]+href=["']([^"']+)["']/g)].map((m) => m[1]);
  for (const ref of [...scriptRefs, ...linkRefs]) {
    if (/^https?:\/\//i.test(ref)) continue;
    const cleanRel = ref.replace(/^\.\//, '');
    assert.ok(
      fs.existsSync(path.join(WEB_DIR, cleanRel)),
      `index.html references missing local asset: ${ref}`
    );
  }
  console.log('    ✅ All local index.html asset references resolve cleanly');

  // ── 3. DOM ID Parity ──────────────────────────────────────────────────────
  console.log('  ▶ 3. Checking DOM getElementById() targets against index.html and dynamic templates...');
  const htmlIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
  const combinedJs = allJsContent.join('\n');
  const missingIds: string[] = [];

  for (let i = 0; i < WEB_JS_FILES.length; i++) {
    const file = WEB_JS_FILES[i];
    const txt = allJsContent[i];
    for (const m of txt.matchAll(/getElementById\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
      const id = m[1];
      const createdInJs = new RegExp(`id=["']${id}["']|\\.id\\s*=\\s*['"]${id}['"]`).test(combinedJs);
      if (!htmlIds.has(id) && !createdInJs) {
        missingIds.push(`${file}: #${id}`);
      }
    }
  }
  assert.deepStrictEqual(missingIds, [], `Missing DOM element IDs referenced by Web UI: ${missingIds.join(', ')}`);
  console.log(`    ✅ DOM ID parity verified (${htmlIds.size} static IDs, 0 broken references)`);

  const dollViewJs = fs.readFileSync(path.join(WEB_DIR, 'doll-view.js'), 'utf8');
  assert.ok(
    /pct\(\s*st\.attachment\s*\?\?\s*20\s*,\s*100\s*\)/.test(dollViewJs),
    'doll-view.js must normalize attachment on a 0..100 scale: pct(st.attachment ?? 20, 100)'
  );

  // ── 4. EN/KO i18n Dictionary & Usage Parity ────────────────────────────────
  console.log('  ▶ 4. Checking EN/KO i18n dictionary & usage parity...');
  const localeBundle = ['locales/en.js', 'locales/ko.js', 'i18n.js']
    .map((f) => fs.readFileSync(path.join(WEB_DIR, f), 'utf8'))
    .join('\n;\n');
  const i18nSrc = localeBundle + '\n;globalThis.__I18N = I18N;';
  const sandbox: any = {
    localStorage: { getItem: () => 'en', setItem: () => {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(i18nSrc, sandbox);

  const enDict = sandbox.__I18N?.en || {};
  const koDict = sandbox.__I18N?.ko || {};
  const enKeys = new Set(Object.keys(enDict));
  const koKeys = new Set(Object.keys(koDict));

  const enOnly = [...enKeys].filter((k) => !koKeys.has(k));
  const koOnly = [...koKeys].filter((k) => !enKeys.has(k));
  assert.deepStrictEqual(enOnly, [], `i18n keys missing in ko: ${enOnly.join(', ')}`);
  assert.deepStrictEqual(koOnly, [], `i18n keys missing in en: ${koOnly.join(', ')}`);

  // Verify placeholder sets and replacement values remain correct across both locales.
  const placeholders = (value: string) => [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]).sort();
  for (const key of enKeys) {
    assert.deepStrictEqual(placeholders(enDict[key]), placeholders(koDict[key]), 'Placeholder mismatch: ' + key);
  }

  // Execute actual locale runtime in fresh VM contexts, including denied storage.
  const localeRuntime = localeBundle;
  const persisted = new Map<string, string>();
  function bootLocale(blocked = false) {
    const document = { documentElement: { lang: 'en' } };
    const context = vm.createContext({
      document,
      localStorage: {
        getItem: (key: string) => {
          if (blocked) throw new Error('Storage denied');
          return persisted.get(key) ?? null;
        },
        setItem: (key: string, value: string) => {
          if (blocked) throw new Error('Storage denied');
          persisted.set(key, value);
        },
      },
    });
    vm.runInContext(localeRuntime, context);
    return { document, run: (script: string) => vm.runInContext(script, context) };
  }
  let boot = bootLocale();
  assert.strictEqual(boot.document.documentElement.lang, 'en');
  assert.strictEqual(boot.run("adoptDefaultUiLocale('ko-KR')"), true);
  assert.strictEqual(boot.document.documentElement.lang, 'ko');
  assert.strictEqual(persisted.has('brain_locale'), false, 'server default is not a saved explicit choice');
  assert.strictEqual(boot.run("setUiLocale('en')"), true);
  assert.strictEqual(persisted.get('brain_locale'), 'en');
  assert.strictEqual(boot.run("adoptDefaultUiLocale('ko')"), false, 'server must not replace an explicit browser preference');
  boot.run("setUiLocale('ko')");
  boot = bootLocale();
  assert.strictEqual(boot.document.documentElement.lang, 'ko', 'reload restores saved document language immediately');
  assert.strictEqual(boot.run("t('tokenCount', { count: '$&' })"), '토큰 $&개', 'interpolation preserves dollar literals');
  assert.strictEqual(boot.run("uiEnumLabel('status', 'future_value')"), 'future_value', 'unknown protocol values are preserved');
  persisted.set('brain_locale', '__proto__');
  boot = bootLocale();
  assert.strictEqual(boot.document.documentElement.lang, 'en');
  assert.strictEqual(boot.run("adoptDefaultUiLocale('ko')"), true);
  boot = bootLocale(true);
  assert.strictEqual(boot.run("setUiLocale('ko')"), true, 'storage failure still changes this page');
  assert.strictEqual(boot.document.documentElement.lang, 'ko');
  assert.strictEqual(boot.run("t('deskRefreshRequired')"), koDict.deskRefreshRequired);
  const appJs = fs.readFileSync(path.join(WEB_DIR, 'app.js'), 'utf8');
  assert.match(appJs, /\/chat\/stream[\s\S]*?locale: currentLocale/);
  assert.match(appJs, /\/approve[\s\S]*?locale: currentLocale/);
  const usedKeys = new Set([...html.matchAll(/data-i18n(?:-[a-z]+)?=["']([^"']+)["']/g)].map((m) => m[1]));
  for (const txt of allJsContent) {
    for (const m of txt.matchAll(/\bt\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g)) {
      usedKeys.add(m[1]);
    }
  }
  const missingInEn = [...usedKeys].filter((k) => !enKeys.has(k));
  const missingInKo = [...usedKeys].filter((k) => !koKeys.has(k));
  assert.deepStrictEqual(missingInEn, [], `Used i18n keys missing in EN dictionary: ${missingInEn.join(', ')}`);
  assert.deepStrictEqual(missingInKo, [], `Used i18n keys missing in KO dictionary: ${missingInKo.join(', ')}`);
  console.log(`    ✅ i18n parity verified (${enKeys.size} EN/KO keys, ${usedKeys.size} referenced keys, 0 gaps)`);

  // ── 5. Live BrainServer Static Asset & Dashboard Bootstrap API Smoke ──────
  console.log('  ▶ 5. Booting BrainServer and checking static assets & dashboard bootstrap GET routes...');
  const server = new BrainServer(0, '127.0.0.1');
  await server.start();
  const port = server.port;
  assert.ok(port > 0, 'Ephemeral port must be assigned');

  try {
    const htmlRes = await fetchUrl(port, '/');
    assert.strictEqual(htmlRes.statusCode, 200, 'GET / must return 200');
    assert.ok(String(htmlRes.headers['content-type'] || '').includes('text/html'), 'GET / must serve text/html');

    const cssRes = await fetchUrl(port, '/style.css');
    assert.strictEqual(cssRes.statusCode, 200, 'GET /style.css must return 200');
    assert.ok(String(cssRes.headers['content-type'] || '').includes('text/css'), 'GET /style.css must serve text/css');
    assert.ok(cssRes.body.length > 100, 'style.css must be non-empty');

    const logoRes = await fetchUrl(port, '/aria-logo.svg');
    assert.strictEqual(logoRes.statusCode, 200, 'GET /aria-logo.svg must return 200');
    assert.ok(
      String(logoRes.headers['content-type'] || '').includes('image/svg+xml'),
      'GET /aria-logo.svg must serve image/svg+xml'
    );
    assert.ok(logoRes.body.includes('<svg'), 'aria-logo.svg must contain <svg markup');

    for (const pngAsset of ['aria-logo.png', 'aria-2d.png', 'aria-sd.png', 'stickers/idle.png', 'stickers/working.png', 'stickers/sweating.png']) {
      const pngRes = await fetchUrl(port, `/${pngAsset}`);
      assert.strictEqual(pngRes.statusCode, 200, `GET /${pngAsset} must return 200`);
      assert.ok(
        String(pngRes.headers['content-type'] || '').includes('image/png'),
        `GET /${pngAsset} must serve image/png`
      );
      assert.ok(
        Number(pngRes.headers['content-length'] || pngRes.body.length) > 1000,
        `${pngAsset} must be non-empty (> 1000 bytes)`
      );
    }

    const webpRes = await fetchUrl(port, '/stickers/working.webp');
    assert.strictEqual(webpRes.statusCode, 200, 'GET /stickers/working.webp must return 200');
    assert.ok(
      String(webpRes.headers['content-type'] || '').includes('image/webp'),
      'GET /stickers/working.webp must serve image/webp'
    );

    const manifestRes = await fetchUrl(port, '/stickers/manifest.json');
    assert.strictEqual(manifestRes.statusCode, 200, 'GET /stickers/manifest.json must return 200');
    assert.strictEqual(manifestRes.json?.transparent, true, 'Sticker manifest must mark transparent=true');

    for (const jsFile of WEB_JS_FILES) {
      const jsRes = await fetchUrl(port, `/${jsFile}`);
      assert.strictEqual(jsRes.statusCode, 200, `GET /${jsFile} must return 200`);
      assert.ok(
        String(jsRes.headers['content-type'] || '').includes('javascript'),
        `GET /${jsFile} must serve javascript MIME type`
      );
      assert.ok(jsRes.body.length > 50, `${jsFile} must be non-empty`);
    }

    const bootstrapEndpoints = [
      '/v1/health',
      '/v1/profiles',
      '/v1/models',
      '/v1/skills',
      '/v1/env',
      '/v1/assistant/status',
      '/v1/assistant/tasks',
      '/v1/assistant/briefings',
      '/v1/memory',
      '/v1/approvals/grants',
      '/v1/memory/domains',
      '/v1/system/update',
      '/v1/worktrees',
      '/v1/dashboard/overview',
      '/v1/dashboard/resources',
      '/v1/desktop/status',
      '/v1/rsi/status',
      '/v1/sessions',
      '/v1/dolls/status',
      '/v1/dolls/stickers',
      '/v1/dolls/export',
    ];

    let skillsPayload: any = null;
    let overviewPayload: any = null;
    let resourcesPayload: any = null;
    let desktopStatusPayload: any = null;
    for (const endpoint of bootstrapEndpoints) {
      const res = await fetchUrl(port, endpoint);
      assert.strictEqual(res.statusCode, 200, `GET ${endpoint} returned HTTP ${res.statusCode}`);
      assert.ok(res.json !== null && typeof res.json === 'object', `GET ${endpoint} must return valid JSON`);
      if (endpoint === '/v1/skills') skillsPayload = res.json;
      if (endpoint === '/v1/dashboard/overview') overviewPayload = res.json;
      if (endpoint === '/v1/dashboard/resources') resourcesPayload = res.json;
      if (endpoint === '/v1/desktop/status') desktopStatusPayload = res.json;
    }

    assert.ok(overviewPayload?.telemetry?.resources?.cpu, '/v1/dashboard/overview must include telemetry.resources.cpu');
    assert.ok(overviewPayload?.telemetry?.resources?.memory, '/v1/dashboard/overview must include telemetry.resources.memory');
    assert.ok(Array.isArray(overviewPayload?.telemetry?.resources?.disks), '/v1/dashboard/overview must include disks array');
    assert.ok(resourcesPayload?.success && resourcesPayload?.resources?.topProcesses, '/v1/dashboard/resources must return resources');
    assert.ok(desktopStatusPayload?.resources?.memory, '/v1/desktop/status must include resources snapshot');

    const skillNames = (skillsPayload?.skills || []).map((s: any) => s.name);
    assert.ok(skillNames.length >= 11, `Expected >= 11 built-in tools from /v1/skills, got ${skillNames.length}`);
    for (const forbidden of ['register', 'unregister', 'listSkills']) {
      assert.ok(!skillNames.includes(forbidden), `/v1/skills must not expose facade helper '${forbidden}'`);
    }

    // Verify live SSE telemetry stream (/v1/events/stream) emits initial snapshot cleanly
    await new Promise<void>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/v1/events/stream`, (res) => {
        try {
          assert.strictEqual(res.statusCode, 200, 'GET /v1/events/stream must return 200');
          assert.ok(
            String(res.headers['content-type'] || '').includes('text/event-stream'),
            'GET /v1/events/stream must return text/event-stream'
          );
          let chunkBuf = '';
          res.on('data', (chunk) => {
            chunkBuf += chunk.toString();
            if (chunkBuf.includes('event: snapshot')) {
              req.destroy();
              res.destroy();
              resolve();
            }
          });
        } catch (err) {
          req.destroy();
          reject(err);
        }
      });
      req.on('error', (err) => {
        if ((err as any)?.code !== 'ECONNRESET') reject(err);
      });
    });

    console.log(`    ✅ Live BrainServer served 12 Web UI assets, 18/18 bootstrap APIs & SSE snapshot stream cleanly`);
  } finally {
    server.stop();
  }

  console.log('\n🎉 [Success] Web UI Parity & Server Bootstrap Smoke Suite passed 100% cleanly!\n');
}

runWebUiParityTests().catch((err) => {
  console.error('❌ [Failure] Web UI Parity Suite failed:', err);
  process.exit(1);
});
