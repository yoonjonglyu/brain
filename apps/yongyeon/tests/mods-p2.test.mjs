// apps/yongyeon/tests/mods-p2.test.mjs
// P2 Mod Gameplay Runtime tests: moon-garden 3-step Quest FSM, NPC dialogue tree, idempotent reward,
// disabled-mod placeholder & state preservation across disable/re-enable, and live HTTP runtime API.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { ModStore } from '../src/mods/store.js';
import { ModRegistry } from '../src/mods/registry.js';
import { ModGameplayRuntime } from '../src/mods/commands.js';
import { createYongyeonServer } from '../src/server/http-server.js';
import { retainModOverlay } from '../src/renderers/web-play/mod-play-hud.js';
import { modSelectionFingerprint } from '../src/renderers/web-play/mods-panel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOON_GARDEN_DIR = path.resolve(__dirname, '..', 'examples', 'mods', 'moon-garden');

function makeLoopbackBase(port) {
  const scheme = 'http:';
  return `${scheme}//127.0.0.1:${port}`;
}

test('P2 ModGameplayRuntime: moon-garden 3-step quest (greet -> light -> return), dialogue tree, reward, disable placeholder & state preservation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-p2-play-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const kernel = new YongyeonKernel({ dbPath });
  try {
    const modStore = new ModStore({ db: kernel.store.db, dbPath });
    const getWorldContext = () => ({
      worldId: kernel.getState().worldId || 'default',
      worldSeq: kernel.getState().clock.tickSeq,
    });
    const registry = new ModRegistry({ modStore, getWorldContext });
    const runtime = new ModGameplayRuntime({ modRegistry: registry, modStore, getWorldContext });

    // Install & enable moon-garden
    registry.install({ packPath: MOON_GARDEN_DIR, allowUnsigned: true });
    registry.enable('ryuislabs.moon-garden');

    const proj0 = runtime.getGameplayProjection();
    assert.deepEqual(proj0.activeMods, ['ryuislabs.moon-garden']);
    assert.equal(proj0.zones.length, 3);
    assert.equal(proj0.objects.length, 8);
    assert.equal(proj0.npcs.length, 3);
    assert.equal(proj0.quests.length, 3);
    assert.equal(proj0.quests[0].currentStepId, 'greet');
    assert.equal(proj0.quests[0].status, 'active');

    // Visit Moonlight Garden zone
    const visit = runtime.visitZone({ zoneId: 'ryuislabs.moon-garden:garden' });
    assert.equal(visit.ok, true);
    assert.equal(visit.modOverlay.zones[0].visited, true);

    // Step 1: Greet Lantern Keeper (also opens dialogue tree)
    const step1 = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:guide' });
    assert.equal(step1.ok, true);
    assert.equal(step1.dialogue?.dialogueId, 'ryuislabs.moon-garden:keeper-intro');
    assert.equal(step1.dialogue?.node?.id, 'welcome');
    assert.equal(step1.questUpdates.length, 1);
    assert.equal(step1.questUpdates[0].nextStepId, 'light');

    // Walk through dialogue tree: welcome -> ritual_info -> close
    const dlg1 = runtime.chooseDialogue({
      modId: 'ryuislabs.moon-garden',
      dialogueId: 'ryuislabs.moon-garden:keeper-intro',
      nodeId: 'welcome',
      choiceIndex: 0,
    });
    assert.equal(dlg1.done, false);
    assert.equal(dlg1.nextNode?.id, 'ritual_info');

    const dlg2 = runtime.chooseDialogue({
      modId: 'ryuislabs.moon-garden',
      dialogueId: 'ryuislabs.moon-garden:keeper-intro',
      nodeId: 'ritual_info',
      choiceIndex: 0,
    });
    assert.equal(dlg2.done, true);

    // Step 2: Light the Moonlit Jade Lantern
    const step2 = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:lantern' });
    assert.equal(step2.ok, true);
    assert.equal(step2.questUpdates[0].nextStepId, 'return');
    assert.equal(step2.modOverlay.objects[0].state.lit, true);

    // Step 3: Return to Keeper -> completes quest and grants jade-lantern reward
    const step3 = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:guide' });
    assert.equal(step3.ok, true);
    assert.equal(step3.questUpdates[0].status, 'completed');
    assert.equal(step3.rewardsGranted.length, 1);
    assert.equal(step3.rewardsGranted[0].itemId, 'ryuislabs.moon-garden:jade-lantern');
    assert.equal(step3.modOverlay.inventory.length, 1);

    // Repeat interaction is idempotent (no duplicate reward)
    const repeat = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:guide' });
    assert.equal(repeat.rewardsGranted.length, 0);
    assert.equal(repeat.modOverlay.inventory.length, 1);

    // Step 4: Play through the expanded wind-and-dew quest (visit_zone + collect_item + interact)
    runtime.visitZone({ zoneId: 'ryuislabs.moon-garden:bamboo-grove' });
    const leafRes = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:bamboo_leaf', verb: 'collect' });
    assert.equal(leafRes.questUpdates.some((u) => u.questId === 'ryuislabs.moon-garden:wind-and-dew' && u.nextStepId === 'ring_chime'), true);
    runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:wind_chime' });
    runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:dew_incense' });
    const spiritRes = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:firefly_spirit' });
    assert.equal(spiritRes.rewardsGranted[0].itemId, 'ryuislabs.moon-garden:jade-dew-vial');

    // Step 5: Play through midnight-tea quest (visit_zone + interact + dialogue_choice)
    runtime.visitZone({ zoneId: 'ryuislabs.moon-garden:tea-pavilion' });
    runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:tea_master' });
    const teaChoice = runtime.chooseDialogue({
      modId: 'ryuislabs.moon-garden',
      dialogueId: 'ryuislabs.moon-garden:tea-master-intro',
      nodeId: 'tea_welcome',
      choiceIndex: 0,
    });
    assert.equal(teaChoice.questUpdates.some((u) => u.questId === 'ryuislabs.moon-garden:midnight-tea' && u.nextStepId === 'serve_tea'), true);
    runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:tea_table' });
    const altarRes = runtime.interactTarget({ targetId: 'ryuislabs.moon-garden:moon_altar' });
    assert.equal(altarRes.rewardsGranted[0].itemId, 'ryuislabs.moon-garden:moonlight-teacup');

    // Disable mod -> active overlay clears, safe placeholder appears, progress is preserved
    registry.disable('ryuislabs.moon-garden');
    const disabledProj = runtime.getGameplayProjection();
    assert.equal(disabledProj.zones.length, 0);
    assert.equal(disabledProj.disabledPlaceholders.length, 1);
    assert.equal(disabledProj.disabledPlaceholders[0].modId, 'ryuislabs.moon-garden');
    assert.equal(disabledProj.disabledPlaceholders[0].preservedState, true);
    assert.equal(disabledProj.disabledPlaceholders[0].completedQuests, 3);
    assert.equal(disabledProj.disabledPlaceholders[0].inventoryCount, 3);

    // Re-enable mod -> completed quests & inventory are intact
    registry.enable('ryuislabs.moon-garden');
    const restoredProj = runtime.getGameplayProjection();
    assert.equal(restoredProj.quests[0].status, 'completed');
    assert.equal(restoredProj.inventory.length, 3);
  } finally {
    kernel.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P2 HTTP Runtime API: /api/world/state includes modOverlay and /api/mods/runtime/* drives full quest', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-p2-http-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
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
    // Install & enable moon-garden via Owner Bearer auth
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${srv.ownerToken}`,
    };
    const instRes = await fetch(`${baseUrl}/api/mods/install`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ packPath: MOON_GARDEN_DIR, allowUnsigned: true }),
    });
    assert.equal(instRes.status, 201);

    const enRes = await fetch(`${baseUrl}/api/mods/ryuislabs.moon-garden/enable`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(enRes.status, 200);

    // /api/world/state exposes modOverlay
    const stateRes = await fetch(`${baseUrl}/api/world/state`);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.ok, true);
    assert.equal(stateJson.world.modOverlay.zones.length, 3);

    // Play through via HTTP /api/mods/runtime/*
    const visitRes = await fetch(`${baseUrl}/api/mods/runtime/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'ryuislabs.moon-garden:garden' }),
    });
    assert.equal(visitRes.status, 200);

    for (const targetId of [
      'ryuislabs.moon-garden:guide',
      'ryuislabs.moon-garden:lantern',
      'ryuislabs.moon-garden:guide',
    ]) {
      const r = await fetch(`${baseUrl}/api/mods/runtime/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId }),
      });
      assert.equal(r.status, 200);
    }

    const rtRes = await fetch(`${baseUrl}/api/mods/runtime`);
    const rtJson = await rtRes.json();
    assert.equal(rtJson.modOverlay.quests[0].status, 'completed');
    assert.equal(rtJson.modOverlay.inventory[0].itemId, 'ryuislabs.moon-garden:jade-lantern');
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P2 UI regression: preserve enabled mod overlay across base world updates and use fresh sequence without overriding changed pins', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-p2-ui-'));
  const srv = createYongyeonServer({
    dbPath: path.join(tmpDir, 'world.db'),
    port: 0, host: '127.0.0.1',
    enableBrainBridge: false, syncIntervalMs: 0, ambientIntervalMs: 0,
  });
  const modId = 'ryuislabs.moon-garden';
  try {
    const info = await srv.start();
    const base = makeLoopbackBase(info.port);
    const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + srv.ownerToken };
    const post = (route, body) => fetch(base + route, { method: 'POST', headers: auth, body: JSON.stringify(body) });
    const list = async () => (await (await fetch(base + '/api/mods')).json());
    const install = await post('/api/mods/install', { packPath: MOON_GARDEN_DIR, allowUnsigned: true });
    assert.equal(install.status, 201);
    const shown = await list();

    // A base tick while the owner reviews Mod Manager changes worldSeq, not the selected mod.
    const tick = await post('/api/world/act', { action: { type: 'tick', actorId: 'aria', steps: 1 } });
    assert.equal(tick.status, 200);
    const current = await list();
    assert.notEqual(current.worldSeq, shown.worldSeq);
    assert.equal(modSelectionFingerprint(current, modId), modSelectionFingerprint(shown, modId));
    const old = await post('/api/mods/' + modId + '/enable', { expectedSeq: shown.worldSeq });
    assert.equal(old.status, 409);
    const selected = current.mods.find((m) => m.modId === modId);
    const enabled = await post('/api/mods/' + modId + '/enable', {
      expectedSeq: current.worldSeq, version: selected.version, digest: selected.digest,
    });
    assert.equal(enabled.status, 200);
    const updated = await list();
    assert.notEqual(modSelectionFingerprint(updated, modId), modSelectionFingerprint(current, modId));

    const state = (await (await fetch(base + '/api/world/state')).json()).world;
    assert.equal(state.modOverlay.zones.length, 3);
    const action = await post('/api/world/act', { action: { type: 'tick', actorId: 'aria', steps: 1 } });
    assert.equal(action.status, 200);
    const raw = (await action.json()).world;
    assert.equal(Object.hasOwn(raw, 'modOverlay'), false);
    const merged = retainModOverlay(raw, state);
    assert.equal(merged.modOverlay, state.modOverlay);
    assert.equal(merged.clock.tickSeq, raw.clock.tickSeq);

    const disabled = await post('/api/mods/' + modId + '/disable', { expectedSeq: (await list()).worldSeq });
    assert.equal(disabled.status, 200);
    const cleared = (await (await fetch(base + '/api/world/state')).json()).world;
    assert.equal(retainModOverlay(cleared, merged).modOverlay.zones.length, 0);
    assert.equal(retainModOverlay({ ...raw, modOverlay: null }, state).modOverlay, null);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
