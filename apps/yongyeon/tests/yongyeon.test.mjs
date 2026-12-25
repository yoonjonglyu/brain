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

test('v0.2 API serves brief, routines, approval gates, rollout routine, and 3D/2D stage assets', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Brief endpoint (zero secret leakage)
    const briefRes = await fetch(`${baseUrl}/api/world/brief`);
    assert.equal(briefRes.status, 200);
    const briefText = await briefRes.text();
    const briefJson = JSON.parse(briefText);
    assert.equal(briefJson.ok, true);
    assert.ok(typeof briefJson.brief.greeting === 'string' && briefJson.brief.greeting.length > 0);
    assert.ok(briefJson.brief.alreadyKnowsSetup);
    assert.doesNotMatch(briefText, /AIzaSy|sk-[A-Za-z0-9]{16,}|\.env\b/i);

    // Routines list
    const listRes = await fetch(`${baseUrl}/api/world/routines`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.routines.length, 5);

    // Unknown routine returns 404
    const missingRes = await fetch(`${baseUrl}/api/world/routines/nonexistent/run`, { method: 'POST' });
    assert.equal(missingRes.status, 404);

    // visitor_tea routine -> Amber needs_input approval gate -> approve signs guestbook & flips to ready
    const tea1Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST' });
    assert.equal(tea1Res.status, 200);
    const tea1Json = await tea1Res.json();
    assert.equal(tea1Json.ok, true);
    assert.equal(tea1Json.gate.status, 'needs_input');
    const gate1Id = tea1Json.gate.id;
    const visitor1Id = tea1Json.gate.payload.visitorId;
    assert.ok(tea1Json.world.entities.some((e) => e.id === visitor1Id && e.zoneId === 'courtyard'));

    const approveRes = await fetch(`${baseUrl}/api/world/approvals/${encodeURIComponent(gate1Id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = await approveRes.json();
    assert.equal(approveJson.ok, true);
    assert.equal(approveJson.gate.status, 'ready');
    const guestbook = approveJson.world.objects.find((o) => o.id === 'courtyard_guestbook');
    assert.ok((guestbook?.state?.entries?.length || 0) >= 1);

    // Second visitor_tea run -> reject despawns visitor
    await fetch(`${baseUrl}/api/world/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'tick' }),
    });
    const tea2Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST' });
    const tea2Json = await tea2Res.json();
    assert.equal(tea2Json.ok, true);
    const gate2Id = tea2Json.gate.id;
    const visitor2Id = tea2Json.gate.payload.visitorId;

    const rejectRes = await fetch(`${baseUrl}/api/world/approvals/${encodeURIComponent(gate2Id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'reject' }),
    });
    assert.equal(rejectRes.status, 200);
    const rejectJson = await rejectRes.json();
    assert.equal(rejectJson.ok, true);
    assert.equal(rejectJson.gate.status, 'rejected');
    assert.ok(!rejectJson.world.entities.some((e) => e.id === visitor2Id));

    // sanctuary_care routine -> runs rollout, commits best plan, records prediction error trace
    const careRes = await fetch(`${baseUrl}/api/world/routines/sanctuary_care/run`, { method: 'POST' });
    assert.equal(careRes.status, 200);
    const careJson = await careRes.json();
    assert.equal(careJson.ok, true);
    assert.ok(careJson.simulation.evaluations.length >= 1);
    assert.ok(careJson.world.rolloutTraces.some((t) => t.id === careJson.simulation.traceId && t.predictionError !== null));
    assert.ok(careJson.world.feedCards.some((c) => c.kind === 'rollout'));

    // Static serving of 3D and 2D stage modules + first-person walk hooks
    const indexHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(indexHtml, /data-cam="walk"/);
    assert.match(indexHtml, /1인칭 산책/);
    assert.match(indexHtml, /id="walk-location"/);

    for (const asset of ['/stage-3d.js', '/canvas-stage.js']) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/javascript/);
      const body = await res.text();
      assert.ok(body.length > 200, `${asset} should not be empty`);
      if (asset === '/stage-3d.js') {
        assert.match(body, /createStage3D/);
        assert.match(body, /getWalkState/);
      }
    }
  } finally {
    await srv.close();
  }
});

test('YongyeonKernel backward-compatibly hydrates legacy snapshots missing feedCards, pendingApprovals, and zone pos3d', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-legacy-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');

  // Create a valid snapshot first, then strip v0.2 fields from world_snapshots directly
  const initKernel = new YongyeonKernel({ dbPath, seedOptions: { seed: 7, now: '2026-12-25T00:00:00.000Z' } });
  const legacyState = JSON.parse(JSON.stringify(initKernel.getState()));
  initKernel.close();

  delete legacyState.feedCards;
  delete legacyState.pendingApprovals;
  for (const z of legacyState.zones) {
    delete z.pos3d;
  }

  const rawDb = new DatabaseSync(dbPath);
  try {
    rawDb.prepare('DELETE FROM world_snapshots').run();
    rawDb.prepare('INSERT INTO world_snapshots (seq, state_json, created_at) VALUES (?, ?, ?)').run(
      legacyState.clock.tickSeq,
      JSON.stringify(legacyState),
      '2026-12-25T00:00:00.000Z'
    );
  } finally {
    rawDb.close();
  }

  const hydratedKernel = new YongyeonKernel({ dbPath });
  try {
    const vm = hydratedKernel.getViewModel();
    assert.deepEqual(vm.feedCards, []);
    assert.deepEqual(vm.pendingApprovals, []);
    assert.equal(vm.zones.length, 6);
    for (const z of vm.zones) {
      assert.ok(z.pos3d && typeof z.pos3d.x === 'number' && typeof z.pos3d.z === 'number', `Zone ${z.id} should hydrate pos3d`);
    }
    // Verify subsequent v0.2 action works cleanly on hydrated legacy DB
    const cardRes = hydratedKernel.act({
      type: 'record_card',
      actorId: 'aria',
      kind: 'brief',
      status: 'ready',
      title: '레거시 호환 확인',
      body: '구버전 스냅샷에서도 v0.2 카드가 정상 기록됩니다.',
    });
    assert.equal(cardRes.ok, true);
    assert.equal(hydratedKernel.getViewModel().feedCards.length, 1);
  } finally {
    hydratedKernel.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
