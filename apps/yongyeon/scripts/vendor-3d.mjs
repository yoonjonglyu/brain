// apps/yongyeon/scripts/vendor-3d.mjs
// Reads the pinned Three.js & @pixiv/three-vrm URLs from index.html's importmap
// and downloads them into src/renderers/web-play/vendor/ for 100% offline 3D.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '..', 'src', 'renderers', 'web-play');
const VENDOR_DIR = path.join(WEB_DIR, 'vendor');

function extractImportMap(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const m = html.match(/<script\s+type="importmap">([\s\S]*?)<\/script>/i);
  if (!m) throw new Error('Could not find importmap in index.html');
  const parsed = JSON.parse(m[1]);
  return parsed.imports || {};
}

async function main() {
  const imports = extractImportMap(path.join(WEB_DIR, 'index.html'));
  const threeUrl = imports.three;
  const addonsBase = imports['three/addons/'];
  const vrmUrl = imports['@pixiv/three-vrm'];
  if (!threeUrl || !addonsBase || !vrmUrl) {
    throw new Error('Missing expected three / three/addons/ / @pixiv/three-vrm entries in importmap');
  }

  const files = [
    { url: threeUrl, dest: 'three.module.js' },
    { url: threeUrl.replace('three.module.js', 'three.core.js'), dest: 'three.core.js' },
    { url: `${addonsBase}controls/OrbitControls.js`, dest: 'addons/controls/OrbitControls.js' },
    { url: `${addonsBase}loaders/GLTFLoader.js`, dest: 'addons/loaders/GLTFLoader.js' },
    { url: `${addonsBase}utils/BufferGeometryUtils.js`, dest: 'addons/utils/BufferGeometryUtils.js' },
    { url: vrmUrl, dest: 'three-vrm.module.min.js' },
  ];

  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  const manifest = { generatedAt: new Date().toISOString(), files: [] };

  for (const item of files) {
    const outPath = path.join(VENDOR_DIR, item.dest);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    process.stdout.write(`Fetching ${item.dest} ... `);
    const res = await fetch(item.url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${item.dest}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(outPath, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    manifest.files.push({ dest: item.dest, bytes: buf.length, sha256 });
    console.log(`${(buf.length / 1024).toFixed(1)} KB (sha256:${sha256.slice(0, 12)})`);
  }

  fs.writeFileSync(path.join(VENDOR_DIR, 'vendor-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\nOffline 3D vendor bundle ready at ${VENDOR_DIR}`);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
