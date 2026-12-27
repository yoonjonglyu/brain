// apps/yongyeon/tests/coop-games.test.mjs
// Tests for User x Agent Co-Op Sanctuary Games:
// - Lantern Resonance Relay (3 rounds, partner assist, miss reset, Jade reward & SQLite stats persistence)
// - Jade Gomoku (9x9 board, AI counter-moves, ally hint, 5-in-a-row win detection & stats)
// - Live HTTP /api/world/coop* integration test

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { CoopGamesEngine, checkGomokuWinner, pickBestGomokuMove } from '../src/games/coop-games.js';
import { createYongyeonServer } from '../src/server/http-server.js';

function makeTempDir(prefix = 'yongyeon-coop-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function loopbackBase(port) {
  const scheme = 'http:';
  return `${scheme}//127.0.0.1:${port}`;
}

test('Co-Op Lantern Relay: 3-round clear, miss reset, partner assist & persistent Jade stats', () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'world.db');
  const kernel = new YongyeonKernel({ dbPath });

  try {
    // Deterministic RNG so beacon sequences are reproducible
    let step = 0;
    const rng = () => ((step++ * 0.27) % 1);
    const engine = new CoopGamesEngine({ db: kernel.store.db, rng });

    const started = engine.startRelay({ partnerId: 'bot_builder' });
    assert.equal(started.ok, true);
    assert.equal(started.state.relay.round, 1);
    assert.equal(started.state.relay.sequence.length, 3);

    // Deliberate miss resets cursor & combo
    const firstExpected = started.state.relay.sequence[0];
    const wrong = firstExpected === 'jade' ? 'moon' : 'jade';
    const missRes = engine.stepRelay({ beaconId: wrong });
    assert.equal(missRes.ok, true);
    assert.equal(missRes.matched, false);
    assert.equal(missRes.state.relay.cursor, 0);

    // Partner assist advances 1 beat cleanly (usable once per round)
    const assistRes = engine.assistRelay();
    assert.equal(assistRes.ok, true);
    assert.equal(assistRes.assistedBeaconId, firstExpected);
    assert.equal(assistRes.state.relay.cursor, 1);

    const secondAssist = engine.assistRelay();
    assert.equal(secondAssist.ok, false);

    // Finish round 1, round 2, round 3
    let finalRes = null;
    while (engine.getState().relay.status === 'active') {
      const r = engine.getState().relay;
      const nextBeacon = r.sequence[r.cursor];
      finalRes = engine.stepRelay({ beaconId: nextBeacon });
      assert.equal(finalRes.ok, true);
      assert.equal(finalRes.matched, true);
    }

    assert.equal(finalRes.completed, true);
    assert.equal(finalRes.jadeReward, 25);
    assert.equal(finalRes.state.stats.relayClears, 1);
    assert.equal(finalRes.state.stats.totalJadeEarned, 25);

    // Re-instantiating engine on same DB preserves stats
    const reloaded = new CoopGamesEngine({ db: kernel.store.db });
    assert.equal(reloaded.getState().stats.relayClears, 1);
    assert.equal(reloaded.getState().stats.totalJadeEarned, 25);
  } finally {
    kernel.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Co-Op Jade Gomoku: AI blocks 4-in-a-row, ally hint works & 5-in-a-row win is detected', () => {
  const board = Array.from({ length: 9 }, () => Array(9).fill(0));
  // User has 4 in a row horizontally at row 4, cols 1..4
  board[4][1] = 1;
  board[4][2] = 1;
  board[4][3] = 1;
  board[4][4] = 1;

  // AI (player 2) must block at (4, 0) or (4, 5)
  const block = pickBestGomokuMove(board, 2);
  assert.ok(block);
  assert.equal(block.row, 4);
  assert.ok(block.col === 0 || block.col === 5);

  // Completing 5 in a row triggers winner detection
  board[4][5] = 1;
  const win = checkGomokuWinner(board);
  assert.equal(win.winner, 1);
  assert.equal(win.line.length, 5);

  const engine = new CoopGamesEngine();
  const s = engine.startGomoku({ opponentId: 'bot_architect' });
  assert.equal(s.ok, true);

  const hint = engine.hintGomoku();
  assert.equal(hint.ok, true);
  assert.equal(hint.hint.row, 4);
  assert.equal(hint.hint.col, 4);

  const mv = engine.playGomoku({ row: 4, col: 4 });
  assert.equal(mv.ok, true);
  assert.ok(mv.agentMove);
  assert.equal(mv.state.gomoku.moveCount, 2);
});

test('Co-Op HTTP: /api/world/coop relay & gomoku endpoints work end-to-end', async () => {
  const dir = makeTempDir('yongyeon-coop-http-');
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

    const getRes = await fetch(`${base}/api/world/coop`);
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.ok, true);
    assert.equal(getJson.beacons.length, 4);

    const startRes = await fetch(`${base}/api/world/coop/gomoku/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ opponentId: 'aria' }),
    });
    assert.equal(startRes.status, 200);

    const moveRes = await fetch(`${base}/api/world/coop/gomoku/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ row: 4, col: 4 }),
    });
    assert.equal(moveRes.status, 200);
    const moveJson = await moveRes.json();
    assert.equal(moveJson.ok, true);
    assert.equal(moveJson.state.gomoku.moveCount, 2);

    // Jade Pond Co-Op Fishing HTTP flow
    const castRes = await fetch(`${base}/api/world/coop/fishing/cast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'aria' }),
    });
    assert.equal(castRes.status, 200);
    const castJson = await castRes.json();
    assert.equal(castJson.state.fishing.status, 'biting');

    const netRes = await fetch(`${base}/api/world/coop/fishing/reel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'partner_net' }),
    });
    assert.equal(netRes.status, 200);
    const pull1 = await fetch(`${base}/api/world/coop/fishing/reel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pull' }),
    });
    assert.equal(pull1.status, 200);
    const pull2 = await fetch(`${base}/api/world/coop/fishing/reel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pull' }),
    });
    assert.equal(pull2.status, 200);
    const pull2Json = await pull2.json();
    assert.equal(pull2Json.state.fishing.status, 'caught');
    assert.ok(pull2Json.caught);
    assert.ok(pull2Json.jadeReward >= 8);
    assert.equal(pull2Json.state.stats.fishingCatches, 1);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
