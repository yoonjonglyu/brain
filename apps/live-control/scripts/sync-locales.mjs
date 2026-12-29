// apps/live-control/scripts/sync-locales.mjs
// Builds classic browser bundle web/i18n/bundle.generated.js from pure JSON catalogs
// in web/i18n/data/*.<locale>.json.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const I18N_DIR = path.resolve(SCRIPT_DIR, '..', 'web', 'i18n');
const DATA_DIR = path.join(I18N_DIR, 'data');
const HTML_TAG_RE = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;

export function loadMergedLiveControlLocales(dataDir = DATA_DIR) {
  if (!fs.existsSync(dataDir)) {
    throw new Error(`Missing Live Control locale data dir: ${dataDir}`);
  }
  const byLocale = new Map();
  for (const entry of fs.readdirSync(dataDir, { withFileTypes: true }).filter((e) => e.isFile())) {
    const match = /^([a-z0-9-]+)\.([a-z]{2}(?:-[a-z0-9]+)?)\.json$/i.exec(entry.name);
    if (!match) continue;
    const ns = match[1];
    const locale = match[2].toLowerCase();
    if (!byLocale.has(locale)) byLocale.set(locale, []);
    byLocale.get(locale).push({ ns, file: entry.name, fullPath: path.join(dataDir, entry.name) });
  }
  const merged = {};
  for (const locale of [...byLocale.keys()].sort()) {
    const files = byLocale.get(locale).sort((a, b) => a.ns.localeCompare(b.ns));
    const dict = {};
    const owners = new Map();
    for (const item of files) {
      const parsed = JSON.parse(fs.readFileSync(item.fullPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Locale catalog must be a JSON object: ${item.file}`);
      }
      for (const [k, v] of Object.entries(parsed)) {
        if (Object.prototype.hasOwnProperty.call(dict, k)) {
          throw new Error(`Duplicate key "${k}" in locale "${locale}" (${owners.get(k)} and ${item.file})`);
        }
        if (typeof v !== 'string') {
          throw new Error(`Non-string translation value for "${k}" in ${item.file}`);
        }
        if (HTML_TAG_RE.test(v)) {
          throw new Error(`HTML tag disallowed in "${k}" (${item.file})`);
        }
        dict[k] = v;
        owners.set(k, item.file);
      }
    }
    merged[locale] = dict;
  }
  return merged;
}

export function renderBundleScript(merged) {
  return [
    `// AUTO-GENERATED from ./data/*.<locale>.json — do not edit directly.`,
    `// Run: pnpm --filter @ryuis-brain/live-control run sync:locales`,
    `(function (g) {`,
    `  'use strict';`,
    `  g.__BRAIN_LIVE_LOCALES = ${JSON.stringify(merged, null, 2)};`,
    `})(typeof globalThis !== 'undefined' ? globalThis : window);`,
    ``,
  ].join('\n');
}

function main() {
  const merged = loadMergedLiveControlLocales(DATA_DIR);
  const locales = Object.keys(merged);
  if (locales.length === 0) throw new Error(`No locale JSON files found in ${DATA_DIR}`);
  fs.writeFileSync(path.join(I18N_DIR, 'bundle.generated.js'), renderBundleScript(merged), 'utf8');
  console.log(`✅ [live-control sync-locales] bundle.generated.js (${locales.map((l) => `${l}=${Object.keys(merged[l]).length}`).join(', ')})`);
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) main();
