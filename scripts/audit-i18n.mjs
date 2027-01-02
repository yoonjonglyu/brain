// scripts/audit-i18n.mjs
// Zero-dependency monorepo i18n parity, placeholder, HTML-safety, and coverage auditor.
// Usage: node scripts/audit-i18n.mjs [--json] [--strict]

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const args = new Set(process.argv.slice(2));
const JSON_OUT = args.has('--json');
const STRICT = args.has('--strict');

const ROOT = process.cwd();

function extractBalancedObject(src, startBraceIndex) {
  let depth = 0;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = startBraceIndex; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(startBraceIndex, i + 1);
    }
  }
  throw new Error('Unbalanced object literal');
}

function evalObjectLiteral(literal) {
  return vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 1000 });
}

function extractLocalePairFromSource(src, containerPattern) {
  const m = containerPattern.exec(src);
  if (!m) return { en: {}, ko: {} };
  const braceIdx = src.indexOf('{', m.index + m[0].length - 1);
  if (braceIdx === -1) return { en: {}, ko: {} };
  const objSrc = extractBalancedObject(src, braceIdx);
  const parsed = evalObjectLiteral(objSrc);
  return {
    en: parsed?.en && typeof parsed.en === 'object' ? parsed.en : {},
    ko: parsed?.ko && typeof parsed.ko === 'object' ? parsed.ko : {},
  };
}

function extractPlaceholders(str) {
  if (typeof str !== 'string') return [];
  const matches = str.match(/\{(\w+)\}/g) || [];
  return [...new Set(matches)].sort();
}

function compareDicts(en, ko) {
  const enKeys = Object.keys(en);
  const koKeys = Object.keys(ko);
  const enSet = new Set(enKeys);
  const koSet = new Set(koKeys);

  const missingInKo = enKeys.filter((k) => !koSet.has(k));
  const missingInEn = koKeys.filter((k) => !enSet.has(k));
  const placeholderMismatches = [];
  const htmlTagWarnings = [];

  const htmlTagRe = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;

  for (const k of enKeys) {
    if (htmlTagRe.test(String(en[k] ?? ''))) {
      htmlTagWarnings.push({ key: k, locale: 'en' });
    }
    if (koSet.has(k)) {
      const ep = extractPlaceholders(en[k]);
      const kp = extractPlaceholders(ko[k]);
      if (ep.join(',') !== kp.join(',')) {
        placeholderMismatches.push({ key: k, en: ep, ko: kp });
      }
    }
  }
  for (const k of koKeys) {
    if (htmlTagRe.test(String(ko[k] ?? ''))) {
      htmlTagWarnings.push({ key: k, locale: 'ko' });
    }
  }

  return {
    enKeys: enKeys.length,
    koKeys: koKeys.length,
    missingInKo,
    missingInEn,
    placeholderMismatches,
    htmlTagWarnings,
  };
}

function mergeJsonCatalogDir(dirPath, enTarget, koTarget) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.name.endsWith('.en.json')) {
      Object.assign(enTarget, JSON.parse(fs.readFileSync(full, 'utf8')));
    } else if (entry.name.endsWith('.ko.json')) {
      Object.assign(koTarget, JSON.parse(fs.readFileSync(full, 'utf8')));
    } else if (entry.name.endsWith('.json')) {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      if (parsed?.en) Object.assign(enTarget, parsed.en);
      if (parsed?.ko) Object.assign(koTarget, parsed.ko);
    }
  }
}

