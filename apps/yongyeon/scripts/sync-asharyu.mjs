// apps/yongyeon/scripts/sync-asharyu.mjs
// Copies published asharyu-design-token and asharyu-design-web artifacts into
// src/renderers/web-play/vendor/asharyu/ for zero-build, offline static serving.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const NM_ROOT = path.join(APP_ROOT, 'node_modules');
const OUT_DIR = path.join(APP_ROOT, 'src', 'renderers', 'web-play', 'vendor', 'asharyu');

function readPkgVersion(pkgName) {
  const pkgPath = path.join(NM_ROOT, pkgName, 'package.json');
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

function copyArtifact(srcRel, destName) {
  const srcPath = path.join(NM_ROOT, srcRel);
  const destPath = path.join(OUT_DIR, destName);
  const buf = fs.readFileSync(srcPath);
  fs.writeFileSync(destPath, buf);
  return { file: destName, bytes: buf.length };
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tokenVersion = readPkgVersion('asharyu-design-token');
  const webVersion = readPkgVersion('asharyu-design-web');

  const esSource = fs.readFileSync(path.join(NM_ROOT, 'asharyu-design-web/dist/index.es.js'), 'utf8');
  const hasStaticImports = /(?:import|from)\s*["'][^"']+["']/.test(esSource);
  const jsRel = hasStaticImports
    ? 'asharyu-design-web/dist/index.umd.js'
    : 'asharyu-design-web/dist/index.es.js';

  const files = [
    copyArtifact('asharyu-design-token/dist/index.css', 'tokens.css'),
    copyArtifact('asharyu-design-web/dist/asharyu-design-web.css', 'asharyu-design-web.css'),
    copyArtifact(jsRel, 'asharyu-design-web.js'),
  ];

  const manifest = {
    generatedAt: new Date().toISOString(),
    packages: {
      'asharyu-design-token': tokenVersion,
      'asharyu-design-web': webVersion,
    },
    jsFormat: hasStaticImports ? 'umd' : 'esm',
    files,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`✅ [yongyeon sync-asharyu] token=${tokenVersion} web=${webVersion} js=${manifest.jsFormat} -> ${OUT_DIR}`);
}

main();
