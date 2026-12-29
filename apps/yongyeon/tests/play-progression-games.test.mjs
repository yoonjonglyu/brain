// apps/yongyeon/tests/play-progression-games.test.mjs
// End-to-end tests for Yongyeon v2 Phase 1A (Track A P0):
// 1. Unified SQLite Play progression economy (play_progression, play_reward_ledger, play_inventory, play_codex)
//    with sourceRef-based idempotency across .yymod quests, mini-games, co-op games, Work->Play projection,
//    legacy migration, shop unlock, and server restart persistence.
// 2. Declarative GamePlugin registry (4 built-ins + runtime custom plugin + validation errors).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createYongyeonServer } from '../src/server/http-server.js';
import { createGamePluginRegistry } from '../src/domains/play/games/game-registry.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MOON_GARDEN_DIR = path.resolve(TESTS_DIR, '..', 'examples', 'mods', 'moon-garden');

test('GamePlugin registry validates plugin contracts and rejects duplicates/unknown actions', () => {
  const registry = createGamePluginRegistry();
  assert.throws(() => registry.register(null), /object/);
  assert.throws(() => registry.register({ id: 'Bad ID' }), /Invalid GamePlugin id/);
  assert.throws(() => registry.register({ id: 'ok_id', kind: 'nope', title: { ko: 'x', en: 'x' }, actions: ['a'], getState: () => null, dispatch: () => ({ ok: true }) }), /kind/);

  let count = 0;
  registry.register({
    id: 'zen_dice',
    kind: 'custom',
    title: { ko: '명상 주사위', en: 'Zen Dice' },
    actions: ['roll'],
    isActive: () => count > 0,
    getState: () => ({ count }),
    dispatch(action, payload) {
      if (action === 'roll') {
        count += Number(payload.steps || 1);
        return { ok: true, count };
      }
      return { ok: false };
    },
  });

  assert.throws(() => registry.register({
    id: 'zen_dice',
    kind: 'custom',
    title: { ko: '중복', en: 'Dup' },
    actions: ['roll'],
    getState: () => null,
    dispatch: () => ({ ok: true }),
  }), /already registered/);

  assert.equal(registry.has('zen_dice'), true);
  assert.equal(registry.dispatch('missing', 'roll').statusCode, 404);
  assert.equal(registry.dispatch('zen_dice', 'invalid').statusCode, 400);
  assert.deepEqual(registry.dispatch('zen_dice', 'roll', { steps: 3 }), { ok: true, count: 3 });
  assert.equal(registry.list()[0].active, true);
  assert.equal(registry.unregister('zen_dice'), true);
  assert.equal(registry.has('zen_dice'), false);
});

