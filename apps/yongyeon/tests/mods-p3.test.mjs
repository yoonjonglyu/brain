// apps/yongyeon/tests/mods-p3.test.mjs
// P3 Catalog & Entitlement tests (RFC v0.3 §7 & §8):
// - jade-academy commercial fixture validation
// - free vs paid lock/unlock, idempotent order ledger
// - signed download ticket expiry & tamper rejection
// - offline mode (blocks remote uncached downloads while preserving local installed gameplay)
// - non-destructive refund (disables active pin, preserves mod_state progress as placeholder)
// - live HTTP /api/mods/catalog* integration with Owner Bearer auth

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { MOD_ERROR_CODES } from '../src/mods/errors.js';
import { inspectModPackage } from '../src/mods/package-reader.js';
import { ModStore } from '../src/mods/store.js';
import { ModRegistry } from '../src/mods/registry.js';
import { ModGameplayRuntime } from '../src/mods/commands.js';
import { ModCatalogService } from '../src/mods/catalog.js';
import { createYongyeonServer } from '../src/server/http-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const JADE_ACADEMY_DIR = path.resolve(__dirname, '../examples/mods/jade-academy');

function makeTempDir(prefix = 'yongyeon-p3-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function loopbackBase(port) {
  const scheme = 'http:';
  return `${scheme}//127.0.0.1:${port}`;
}

test('P3: jade-academy commercial fixture passes P0 validation with provenance & license', () => {
  const inspected = inspectModPackage(JADE_ACADEMY_DIR, { trustTier: 'official' });
  assert.equal(inspected.manifest.id, 'ryuislabs.jade-academy');
  assert.equal(inspected.manifest.version, '1.1.0');
  assert.equal(inspected.manifest.license.content, 'Commercial-All-Rights-Reserved');
  assert.equal(inspected.resolved.summary.zones, 3);
  assert.equal(inspected.resolved.summary.objects, 9);
  assert.equal(inspected.resolved.summary.npcs, 3);
  assert.equal(inspected.resolved.summary.quests, 3);
  assert.equal(inspected.resolved.summary.dialogues, 3);
});

test('P3: AI Companions release includes five independently loadable CC BY 4.0 models', () => {
  const dir = path.resolve(__dirname, '../examples/mods/ai-companions');
  const p = inspectModPackage(dir, { trustTier: 'official' });
  assert.equal(p.manifest.version, '1.2.0');
  assert.equal(p.manifest.license.content, 'CC-BY-4.0');
  assert.equal(p.resolved.summary.avatars, 5);
  const avatars = JSON.parse(p.files.get('content/avatars.json').toString('utf8')).avatars;
  assert.deepEqual(avatars.map(a => a.archetype).sort(), ['claude','codex','deepseek','gemini','grok']);
  assert.equal(p.files.size, 10);
  for (const { vrmRef } of avatars) {
    const bytes = p.files.get(vrmRef);
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
    const meta = gltf.extensions.VRMC_vrm.meta;
    assert.equal(meta.avatarPermission, 'everyone');
    assert.equal(meta.commercialUsage, 'corporation');
    assert.equal(meta.allowRedistribution, true);
    assert.equal(meta.modification, 'allowModificationRedistribution');
    assert.equal(meta.creditNotation, 'required');
    assert.equal(meta.otherLicenseUrl, 'https://creativecommons.org/licenses/by/4.0/');
    assert.ok(meta.authors.includes('RyuisLabs'));
  }
});

