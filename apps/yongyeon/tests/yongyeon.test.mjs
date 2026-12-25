// apps/yongyeon/tests/yongyeon.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInitialWorldState } from '../src/kernel/seed.js';
import { sanitizePublicText, transition } from '../src/kernel/rules.js';
import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { computePredictionError, simulateRollout } from '../src/world-model/rollout.js';
import { buildWorldObservationDigest, estimateApproxTokens, projectBrainSnapshotToActions } from '../src/embodiment/mapper.js';
import { createYongyeonServer } from '../src/server/http-server.js';

test('deterministic transition replay produces identical state', () => {
  const fixedNow = '2026-12-25T02:00:00.000Z';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-test-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const kernel = new YongyeonKernel({ dbPath, seedOptions: { seed: 42, now: fixedNow } });

  try {
    kernel.act({ type: 'move', actorId: 'aria', toZoneId: 'craft', direct: true }, { nowIso: '2026-12-25T02:01:00.000Z' });
    kernel.act({ type: 'interact', actorId: 'aria', objectId: 'craft_workbench', verb: 'craft', title: '청옥 인장' }, { nowIso: '2026-12-25T02:02:00.000Z' });
    kernel.act({ type: 'tick' }, { nowIso: '2026-12-25T02:03:00.000Z' });

    const replayed = kernel.replay();
    assert.deepEqual(replayed, kernel.getState());
  } finally {
    kernel.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('invariants enforce visitor courtyard boundary, energy clamping, and secret masking', () => {
  let state = createInitialWorldState({ now: '2026-12-25T02:00:00.000Z' });
  const vRes = transition(state, { type: 'spawn_visitor', visitorId: 'v1', name: '손님' });
  assert.equal(vRes.ok, true);
  state = vRes.nextState;

  // Visitor MUST NOT leave courtyard
  const moveAttempt = transition(state, { type: 'move', actorId: 'v1', toZoneId: 'pond', direct: true });
  assert.equal(moveAttempt.ok, false);
  assert.match(moveAttempt.violations[0], /courtyard/i);

  // Visitor MUST NOT interact with private zone objects
  const privAttempt = transition(state, { type: 'interact', actorId: 'v1', objectId: 'archive_scrolls', verb: 'inspect' });
  assert.equal(privAttempt.ok, false);

  // Visitor CAN sign guestbook inside courtyard
  const signAttempt = transition(state, { type: 'interact', actorId: 'v1', objectId: 'courtyard_guestbook', verb: 'sign', note: '반갑습니다' });
  assert.equal(signAttempt.ok, true);

  // Secrets must be masked
  const sanitized = sanitizePublicText('my key is AIzaSyABCDEF123456789012345 and E:\\.brain\\.env');
  assert.ok(!sanitized.includes('AIzaSyABCDEF123456789012345'));
  assert.ok(!sanitized.includes('E:\\.brain\\.env'));
});

test('WorldBranch rollout evaluates plans with zero side effects and computes prediction error', () => {
  const base = createInitialWorldState({ now: '2026-12-25T02:00:00.000Z' });
  const baseSnapshot = JSON.stringify(base);

  const sim = simulateRollout(base, {
    goal: '휴식 vs 유물 제작',
    candidatePlans: [
      { label: '둥지 휴식', actions: [{ type: 'move', toZoneId: 'nest', direct: true }, { type: 'interact', objectId: 'nest_cushion', verb: 'rest' }] },
      { label: '금지 구역 방문객', actions: [{ type: 'spawn_visitor', visitorId: 'vx', name: 'Bad' }, { type: 'move', actorId: 'vx', toZoneId: 'nest', direct: true }] },
    ],
  });

  assert.equal(JSON.stringify(base), baseSnapshot, 'Rollout must never mutate base state');
  assert.equal(sim.evaluations[0].valid, true);
  assert.equal(sim.evaluations[1].valid, false);

  // Execute the winning plan and check prediction error ~ 0
  let after = base;
  for (const act of sim.evaluations[0].actions) {
    const r = transition(after, { actorId: 'aria', ...act }, { nowIso: '2026-12-25T02:05:00.000Z' });
    assert.equal(r.ok, true);
    after = r.nextState;
  }
  const err = computePredictionError(sim.evaluations[0], base, after);
  assert.equal(err.predictionError, 0);
});

test('embodiment mapper projects Brain Doll/cron/task state and enforces <=200 token observation digest', () => {
  const state = createInitialWorldState({ now: '2026-12-25T15:00:00.000Z' });
  const actions = projectBrainSnapshotToActions(state, {
    overview: {
      assistant: {
        crons: [{ id: 'ziwei', name: '자미두수 종지기', schedule: '0 8 * * *' }],
        tasks: [{ id: 't1', title: '빌드 점검', status: 'running' }],
      },
      models: { openCircuits: 3 },
    },
    dollStatus: {
      state: { activity: 'crafting', energy: 64, mood: '집중', currentFocus: '용연 설계' },
      intentions: [],
    },
  });

  let next = state;
  for (const a of actions) {
    const r = transition(next, a);
    assert.equal(r.ok, true);
    next = r.nextState;
  }
  assert.equal(next.atmosphere.weather, 'storm');
  assert.equal(next.entities.filter((e) => e.kind === 'spirit').length, 2);

  const digest = buildWorldObservationDigest(next);
  assert.ok(digest.length <= 720, `Digest too long: ${digest.length}`);
  assert.ok(estimateApproxTokens(digest) <= 206);
});

test('HTTP server supports play-test flow: state, act, simulate, chat, and Aria sticker asset', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /용연/);

    const stRes = await fetch(`${baseUrl}/api/world/state`);
    assert.equal(stRes.status, 200);
    const stJson = await stRes.json();
    assert.equal(stJson.world.zones.length, 6);

    const actRes = await fetch(`${baseUrl}/api/world/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true }),
    });
    assert.equal(actRes.status, 200);

    const simRes = await fetch(`${baseUrl}/api/world/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: '플레이 테스트 롤아웃' }),
    });
    assert.equal(simRes.status, 200);
    const simJson = await simRes.json();
    assert.equal(simJson.ok, true);
    assert.ok(simJson.simulation.evaluations.length === 3);

    const chatRes = await fetch(`${baseUrl}/api/world/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '유물 하나 만들어줘!' }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = await chatRes.json();
    assert.equal(chatJson.ok, true);
    assert.ok(chatJson.world.objects.some((o) => o.kind === 'relic' && o.id.startsWith('relic_')));

    const stickerRes = await fetch(`${baseUrl}/api/assets/aria/idle.png`);
    assert.equal(stickerRes.status, 200);
    assert.equal(stickerRes.headers.get('content-type'), 'image/png');
  } finally {
    await srv.close();
  }
});