test('E2E Track A P0: 4-source idempotent SQLite Play economy, GamePlugin HTTP API, and restart persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-track-a-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  let srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  let info = await srv.start();
  let baseUrl = `http://127.0.0.1:${info.port}`;

  const postJson = (p, body = {}, headers = {}) =>
    fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const putJson = (p, body = {}) =>
    fetch(`${baseUrl}${p}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const getProg = async () => (await (await fetch(`${baseUrl}/api/play/progression`)).json()).progression;

  try {
    // 1. Initial baseline progression
    const p0 = await getProg();
    assert.equal(p0.profile.jade, 35);
    assert.equal(p0.profile.totalJade, 35);
    assert.deepEqual(p0.unlocked, []);
    assert.deepEqual(p0.inventory, []);
    assert.deepEqual(p0.codex, []);

    // 2. GamePlugin registry lists all 4 built-ins + supports runtime custom plugin
    const regList = await (await fetch(`${baseUrl}/api/play/games/registry`)).json();
    assert.equal(regList.ok, true);
    const ids = regList.games.map((g) => g.id).sort();
    assert.deepEqual(ids, ['jade_fishing', 'jade_gomoku', 'lantern_relay', 'orb_hunt']);
    assert.equal((await fetch(`${baseUrl}/api/play/games/registry/unknown`)).status, 404);
    assert.equal((await postJson('/api/play/games/registry/orb_hunt/nope', {})).status, 400);

    let lastRoll = 0;
    srv.gameRegistry.register({
      id: 'zen_dice',
      kind: 'custom',
      title: { ko: '명상 주사위', en: 'Zen Dice' },
      actions: ['roll'],
      getState: () => ({ lastRoll }),
      dispatch: (_a, payload) => {
        lastRoll = Number(payload.value || 6);
        return { ok: true, value: lastRoll };
      },
    });
    const customGet = await (await fetch(`${baseUrl}/api/play/games/registry/zen_dice`)).json();
    assert.equal(customGet.ok, true);
    const customRoll = await (await postJson('/api/play/games/registry/zen_dice/roll', { value: 4 })).json();
    assert.equal(customRoll.ok, true);
    assert.equal(customRoll.value, 4);

    // 3. .yymod quest reward (moon-garden lantern-ritual -> +15 jade + mod_relic + codex)
    const authHeader = { Authorization: `Bearer ${srv.ownerToken}` };
    const instRes = await postJson('/api/mods/install', { packPath: MOON_GARDEN_DIR, allowUnsigned: true }, authHeader);
    assert.equal(instRes.status, 201);
    const instJson = await instRes.json();
    const enRes = await postJson(`/api/mods/${encodeURIComponent(instJson.modId)}/enable`, {
      version: instJson.version,
      digest: instJson.digest,
    }, authHeader);
    assert.equal(enRes.status, 200);

    assert.equal((await postJson('/api/mods/runtime/interact', { targetId: 'ryuislabs.moon-garden:guide' })).status, 200);
    assert.equal((await postJson('/api/mods/runtime/interact', { targetId: 'ryuislabs.moon-garden:lantern' })).status, 200);
    const qDoneRes = await (await postJson('/api/mods/runtime/interact', { targetId: 'ryuislabs.moon-garden:guide' })).json();
    assert.equal(qDoneRes.ok, true);
    assert.ok(qDoneRes.rewardsGranted.length >= 1);

    const pAfterMod = await getProg();
    assert.equal(pAfterMod.profile.jade, 50); // 35 + 15
    assert.ok(pAfterMod.inventory.some((i) => i.itemId === 'mod:ryuislabs.moon-garden:jade-lantern'));
    assert.ok(pAfterMod.codex.some((c) => c.entryId === 'mod_reward:ryuislabs.moon-garden:jade-lantern'));

    // Re-crediting same sourceRef is idempotent (0 extra jade)
    const dupMod = srv.playProgression.creditReward({
      sourceRef: 'mod:ryuislabs.moon-garden:item:ryuislabs.moon-garden:jade-lantern',
      sourceKind: 'mod_quest',
      jadeDelta: 15,
    });
    assert.equal(dupMod.duplicate, true);
    assert.equal(dupMod.jadeDelta, 0);
    assert.equal((await getProg()).profile.jade, 50);

    // 4. Co-op Fishing via GamePlugin registry credits jade + fish codex
    assert.equal((await postJson('/api/play/games/registry/jade_fishing/cast', { partnerId: 'aria' })).status, 200);
    await postJson('/api/play/games/registry/jade_fishing/reel', { action: 'partner_net' });
    await postJson('/api/play/games/registry/jade_fishing/reel', { action: 'pull' });
    const catchRes = await (await postJson('/api/play/games/registry/jade_fishing/reel', { action: 'pull' })).json();
    assert.equal(catchRes.ok, true);
    assert.ok(catchRes.caught);
    const fishJade = catchRes.jadeReward;

    // 5. Orb Hunt 5/5 via GamePlugin registry credits +20 jade + orb_crystal inventory + codex
    const orbStart = await (await postJson('/api/play/games/registry/orb_hunt/start', {})).json();
    assert.equal(orbStart.ok, true);
    for (const orb of orbStart.miniGame.orbs) {
      const col = await (await postJson('/api/play/games/registry/orb_hunt/collect', { orbId: orb.id })).json();
      assert.equal(col.ok, true);
    }

    const pAfterGames = await getProg();
    assert.equal(pAfterGames.profile.jade, 50 + fishJade + 20);
    assert.ok(pAfterGames.codex.some((c) => c.entryId === `fish:${catchRes.caught.id}`));
    assert.ok(pAfterGames.codex.some((c) => c.entryId === 'game:orb_hunt'));
    assert.ok(pAfterGames.inventory.some((i) => i.itemId === 'relic:orb_crystal'));

    // 6. Work -> Play projection ON credits +5 jade per completed task; OFF credits 0
    await postJson('/api/work/hideout/seed', {});
    const agents = (await (await fetch(`${baseUrl}/api/work/agents`)).json()).agents;
    const botId = agents[0].id;
    const t1 = (await (await postJson('/api/world/dag/tasks', { title: '보상 테스트 작업 1', assigneeId: botId })).json()).task;
    await postJson(`/api/world/dag/tasks/${encodeURIComponent(t1.id)}/start`, { actorId: botId });
    await postJson(`/api/world/dag/tasks/${encodeURIComponent(t1.id)}/complete`, {});

    const pAfterWork = await getProg();
    assert.equal(pAfterWork.profile.jade, 50 + fishJade + 20 + 5);

    // Duplicate work completion sourceRef adds 0
    const dupWork = srv.playProgression.creditReward({
      sourceRef: `work:dag:${t1.id}`,
      sourceKind: 'work_projection',
      jadeDelta: 5,
    });
    assert.equal(dupWork.duplicate, true);
    assert.equal((await getProg()).profile.jade, 50 + fishJade + 20 + 5);

    // Toggle projection OFF -> completing another task adds 0 jade
    await putJson('/api/play/settings/projection', { enabled: false });
    const t2 = (await (await postJson('/api/world/dag/tasks', { title: 'OFF 작업 2', assigneeId: botId })).json()).task;
    await postJson(`/api/world/dag/tasks/${encodeURIComponent(t2.id)}/start`, { actorId: botId });
    await postJson(`/api/world/dag/tasks/${encodeURIComponent(t2.id)}/complete`, {});
    assert.equal((await getProg()).profile.jade, 50 + fishJade + 20 + 5);

    // 7. Legacy 1-time migration does not double on repeat call
    const targetBeforeMig = pAfterWork.profile.jade;
    const mig1 = await (await postJson('/api/play/progression/migrate', {
      jade: targetBeforeMig + 10,
      totalJade: targetBeforeMig + 10,
      sessions: 3,
      streak: 2,
      unlocked: ['lanterns'],
    })).json();
    assert.equal(mig1.ok, true);
    assert.equal(mig1.alreadyMigrated, false);
    assert.equal(mig1.progression.profile.jade, targetBeforeMig + 10);
    assert.ok(mig1.progression.unlocked.includes('lanterns'));

    const mig2 = await (await postJson('/api/play/progression/migrate', {
      jade: 99999,
      totalJade: 99999,
      sessions: 99,
      streak: 99,
      unlocked: ['lanterns'],
    })).json();
    assert.equal(mig2.ok, true);
    assert.equal(mig2.alreadyMigrated, true);
    assert.equal(mig2.progression.profile.jade, targetBeforeMig + 10);

    // 8. Shop unlock deducts jade once, duplicate unlock is free, insufficient jade returns 400
    const balBeforeUnlock = mig2.progression.profile.jade;
    const u1 = await (await postJson('/api/play/progression/unlock', { itemId: 'petals' })).json();
    assert.equal(u1.ok, true);
    assert.equal(u1.alreadyOwned, false);
    assert.equal(u1.progression.profile.jade, balBeforeUnlock - 30);
    assert.ok(u1.progression.unlocked.includes('petals'));

    const uDup = await (await postJson('/api/play/progression/unlock', { itemId: 'petals' })).json();
    assert.equal(uDup.ok, true);
    assert.equal(uDup.alreadyOwned, true);
    assert.equal(uDup.progression.profile.jade, balBeforeUnlock - 30);

    const uTooExpensive = await postJson('/api/play/progression/unlock', { itemId: 'guardian_title' });
    assert.equal(uTooExpensive.status, 400);
    const uErr = await uTooExpensive.json();
    assert.equal(uErr.code, 'INSUFFICIENT_JADE');

    const expectedJade = balBeforeUnlock - 30;
    const expectedTotalJade = u1.progression.profile.totalJade;
    const expectedUnlocked = [...u1.progression.unlocked].sort();
    const expectedInvCount = u1.progression.inventory.length;
    const expectedCodexCount = u1.progression.codex.length;

    // 9. Restart server on same SQLite DB -> all progression/inventory/codex/idempotency persist
    await srv.close();
    srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    info = await srv.start();
    baseUrl = `http://127.0.0.1:${info.port}`;

    const pReloaded = await getProg();
    assert.equal(pReloaded.profile.jade, expectedJade);
    assert.equal(pReloaded.profile.totalJade, expectedTotalJade);
    assert.deepEqual([...pReloaded.unlocked].sort(), expectedUnlocked);
    assert.equal(pReloaded.inventory.length, expectedInvCount);
    assert.equal(pReloaded.codex.length, expectedCodexCount);

    // Ledger idempotency survives restart
    const dupAfterRestart = srv.playProgression.creditReward({
      sourceRef: `work:dag:${t1.id}`,
      sourceKind: 'work_projection',
      jadeDelta: 5,
    });
    assert.equal(dupAfterRestart.duplicate, true);
    assert.equal((await getProg()).profile.jade, expectedJade);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