function auditHarness() {
  const indexFile = path.join(ROOT, 'harness/brain/src/infra/i18n/index.ts');
  const catalogsDir = path.join(ROOT, 'harness/brain/src/infra/i18n/catalogs');
  const en = {};
  const ko = {};
  let loadedCatalog = false;
  if (fs.existsSync(catalogsDir)) {
    mergeJsonCatalogDir(catalogsDir, en, ko);
    for (const entry of fs.readdirSync(catalogsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const src = fs.readFileSync(path.join(catalogsDir, entry.name), 'utf8');
      const pair = extractLocalePairFromSource(src, /export\s+const\s+\w+\s*(?::[^=]+)?=\s*\{/);
      Object.assign(en, pair.en);
      Object.assign(ko, pair.ko);
      loadedCatalog = true;
    }
  }
  if (!loadedCatalog && fs.existsSync(indexFile)) {
    const src = fs.readFileSync(indexFile, 'utf8');
    try {
      const pair = extractLocalePairFromSource(src, /const\s+translations\s*(?::[^=]+)?=\s*\{/);
      Object.assign(en, pair.en);
      Object.assign(ko, pair.ko);
    } catch {}
  }

  const cmdDir = path.join(ROOT, 'harness/brain/src/commands');
  // ingest.ts is a pure alias delegator to memory.ts with no output strings of its own.
  const excluded = new Set(['index.ts', 'types.ts', 'registry.ts', 'locale-messages.ts', 'ingest.ts']);
  const commandsWithI18n = [];
  const commandsRawOnly = [];
  if (fs.existsSync(cmdDir)) {
    for (const f of fs.readdirSync(cmdDir).filter((x) => x.endsWith('.ts') && !excluded.has(x)).sort()) {
      const txt = fs.readFileSync(path.join(cmdDir, f), 'utf8');
      const uses = /\bcliMessage\(|\bcliLabel\(|\btranslate\(|\bi18n\.t\(|locale-messages|infra\/i18n/.test(txt);
      if (uses) commandsWithI18n.push(f);
      else commandsRawOnly.push(f);
    }
  }
  const wizardFiles = [
    'harness/brain/src/wizards/setup-commands.ts',
    'harness/brain/src/wizards/gateway-wizard.ts',
  ];
  for (const rel of wizardFiles) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const txt = fs.readFileSync(abs, 'utf8');
    const uses = /\bcliMessage\(|\bcliLabel\(|\bgwLabel\(|\btranslate\(|locale-messages|infra\/i18n/.test(txt);
    if (uses) commandsWithI18n.push(path.basename(rel));
    else commandsRawOnly.push(path.basename(rel));
  }

  return {
    ...compareDicts(en, ko),
    commandsWithI18n: commandsWithI18n.length,
    commandsRawOnly: commandsRawOnly.length,
    commandsRawOnlyList: commandsRawOnly,
  };
}

function auditCockpit() {
  const pubDir = path.join(ROOT, 'apps/cockpit/public');
  const dataDir = path.join(pubDir, 'locales/data');
  const en = {};
  const ko = {};
  if (fs.existsSync(dataDir)) {
    mergeJsonCatalogDir(dataDir, en, ko);
  } else {
    const sandbox = { globalThis: {} };
    for (const loc of ['en', 'ko']) {
      const file = path.join(pubDir, 'locales', `${loc}.js`);
      if (fs.existsSync(file)) {
        const code = fs.readFileSync(file, 'utf8');
        vm.runInNewContext(code, sandbox, { timeout: 1000, filename: file });
      }
    }
    Object.assign(en, sandbox.globalThis?.__BRAIN_LOCALES?.en || {});
    Object.assign(ko, sandbox.globalThis?.__BRAIN_LOCALES?.ko || {});
  }

  const viewsWithZeroT = [];
  if (fs.existsSync(pubDir)) {
    for (const f of fs.readdirSync(pubDir).filter((x) => x.endsWith('.js') && !['i18n.js', 'static-i18n.js'].includes(x)).sort()) {
      const txt = fs.readFileSync(path.join(pubDir, f), 'utf8');
      const hasT = /\b(?:t|tr|tt)\(['"]/.test(txt);
      const writesDom = /innerHTML\s*[+]?=|textContent\s*=/.test(txt);
      if (!hasT && writesDom) viewsWithZeroT.push(f);
    }
  }

  return {
    ...compareDicts(en, ko),
    viewsWithZeroT,
  };
}

function walkWebFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['motions', 'models', 'styles', 'i18n', 'vendor'].includes(e.name)) continue;
      walkWebFiles(p, out);
    } else if (e.isFile() && /\.(js|html)$/.test(e.name) && e.name !== 'i18n.js') {
      out.push(p);
    }
  }
  return out;
}

function auditYongyeon() {
  const webDir = path.join(ROOT, 'apps/yongyeon/src/renderers/web-play');
  const dataDir = path.join(webDir, 'i18n/data');
  const en = {};
  const ko = {};
  if (fs.existsSync(dataDir)) {
    mergeJsonCatalogDir(dataDir, en, ko);
  } else {
    const i18nFile = path.join(webDir, 'i18n.js');
    if (fs.existsSync(i18nFile)) {
      const src = fs.readFileSync(i18nFile, 'utf8');
      const pair = extractLocalePairFromSource(src, /const\s+MESSAGES\s*=\s*\{/);
      Object.assign(en, pair.en);
      Object.assign(ko, pair.ko);
    }
  }

  let filesWithI18n = 0;
  let filesWithRawKoOnly = 0;
  let totalRawKoLines = 0;
  for (const p of walkWebFiles(webDir)) {
    const txt = fs.readFileSync(p, 'utf8');
    const hasI18n = /\bt\(['"]|data-i18n/.test(txt);
    const rawKo = txt.split('\n').filter((l) => /[가-힣]/.test(l) && !/^\s*(\/\/|\*)/.test(l)).length;
    totalRawKoLines += rawKo;
    if (hasI18n) filesWithI18n++;
    else if (rawKo > 0) filesWithRawKoOnly++;
  }

  return {
    ...compareDicts(en, ko),
    filesWithI18n,
    filesWithRawKoOnly,
    totalRawKoLines,
  };
}

function auditLiveControl() {
  const webDir = path.join(ROOT, 'apps/live-control/web');
  const i18nDir = path.join(webDir, 'i18n');
  const dataDir = path.join(i18nDir, 'data');
  const hasI18n = fs.existsSync(dataDir) || fs.existsSync(path.join(i18nDir, 'index.js'));
  if (!hasI18n) {
    return { hasI18n: false, enKeys: 0, koKeys: 0, missingInKo: [], missingInEn: [], placeholderMismatches: [], htmlTagWarnings: [] };
  }
  const en = {};
  const ko = {};
  mergeJsonCatalogDir(dataDir, en, ko);
  return { hasI18n: true, ...compareDicts(en, ko) };
}

function auditGateway() {
  const catalogFile = path.join(ROOT, 'apps/gateway/src/i18n/catalog.ts');
  if (!fs.existsSync(catalogFile)) {
    return { enKeys: 0, koKeys: 0, missingInKo: [], missingInEn: [], placeholderMismatches: [], htmlTagWarnings: [] };
  }
  const src = fs.readFileSync(catalogFile, 'utf8');
  const pair = extractLocalePairFromSource(src, /export\s+const\s+GATEWAY_CATALOG\s*(?::[^=]+)?=\s*\{/);
  return compareDicts(pair.en, pair.ko);
}

const report = {
  harness: auditHarness(),
  cockpit: auditCockpit(),
  yongyeon: auditYongyeon(),
  liveControl: auditLiveControl(),
  gateway: auditGateway(),
};

const parityErrors =
  report.harness.missingInKo.length + report.harness.missingInEn.length + report.harness.placeholderMismatches.length +
  report.cockpit.missingInKo.length + report.cockpit.missingInEn.length + report.cockpit.placeholderMismatches.length +
  report.yongyeon.missingInKo.length + report.yongyeon.missingInEn.length + report.yongyeon.placeholderMismatches.length +
  report.liveControl.missingInKo.length + report.liveControl.missingInEn.length + report.liveControl.placeholderMismatches.length +
  report.gateway.missingInKo.length + report.gateway.missingInEn.length + report.gateway.placeholderMismatches.length;

const totalHtmlWarnings =
  report.harness.htmlTagWarnings.length +
  report.cockpit.htmlTagWarnings.length +
  report.yongyeon.htmlTagWarnings.length +
  report.liveControl.htmlTagWarnings.length +
  report.gateway.htmlTagWarnings.length;

const ratchetFailures = [];
if (totalHtmlWarnings > 0) ratchetFailures.push(`htmlWarnings=${totalHtmlWarnings}`);
if (report.harness.commandsRawOnly > 0) ratchetFailures.push(`harness.commandsRawOnly=${report.harness.commandsRawOnly}`);
if (report.cockpit.viewsWithZeroT.length > 0) ratchetFailures.push(`cockpit.viewsWithZeroT=${report.cockpit.viewsWithZeroT.length}`);
if (report.yongyeon.filesWithRawKoOnly > 0) ratchetFailures.push(`yongyeon.filesWithRawKoOnly=${report.yongyeon.filesWithRawKoOnly}`);
if (!report.liveControl.hasI18n || report.liveControl.enKeys === 0) ratchetFailures.push('liveControl.hasI18n=false');
if (report.gateway.enKeys === 0) ratchetFailures.push('gateway.enKeys=0');

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: parityErrors === 0 && ratchetFailures.length === 0, parityErrors, totalHtmlWarnings, ratchetFailures, ...report }, null, 2));
} else {
  const line = (label, r) => {
    const htmlWarn = r.htmlTagWarnings.length ? `  htmlWarnings=${r.htmlTagWarnings.length}` : '';
    return `${label.padEnd(14)} en=${String(r.enKeys).padStart(3)}  ko=${String(r.koKeys).padStart(3)}  missKo=${r.missingInKo.length}  missEn=${r.missingInEn.length}  paramMismatch=${r.placeholderMismatches.length}${htmlWarn}`;
  };
  console.log('=== Brain Workspace i18n Audit ===');
  console.log(line('harness', report.harness));
  console.log(`  commands: withI18n=${report.harness.commandsWithI18n}, rawOnly=${report.harness.commandsRawOnly}`);
  console.log(line('cockpit', report.cockpit));
  console.log(`  viewsWithZeroT: ${report.cockpit.viewsWithZeroT.length} (${report.cockpit.viewsWithZeroT.join(', ') || 'none'})`);
  console.log(line('yongyeon', report.yongyeon));
  console.log(`  files: withI18n=${report.yongyeon.filesWithI18n}, rawKoOnly=${report.yongyeon.filesWithRawKoOnly}, totalRawKoLines=${report.yongyeon.totalRawKoLines}`);
  console.log(line('live-control', report.liveControl));
  console.log(`  hasI18n=${report.liveControl.hasI18n}`);
  console.log(line('gateway', report.gateway));
  console.log(`TOTAL parityErrors=${parityErrors} htmlWarnings=${totalHtmlWarnings} ratchetFailures=${ratchetFailures.length}`);
  if (ratchetFailures.length > 0) console.log(`  ratchet: ${ratchetFailures.join(', ')}`);
}

if (STRICT && (parityErrors > 0 || ratchetFailures.length > 0)) {
  process.exitCode = 1;
} else if (!STRICT && parityErrors > 0) {
  process.exitCode = 1;
}
