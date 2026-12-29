// apps/yongyeon/tests/cc0-avatars.test.mjs
// Unit tests for strict-CC0 avatar catalog, glTF/VRM metadata validator,
// safe atomic installer, and 3D sanctuary avatar quality fixes.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURATED_CC0_SOURCES,
  extractVrmMetadata,
  fetchOsaCc0Collections,
  fetchOsaCollectionAvatars,
  installCc0AvatarBinary,
  isStrictCc0License,
  validateGlbOrVrmBuffer,
} from '../src/avatars/cc0-catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

function buildMockGlb(jsonObj) {
  let jsonStr = JSON.stringify(jsonObj);
  while (Buffer.byteLength(jsonStr, 'utf8') % 4 !== 0) jsonStr += ' ';
  const jsonBuf = Buffer.from(jsonStr, 'utf8');
  const totalLen = 12 + 8 + jsonBuf.length;
  const buf = Buffer.alloc(totalLen);
  buf.writeUInt32LE(0x46546c67, 0); // 'glTF'
  buf.writeUInt32LE(2, 4); // version 2
  buf.writeUInt32LE(totalLen, 8);
  buf.writeUInt32LE(jsonBuf.length, 12);
  buf.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBuf.copy(buf, 20);
  return buf;
}

test('isStrictCc0License accepts CC0 variants and blocks non-CC0 licenses', () => {
  assert.equal(isStrictCc0License('CC0'), true);
  assert.equal(isStrictCc0License('CC0-1.0'), true);
  assert.equal(isStrictCc0License('CC0 1.0 Universal'), true);
  assert.equal(isStrictCc0License('Creative Commons Zero v1.0 Universal'), true);
  assert.equal(isStrictCc0License('Public Domain'), true);

  assert.equal(isStrictCc0License('CC-BY'), false);
  assert.equal(isStrictCc0License('CC-BY-4.0'), false);
  assert.equal(isStrictCc0License('Quaternius Asset License'), false);
  assert.equal(isStrictCc0License('MIT'), false);
  assert.equal(isStrictCc0License(''), false);
  assert.equal(isStrictCc0License(null), false);
});

test('validateGlbOrVrmBuffer extracts VRM 1.0 and VRM 0.x metadata and rejects invalid files', () => {
  const vrm1Buf = buildMockGlb({
    asset: { version: '2.0' },
    extensions: {
      VRMC_vrm: {
        meta: {
          name: 'Seed-san',
          authors: ['VRM Consortium'],
          licenseUrl: 'cc0-1.0',
          allowRedistribution: true,
        },
      },
    },
  });
  const m1 = validateGlbOrVrmBuffer(vrm1Buf);
  assert.equal(m1.specVersion, '1.0');
  assert.equal(m1.title, 'Seed-san');
  assert.deepEqual(m1.authors, ['VRM Consortium']);
  assert.equal(m1.allowRedistribution, true);

  const vrm0Buf = buildMockGlb({
    asset: { version: '2.0' },
    extensions: {
      VRM: {
        meta: {
          title: 'Aria CC0',
          author: 'RyuisLabs',
          licenseName: 'CC0',
        },
      },
    },
  });
  const m0 = extractVrmMetadata(vrm0Buf);
  assert.equal(m0.specVersion, '0.x');
  assert.equal(m0.title, 'Aria CC0');
  assert.equal(m0.licenseUrl, 'CC0');

  assert.throws(() => validateGlbOrVrmBuffer(Buffer.from('not-a-glb-file')), /glTF 2\.0/);
});