test('P3: lock/unlock, idempotency, ticket expiry/tamper, offline grace & non-destructive refund', () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'world.db');
  const kernel = new YongyeonKernel({ dbPath });
  let fakeNow = Date.parse('2026-12-28T00:00:00.000Z');

  try {
    const modStore = new ModStore({ db: kernel.store.db, dbPath });
    const getWorldContext = () => {
      const st = kernel.getState();
      return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
    };
    const registry = new ModRegistry({ modStore, getWorldContext });
    const runtime = new ModGameplayRuntime({ modRegistry: registry, modStore, getWorldContext });
    const catalog = new ModCatalogService({
      db: kernel.store.db,
      modRegistry: registry,
      modStore,
      clock: () => fakeNow,
    });

    // 1. Free pack installs without unlock
    const freeInstall = catalog.installFromCatalog('ryuislabs.moon-garden.free', { enable: false });
    assert.equal(freeInstall.ok, true);
    assert.equal(freeInstall.modId, 'ryuislabs.moon-garden');

    // 2. Paid pack blocked while locked
    assert.throws(
      () => catalog.installFromCatalog('ryuislabs.jade-academy.premium'),
      (err) => err.code === MOD_ERROR_CODES.ERR_MOD_ENTITLEMENT_LOCKED
    );

    // 3. Offline blocks remote unlock
    catalog.setOfflineMode(true);
    assert.throws(
      () => catalog.unlock('ryuislabs.jade-academy.premium'),
      (err) => err.code === MOD_ERROR_CODES.ERR_MOD_OFFLINE_UNAVAILABLE
    );
    catalog.setOfflineMode(false);

    // 4. Mock unlock issues signed ticket (idempotent on orderId)
    const u1 = catalog.unlock('ryuislabs.jade-academy.premium', { orderId: 'ord-jade-001', ttlMs: 60_000 });
    assert.equal(u1.ok, true);
    assert.equal(u1.idempotent, false);
    assert.equal(u1.status, 'unlocked');
    assert.ok(u1.ticket.signature);

    const u2 = catalog.unlock('ryuislabs.jade-academy.premium', { orderId: 'ord-jade-001', ttlMs: 60_000 });
    assert.equal(u2.idempotent, true);
    assert.equal(u2.ticket.signature, u1.ticket.signature);

    // 5. Tampered ticket rejected
    const tampered = { ...u1.ticket, signature: '0'.repeat(64) };
    assert.throws(
      () => catalog.installFromCatalog('ryuislabs.jade-academy.premium', { ticket: tampered }),
      (err) => err.code === MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID
    );

    // 6. Expired ticket rejected after advancing clock
    fakeNow += 120_000;
    assert.throws(
      () => catalog.installFromCatalog('ryuislabs.jade-academy.premium', { ticket: u1.ticket }),
      (err) => err.code === MOD_ERROR_CODES.ERR_MOD_TICKET_EXPIRED
    );

    // Re-issue fresh ticket via new order and install + enable
    const u3 = catalog.unlock('ryuislabs.jade-academy.premium', { orderId: 'ord-jade-002', ttlMs: 60_000 });
    const paidInstall = catalog.installFromCatalog('ryuislabs.jade-academy.premium', {
      ticket: u3.ticket,
      enable: true,
    });
    assert.equal(paidInstall.ok, true);
    assert.equal(paidInstall.enabled, true);

    // 7. Offline mode NEVER breaks already-installed local gameplay (non-DRM guarantee)
    catalog.setOfflineMode(true);
    const step1 = runtime.interactTarget({ targetId: 'ryuislabs.jade-academy:scholar-lin' });
    assert.equal(step1.ok, true);
    const step2 = runtime.interactTarget({ targetId: 'ryuislabs.jade-academy:astrolabe' });
    assert.equal(step2.ok, true);
    assert.equal(step2.rewardsGranted.length, 1);
    assert.equal(step2.rewardsGranted[0].itemId, 'ryuislabs.jade-academy:jade-seal');
    catalog.setOfflineMode(false);

    // 8. Non-destructive refund: revokes entitlement & disables pin, preserves mod_state
    const ref = catalog.refund('ryuislabs.jade-academy.premium', { orderId: 'ord-jade-002' });
    assert.equal(ref.ok, true);
    assert.equal(ref.status, 'refunded');
    assert.equal(ref.disabledPin, true);
    assert.equal(ref.statePreserved, true);

    const projAfterRefund = runtime.getGameplayProjection();
    assert.equal(projAfterRefund.activeMods.length, 0);
    const ph = projAfterRefund.disabledPlaceholders.find((p) => p.modId === 'ryuislabs.jade-academy');
    assert.ok(ph, 'refunded mod should appear as safe placeholder');
    assert.equal(ph.completedQuests, 1);
    assert.equal(ph.inventoryCount, 1);

    // Re-download blocked while refunded
    assert.throws(
      () => catalog.installFromCatalog('ryuislabs.jade-academy.premium'),
      (err) => err.code === MOD_ERROR_CODES.ERR_MOD_ENTITLEMENT_LOCKED
    );

    // Re-unlock & re-enable restores saved progress seamlessly
    const u4 = catalog.unlock('ryuislabs.jade-academy.premium', { orderId: 'ord-jade-003', ttlMs: 60_000 });
    catalog.installFromCatalog('ryuislabs.jade-academy.premium', { ticket: u4.ticket, enable: true });
    const projRestored = runtime.getGameplayProjection();
    assert.equal(projRestored.inventory.length, 1);
    assert.equal(projRestored.inventory[0].itemId, 'ryuislabs.jade-academy:jade-seal');
  } finally {
    kernel.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P3 HTTP: /api/mods/catalog unlock, install, offline & refund with Owner Bearer auth', async () => {
  const dir = makeTempDir('yongyeon-p3-http-');
  const dbPath = path.join(dir, 'world.db');
  const srv = createYongyeonServer({
    host: '127.0.0.1',
    port: 0,
    dbPath,
    enableBrainBridge: false,
    tickIntervalMs: 0,
  });

  try {
    const info = await srv.start();
    const base = loopbackBase(info.port);
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${srv.ownerToken}`,
    };

    // Catalog GET lists free & paid items
    const catRes = await fetch(`${base}/api/mods/catalog`);
    assert.equal(catRes.status, 200);
    const catJson = await catRes.json();
    assert.equal(catJson.ok, true);
    assert.equal(catJson.items.length, 3);
    assert.ok(catJson.items.some((i) => i.sku === 'ryuislabs.ai-companions.free' && i.pricingTier === 'free'));
    const companions = catJson.items.find(i => i.sku === 'ryuislabs.ai-companions.free');
    assert.equal(companions.version, '1.2.0');
    assert.equal(companions.license, 'CC-BY-4.0');
    const companionInstall = await fetch(`${base}/api/mods/catalog/ryuislabs.ai-companions.free/install`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({enable:true}),
    });
    assert.equal(companionInstall.status, 200);
    assert.equal((await companionInstall.json()).enabled, true);
    const w = await (await fetch(`${base}/api/world/state`)).json();
    const overlay = w.modOverlay || w.world?.modOverlay || w.state?.modOverlay;
    assert.ok(overlay?.avatars);
    assert.deepEqual(overlay.avatars.map(a => a.archetype).sort(), ['claude','codex','deepseek','gemini','grok']);
    const grok = overlay.avatars.find(a => a.archetype === 'grok');
    const response = await fetch(base + grok.assetUrl);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(new URL('../examples/mods/ai-companions/assets/grok.vrm', import.meta.url)));


    // Missing owner token rejected (401); wrong token rejected (403).
    const unauthRes = await fetch(`${base}/api/mods/catalog/ryuislabs.jade-academy.premium/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthRes.status, 401);
    const invalidAuthRes = await fetch(base + '/api/mods/catalog/ryuislabs.jade-academy.premium/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid-fixture-token' },
      body: '{}',
    });
    assert.equal(invalidAuthRes.status, 403);

    // Locked install returns 402
    const lockedRes = await fetch(`${base}/api/mods/catalog/ryuislabs.jade-academy.premium/install`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enable: true }),
    });
    assert.equal(lockedRes.status, 402);

    // Unlock -> Install & Enable -> Refund
    const unlockRes = await fetch(`${base}/api/mods/catalog/ryuislabs.jade-academy.premium/unlock`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ orderId: 'http-ord-1' }),
    });
    assert.equal(unlockRes.status, 200);
    const unlockJson = await unlockRes.json();
    assert.equal(unlockJson.status, 'unlocked');

    const instRes = await fetch(`${base}/api/mods/catalog/ryuislabs.jade-academy.premium/install`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enable: true }),
    });
    assert.equal(instRes.status, 200);
    const instJson = await instRes.json();
    assert.equal(instJson.enabled, true);

    const refRes = await fetch(`${base}/api/mods/catalog/ryuislabs.jade-academy.premium/refund`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(refRes.status, 200);
    const refJson = await refRes.json();
    assert.equal(refJson.status, 'refunded');
    assert.equal(refJson.statePreserved, true);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P3 HTTP regression: renew legacy mock ticket for the same order and verify it after server restart', async () => {
  const dir = makeTempDir('yongyeon-p3-restart-');
  const dbPath = path.join(dir, 'world.db');
  const sku = 'ryuislabs.jade-academy.premium';
  const orderId = 'fixture-order';
  let srv = null;
  async function start() {
    srv = createYongyeonServer({
      host: '127.0.0.1', port: 0, dbPath, enableBrainBridge: false, syncIntervalMs: 0, ambientIntervalMs: 0,
    });
    const info = await srv.start();
    return loopbackBase(info.port);
  }
  async function close() {
    if (srv) await srv.close();
    srv = null;
  }
  async function post(base, action, body) {
    return fetch(base + '/api/mods/catalog/' + sku + '/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + srv.ownerToken },
      body: JSON.stringify(body),
    });
  }
  async function item(base) {
    const catalog = await (await fetch(base + '/api/mods/catalog')).json();
    return catalog.items.find((x) => x.sku === sku);
  }
  try {
    let base = await start();
    // Emulate the old process-random signing key before upgrade using only an isolated fixture.
    srv.modCatalog.signingSecret = 'legacy-fixture-process-key';
    const old = await post(base, 'unlock', { orderId });
    assert.equal(old.status, 200);
    const oldTicket = (await old.json()).ticket;
    await close();

    base = await start();
    const legacy = await item(base);
    assert.equal(legacy.entitlementStatus, 'unlocked');
    assert.equal(legacy.orderId, orderId);
    assert.equal(legacy.ticket.valid, false);
    const renewed = await post(base, 'unlock', { orderId });
    assert.equal(renewed.status, 200);
    const renewedJson = await renewed.json();
    assert.equal(renewedJson.orderId, orderId);
    assert.equal(renewedJson.idempotent, false);
    assert.notEqual(renewedJson.ticket.signature, oldTicket.signature);
    await close();

    // Independent CLI processes must use the same durable key as the HTTP service.
    const cliPath = path.resolve(__dirname, '../src/cli.js');
    const listedCli = spawnSync(process.execPath, [cliPath, 'mod', 'catalog', '--db', dbPath, '--json'], { encoding: 'utf8' });
    assert.equal(listedCli.status, 0, listedCli.stderr);
    const cliItem = JSON.parse(listedCli.stdout).items.find((x) => x.sku === sku);
    assert.equal(cliItem.ticket.valid, true);
    const renewCli = spawnSync(process.execPath, [cliPath, 'mod', 'unlock', sku, '--order-id', orderId, '--db', dbPath, '--json'], { encoding: 'utf8' });
    assert.equal(renewCli.status, 0, renewCli.stderr);
    const cliTicket = JSON.parse(renewCli.stdout);
    assert.equal(cliTicket.idempotent, true);
    assert.equal(cliTicket.ticket.signature, renewedJson.ticket.signature);

    base = await start();
    assert.equal((await item(base)).ticket.valid, true);
    const repeat = await post(base, 'unlock', { orderId });
    assert.equal(repeat.status, 200);
    const repeatJson = await repeat.json();
    assert.equal(repeatJson.idempotent, true);
    assert.equal(repeatJson.ticket.signature, renewedJson.ticket.signature);
    const installed = await post(base, 'install', { enable: true });
    assert.equal(installed.status, 200);
    assert.equal((await installed.json()).enabled, true);
    const overlay = await (await fetch(base + '/api/mods/runtime')).json();
    assert.ok(overlay.modOverlay.zones.some((z) => z.id.startsWith('ryuislabs.jade-academy:')));
  } finally {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
