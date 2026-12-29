// apps/yongyeon/scripts/sync-locales.mjs
// Builds ES module bundle src/renderers/web-play/i18n/bundle.generated.js from pure JSON
// namespace catalogs in src/renderers/web-play/i18n/data/*.<locale>.json.
// Usage: node apps/yongyeon/scripts/sync-locales.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const I18N_DIR = path.resolve(SCRIPT_DIR, '..', 'src', 'renderers', 'web-play', 'i18n');
const DATA_DIR = path.join(I18N_DIR, 'data');

const NAMESPACE_ORDER = ['shared', 'play', 'work', 'live-mobile'];
const HTML_TAG_RE = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;

function namespaceRank(ns) {
  const idx = NAMESPACE_ORDER.indexOf(ns);
  return idx === -1 ? NAMESPACE_ORDER.length : idx;
}

export function loadMergedYongyeonLocales(dataDir = DATA_DIR) {
  if (!fs.existsSync(dataDir)) {
    throw new Error(`Missing Yongyeon locale data directory: ${dataDir}`);
  }
  const byLocale = new Map();
  const entries = fs.readdirSync(dataDir, { withFileTypes: true }).filter((e) => e.isFile());

  for (const entry of entries) {
    const match = /^([a-z0-9-]+)\.([a-z]{2}(?:-[a-z0-9]+)?)\.json$/i.exec(entry.name);
    if (!match) continue;
    const ns = match[1];
    const locale = match[2].toLowerCase();
    if (!byLocale.has(locale)) byLocale.set(locale, []);
    byLocale.get(locale).push({ ns, file: entry.name, fullPath: path.join(dataDir, entry.name) });
  }

  const merged = {};
  const locales = [...byLocale.keys()].sort();
  for (const locale of locales) {
    const files = byLocale.get(locale).sort((a, b) => {
      const dr = namespaceRank(a.ns) - namespaceRank(b.ns);
      return dr !== 0 ? dr : a.ns.localeCompare(b.ns);
    });
    const dict = {};
    const owners = new Map();
    for (const item of files) {
      const raw = fs.readFileSync(item.fullPath, 'utf8');
      const parsed = JSON.parse(raw);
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

export function renderBundleModule(merged) {
  const locales = Object.keys(merged).sort();
  return [
    `// AUTO-GENERATED from ./data/*.<locale>.json — do not edit directly.`,
    `// Run: pnpm --filter @ryuislabs/yongyeon run sync:locales`,
    ``,
    `export const SUPPORTED_LOCALES = ${JSON.stringify(locales)};`,
    ``,
    `export const MESSAGES = ${JSON.stringify(merged, null, 2)};`,
    ``,
  ].join('\n');
}

function main() {
  const merged = loadMergedYongyeonLocales(DATA_DIR);
  const locales = Object.keys(merged);
  if (locales.length === 0) {
    throw new Error(`No *.<locale>.json files found in ${DATA_DIR}`);
  }
  const outPath = path.join(I18N_DIR, 'bundle.generated.js');
  fs.writeFileSync(outPath, renderBundleModule(merged), 'utf8');
  const summary = locales.map((l) => `${l}=${Object.keys(merged[l]).length}`).join(', ');
  console.log(`✅ [yongyeon sync-locales] bundle.generated.js (${summary})`);
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  main();
}
