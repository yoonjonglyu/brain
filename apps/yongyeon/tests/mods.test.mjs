// apps/yongyeon/tests/mods.test.mjs
// P0 Mod Platform unit & security tests (RFC v0.3): zero-dep ZIP, manifest v1, capabilities, FSM, dependencies.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { MOD_ERROR_CODES } from '../src/mods/errors.js';
import {
  normalizeModPath,
  sha256Hex,
  validateAssetBuffer,
  validateFileExtension,
  validateGlbV2Buffer,
  validateManifest,
} from '../src/mods/manifest.js';
import {
  resolveModDependencies,
  validateQuestsContent,
  validateWorldContent,
} from '../src/mods/resolver.js';
import {
  crc32,
  inspectModFilesMap,
  inspectModPackage,
  packModDirectory,
  readZipBuffer,
  writeZipBuffer,
} from '../src/mods/package-reader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOON_GARDEN_DIR = path.resolve(__dirname, '..', 'examples', 'mods', 'moon-garden');

function assertModError(fn, expectedCode) {
  assert.throws(fn, (err) => {
    assert.equal(err?.code, expectedCode, `Expected ${expectedCode}, got ${err?.code}: ${err?.message}`);
    return true;
  });
}

function buildMinimalGlb(gltfJson) {
  const jsonText = JSON.stringify(gltfJson);
  const jsonBuf = Buffer.from(jsonText, 'utf8');
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const totalLen = 12 + 8 + paddedJson.length;
  const buf = Buffer.alloc(totalLen);
  buf.write('glTF', 0, 'ascii');
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(totalLen, 8);
  buf.writeUInt32LE(paddedJson.length, 12);
  buf.writeUInt32LE(0x4e4f534a, 16);
  paddedJson.copy(buf, 20);
  return buf;
}

function buildRawZipWithEntry({ rawName, data, externalAttr = 0, forceDeflate = false }) {
  const nameBuf = Buffer.from(rawName, 'utf8');
  const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const checksum = crc32(rawBuf);
  const compBuf = forceDeflate ? zlib.deflateRawSync(rawBuf, { level: 9 }) : rawBuf;
  const method = forceDeflate ? 8 : 0;

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(method, 8);
  localHeader.writeUInt32LE(checksum, 14);
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(rawBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(0x0314, 4); // Unix creator
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(method, 10);
  centralHeader.writeUInt32LE(checksum, 16);
  centralHeader.writeUInt32LE(compBuf.length, 20);
  centralHeader.writeUInt32LE(rawBuf.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt32LE(externalAttr >>> 0, 38);
  centralHeader.writeUInt32LE(0, 42);

  const cdOffset = localHeader.length + nameBuf.length + compBuf.length;
  const cdSize = centralHeader.length + nameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, compBuf, centralHeader, nameBuf, eocd]);
}

function cloneMoonGardenMap() {
  const inspected = inspectModPackage(MOON_GARDEN_DIR);
  return new Map([...inspected.files.entries()].map(([k, v]) => [k, Buffer.from(v)]));
}

