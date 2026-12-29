// apps/yongyeon/tests/i18n.test.mjs
// Verifies Yongyeon pure-JSON namespace catalogs, generated bundle parity,
// brain_locale unification (with legacy yongyeon_lang migration), runtime APIs, and static HTTP serving.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadMergedYongyeonLocales } from '../scripts/sync-locales.mjs';
import { MESSAGES as BUNDLE_MESSAGES, SUPPORTED_LOCALES as BUNDLE_LOCALES } from '../src/renderers/web-play/i18n/bundle.generated.js';
import { createYongyeonServer } from '../src/server/http-server.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(TESTS_DIR, '..', 'src', 'renderers', 'web-play', 'i18n', 'data');
const EXPECTED_NAMESPACES = ['shared', 'play', 'work', 'live-mobile'];
const HTML_TAG_RE = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;

function extractPlaceholders(str) {
  return [...new Set(String(str).match(/\{(\w+)\}/g) || [])].sort().join(',');
}

test('Yongyeon pure-JSON namespace catalogs have 100% EN/KO parity, placeholder match, zero HTML tags, and match generated bundle', () => {
  for (const ns of EXPECTED_NAMESPACES) {
    const enPath = path.join(DATA_DIR, `${ns}.en.json`);
    const koPath = path.join(DATA_DIR, `${ns}.ko.json`);
    assert.ok(fs.existsSync(enPath), `Missing ${ns}.en.json`);
    assert.ok(fs.existsSync(koPath), `Missing ${ns}.ko.json`);
    const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
    const ko = JSON.parse(fs.readFileSync(koPath, 'utf8'));
    const enOnly = Object.keys(en).filter((k) => !Object.prototype.hasOwnProperty.call(ko, k));
    const koOnly = Object.keys(ko).filter((k) => !Object.prototype.hasOwnProperty.call(en, k));
    assert.deepEqual(enOnly, [], `${ns}: EN keys missing in KO`);
    assert.deepEqual(koOnly, [], `${ns}: KO keys missing in EN`);
    for (const k of Object.keys(en)) {
      assert.ok(!HTML_TAG_RE.test(en[k]), `HTML tag forbidden in ${ns}.en.json -> ${k}`);
      assert.ok(!HTML_TAG_RE.test(ko[k]), `HTML tag forbidden in ${ns}.ko.json -> ${k}`);
      assert.equal(
        extractPlaceholders(en[k]),
        extractPlaceholders(ko[k]),
        `Placeholder mismatch in ${ns} -> ${k}`,
      );
    }
  }

  const merged = loadMergedYongyeonLocales(DATA_DIR);
  assert.deepEqual(BUNDLE_LOCALES, ['en', 'ko']);
  assert.deepEqual(BUNDLE_MESSAGES.en, merged.en, 'bundle.generated.js (en) out of sync with data/*.en.json');
  assert.deepEqual(BUNDLE_MESSAGES.ko, merged.ko, 'bundle.generated.js (ko) out of sync with data/*.ko.json');
  assert.ok(Object.keys(merged.en).length >= 700, 'Expected full Phase 3B catalog size');
});

test('Yongyeon i18n runtime migrates legacy yongyeon_lang -> brain_locale and notifies subscribers', async () => {
  const memStore = new Map([['yongyeon_lang', 'en']]);
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: (k) => memStore.delete(k),
  };

  try {
    const modUrl = new URL('../src/renderers/web-play/i18n/index.js?mig=1', import.meta.url);
    const mod = await import(modUrl.href);
    assert.equal(mod.STORAGE_KEY, 'brain_locale');
    assert.equal(mod.LEGACY_STORAGE_KEY, 'yongyeon_lang');
    assert.equal(mod.getLang(), 'en');
    assert.equal(memStore.get('brain_locale'), 'en', 'Legacy yongyeon_lang must auto-migrate to brain_locale');
    assert.equal(mod.t('collab.rooms.turnRatio', { count: 2, max: 8 }), 'Turn 2/8');
    assert.equal(mod.uiEnumLabel('office.status', 'working'), 'Working');
    assert.equal(mod.uiEnumLabel('msg.status', 'awaiting_reply'), 'Awaiting Reply');
    assert.equal(mod.uiEnumLabel('archetype', 'gemini'), 'Gemini');
    assert.equal(mod.formatNumber(12345), '12,345');

    const seen = [];
    const unsub = mod.onLangChange((lang) => seen.push(lang));
    assert.equal(mod.setLang('ko-KR'), 'ko');
    assert.equal(memStore.get('brain_locale'), 'ko');
    assert.deepEqual(seen, ['ko']);
    assert.equal(mod.t('collab.rooms.turnRatio', { count: 2, max: 8 }), '턴 2/8');
    assert.equal(mod.uiEnumLabel('office.status', 'working'), '작업중');
    unsub();
    assert.equal(mod.setLang('en'), 'en');
    assert.deepEqual(seen, ['ko']);
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('Yongyeon static router serves modular i18n assets, pure-JSON catalogs, /live, and /mobile', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    for (const [route, expectedType] of [
      ['/i18n.js', /javascript/],
      ['/i18n/index.js', /javascript/],
      ['/i18n/bundle.generated.js', /javascript/],
      ['/i18n/data/shared.en.json', /json/],
      ['/i18n/data/work.ko.json', /json/],
      ['/i18n/data/live-mobile.en.json', /json/],
      ['/live', /text\/html/],
      ['/mobile', /text\/html/],
    ]) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 200, `${route} should return 200`);
      assert.match(res.headers.get('content-type') || '', expectedType, `${route} content-type mismatch`);
    }
  } finally {
    await srv.close();
  }
});