test('fetchOsaCc0Collections filters strictly to CC0 collections and fetches avatars', async () => {
  const mockProjects = [
    { id: '100avatars-r1', name: '100Avatars R1', license: 'CC0', is_public: true, avatar_data_file: 'avatars/100avatars-r1.json' },
    { id: 'vipe-heroes', name: 'VIPE Heroes', license: 'CC-BY', is_public: true, avatar_data_file: 'avatars/vipe-heroes.json' },
    { id: 'private-col', name: 'Hidden', license: 'CC0', is_public: false, avatar_data_file: 'avatars/hidden.json' },
  ];
  const mockAvatars = [
    { id: 'a1', name: 'Jade Spirit', format: 'VRM', model_file_url: 'mock://avatar-a1.vrm', thumbnail_url: 'mock://avatar-a1.png' },
    { id: 'a2', name: 'Draft Avatar', format: 'VRM', is_draft: true, model_file_url: 'mock://avatar-a2.vrm' },
  ];
  const mockFetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => (url.endsWith('projects.json') ? mockProjects : mockAvatars),
  });

  const collections = await fetchOsaCc0Collections({ fetchImpl: mockFetch });
  assert.equal(collections.length, 1);
  assert.equal(collections[0].id, '100avatars-r1');

  const avatars = await fetchOsaCollectionAvatars(collections[0], { fetchImpl: mockFetch, limit: 10 });
  assert.equal(avatars.length, 1);
  assert.equal(avatars[0].name, 'Jade Spirit');
  assert.equal(avatars[0].format, 'vrm');

  await assert.rejects(
    () => fetchOsaCollectionAvatars({ id: 'vipe', license: 'CC-BY', dataUrl: 'mock://vipe.json' }, { fetchImpl: mockFetch }),
    /Refusing non-CC0/
  );
});

test('installCc0AvatarBinary writes aria.vrm + avatar.meta.json with SHA-256 and blocks non-CC0', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yy-cc0-avatar-'));
  try {
    const vrmBuf = buildMockGlb({
      asset: { version: '2.0' },
      extensions: { VRMC_vrm: { meta: { name: 'Aria Ink-Wash', authors: ['Creator'] } } },
    });

    assert.throws(
      () => installCc0AvatarBinary({ buffer: vrmBuf, filename: 'bad.vrm', avatarsDir: tmpDir, license: 'CC-BY' }),
      /Blocked non-CC0/
    );

    const installed = installCc0AvatarBinary({
      buffer: vrmBuf,
      filename: 'aria-ink.vrm',
      avatarsDir: tmpDir,
      license: 'CC0-1.0',
      source: 'local',
    });
    assert.equal(fs.existsSync(installed.binPath), true);
    assert.equal(fs.existsSync(installed.metaPath), true);
    const savedMeta = JSON.parse(fs.readFileSync(installed.metaPath, 'utf8'));
    assert.equal(savedMeta.format, 'vrm');
    assert.equal(savedMeta.license, 'CC0-1.0');
    assert.equal(savedMeta.sizeBytes, vrmBuf.length);
    assert.match(savedMeta.sha256, /^[0-9a-f]{64}$/);
    assert.equal(savedMeta.vrmMeta?.title, 'Aria Ink-Wash');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3D stage & VRM loader include rimLight, MToon ink-wash shadow adaptation, and agent dragon-accessory isolation', () => {
  assert.ok(CURATED_CC0_SOURCES.length >= 3);
  const stageSrc = fs.readFileSync(path.join(APP_ROOT, 'src/renderers/web-play/stage-3d.js'), 'utf8');
  const agentsLayerSrc = fs.readFileSync(path.join(APP_ROOT, 'src/renderers/web-play/stage3d/agents-layer.js'), 'utf8');
  assert.match(stageSrc, /const rimLight = new THREE\.DirectionalLight/);
  assert.match(agentsLayerSrc, /showDragonAccessories:\s*false/);
  assert.match(agentsLayerSrc, /agentCustomAvatars\.values\(\)/);

  const vrmSrc = fs.readFileSync(path.join(APP_ROOT, 'src/renderers/web-play/vrm-avatar.js'), 'utf8');
  assert.match(vrmSrc, /__yyBaseShade/);
  assert.match(vrmSrc, /inkShadeNight/);
});


test('CC0 installer rejects ambiguous license, truncated GLB, external assets and redistribution restrictions', () => {
  assert.equal(isStrictCc0License('CC0 with non-commercial restriction'), false);
  const valid = buildMockGlb({ asset: { version: '2.0' } });
  assert.throws(() => validateGlbOrVrmBuffer(valid.subarray(0, valid.length - 4)), /mismatches/);
  assert.throws(() => validateGlbOrVrmBuffer(buildMockGlb({ asset: { version: '2.0' }, images: [{ uri: 'https://example.invalid/image.png' }] })), /External/);
  assert.throws(() => validateGlbOrVrmBuffer(buildMockGlb({ asset: { version: '2.0' }, extensions: { VRMC_vrm: { meta: { name: 'Restricted', allowRedistribution: false } } } })), /prohibits redistribution/);
});
