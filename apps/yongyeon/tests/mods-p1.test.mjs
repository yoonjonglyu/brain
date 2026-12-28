// apps/yongyeon/tests/mods-p1.test.mjs
// P1 Mod Platform integration tests: SQLite 4 tables, blob store, Owner Bearer auth, HTTP API & lifecycle rollback/GC.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { MOD_ERROR_CODES } from '../src/mods/errors.js';
import { ModStore } from '../src/mods/store.js';
import { ModRegistry } from '../src/mods/registry.js';
import { packModDirectory } from '../src/mods/package-reader.js';
import { createYongyeonServer } from '../src/server/http-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOON_GARDEN_DIR = path.resolve(__dirname, '..', 'examples', 'mods', 'moon-garden');

function makeLoopbackBase(port) {
  const scheme = 'http:';
  return `${scheme}//127.0.0.1:${port}`;
}

test('P1 ModRegistry lifecycle: install -> enable -> seq conflict -> disable (preserves state) -> update & rollback -> remove + GC', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-p1-reg-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const kernel = new YongyeonKernel({ dbPath });
  try {
    const modStore = new ModStore({ db: kernel.store.db, dbPath });
    const registry = new ModRegistry({
      modStore,
      getWorldContext: () => ({
        worldId: kernel.getState().worldId || 'default',
        worldSeq: kernel.getState().clock.tickSeq,
      }),
    });

    // Unsigned local mod requires explicit allowUnsigned: true
    assert.throws(
      () => registry.install({ packPath: MOON_GARDEN_DIR, allowUnsigned: false }),
      (err) => err?.code === MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED
    );

    const installed = registry.install({ packPath: MOON_GARDEN_DIR, allowUnsigned: true });
    assert.equal(installed.ok, true);
    assert.equal(installed.modId, 'ryuislabs.moon-garden');
    assert.equal(installed.enabled, false);

    // Stale expectedSeq must throw ERR_MOD_SEQ_CONFLICT
    assert.throws(
      () => registry.enable('ryuislabs.moon-garden', { expectedSeq: 999 }),
      (err) => err?.code === MOD_ERROR_CODES.ERR_MOD_SEQ_CONFLICT
    );

    const enabled = registry.enable('ryuislabs.moon-garden', { expectedSeq: installed.worldSeq });
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.summary.zones, 3);

    // Overlay resolves active declarative zones/objects/quests
    const overlay = registry.getResolvedActiveOverlay();
    assert.deepEqual(overlay.order, ['ryuislabs.moon-garden']);
    assert.equal(overlay.zones.length, 3);
    assert.equal(overlay.quests.length, 3);

    // Save mod_state progress, then disable -> state must be preserved
    const worldId = kernel.getState().worldId || 'default';
    modStore.setModState({ worldId, modId: 'ryuislabs.moon-garden', data: { step: 'light' }, updatedSeq: 0 });

    const disabled = registry.disable('ryuislabs.moon-garden', { expectedSeq: 0 });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.statePreserved, true);
    assert.deepEqual(modStore.getModState(worldId, 'ryuislabs.moon-garden')?.data, { step: 'light' });

    // Create a v0.2.0 copy to test update + rollback
    const v2Dir = path.join(tmpDir, 'moon-garden-v2');
    fs.cpSync(MOON_GARDEN_DIR, v2Dir, { recursive: true });
    const mPath = path.join(v2Dir, 'manifest.json');
    const mJson = JSON.parse(fs.readFileSync(mPath, 'utf8'));
    mJson.version = '0.3.0';
    fs.writeFileSync(mPath, `${JSON.stringify(mJson, null, 2)}\n`, 'utf8');

    const inst2 = registry.install({ packPath: v2Dir, allowUnsigned: true });
    assert.equal(inst2.version, '0.3.0');
    const en2 = registry.enable('ryuislabs.moon-garden', { version: '0.3.0', digest: inst2.packDigest, expectedSeq: 0 });
    assert.equal(en2.version, '0.3.0');

    // Mutate state on v0.3.0, then rollback -> restores v0.2.0 and previous state
    modStore.setModState({ worldId, modId: 'ryuislabs.moon-garden', data: { step: 'return' }, updatedSeq: 0 });
    const rolled = registry.rollback('ryuislabs.moon-garden', { expectedSeq: 0 });
    assert.equal(rolled.toVersion, '0.2.0');
    assert.deepEqual(modStore.getModState(worldId, 'ryuislabs.moon-garden')?.data, { step: 'light' });

    // Remove without purgeState preserves mod_state and cleans orphan blobs
    const removed = registry.remove('ryuislabs.moon-garden', { expectedSeq: 0, purgeState: false });
    assert.equal(removed.ok, true);
    assert.ok(removed.gcRemovedBlobs >= 5);
    assert.deepEqual(modStore.getModState(worldId, 'ryuislabs.moon-garden')?.data, { step: 'light' });
  } finally {
    kernel.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1 HTTP API: Owner Bearer auth, binary .yymod inspect/install, isolated asset streaming, enable/disable/remove', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-p1-http-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const packedPath = path.join(tmpDir, 'moon-garden.yymod');
  packModDirectory(MOON_GARDEN_DIR, packedPath);
  const zipBytes = fs.readFileSync(packedPath);

  const srv = createYongyeonServer({
    dbPath,
    port: 0,
    host: '127.0.0.1',
    enableBrainBridge: false,
    syncIntervalMs: 0,
    ambientIntervalMs: 0,
  });
  const info = await srv.start();
  const baseUrl = makeLoopbackBase(info.port);

  try {
    // Bootstrap returns platform-neutral owner token (also persisted to owner.token with 0o600)
    const bootRes = await fetch(`${baseUrl}/api/mods/auth/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.ok, true);
    assert.equal(boot.ownerToken, srv.ownerToken);
    assert.equal(fs.existsSync(path.join(tmpDir, 'owner.token')), true);

    // Unauthenticated mutation must fail closed with 401
    const unauthRes = await fetch(`${baseUrl}/api/mods/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packPath: MOON_GARDEN_DIR, allowUnsigned: true }),
    });
    assert.equal(unauthRes.status, 401);

    // Wrong token must fail closed with 403
    const badAuthRes = await fetch(`${baseUrl}/api/mods/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer 0000000000000000000000000000000000000000000000000000000000000000',
      },
      body: JSON.stringify({ packPath: MOON_GARDEN_DIR, allowUnsigned: true }),
    });
    assert.equal(badAuthRes.status, 403);

    // Binary .yymod inspect (side-effect free)
    const inspRes = await fetch(`${baseUrl}/api/mods/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: zipBytes,
    });
    assert.equal(inspRes.status, 200);
    const insp = await inspRes.json();
    assert.equal(insp.ok, true);
    assert.equal(insp.manifest.id, 'ryuislabs.moon-garden');

    // Binary .yymod install with Authorization: Bearer
    const instRes = await fetch(`${baseUrl}/api/mods/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${srv.ownerToken}`,
        'X-Mod-Expected-Digest': insp.packDigest,
        'X-Mod-Allow-Unsigned': 'true',
      },
      body: zipBytes,
    });
    assert.equal(instRes.status, 201);
    const inst = await instRes.json();
    assert.equal(inst.ok, true);
    assert.equal(inst.enabled, false);

    // Enable using X-Yongyeon-Owner-Token header
    const enRes = await fetch(`${baseUrl}/api/mods/${encodeURIComponent(inst.modId)}/enable`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Yongyeon-Owner-Token': srv.ownerToken,
      },
      body: JSON.stringify({ expectedSeq: inst.worldSeq }),
    });
    assert.equal(enRes.status, 200);
    const en = await enRes.json();
    assert.equal(en.enabled, true);

    // Isolated asset streaming with strict CSP & nosniff
    const worldFileEntry = insp.manifest.files.find((f) => f.path === 'content/world.json');
    const assetRes = await fetch(`${baseUrl}/api/mods/assets/${worldFileEntry.sha256}`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(assetRes.headers.get('content-type') || '', /^application\/json/);
    assert.match(assetRes.headers.get('cache-control') || '', /immutable/);

    // Disable & remove
    const disRes = await fetch(`${baseUrl}/api/mods/${encodeURIComponent(inst.modId)}/disable`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.ownerToken}`,
      },
      body: JSON.stringify({ expectedSeq: en.worldSeq }),
    });
    assert.equal(disRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/mods/${encodeURIComponent(inst.modId)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.ownerToken}`,
      },
      body: JSON.stringify({ expectedSeq: en.worldSeq, purgeState: true }),
    });
    assert.equal(delRes.status, 200);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
