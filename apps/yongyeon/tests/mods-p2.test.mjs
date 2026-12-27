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
    assert.equal(proj0.zones.length, 1);
    assert.equal(proj0.objects.length, 1);
    assert.equal(proj0.npcs.length, 1);
    assert.equal(proj0.quests.length, 1);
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

    // Disable mod -> active overlay clears, safe placeholder appears, progress is preserved
    registry.disable('ryuislabs.moon-garden');
    const disabledProj = runtime.getGameplayProjection();
    assert.equal(disabledProj.zones.length, 0);
    assert.equal(disabledProj.disabledPlaceholders.length, 1);
    assert.equal(disabledProj.disabledPlaceholders[0].modId, 'ryuislabs.moon-garden');
    assert.equal(disabledProj.disabledPlaceholders[0].preservedState, true);
    assert.equal(disabledProj.disabledPlaceholders[0].completedQuests, 1);
    assert.equal(disabledProj.disabledPlaceholders[0].inventoryCount, 1);

    // Re-enable mod -> completed quest & inventory are intact
    registry.enable('ryuislabs.moon-garden');
    const restoredProj = runtime.getGameplayProjection();
    assert.equal(restoredProj.quests[0].status, 'completed');
    assert.equal(restoredProj.inventory.length, 1);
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
    assert.equal(stateJson.world.modOverlay.zones.length, 1);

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
