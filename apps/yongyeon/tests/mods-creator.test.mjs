// apps/yongyeon/tests/mods-creator.test.mjs
// Creator Scaffolder (`yongyeon mod init`) & Custom GLB Asset Projection tests:
// - Scaffolds cc0, mit, commercial packs that immediately pass inspectModPackage & packModDirectory
// - Round-trip install -> enable -> P2 playthrough on scaffolded pack
// - Resolves custom GLB v2 `meshRef` to content-addressed `/api/mods/assets/:sha256` URL in ModGameplayRuntime

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { MOD_ERROR_CODES } from '../src/mods/errors.js';
import { scaffoldModProject } from '../src/mods/scaffold.js';
import { inspectModPackage, packModDirectory } from '../src/mods/package-reader.js';
import { sha256Hex } from '../src/mods/manifest.js';
import { ModStore } from '../src/mods/store.js';
import { ModRegistry } from '../src/mods/registry.js';
import { ModGameplayRuntime } from '../src/mods/commands.js';

function makeTempDir(prefix = 'yongyeon-creator-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMinimalValidGlb() {
  const jsonText = JSON.stringify({ asset: { version: '2.0' } });
  const padLen = (4 - (Buffer.byteLength(jsonText) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonText + ' '.repeat(padLen), 'utf8');
  const totalLen = 12 + 8 + jsonBuf.length;
  const buf = Buffer.alloc(totalLen);
  buf.writeUInt32LE(0x46546c67, 0); // 'glTF'
  buf.writeUInt32LE(2, 4);          // version 2
  buf.writeUInt32LE(totalLen, 8);
  buf.writeUInt32LE(jsonBuf.length, 12);
  buf.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBuf.copy(buf, 20);
  return buf;
}

test('Creator scaffold: cc0, mit & commercial presets pass validate, pack & non-empty guard', () => {
  const root = makeTempDir();
  try {
    for (const [preset, expectedLicense] of [
      ['cc0', 'CC0-1.0'],
      ['mit', 'MIT'],
      ['commercial', 'Commercial-All-Rights-Reserved'],
    ]) {
      const modDir = path.join(root, `pack-${preset}`);
      const res = scaffoldModProject({
        targetDir: modDir,
        modId: `alice.tea-${preset}`,
        author: 'Alice',
        titleKo: '달빛 다실',
        titleEn: 'Moon Tea House',
        license: preset,
      });
      assert.equal(res.ok, true);
      assert.equal(res.license, expectedLicense);

      const inspected = inspectModPackage(modDir, { trustTier: 'local_unsigned' });
      assert.equal(inspected.manifest.id, `alice.tea-${preset}`);
      assert.equal(inspected.manifest.license.content, expectedLicense);

      const outArchive = path.join(root, `pack-${preset}.yymod`);
      const packed = packModDirectory(modDir, outArchive);
      assert.equal(packed.ok, true);
      assert.equal(fs.existsSync(outArchive), true);
      if (preset === 'cc0') {
        const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
        const cliArchive = path.join(root, 'cli-cc0.yymod');
        const result = spawnSync(process.execPath, [cliPath, 'mod', 'pack', modDir, cliArchive, '--json'], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        const packedCli = JSON.parse(result.stdout);
        assert.equal(packedCli.ok, true);
        assert.equal(fs.existsSync(cliArchive), true);
        assert.equal(inspectModPackage(cliArchive).packDigest, packedCli.packDigest);
      }

      // Re-scaffolding into non-empty directory without force must fail
      assert.throws(
        () => scaffoldModProject({ targetDir: modDir, modId: `alice.tea-${preset}` }),
        (err) => err.code === MOD_ERROR_CODES.ERR_MOD_SCHEMA
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Creator asset pipeline: custom GLB meshRef resolves to /api/mods/assets/:sha256 in gameplay projection', () => {
  const root = makeTempDir('yongyeon-glb-');
  const modDir = path.join(root, 'tea-house');
  const dbPath = path.join(root, 'world.db');
  const kernel = new YongyeonKernel({ dbPath });

  try {
    scaffoldModProject({
      targetDir: modDir,
      modId: 'alice.tea-house',
      author: 'Alice',
      titleKo: '달빛 다실',
      titleEn: 'Moon Tea House',
      license: 'cc-by',
    });

    // Attach a minimal valid GLB v2 prop and wire meshRef + asset.render capability
    const glbBuf = makeMinimalValidGlb();
    const glbSha = sha256Hex(glbBuf);
    fs.mkdirSync(path.join(modDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(modDir, 'assets', 'teapot.glb'), glbBuf);

    const worldPath = path.join(modDir, 'content', 'world.json');
    const worldJson = JSON.parse(fs.readFileSync(worldPath, 'utf8'));
    worldJson.objects[0].meshRef = 'assets/teapot.glb';
    fs.writeFileSync(worldPath, `${JSON.stringify(worldJson, null, 2)}\n`, 'utf8');

    const manifestPath = path.join(modDir, 'manifest.json');
    const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifestJson.capabilities.push('asset.render');
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifestJson, null, 2)}\n`, 'utf8');

    const archivePath = path.join(root, 'tea-house.yymod');
    const packed = packModDirectory(modDir, archivePath);
    assert.equal(packed.ok, true);

    const modStore = new ModStore({ db: kernel.store.db, dbPath });
    const getWorldContext = () => {
      const st = kernel.getState();
      return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
    };
    const registry = new ModRegistry({ modStore, getWorldContext });
    const runtime = new ModGameplayRuntime({ modRegistry: registry, modStore, getWorldContext });

    registry.install({ packPath: archivePath, allowUnsigned: true });
    registry.enable('alice.tea-house');

    const proj = runtime.getGameplayProjection();
    assert.equal(proj.objects.length, 1);
    assert.equal(proj.objects[0].meshRef, 'assets/teapot.glb');
    assert.equal(proj.objects[0].meshAssetUrl, `/api/mods/assets/${glbSha}`);

    // Play through scaffolded 2-step quest
    runtime.interactTarget({ targetId: 'alice.tea-house:keeper' });
    const finish = runtime.interactTarget({ targetId: 'alice.tea-house:beacon' });
    assert.equal(finish.rewardsGranted.length, 1);
    assert.equal(finish.rewardsGranted[0].itemId, 'alice.tea-house:keepsake');
  } finally {
    kernel.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Mod avatar.preset: equip, unequip & safe fallback when mod is disabled', () => {
  const root = makeTempDir('yongyeon-avatar-preset-');
  const modDir = path.join(root, 'silk-hanbok');
  const dbPath = path.join(root, 'world.db');
  const kernel = new YongyeonKernel({ dbPath });

  try {
    scaffoldModProject({
      targetDir: modDir,
      modId: 'alice.silk-hanbok',
      author: 'Alice',
      titleKo: '청옥 비단 한복',
      titleEn: 'Jade Silk Hanbok',
      license: 'cc0',
    });

    const glbBuf = makeMinimalValidGlb();
    const glbSha = sha256Hex(glbBuf);
    fs.mkdirSync(path.join(modDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(modDir, 'assets', 'aria-hanbok.glb'), glbBuf);

    fs.writeFileSync(
      path.join(modDir, 'content', 'avatars.json'),
      `${JSON.stringify(
        {
          avatars: [
            {
              id: 'alice.silk-hanbok:aria-jade',
              name: { ko: '청옥 한복 아리아', en: 'Jade Hanbok Aria' },
              vrmRef: 'assets/aria-hanbok.glb',
              chibiPalette: { primary: '#44ebb5', accent: '#f3c96b' },
            },
            {
              id: 'alice.silk-hanbok:gemini-custom',
              archetype: 'gemini',
              name: { ko: '커스텀 지미니', en: 'Custom Gemini' },
              vrmRef: 'assets/aria-hanbok.glb',
            },
          ],
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    const manifestPath = path.join(modDir, 'manifest.json');
    const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifestJson.kind.push('avatar');
    manifestJson.capabilities.push('avatar.preset', 'asset.render');
    manifestJson.entries.avatars = 'content/avatars.json';
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifestJson, null, 2)}\n`, 'utf8');

    const archivePath = path.join(root, 'silk-hanbok.yymod');
    packModDirectory(modDir, archivePath);

    const modStore = new ModStore({ db: kernel.store.db, dbPath });
    const getWorldContext = () => {
      const st = kernel.getState();
      return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
    };
    const registry = new ModRegistry({ modStore, getWorldContext });
    const runtime = new ModGameplayRuntime({ modRegistry: registry, modStore, getWorldContext });

    registry.install({ packPath: archivePath, allowUnsigned: true });
    registry.enable('alice.silk-hanbok');

    const eq = runtime.equipAvatarPreset({ presetId: 'alice.silk-hanbok:aria-jade' });
    assert.equal(eq.ok, true);
    assert.equal(eq.equippedAvatarId, 'alice.silk-hanbok:aria-jade');
    assert.equal(eq.preset.assetUrl, `/api/mods/assets/${glbSha}`);
    assert.equal(eq.preset.archetype, null);
    assert.equal(eq.modOverlay.avatars[0].equipped, true);
    assert.equal(eq.modOverlay.avatars[1].archetype, 'gemini');

    // Disabling mod safely falls back to null equippedAvatarId without crashing
    registry.disable('alice.silk-hanbok');
    const afterDisable = runtime.getGameplayProjection();
    assert.equal(afterDisable.equippedAvatarId, null);
    assert.equal(afterDisable.avatars.length, 0);

    // Re-enabling restores availability & unequip clears to default Aria
    registry.enable('alice.silk-hanbok');
    const uneq = runtime.equipAvatarPreset({ presetId: null });
    assert.equal(uneq.equippedAvatarId, null);
  } finally {
    kernel.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
