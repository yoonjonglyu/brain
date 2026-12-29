// apps/cockpit/scripts/sync-locales.mjs
// Builds classic browser scripts public/locales/<locale>.js from pure JSON namespace catalogs
// in public/locales/data/*.<locale>.json (single source of truth, React-ready).
// Usage: node apps/cockpit/scripts/sync-locales.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOCALES_DIR = path.resolve(SCRIPT_DIR, '..', 'public', 'locales');
const DATA_DIR = path.join(LOCALES_DIR, 'data');

const NAMESPACE_ORDER = ['core', 'chat-doll', 'ops'];

function namespaceRank(ns) {
  const idx = NAMESPACE_ORDER.indexOf(ns);
  return idx === -1 ? NAMESPACE_ORDER.length : idx;
}

export function loadMergedLocalesFromJson(dataDir = DATA_DIR) {
  if (!fs.existsSync(dataDir)) {
    throw new Error(`Missing locale data directory: ${dataDir}`);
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
        dict[k] = v;
        owners.set(k, item.file);
      }
    }
    merged[locale] = dict;
  }
  return merged;
}

export function renderLocaleScript(locale, dict) {
  const safeId = /^[a-z0-9_]+$/i.test(locale) ? `.${locale}` : `[${JSON.stringify(locale)}]`;
  const json = JSON.stringify(dict, null, 2);
  const indented = json
    .split('\n')
    .map((line) => (line ? `  ${line}` : line))
    .join('\n');
  return [
    `// AUTO-GENERATED from ./data/*.${locale}.json — do not edit directly.`,
    `// Run: pnpm --filter @ryuis-brain/cockpit run sync:locales`,
    `(function (g) {`,
    `  'use strict';`,
    `  g.__BRAIN_LOCALES = g.__BRAIN_LOCALES || {};`,
    `  g.__BRAIN_LOCALES${safeId} =`,
    `${indented};`,
    `})(typeof globalThis !== 'undefined' ? globalThis : window);`,
    ``,
  ].join('\n');
}

function main() {
  const merged = loadMergedLocalesFromJson(DATA_DIR);
  const locales = Object.keys(merged);
  if (locales.length === 0) {
    throw new Error(`No *.<locale>.json files found in ${DATA_DIR}`);
  }
  for (const locale of locales) {
    const outPath = path.join(LOCALES_DIR, `${locale}.js`);
    fs.writeFileSync(outPath, renderLocaleScript(locale, merged[locale]), 'utf8');
    console.log(`✅ [sync-locales] ${locale}.js <- ${Object.keys(merged[locale]).length} keys`);
  }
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