test('official sample moon-garden validates from directory and roundtrips through .yymod ZIP', () => {
  const dirResult = inspectModPackage(MOON_GARDEN_DIR);
  assert.equal(dirResult.ok, true);
  assert.equal(dirResult.manifest.id, 'ryuislabs.moon-garden');
  assert.equal(dirResult.manifest.version, '0.1.0');
  assert.equal(dirResult.manifest.license.content, 'CC0-1.0');
  assert.deepEqual(dirResult.resolved.summary, {
    zones: 1,
    objects: 1,
    npcs: 1,
    quests: 1,
    dialogues: 1,
    avatars: 0,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-mod-test-'));
  try {
    const outPath = path.join(tmpDir, 'moon-garden.yymod');
    const packed = packModDirectory(MOON_GARDEN_DIR, outPath);
    assert.equal(fs.existsSync(outPath), true);
    assert.ok(packed.bytes > 200);

    const zipResult = inspectModPackage(outPath);
    assert.equal(zipResult.ok, true);
    assert.equal(zipResult.packDigest, packed.packDigest);
    assert.equal(zipResult.manifest.id, 'ryuislabs.moon-garden');
    assert.deepEqual(zipResult.resolved.summary, dirResult.resolved.summary);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ERR_MOD_SCHEMA: rejects unsupported schemaVersion, bad mod id, and Web/Three.js forbidden keys', () => {
  assertModError(() => validateManifest({ schemaVersion: 2 }), MOD_ERROR_CODES.ERR_MOD_SCHEMA);
  assertModError(
    () => validateManifest({ schemaVersion: 1, id: 'Invalid_Mod_ID', version: '0.1.0', engineApi: '1' }),
    MOD_ERROR_CODES.ERR_MOD_SCHEMA
  );

  // Cross-platform portability guard: reject Web/Three.js-only keys
  assertModError(
    () =>
      validateWorldContent(
        'creator.sample',
        {
          zones: [
            {
              id: 'creator.sample:plaza',
              name: 'Plaza',
              pos3d: { x: 1, y: 0, z: 1 },
              html: '<script>alert(1)</script>',
            },
          ],
        },
        new Set()
      ),
    MOD_ERROR_CODES.ERR_MOD_SCHEMA
  );
  assertModError(
    () =>
      validateWorldContent(
        'creator.sample',
        {
          zones: [
            {
              id: 'creator.sample:plaza',
              name: 'Plaza',
              pos3d: { x: 1, y: 0, z: 1 },
              ambient: { shader: 'void main(){}' },
            },
          ],
        },
        new Set()
      ),
    MOD_ERROR_CODES.ERR_MOD_SCHEMA
  );
});

test('ERR_MOD_ZIP_SLIP: rejects path traversal, backslashes, case collisions, and Unix symlinks', () => {
  assertModError(() => normalizeModPath('../escape.json'), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);
  assertModError(() => normalizeModPath('content\\world.json'), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);
  assertModError(() => normalizeModPath('C:/windows/win.ini'), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);

  const traversalZip = buildRawZipWithEntry({ rawName: '../evil.json', data: '{}' });
  assertModError(() => readZipBuffer(traversalZip), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);

  const symlinkZip = buildRawZipWithEntry({
    rawName: 'content/link.json',
    data: '/etc/passwd',
    externalAttr: 0o120777 << 16,
  });
  assertModError(() => readZipBuffer(symlinkZip), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);

  // Case-colliding ZIP entries
  const dupZip = writeZipBuffer([
    { path: 'content/Note.txt', data: 'a' },
    { path: 'content/note.txt', data: 'b' },
  ]);
  assertModError(() => readZipBuffer(dupZip), MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP);
});

test('ERR_MOD_BUDGET_EXCEEDED: rejects ZIP bombs (>100:1 ratio) and excessive file counts (>256)', () => {
  // 200 KiB of zeroes compresses to < 300 bytes (> 600:1 ratio)
  const bombZip = buildRawZipWithEntry({
    rawName: 'content/bomb.txt',
    data: Buffer.alloc(200 * 1024, 0x41),
    forceDeflate: true,
  });
  assertModError(() => readZipBuffer(bombZip), MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED);

  const tooManyEntries = [];
  for (let i = 0; i < 260; i++) {
    tooManyEntries.push({ path: `content/f${i}.txt`, data: 'x' });
  }
  const bigZip = writeZipBuffer(tooManyEntries);
  assertModError(() => readZipBuffer(bigZip), MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED);
});

test('ERR_MOD_FORBIDDEN_EXT: rejects executable, script, HTML, and SVG files', () => {
  for (const bad of ['script.js', 'index.html', 'icon.svg', 'payload.wasm', 'run.ps1', 'hack.py']) {
    assertModError(() => validateFileExtension(bad), MOD_ERROR_CODES.ERR_MOD_FORBIDDEN_EXT);
  }
});

test('ERR_MOD_ASSET_INVALID: rejects corrupt GLB, external-URI GLB, and fake PNG', () => {
  assertModError(() => validateGlbV2Buffer(Buffer.from('NOT_A_GLB'), 'a.glb'), MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID);

  const extUriGlb = buildMinimalGlb({
    asset: { version: '2.0' },
    images: [{ uri: 'https://evil.example/track.png' }],
  });
  assertModError(() => validateGlbV2Buffer(extUriGlb, 'evil.glb'), MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID);

  const validGlb = buildMinimalGlb({ asset: { version: '2.0' } });
  assert.equal(validateGlbV2Buffer(validGlb, 'ok.glb').asset.version, '2.0');

  assertModError(() => validateAssetBuffer('preview.png', Buffer.from('fake-png')), MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID);
});

test('ERR_MOD_DIGEST_MISMATCH: rejects tampered files and undeclared extra files', () => {
  const tampered = cloneMoonGardenMap();
  tampered.set('LICENSE.txt', Buffer.from(`${tampered.get('LICENSE.txt').toString('utf8')}!`, 'utf8'));
  assertModError(() => inspectModFilesMap(tampered), MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH);

  const extra = cloneMoonGardenMap();
  extra.set('content/undeclared.txt', Buffer.from('sneaky', 'utf8'));
  assertModError(() => inspectModFilesMap(extra), MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH);
});

test('ERR_MOD_CAPABILITY_DENIED: rejects non-v1 capabilities and undeclared entry capabilities', () => {
  const badCapMap = cloneMoonGardenMap();
  const manifest = JSON.parse(badCapMap.get('manifest.json').toString('utf8'));
  manifest.capabilities.push('shell.exec');
  badCapMap.set('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
  assertModError(() => inspectModFilesMap(badCapMap), MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED);

  const missingCapMap = cloneMoonGardenMap();
  const m2 = JSON.parse(missingCapMap.get('manifest.json').toString('utf8'));
  m2.capabilities = ['quest.define', 'dialogue.define']; // missing world.zone.add
  missingCapMap.set('manifest.json', Buffer.from(JSON.stringify(m2), 'utf8'));
  assertModError(() => inspectModFilesMap(missingCapMap), MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED);
});

test('ERR_MOD_CORE_OVERRIDE: blocks overriding core zone IDs and non-namespaced IDs', () => {
  assertModError(
    () =>
      validateWorldContent(
        'creator.bad',
        {
          zones: [{ id: 'pond', name: 'Hijacked Pond', pos3d: { x: 0, y: 0, z: 0 } }],
        },
        new Set()
      ),
    MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE
  );

  assertModError(
    () =>
      validateWorldContent(
        'creator.bad',
        {
          objects: [{ id: 'lantern', zoneId: 'pond', title: 'Unscoped' }],
        },
        new Set()
      ),
    MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE
  );
});

test('ERR_MOD_DEP_INVALID: rejects missing dependency, semver mismatch, and dependency cycles', () => {
  assertModError(
    () =>
      resolveModDependencies([
        { id: 'creator.b', version: '1.0.0', requires: [{ id: 'creator.a', version: '1.0.0' }] },
      ]),
    MOD_ERROR_CODES.ERR_MOD_DEP_INVALID
  );

  assertModError(
    () =>
      resolveModDependencies([
        { id: 'creator.a', version: '1.0.1', requires: [] },
        { id: 'creator.b', version: '1.0.0', requires: [{ id: 'creator.a', version: '1.0.0' }] },
      ]),
    MOD_ERROR_CODES.ERR_MOD_DEP_INVALID
  );

  assertModError(
    () =>
      resolveModDependencies([
        { id: 'creator.a', version: '1.0.0', requires: [{ id: 'creator.b', version: '1.0.0' }] },
        { id: 'creator.b', version: '1.0.0', requires: [{ id: 'creator.a', version: '1.0.0' }] },
      ]),
    MOD_ERROR_CODES.ERR_MOD_DEP_INVALID
  );

  const order = resolveModDependencies([
    { id: 'creator.b', version: '1.0.0', requires: [{ id: 'creator.a', version: '1.0.0' }] },
    { id: 'creator.a', version: '1.0.0', requires: [] },
  ]);
  assert.deepEqual(order, ['creator.a', 'creator.b']);
});

test('ERR_MOD_QUEST_FSM: rejects unreachable steps, missing completion state, and unknown targets', () => {
  const targets = new Set(['pond', 'creator.q:npc']);

  // Unreachable step
  assertModError(
    () =>
      validateQuestsContent(
        'creator.q',
        {
          quests: [
            {
              id: 'creator.q:test',
              title: 'Test',
              start: 's1',
              steps: [
                { id: 's1', trigger: 'interact', target: 'creator.q:npc', complete: true },
                { id: 'orphan', trigger: 'interact', target: 'creator.q:npc', complete: true },
              ],
            },
          ],
        },
        targets
      ),
    MOD_ERROR_CODES.ERR_MOD_QUEST_FSM
  );

  // Cycle with no complete: true state
  assertModError(
    () =>
      validateQuestsContent(
        'creator.q',
        {
          quests: [
            {
              id: 'creator.q:loop',
              title: 'Loop',
              start: 's1',
              steps: [
                { id: 's1', trigger: 'interact', target: 'creator.q:npc', next: 's2' },
                { id: 's2', trigger: 'interact', target: 'creator.q:npc', next: 's1' },
              ],
            },
          ],
        },
        targets
      ),
    MOD_ERROR_CODES.ERR_MOD_QUEST_FSM
  );

  // Unknown target
  assertModError(
    () =>
      validateQuestsContent(
        'creator.q',
        {
          quests: [
            {
              id: 'creator.q:badtarget',
              title: 'Bad',
              start: 's1',
              steps: [
                { id: 's1', trigger: 'interact', target: 'creator.q:missing', complete: true },
              ],
            },
          ],
        },
        targets
      ),
    MOD_ERROR_CODES.ERR_MOD_QUEST_FSM
  );
});

test('sha256Hex matches expected standard vector', () => {
  assert.equal(
    sha256Hex(Buffer.from('yongyeon', 'utf8')),
    '04258c5c277640b37537d6267b4d61102e3549ce31d4ec4aaccf6869ea96995d'
  );
});
