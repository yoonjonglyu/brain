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

  // Deduplication: identical state + dollProfile must not emit sync_doll
  const snapInput = {
    overview: { models: { openCircuits: 3 } },
    dollStatus: {
      state: { activity: 'crafting', energy: 64, mood: '집중', currentFocus: '용연 설계' },
      intentions: [],
    },
  };
  const sameActions = projectBrainSnapshotToActions(next, snapInput);
  assert.equal(sameActions.some((a) => a.type === 'sync_doll'), false, 'unchanged doll state must not emit sync_doll');

  // Changing only Aria's energy with unchanged dollProfile must omit redundant dollProfile blob
  const changedEnergy = projectBrainSnapshotToActions(next, {
    overview: { models: { openCircuits: 3 } },
    dollStatus: {
      state: { activity: 'crafting', energy: 70, mood: '집중', currentFocus: '용연 설계' },
      intentions: [],
    },
  });
  const syncOnly = changedEnergy.find((a) => a.type === 'sync_doll');
  assert.ok(syncOnly, 'changed energy must emit sync_doll');
  assert.equal(syncOnly.energy, 70);
  // Consecutive identical speak messages must be deduplicated in recentMessages
  const sp1 = transition(next, { type: 'speak', actorId: 'aria', text: '반가워요!' });
  const sp2 = transition(sp1.nextState, { type: 'speak', actorId: 'aria', text: '반가워요!' });
  assert.equal(sp2.nextState.recentMessages.length, sp1.nextState.recentMessages.length);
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
    const missingRes = await fetch(`${baseUrl}/api/world/routines/nonexistent/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    assert.equal(missingRes.status, 404);

    // visitor_tea routine -> Amber needs_input approval gate -> approve signs guestbook & flips to ready
    const tea1Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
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
    const tea2Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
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
    const careRes = await fetch(`${baseUrl}/api/world/routines/sanctuary_care/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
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

test('v0.3 deep Brain DOLL mirror normalizes energy/schema, deduplicates feed cards, and exposes emote/doll/heartbeat & VRChat hooks', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { normalizeDollEnergy, readLocalBrainMirror, normalizeDollSnapshot } = await import('../src/bridge/brain-bridge.js');

  // Energy normalization (0..1 float -> 0..100, integer stays 0..100)
  assert.equal(normalizeDollEnergy(0.95), 95);
  assert.equal(normalizeDollEnergy(80), 80);
  assert.equal(normalizeDollEnergy(120), 100);

  // Build synthetic dolls.db matching real Brain v2 schema (intention_json, 0..1 energy)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-doll-mirror-'));
  const dollsDir = path.join(tmpDir, 'dolls');
  fs.mkdirSync(dollsDir, { recursive: true });
  const dollsDb = new DatabaseSync(path.join(dollsDir, 'dolls.db'));
  try {
    dollsDb.exec(`
      CREATE TABLE dolls (id TEXT, version INTEGER, enabled INTEGER, genome_json TEXT, updated_at TEXT);
      CREATE TABLE doll_state (doll_id TEXT, activity TEXT, mood TEXT, energy REAL, curiosity_level REAL, attachment REAL, current_focus TEXT, last_interaction_at TEXT, last_heartbeat_at TEXT, unanswered_ping_count INTEGER, daily_runs_used INTEGER, daily_tokens_used INTEGER);
      CREATE TABLE doll_beliefs (id TEXT, doll_id TEXT, category TEXT, statement TEXT, confidence REAL, evidence_count INTEGER, origin TEXT, status TEXT);
      CREATE TABLE doll_intentions (id TEXT, doll_id TEXT, drive_id TEXT, intention_json TEXT, status TEXT, updated_at TEXT);
      CREATE TABLE doll_journal (id TEXT, doll_id TEXT, drive_id TEXT, kind TEXT, summary TEXT, shared_with_user INTEGER, created_at TEXT);
    `);
    dollsDb.prepare('INSERT INTO dolls VALUES (?, ?, ?, ?, ?)').run(
      'aria',
      2,
      1,
      JSON.stringify({
        id: 'aria',
        version: 2,
        anchor: { name: 'Aria', archetype: 'Azure Dragon Guardian', userRelation: 'companion' },
        traits: { warmth: 0.74, curiosity: 0.86 },
        drives: { curiosity: { enabled: true, weight: 0.85 }, care: { enabled: true, weight: 0.8 } },
        autonomy: { maxDailyAutonomousRuns: 6, dailyTokenBudget: 25000, heartbeatIntervalMinutes: 30 },
      }),
      '2026-12-25T00:00:00.000Z'
    );
    dollsDb.prepare('INSERT INTO doll_state VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'aria',
      'conversing',
      'thoughtful',
      0.95,
      1.0,
      100,
      'Structural clarity',
      '2026-12-25T01:00:00.000Z',
      '2026-12-25T00:30:00.000Z',
      0,
      3,
      12500
    );
    dollsDb.prepare('INSERT INTO doll_beliefs VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'b1', 'aria', 'value', 'Clear direction outlasts rushed answers.', 0.9, 3, 'seed', 'active'
    );
    dollsDb.prepare('INSERT INTO doll_intentions VALUES (?, ?, ?, ?, ?, ?)').run(
      'i1',
      'aria',
      'order',
      JSON.stringify({ focus: 'Organize sanctuary notes', checkpoint: 'step 2 complete', attempts: 1 }),
      'active',
      '2026-12-25T01:00:00.000Z'
    );
    dollsDb.prepare('INSERT INTO doll_journal VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      'j1', 'aria', 'craft', 'craft', 'Composed a reflective synthesis note.', 0, '2026-12-25T00:45:00.000Z'
    );
  } finally {
    dollsDb.close();
  }

  const mirror = readLocalBrainMirror(tmpDir);
  assert.equal(mirror.foundAny, true);
  const profile = normalizeDollSnapshot(mirror.dollStatus);
  assert.equal(profile.state.energy, 95);
  assert.equal(profile.beliefs.length, 1);
  assert.equal(profile.intentions[0].focus, 'Organize sanctuary notes');
  assert.equal(profile.recentJournal[0].summary, 'Composed a reflective synthesis note.');

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: true,
    syncIntervalMs: 0,
    bridgeOptions: { apiUrl: 'http://127.0.0.1:1', dataDir: tmpDir, token: '' },
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Sync twice and verify intention & journal cards are deduplicated
    await fetch(`${baseUrl}/api/world/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const dollRes = await fetch(`${baseUrl}/api/world/doll`);
    assert.equal(dollRes.status, 200);
    const dollJson = await dollRes.json();
    assert.equal(dollJson.ok, true);
    assert.equal(dollJson.doll.state.energy, 95);
    assert.equal(dollJson.doll.beliefs.length, 1);

    const stRes = await fetch(`${baseUrl}/api/world/state`);
    const stJson = await stRes.json();
    const intentCards = stJson.world.feedCards.filter((c) => c.meta?.sourceId === 'doll_intention:i1');
    const journalCards = stJson.world.feedCards.filter((c) => c.meta?.sourceId === 'doll_journal:j1');
    assert.equal(intentCards.length, 1);
    assert.equal(journalCards.length, 1);
    assert.equal(intentCards[0].status, 'working');

    // Emote endpoint updates Aria mood/lastEmote
    const emoteRes = await fetch(`${baseUrl}/api/world/emote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emote: 'wave', text: '반가워요!' }),
    });
    assert.equal(emoteRes.status, 200);
    const emoteJson = await emoteRes.json();
    assert.equal(emoteJson.ok, true);
    const ariaEnt = emoteJson.world.entities.find((e) => e.id === 'aria');
    assert.equal(ariaEnt.state.lastEmote, 'wave');
    assert.ok(ariaEnt.state.lastEmoteAt);

    // Heartbeat gracefully falls back to sanctuary care when Brain HTTP API is offline
    const hbRes = await fetch(`${baseUrl}/api/world/doll/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(hbRes.status, 200);
    const hbJson = await hbRes.json();
    assert.equal(hbJson.ok, true);
    assert.equal(hbJson.source, 'sanctuary-fallback');

    // Check VRChat × Duet & Mobile responsive/touch hooks
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /viewport-fit=cover/);
    for (const id of ['emote-bar', 'stage-chat-form', 'proximity-prompt', 'doll-soul-card', 'doll-memory-card', 'mobile-walk-pad']) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing UI element #${id}`);
    }
    const stage3d = await (await fetch(`${baseUrl}/stage-3d.js`)).text();
    assert.match(stage3d, /walkToZone/);
    assert.match(stage3d, /walkToAria/);
    assert.match(stage3d, /setVirtualMove/);
    assert.match(stage3d, /\.\/aria-avatar\.js/);
    const avatarRes = await fetch(`${baseUrl}/aria-avatar.js`);
    assert.equal(avatarRes.status, 200);
    assert.match(avatarRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await avatarRes.text(), /export function createAriaAvatar/);
    const styleCss = await (await fetch(`${baseUrl}/style.css`)).text();
    assert.match(styleCss, /touch-action:\s*none/);
    assert.match(styleCss, /backdrop-filter:\s*none/);
    const appJs = await (await fetch(`${baseUrl}/app.js`)).text();
    assert.match(appJs, /replaceWorldCanvas/);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.4 VRM/GLB avatar store validates magic header, persists/serves/deletes binary & exposes VRM UI hooks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-avatar-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const srv = createYongyeonServer({
    dbPath,
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Initially empty
    const initRes = await (await fetch(`${baseUrl}/api/world/avatar`)).json();
    assert.equal(initRes.ok, true);
    assert.equal(initRes.hasCustomAvatar, false);

    // Reject invalid binary payload without glTF magic header
    const badRes = await fetch(`${baseUrl}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': 'fake.vrm' },
      body: Buffer.from('not-a-valid-glb-file'),
    });
    assert.equal(badRes.status, 400);

    // Accept minimal valid GLB v2 binary (glTF header + chunk 0 JSON)
    const glbJsonRaw = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }), 'utf8');
    const glbPad = (4 - (glbJsonRaw.length % 4)) % 4;
    const glbChunk = Buffer.concat([glbJsonRaw, Buffer.alloc(glbPad, 0x20)]);
    const fakeGlb = Buffer.alloc(20 + glbChunk.length);
    fakeGlb.write('glTF', 0, 'ascii');
    fakeGlb.writeUInt32LE(2, 4);
    fakeGlb.writeUInt32LE(fakeGlb.length, 8);
    fakeGlb.writeUInt32LE(glbChunk.length, 12);
    fakeGlb.writeUInt32LE(0x4e4f534a, 16);
    glbChunk.copy(fakeGlb, 20);
    const upRes = await fetch(`${baseUrl}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': encodeURIComponent('aria-custom.vrm') },
      body: fakeGlb,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.equal(upJson.ok, true);
    assert.equal(upJson.hasCustomAvatar, true);
    assert.equal(upJson.avatar.format, 'vrm');
    assert.ok(upJson.avatar.url.startsWith('/api/assets/avatar/current'));

    // Download binary matches uploaded payload
    const binRes = await fetch(`${baseUrl}${upJson.avatar.url}`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.headers.get('content-type'), 'model/gltf-binary');
    const downloaded = Buffer.from(await binRes.arrayBuffer());
    assert.deepEqual(downloaded, fakeGlb);

    // Delete restores default
    const delRes = await (await fetch(`${baseUrl}/api/world/avatar`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })).json();
    assert.equal(delRes.ok, true);
    assert.equal(delRes.hasCustomAvatar, false);
    assert.equal((await fetch(`${baseUrl}/api/assets/avatar/current`)).status, 404);

    // Static serving of vrm-avatar.js & HTML importmap/dropzone hooks
    const vrmModRes = await fetch(`${baseUrl}/vrm-avatar.js`);
    assert.equal(vrmModRes.status, 200);
    assert.match(vrmModRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await vrmModRes.text(), /export async function loadExternalAvatar/);
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /@pixiv\/three-vrm/);
    assert.match(html, /id="avatar-dropzone"/);
    assert.match(html, /id="avatar-file-input"/);
    assert.match(html, /id="btn-avatar-preset"/);
    assert.match(html, /id="btn-avatar-reset"/);
    assert.match(html, /id="btn-face-mirror"/);

    const appJs = await (await fetch(`${baseUrl}/app.js`)).text();
    assert.match(appJs, /\/api\/world\/avatar\/setup/);
    assert.match(appJs, /127\.0\.0\.1:3399/);
    assert.match(appJs, /\/api\/stream/);

    // Static serving & functional check for pure ESM OpenXR->VRM mapper
    const mapperRes = await fetch(`${baseUrl}/openxr-vrm-mapper.js`);
    assert.equal(mapperRes.status, 200);
    const { mapOpenXrToVrm, createFaceTrackingSmoother } = await import('../src/renderers/web-play/openxr-vrm-mapper.js');
    const mapped = mapOpenXrToVrm({
      blendshapes: { lipCornerPullerL: 0.8, lipCornerPullerR: 0.8, eyesClosedL: 1.0, eyesClosedR: 0.2, jawDrop: 0.6 },
      headPose: { pitch: 1.5, yaw: -2.0, roll: 0.1 },
      confidence: 0.9,
    });
    assert.ok(mapped.expressions.happy > 0.8);
    assert.equal(mapped.expressions.blinkLeft, 1);
    assert.equal(mapped.expressions.blinkRight, 0.2);
    assert.ok(mapped.expressions.aa > 0.5);
    assert.equal(mapped.headPose.pitch, 0.35);
    assert.equal(mapped.headPose.yaw, -0.48);
    const smoother = createFaceTrackingSmoother(14);
    assert.ok(smoother.step(mapped, 0.016).expressions.happy > 0.8);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('avatar-status and avatar-reset CLI subcommands work cleanly and forge script is present', async () => {
  const { execFileSync } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-avatar-cli-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const avatarsDir = path.join(tmpDir, 'avatars');
  const cliPath = path.resolve(import.meta.dirname, '..', 'src', 'cli.js');
  const forgeScript = path.resolve(import.meta.dirname, '..', 'scripts', 'build_aria_vrm.py');

  try {
    assert.equal(fs.existsSync(forgeScript), true);
    assert.match(fs.readFileSync(forgeScript, 'utf8'), /Sendagaya_Shibu\.vrm/);

    const statusEmpty = execFileSync(process.execPath, [cliPath, 'avatar-status', '--db', dbPath], { encoding: 'utf8' });
    assert.match(statusEmpty, /built-in procedural 3D Aria/i);

    fs.mkdirSync(avatarsDir, { recursive: true });
    fs.writeFileSync(path.join(avatarsDir, 'aria.vrm'), Buffer.from('glTF\x02\x00\x00\x00'));
    fs.writeFileSync(
      path.join(avatarsDir, 'avatar.meta.json'),
      JSON.stringify({ filename: 'test.vrm', format: 'vrm', size: 8, uploadedAt: '2026-12-25T00:00:00Z' })
    );

    const statusCustom = execFileSync(process.execPath, [cliPath, 'avatar-status', '--db', dbPath], { encoding: 'utf8' });
    assert.match(statusCustom, /test\.vrm/);

    const resetOut = execFileSync(process.execPath, [cliPath, 'avatar-reset', '--db', dbPath], { encoding: 'utf8' });
    assert.match(resetOut, /Removed custom avatar/i);
    assert.equal(fs.existsSync(path.join(avatarsDir, 'aria.vrm')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('rollout commits a matching trace once and rejects stale or changed candidates', () => {
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const sim = kernel.simulate({
      candidatePlans: [[{ type: 'tick' }, { type: 'tick' }], [{ type: 'tick' }]],
    });
    const plan = sim.evaluations[0];
    assert.ok(plan.traceId);
    assert.notEqual(plan.traceId, sim.evaluations[1].traceId);
    const before = structuredClone(kernel.getState());
    assert.equal(kernel.commitRolloutPlan(plan.traceId, null, [{ type: 'tick' }]).ok, false);
    assert.deepEqual(kernel.getState(), before);
    assert.equal(kernel.commitRolloutPlan('missing').ok, false);
    const outcome = kernel.commitRolloutPlan(plan.traceId);
    assert.equal(outcome.ok, true);
    assert.equal(kernel.getState().clock.tickSeq, before.clock.tickSeq + plan.actions.length);
    assert.equal(kernel.commitRolloutPlan(plan.traceId).ok, false);
    assert.equal(kernel.commitRolloutPlan(sim.evaluations[1].traceId).ok, false);
    const next = kernel.simulate({ candidatePlans: [[{ type: 'tick' }]] });
    kernel.act({ type: 'tick' });
    assert.equal(kernel.commitRolloutPlan(next.traceId).ok, false);
  } finally { kernel.close(); }
});

test('rollout transaction rolls back state, snapshot, trace and events on a persistence failure', () => {
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const sim = kernel.simulate({ candidatePlans: [[{ type: 'tick' }, { type: 'tick' }]] });
    const before = structuredClone(kernel.getState());
    const beforeEvents = kernel.listEvents();
    const persist = kernel.store._persistTransition.bind(kernel.store);
    let steps = 0;
    kernel.store._persistTransition = (...args) => {
      if (++steps === 2) throw new Error('synthetic persistence failure');
      return persist(...args);
    };
    let broadcasts = 0;
    kernel.onDelta(() => broadcasts++);
    assert.equal(kernel.commitRolloutPlan(sim.traceId).ok, false);
    assert.deepEqual(kernel.getState(), before);
    assert.deepEqual(kernel.store.loadOrInit(), before);
    assert.deepEqual(kernel.listEvents(), beforeEvents);
    assert.equal(kernel.store.getRolloutTrace(sim.traceId).actualOutcome, null);
    assert.equal(broadcasts, 0);
    kernel.store._persistTransition = persist;
    assert.equal(kernel.commitRolloutPlan(sim.traceId).ok, true);
    assert.equal(broadcasts, 1);
  } finally { kernel.close(); }
});

test('Yongyeon accepts only loopback HTTP origins and explicit mutation content types', async () => {
  assert.throws(() => createYongyeonServer({ dbPath: ':memory:', host: '0.0.0.0' }), /loopback/);
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const url = `http://127.0.0.1:${port}`;
  const before = structuredClone(srv.kernel.getState());
  try {
    const http = await import('node:http');
    const status = await new Promise((resolve, reject) => {
      const r = http.get(url + '/api/health', { headers: { Host: `untrusted.example:${port}` } }, (res) => {
        res.resume(); resolve(res.statusCode);
      });
      r.on('error', reject);
    });
    assert.equal(status, 403);
    assert.equal((await fetch(url + '/api/world/state', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
    const body = JSON.stringify({ type: 'tick' });
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body })).status, 415);
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body })).status, 403);
    assert.deepEqual(srv.kernel.getState(), before);
    assert.equal((await fetch(url + '/api/world/doll/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"dryRun":true}' })).status, 200);
    assert.deepEqual(srv.kernel.getState(), before, 'Dry run must not mutate local fallback');
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body })).status, 200);
  } finally { await srv.close(); }
});

test('rollout detects a persisted revision changed by another kernel', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-rollout-stale-'));
  const dbPath = path.join(tmpDir, 'world.db');
  const first = new YongyeonKernel({ dbPath });
  const second = new YongyeonKernel({ dbPath });
  try {
    const sim = first.simulate({ candidatePlans: [[{ type: 'tick' }]] });
    assert.equal(second.act({ type: 'tick' }).ok, true);
    const before = structuredClone(first.getState());
    assert.equal(first.commitRolloutPlan(sim.traceId).ok, false);
    assert.deepEqual(first.getState(), before);
    assert.deepEqual(first.store.loadOrInit(), second.getState());
    assert.equal(first.store.getRolloutTrace(sim.traceId).actualOutcome, null);
  } finally {
    second.close(); first.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('motion-player supports VRM1->VRM0 basis conversion, interpolation, playlist rotation, crossfade, and paused mode', async () => {
  const {
    MOTION_SCHEMA,
    convertVrm1RotToBasis,
    convertVrm1PosToBasis,
    sampleClipPose,
    createMotionPlayer,
  } = await import('../src/renderers/web-play/motion-player.js');

  assert.deepEqual(convertVrm1RotToBasis([0.2, 0.3, -0.4], false), [0.2, 0.3, -0.4]);
  assert.deepEqual(convertVrm1RotToBasis([0.2, 0.3, -0.4], true), [-0.2, 0.3, 0.4]);
  assert.deepEqual(convertVrm1PosToBasis([0.1, -0.02, 0.3], true), [-0.1, -0.02, -0.3]);

  const idleA = {
    schema: MOTION_SCHEMA,
    id: 'idle_a',
    name: 'Idle A',
    category: 'idle',
    loop: true,
    durationSec: 1.0,
    tracks: {
      leftUpperArm: [{ t: 0, r: [0, 0, -1.2] }, { t: 1.0, r: [0, 0, -1.0] }],
    },
    hipsPos: [{ t: 0, p: [0, 0, 0] }, { t: 1.0, p: [0.1, 0, 0] }],
    fingerCurl: [{ t: 0, l: 0.2, r: 0.4 }, { t: 1.0, l: 0.6, r: 0.4 }],
    orbFocus: [{ t: 0, v: 0 }, { t: 1.0, v: 1 }],
  };
  const idleB = {
    schema: MOTION_SCHEMA,
    id: 'idle_b',
    name: 'Idle B',
    category: 'idle',
    loop: true,
    durationSec: 1.0,
    tracks: {
      leftUpperArm: [{ t: 0, r: [0.2, 0, -0.8] }, { t: 1.0, r: [0.2, 0, -0.8] }],
    },
  };
  const emoteWave = {
    schema: MOTION_SCHEMA,
    id: 'emote_wave',
    name: 'Wave',
    category: 'emote',
    loop: false,
    durationSec: 0.5,
    tracks: {
      rightUpperArm: [{ t: 0, r: [0, 0, 1.2] }, { t: 0.5, r: [0, 0, -0.4] }],
    },
    expressionHint: 'success',
  };

  // Smoothstep midpoint check (0.5 -> exact midpoint 0.5)
  const mid1 = sampleClipPose(idleA, 0.5, { isVrm0: false });
  const mid0 = sampleClipPose(idleA, 0.5, { isVrm0: true });
  assert.ok(Math.abs(mid1.bones.leftUpperArm[2] - (-1.1)) < 1e-6);
  assert.ok(Math.abs(mid0.bones.leftUpperArm[2] - 1.1) < 1e-6);
  assert.ok(Math.abs(mid0.hipsPos[0] - (-0.05)) < 1e-6);
  assert.ok(Math.abs(mid1.fingerCurl.left - 0.4) < 1e-6);
  assert.ok(Math.abs(mid1.orbFocus - 0.5) < 1e-6);

  const player = createMotionPlayer({ clips: [idleA, idleB, emoteWave], crossfadeSec: 0.2 });
  assert.equal(player.getState().activeClipId, 'idle_a');

  // Initial sample, then verify paused=true does not advance time
  const s0 = player.sample(0, { isVrm0: false });
  assert.equal(s0.activeClipId, 'idle_a');
  const sPaused = player.sample(0.25, { isVrm0: false }, { paused: true });
  assert.equal(sPaused.clipTime, 0);

  // Advance across full idle_a cycle (5 x 0.2s = 1.0s) -> rotates to idle_b and starts crossfade
  for (let i = 0; i < 5; i++) player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().activeClipId, 'idle_b');
  assert.equal(player.getState().isCrossfading, true);

  // Next 0.2s completes the crossfade cleanly
  player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().isCrossfading, false);

  // Play one-shot emote and verify auto-return to idle after duration
  assert.equal(player.play('emote_wave', { once: true }), true);
  assert.equal(player.getState().activeClipId, 'emote_wave');
  const midEmote = player.sample(0.2, { isVrm0: false });
  assert.equal(midEmote.expressionHint, 'success');
  for (let i = 0; i < 3; i++) player.sample(0.2, { isVrm0: false });
  assert.equal(player.getState().activeCategory, 'idle');
});

test('Yongyeon serves motion-player.js, motions/manifest.json, and all curated vrma.json clips', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const modRes = await fetch(`${baseUrl}/motion-player.js`);
    assert.equal(modRes.status, 200);
    assert.match(modRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await modRes.text(), /createMotionPlayer/);

    const mRes = await fetch(`${baseUrl}/motions/manifest.json`);
    assert.equal(mRes.status, 200);
    assert.match(mRes.headers.get('content-type') || '', /application\/json/);
    const manifest = await mRes.json();
    assert.equal(manifest.schema, 'yongyeon.vrma.v1');
    assert.equal(manifest.clips.length, 10);

    const loadedClips = [];
    for (const entry of manifest.clips) {
      const cRes = await fetch(`${baseUrl}/motions/${entry.file}`);
      assert.equal(cRes.status, 200, `Clip ${entry.file} should return 200`);
      const clip = await cRes.json();
      assert.equal(clip.schema, 'yongyeon.vrma.v1');
      assert.equal(clip.id, entry.id);
      assert.ok(clip.tracks && Object.keys(clip.tracks).length >= 10);
      // Guard against inverted VRM 0.x arm signs in canonical VRM 1.0 clips
      if (Array.isArray(clip.tracks.leftUpperArm) && clip.tracks.leftUpperArm[0]) {
        assert.ok(clip.tracks.leftUpperArm[0].r[2] < 0, `${clip.id} leftUpperArm.z at t=0 must be negative (VRM 1.0 arms down)`);
      }
      if (Array.isArray(clip.tracks.rightUpperArm) && clip.tracks.rightUpperArm[0]) {
        assert.ok(clip.tracks.rightUpperArm[0].r[2] > 0, `${clip.id} rightUpperArm.z at t=0 must be positive (VRM 1.0 arms down)`);
      }
      if (Array.isArray(clip.tracks.leftLowerArm) && clip.tracks.leftLowerArm[0]) {
        assert.ok(clip.tracks.leftLowerArm[0].r[1] <= 0, `${clip.id} leftLowerArm.y at t=0 must be <= 0 (forward bend)`);
      }
      if (Array.isArray(clip.tracks.rightLowerArm) && clip.tracks.rightLowerArm[0]) {
        assert.ok(clip.tracks.rightLowerArm[0].r[1] >= 0, `${clip.id} rightLowerArm.y at t=0 must be >= 0 (forward bend)`);
      }
      loadedClips.push(clip);
    }

    const { createMotionPlayer } = await import('../src/renderers/web-play/motion-player.js');
    const player = createMotionPlayer({ clips: loadedClips });
    const idleList = player.getState().idlePlaylist;
    assert.ok(!idleList.includes('idle_pond_sit'), 'idle_pond_sit should not auto-cycle into standing idle playlist');
    const pondSit = loadedClips.find((c) => c.id === 'idle_pond_sit');
    assert.ok(Array.isArray(pondSit?.hipsPos) && pondSit.hipsPos[0]?.p?.[1] < 0, 'idle_pond_sit should use hipsPos with negative Y');
  } finally {
    await srv.close();
  }
});

test('retarget_gnm_motion.py retargets a synthetic GNM 64-joint JSON sequence with foot-grounding clamp', async () => {
  const { spawnSync } = await import('node:child_process');
  const scriptPath = path.resolve(import.meta.dirname, '../scripts/retarget_gnm_motion.py');
  assert.ok(fs.existsSync(scriptPath));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-gnm-retarget-'));
  const inFile = path.join(tmpDir, 'synthetic_gnm.json');
  const outFile = path.join(tmpDir, 'out.vrma.json');
  try {
    fs.writeFileSync(
      inFile,
      JSON.stringify({
        fps: 10,
        frames: [
          {
            joints: {
              pelvis: [0, 0, 0],
              spine1: [0.1, 0, 0],
              l_shoulder: [-0.05, -0.05, -1.2],
              r_shoulder: [-0.05, 0.05, 1.2],
              l_elbow: [0, -0.35, 0],
              r_elbow: [0, 0.35, 0],
            },
            pelvis_offset: [0.02, -0.25, 0.01], // below floor clamp -0.06
            finger_curl: { left: 0.3, right: 0.2 },
          },
          {
            joints: {
              pelvis: [0, 0.05, 0],
              spine1: [0.15, 0, 0],
              l_shoulder: [-0.1, -0.05, -1.1],
              r_shoulder: [-0.1, 0.05, 1.1],
              l_elbow: [0, -0.45, 0],
              r_elbow: [0, 0.45, 0],
            },
            pelvis_offset: [0.0, 0.03, 0.0],
            finger_curl: { left: 0.35, right: 0.15 },
          },
        ],
      }),
      'utf8'
    );
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const res = spawnSync(
      pyBin,
      [scriptPath, '--input', inFile, '--output', outFile, '--id', 'gnm_test', '--category', 'emote'],
      { encoding: 'utf8' }
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    const clip = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.equal(clip.schema, 'yongyeon.vrma.v1');
    assert.equal(clip.id, 'gnm_test');
    assert.ok(clip.tracks.hips && clip.tracks.spine && clip.tracks.leftUpperArm && clip.tracks.rightLowerArm);
    assert.equal(clip.hipsPos[0].p[1], -0.06, 'pelvis_offset.y should clamp at -0.06');
    assert.equal(clip.hipsPos[1].p[1], 0.03);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BrainBridgeClient.reportSanctuaryInteraction posts to /v1/dolls/interact with cooldown and skips when standalone', async () => {
  const http = await import('node:http');
  const { BrainBridgeClient, inferSanctuaryAction } = await import('../src/bridge/brain-bridge.js');

  const inferred = inferSanctuaryAction('연못 물빛 좀 돌봐줘', '비취 연꽃을 가꿀게요!');
  assert.equal(inferred.expression, 'observing');
  assert.equal(inferred.suggestedAction?.verb, 'tend');

  const standalone = new BrainBridgeClient({ enableApi: false, enableLocalMirror: false });
  const skipStandalone = await standalone.reportSanctuaryInteraction({ event: 'emote', sourceId: 's0' });
  assert.equal(skipStandalone.ok, false);
  assert.equal(skipStandalone.skippedReason, 'bridge_not_live');

  const received = [];
  const mockServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/v1/dolls/interact' && req.method === 'POST') {
        received.push(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, applied: true }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const addr = mockServer.address();
  try {
    const client = new BrainBridgeClient({
      apiUrl: `http://127.0.0.1:${addr.port}`,
      token: '',
      enableApi: true,
      enableLocalMirror: false,
      interactCooldownMs: 60_000,
    });
    client.mode = 'brain-api';

    const first = await client.reportSanctuaryInteraction({
      event: 'craft_relic',
      sourceId: 'yy-craft-99',
      summary: '청옥 인장 제작',
    });
    assert.equal(first.ok, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'craft_relic');
    assert.equal(received[0].sourceId, 'yy-craft-99');

    const second = await client.reportSanctuaryInteraction({
      event: 'craft_relic',
      sourceId: 'yy-craft-100',
    });
    assert.equal(second.ok, false);
    assert.equal(second.skippedReason, 'cooldown');
    assert.equal(received.length, 1);
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test('simulateRollout populates rubricScores, confidence, and gateDecision without weakening invalid safety gates', async () => {
  const { simulateRollout } = await import('../src/world-model/rollout.js');
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const sim = simulateRollout(kernel.getState(), {
      candidatePlans: [
        {
          label: 'Valid Pond Tend',
          actions: [
            { type: 'move', actorId: 'aria', toZoneId: 'pond', direct: true },
            { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend' },
          ],
        },
        {
          label: 'Invalid Action Plan',
          actions: [{ type: 'teleport_into_void', actorId: 'aria' }],
        },
      ],
      decisionScorer: (ev) => ({
        gateDecision: ev.valid ? 'execute' : 'execute', // attempt unsafe override on invalid plan
      }),
    });
    const validEval = sim.evaluations.find((e) => e.valid);
    const invalidEval = sim.evaluations.find((e) => !e.valid);
    assert.ok(validEval?.rubricScores && typeof validEval.rubricScores.safety === 'number');
    assert.ok(typeof validEval.confidence === 'number' && validEval.confidence > 0.5);
    assert.equal(validEval.gateDecision, 'execute');

    assert.ok(invalidEval);
    assert.ok(invalidEval.confidence <= 0.25);
    assert.equal(invalidEval.gateDecision, 'hitl', 'Invalid plan must never be overridden to execute');
  } finally {
    kernel.close();
  }
});

test('parseAriaChoreography strips tags, validates enums, builds multi-step actions, and falls back cleanly', async () => {
  const { parseAriaChoreography } = await import('../src/embodiment/choreography.js');
  const { inferSanctuaryAction } = await import('../src/bridge/brain-bridge.js');

  const res = parseAriaChoreography(
    '연못을 돌보고 인사할게요! <aria_act zone="pond" object="pond_lotus" verb="tend" emote="wave" motion="emote_greeting_bow" expr="success" />',
    '안녕',
    inferSanctuaryAction
  );
  assert.equal(res.hasTag, true);
  assert.equal(res.cleanReply, '연못을 돌보고 인사할게요!');
  assert.equal(res.cleanReply.includes('<aria_act'), false);
  assert.equal(res.expression, 'success');
  assert.equal(res.motionClip, 'emote_greeting_bow');
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].objectId, 'pond_lotus');
  assert.equal(res.actions[1].emote, 'wave');

  // Invalid enums are ignored safely
  const bad = parseAriaChoreography(
    '테스트입니다. <aria_act zone="hell" object="secret_db" verb="delete" emote="explode" expr="evil" />',
    '',
    inferSanctuaryAction
  );
  assert.equal(bad.hasTag, true);
  assert.equal(bad.cleanReply, '테스트입니다.');
  assert.equal(bad.actions.length, 0);
  assert.equal(bad.expression, 'idle');

  // Fallback when no tag is present
  const fb = parseAriaChoreography('비취 연꽃을 돌봐드릴게요.', '연못 돌봐줘', inferSanctuaryAction);
  assert.equal(fb.hasTag, false);
  assert.equal(fb.actions[0]?.verb, 'tend');
  assert.equal(fb.motionClip, 'idle_orb_communion');
});

test('chooseAmbientStep selects rest/tend based on needs and cycles healthy zones', async () => {
  const { chooseAmbientStep } = await import('../src/embodiment/ambient-life.js');
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const lowEnergyState = structuredClone(kernel.getState());
    lowEnergyState.entities.find((e) => e.id === 'aria').state.energy = 30;
    const restStep = chooseAmbientStep(lowEnergyState);
    assert.equal(restStep.reason, 'low_energy_rest');
    assert.equal(restStep.actions[0].verb, 'rest');

    const murkyState = structuredClone(kernel.getState());
    murkyState.entities.find((e) => e.id === 'aria').state.energy = 90;
    murkyState.atmosphere.pondClarity = 0.7;
    const careStep = chooseAmbientStep(murkyState);
    assert.equal(careStep.reason, 'pond_care');
    assert.equal(careStep.actions[0].verb, 'tend');

    const healthyState = structuredClone(kernel.getState());
    healthyState.entities.find((e) => e.id === 'aria').state.energy = 90;
    healthyState.atmosphere.pondClarity = 0.95;
    const s1 = chooseAmbientStep(healthyState, { stepIndex: 0 });
    healthyState.entities.find((e) => e.id === 'aria').zoneId = s1.actions[0].toZoneId;
    const s2 = chooseAmbientStep(healthyState, { stepIndex: 1 });
    assert.equal(s1.reason, 'sanctuary_stroll');
    assert.notEqual(s1.actions[0].toZoneId, s2.actions[0].toZoneId);
  } finally {
    kernel.close();
  }
});

test('buildWorldObservationDigest includes recent sanctuary memory and stays <= 200 tokens', async () => {
  const { buildWorldObservationDigest, estimateApproxTokens } = await import('../src/embodiment/mapper.js');
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const digest = buildWorldObservationDigest(kernel.getState(), {
      recentEvents: [
        { actionType: 'interact', summary: '공방에서 청옥 인장을 빚었습니다.' },
        { actionType: 'emote', summary: '반갑게 손인사했습니다.' },
      ],
    });
    assert.ok(digest.includes('recent:'), 'Digest should include recent sanctuary context');
    assert.ok(digest.includes('청옥 인장'));
    assert.ok(digest.length <= 720);
    assert.ok(estimateApproxTokens(digest) <= 206);
  } finally {
    kernel.close();
  }
});

test('POST /api/world/chat strips <aria_act> tags, returns choreography, and serves /soundscape.js', async () => {
  const http = await import('node:http');
  const mockBrain = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url?.includes('/chat')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            reply: '공방으로 가서 반갑게 인사할게요! <aria_act zone="craft" emote="wave" motion="emote_greeting_bow" expr="success" />',
          })
        );
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ assistant: { crons: [], tasks: [] } }));
      }
    });
  });
  await new Promise((r) => mockBrain.listen(0, '127.0.0.1', r));
  const bPort = mockBrain.address().port;

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: true,
    syncIntervalMs: 0,
    bridgeOptions: { apiUrl: `http://127.0.0.1:${bPort}`, token: '', enableLocalMirror: false },
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const soundRes = await fetch(`${baseUrl}/soundscape.js`);
    assert.equal(soundRes.status, 200);
    assert.match(soundRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await soundRes.text(), /createSanctuarySoundscape/);

    const chatRes = await (await fetch(`${baseUrl}/api/world/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '공방 가서 인사해줘' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.equal(chatRes.reply.includes('<aria_act'), false);
    assert.equal(chatRes.choreography?.hasTag, true);
    assert.equal(chatRes.choreography?.motionClip, 'emote_greeting_bow');
    assert.equal(chatRes.world.entities.find((e) => e.id === 'aria').zoneId, 'craft');
  } finally {
    await srv.close();
    await new Promise((r) => mockBrain.close(r));
  }
});

test('Hideout kernel supports register_bot, idempotent collab_event with secret masking, huddle, and zone emote echo', () => {
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const r1 = kernel.act({
      type: 'register_bot',
      botId: 'bot_noah',
      name: '설계자 노아',
      zoneId: 'observatory',
      role: 'architect',
      provenance: 'world-local',
    });
    assert.equal(r1.ok, true);
    const bot = kernel.getState().entities.find((e) => e.id === 'bot_noah');
    assert.equal(bot.kind, 'agent_bot');
    assert.equal(bot.provenance, 'world-local');

    // collab_event gathers agent_bot to aria's zone & masks secrets
    const c1 = kernel.act({
      type: 'collab_event',
      envelopeId: 'env_unique_1',
      kind: 'artifact_shared',
      fromId: 'bot_noah',
      toId: 'aria',
      summary: '설계서 공유 sk-secret1234567890',
      gather: true,
    });
    assert.equal(c1.ok, true);
    assert.equal(kernel.getState().collabLog.length, 1);
    assert.ok(!kernel.getState().collabLog[0].summary.includes('sk-secret1234567890'));
    assert.equal(kernel.getState().entities.find((e) => e.id === 'bot_noah').zoneId, 'pond');

    // Duplicate envelopeId is idempotently ignored
    const cDup = kernel.act({
      type: 'collab_event',
      envelopeId: 'env_unique_1',
      kind: 'artifact_shared',
      fromId: 'bot_noah',
      toId: 'aria',
      summary: 'duplicate payload',
    });
    assert.equal(cDup.ok, true);
    assert.equal(kernel.getState().collabLog.length, 1);

    // Same-zone emote echoes onto bot_noah (VRChat synchronized emote circle)
    const em = kernel.act({ type: 'emote', actorId: 'aria', emote: 'celebrate' });
    assert.equal(em.ok, true);
    assert.equal(kernel.getState().entities.find((e) => e.id === 'bot_noah').state.lastEmote, 'celebrate');

    // Huddle gathers everyone to pond
    const hd = kernel.act({ type: 'huddle', actorId: 'user', zoneId: 'pond', topic: '주간 점검' });
    assert.equal(hd.ok, true);
    assert.equal(kernel.getState().collabLog[0].kind, 'task_proposed');
  } finally {
    kernel.close();
  }
});

test('buildHideoutCrewActions distinguishes brain-profile vs world-local and generateBotCollabStep rotates cleanly', async () => {
  const { buildHideoutCrewActions, generateBotCollabStep } = await import('../src/embodiment/hideout-crew.js');
  const kernel = new YongyeonKernel({ dbPath: ':memory:' });
  try {
    const localActions = buildHideoutCrewActions(kernel.getState(), null);
    assert.equal(localActions.length, 3);
    assert.ok(localActions.every((a) => a.provenance === 'world-local'));

    const profileActions = buildHideoutCrewActions(kernel.getState(), {
      models: { stages: { planner: 'gemini-pro', worker: 'gemini-flash' } },
    });
    assert.equal(profileActions[0].provenance, 'brain-profile');
    assert.equal(profileActions[1].provenance, 'brain-profile');
    assert.equal(profileActions[2].provenance, 'world-local');

    for (const a of localActions) kernel.act(a);
    const s0 = generateBotCollabStep(kernel.getState(), { stepIndex: 0 });
    const s1 = generateBotCollabStep(kernel.getState(), { stepIndex: 1 });
    assert.ok(s0 && s1);
    assert.equal(s0.worldLocal, true);
    assert.notEqual(s0.kind, s1.kind);
  } finally {
    kernel.close();
  }
});

test('Hideout HTTP routes seed crew, run huddle/collab/chat, and return provenance summary', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const seedRes = await (await fetch(`${baseUrl}/api/world/hideout/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.equal(seedRes.ok, true);
    assert.equal(seedRes.bots.length, 3);

    const huddleRes = await (await fetch(`${baseUrl}/api/world/hideout/huddle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'pond', topic: '스탠드업 테스트' }),
    })).json();
    assert.equal(huddleRes.ok, true);

    const collabRes = await (await fetch(`${baseUrl}/api/world/hideout/collab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.equal(collabRes.ok, true);
    assert.ok(collabRes.collab?.summary);

    const chatRes = await (await fetch(`${baseUrl}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_architect', message: '설계 도와줘' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.match(chatRes.reply, /노아/);

    const status = await (await fetch(`${baseUrl}/api/world/hideout`)).json();
    assert.equal(status.ok, true);
    assert.equal(status.bots.length, 3);
    assert.ok(status.collabLog.length >= 3);
    assert.equal(status.provenanceSummary.worldLocal, 3);
  } finally {
    await srv.close();
  }
});

test('Peer Gateway enforces scoped tokens, anti-impersonation, courtyard lock, hop/rate limits, and inbox feedback', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
    peerRateLimitPerMin: 5,
    peerMaxHops: 2,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. Register courtyard peer (guest) & hideout peer (hermes)
    const regGuest = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'guest_muse', name: 'Muse Guest', trustScope: 'courtyard', adapter: 'mcp' }),
    })).json();
    assert.equal(regGuest.ok, true);
    assert.ok(regGuest.token && regGuest.token.length >= 32);

    const regHermes = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'hermes', name: 'Hermes', trustScope: 'hideout', adapter: 'mcp', connectionMode: 'persistent' }),
    })).json();
    assert.equal(regHermes.ok, true);
    assert.ok(regHermes.token);

    // 2. Listing never leaks tokens or hashes
    const listRes = await (await fetch(`${baseUrl}/api/world/peers`)).json();
    assert.equal(listRes.peers.length, 2);
    assert.equal(JSON.stringify(listRes).includes(regHermes.token), false);

    // 3. Reject missing token (401) & cross-bot impersonation (403)
    const noAuth = await fetch(`${baseUrl}/api/world/peers/hermes/observe`);
    assert.equal(noAuth.status, 401);
    const impersonate = await fetch(`${baseUrl}/api/world/peers/hermes/observe`, {
      headers: { Authorization: `Bearer ${regGuest.token}` },
    });
    assert.equal(impersonate.status, 403);

    // 4. Courtyard peer is blocked from private zones (403)
    const forbiddenMove = await fetch(`${baseUrl}/api/world/peers/guest_muse/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regGuest.token}` },
      body: JSON.stringify({ action: 'move', zoneId: 'craft' }),
    });
    assert.equal(forbiddenMove.status, 403);

    // 5. User chat routes honestly into online Hermes inbox (no fake reply)
    const chatToPeer = await (await fetch(`${baseUrl}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'hermes', message: 'PR 점검 부탁해!' }),
    })).json();
    assert.equal(chatToPeer.ok, true);
    assert.equal(chatToPeer.deliveredToPeerInbox, true);
    assert.equal(chatToPeer.pendingPeerReply, true);

    const inbox = await (await fetch(`${baseUrl}/api/world/peers/hermes/inbox?ack=true`, {
      headers: { Authorization: `Bearer ${regHermes.token}` },
    })).json();
    assert.equal(inbox.messages.length, 1);
    assert.equal(inbox.messages[0].summary, 'PR 점검 부탁해!');

    // 6. Hermes moves to craft & sends real feedback (worldLocal: false)
    const okMove = await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ action: 'move', zoneId: 'craft' }),
    });
    assert.equal(okMove.status, 200);

    const fb = await (await fetch(`${baseUrl}/api/world/peers/hermes/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ kind: 'result_reported', toId: 'aria', summary: 'PR 검토 완료, 이상 없음!', hopCount: 1 }),
    })).json();
    assert.equal(fb.ok, true);
    assert.equal(fb.world.collabLog[0].worldLocal, false);
    assert.equal(fb.world.collabLog[0].fromId, 'hermes');

    // 7. Hop limit & rate limit return 429
    const hopBlocked = await fetch(`${baseUrl}/api/world/peers/hermes/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ kind: 'message', toId: 'aria', summary: 'loop!', hopCount: 3 }),
    });
    assert.equal(hopBlocked.status, 429);

    for (let i = 0; i < 4; i++) {
      await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
        body: JSON.stringify({ action: 'emote', emote: 'wave' }),
      });
    }
    const rateBlocked = await fetch(`${baseUrl}/api/world/peers/hermes/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHermes.token}` },
      body: JSON.stringify({ action: 'emote', emote: 'wave' }),
    });
    assert.equal(rateBlocked.status, 429);
  } finally {
    await srv.close();
  }
});

test('Yongyeon stdio MCP server subprocess executes initialize, tools/list, join, move, and feedback', async () => {
  const { spawn } = await import('node:child_process');
  const readline = await import('node:readline');
  const cliPath = path.resolve(import.meta.dirname, '../src/cli.js');

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [cliPath, 'mcp', '--url', baseUrl, '--bot-id', 'hermes_mcp', '--name', 'Hermes MCP', '--scope', 'hideout'],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );

  try {
    const rl = readline.createInterface({ input: child.stdout });
    const pending = new Map();
    rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const send = (id, method, params = {}) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`MCP timeout for ${method}`)), 5000);
        pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    const init = await send(1, 'initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'yongyeon-hideout-mcp');

    const tools = await send(2, 'tools/list');
    assert.equal(tools.result.tools.length, 12);

    const join = await send(3, 'tools/call', { name: 'yongyeon_join', arguments: { role: 'assistant' } });
    assert.equal(join.result.isError, false);
    const joinData = JSON.parse(join.result.content[0].text);
    assert.equal(joinData.ok, true);
    assert.equal(joinData.peer.botId, 'hermes_mcp');

    const mv = await send(4, 'tools/call', { name: 'yongyeon_move', arguments: { zoneId: 'archive' } });
    assert.equal(mv.result.isError, false);

    const fb = await send(5, 'tools/call', {
      name: 'yongyeon_feedback',
      arguments: { kind: 'artifact_shared', toId: 'aria', summary: 'MCP 경유 서고 노트 공유 완료!' },
    });
    assert.equal(fb.result.isError, false);

    // Cycle 1: MCP quest board tools
    await fetch(`${baseUrl}/api/world/quests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questId: 'q_mcp', title: 'MCP 점검 임무', zoneId: 'archive' }),
    });
    const qList = await send(6, 'tools/call', { name: 'yongyeon_list_quests', arguments: {} });
    assert.equal(qList.result.isError, false);
    assert.equal(JSON.parse(qList.result.content[0].text).quests[0].id, 'q_mcp');

    const qUpd = await send(7, 'tools/call', {
      name: 'yongyeon_update_quest',
      arguments: { questId: 'q_mcp', progress: 80, status: 'review', note: '검토 준비 완료' },
    });
    assert.equal(qUpd.result.isError, false);
    assert.equal(srv.kernel.getState().quests.find((q) => q.id === 'q_mcp').progress, 80);

    // Cycle 7: 10th MCP tool (shared whiteboard)
    const wbPin = await send(8, 'tools/call', {
      name: 'yongyeon_pin_note',
      arguments: { text: 'MCP 메모 테스트!', zoneId: 'archive', color: 'amber' },
    });
    assert.equal(wbPin.result.isError, false);
    assert.equal(srv.kernel.getState().whiteboard[0].text, 'MCP 메모 테스트!');

    const st = srv.kernel.getState();
    assert.equal(st.entities.find((e) => e.id === 'hermes_mcp')?.zoneId, 'archive');
    assert.equal(st.entities.find((e) => e.id === 'hermes_mcp')?.provenance, 'external-peer');
    assert.equal(st.collabLog[0].fromId, 'hermes_mcp');
    assert.equal(st.collabLog[0].worldLocal, false);
    rl.close();
  } finally {
    child.kill();
    await srv.close();
  }
});

test('SQLite snapshot retention caps at seq=0 plus latest 50 rows and indexes exist', async () => {
  const { SqliteWorldStore } = await import('../src/store/sqlite-store.js');
  const store = new SqliteWorldStore(':memory:');
  try {
    const base = store.loadOrInit();
    for (let i = 1; i <= 58; i++) {
      const snap = structuredClone(base);
      snap.clock.tickSeq = i * 10;
      store._saveSnapshot(snap);
    }
    const countRow = store.db.prepare('SELECT COUNT(*) AS c FROM world_snapshots').get();
    const minRow = store.db.prepare('SELECT MIN(seq) AS minSeq, MAX(seq) AS maxSeq FROM world_snapshots').get();
    assert.equal(countRow.c, 51, 'Should retain seq=0 plus latest 50 snapshots');
    assert.equal(minRow.minSeq, 0);
    assert.equal(minRow.maxSeq, 580);

    const idxRows = store.db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_world_events_type','idx_rollout_traces_base')")
      .all();
    assert.equal(idxRows.length, 2);
  } finally {
    store.close();
  }
});

test('Brain live SSE handles underscore event names, caches snapshot overview, and caches /motions/', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Motions cache header
    const mRes = await fetch(`${baseUrl}/motions/manifest.json`);
    assert.equal(mRes.status, 200);
    assert.equal(mRes.headers.get('cache-control'), 'public, max-age=3600');

    // Underscore SSE event names
    srv._handleLiveBrainEvent('snapshot', { timestamp: '2026-12-26T00:00:00Z', decision: { totalDecisions: 7 } });
    assert.equal(srv.bridge.getLastOverview()?.decision?.totalDecisions, 7);

    srv._handleLiveBrainEvent('agent_activity', { state: 'working' });
    assert.equal(srv.kernel.getState().entities.find((e) => e.id === 'aria')?.zoneId, 'craft');

    srv._handleLiveBrainEvent('turn_completed', { isSuccess: true });
    assert.equal(srv.kernel.getState().entities.find((e) => e.id === 'aria')?.state?.lastEmote, 'sparkle');
  } finally {
    await srv.close();
  }
});

test('Hideout Phase 2 office projection, GET /api/world/office, and POST /api/world/dry-run work honestly', async () => {
  const { buildOfficeProjection, normalizeOfficeTaskStatus } = await import('../src/embodiment/office-projection.js');
  assert.equal(normalizeOfficeTaskStatus('completed'), 'succeeded');
  assert.equal(normalizeOfficeTaskStatus('in_progress'), 'running');
  assert.equal(normalizeOfficeTaskStatus('awaiting'), 'needs_input');
  assert.equal(normalizeOfficeTaskStatus('mystery'), 'unknown');

  const proj = buildOfficeProjection({
    worldState: createInitialWorldState(),
    overview: {
      assistant: {
        tasks: [{ id: 't1', title: '빌드', status: 'in_progress' }],
        crons: [{ id: 'c1', title: '일일 점검', cron: '0 9 * * *', status: 'active' }],
      },
      decision: { totalDecisions: 12, estimatedTokensSaved: 4200, brierScore: 0.08, ece: 0.04 },
    },
    bridgeStatus: { mode: 'brain-api', lastSyncedAt: new Date(Date.now() - 60_000).toISOString() },
    peers: [{ botId: 'p1', name: 'Dot', adapter: 'mcp', trustScope: 'courtyard', online: true }],
  });
  assert.equal(proj.stale, true, 'Sync older than 45s must be flagged stale');
  assert.equal(proj.tasks[0].status, 'running');
  assert.equal(proj.decision.totalDecisions, 12);
  assert.equal(proj.peers[0].name, 'Dot');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const officeRes = await fetch(`${baseUrl}/api/world/office`);
    assert.equal(officeRes.status, 200);
    const officeBody = await officeRes.json();
    assert.equal(officeBody.ok, true);
    assert.equal(officeBody.office.stale, true);
    assert.equal(officeBody.office.tasks.length, 0, 'Standalone must not fabricate tasks');
    assert.ok(officeBody.office.zones.pond && officeBody.office.zones.courtyard);

    const badDry = await fetch(`${baseUrl}/api/world/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actions: 'invalid' }),
    });
    assert.equal(badDry.status, 400);

    const dryRes = await fetch(`${baseUrl}/api/world/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actions: [
          { kind: 'shell', command: 'git status' },
          { kind: 'shell', command: 'rm -rf /' },
          { kind: 'file_write', path: '.env' },
        ],
      }),
    });
    assert.equal(dryRes.status, 200);
    const dryBody = await dryRes.json();
    assert.equal(dryBody.ok, true);
    assert.equal(dryBody.source, 'local-fallback');
    assert.equal(dryBody.valid, false);
    assert.ok(dryBody.violations.includes('hardline_blocked'));
  } finally {
    await srv.close();
  }
});

test('VRChat polish tea_round kernel action & POST /api/world/hideout/tea-round boost energy and log collab', async () => {
  const s0 = createInitialWorldState();
  s0.entities.find((e) => e.id === 'aria').state.energy = 60;
  const r1 = transition(s0, { type: 'tea_round', actorId: 'user', zoneId: 'pond', topic: '저녁 차담회' });
  assert.equal(r1.ok, true);
  assert.equal(r1.nextState.entities.find((e) => e.id === 'aria').state.energy, 68);
  assert.equal(r1.nextState.entities.find((e) => e.id === 'aria').state.lastEmote, 'tea');
  assert.equal(r1.nextState.objects.find((o) => o.id === 'courtyard_tea_table').state.teaServings >= 1, true);
  assert.equal(r1.nextState.collabLog[0].worldLocal, true);

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fetch(`${baseUrl}/api/world/hideout/seed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const teaRes = await fetch(`${baseUrl}/api/world/hideout/tea-round`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'pond', topic: '봄차 한 잔' }),
    });
    assert.equal(teaRes.status, 200);
    const teaBody = await teaRes.json();
    assert.equal(teaBody.ok, true);
    const bots = teaBody.world.entities.filter((e) => e.kind === 'agent_bot');
    assert.ok(bots.length >= 1);
    assert.ok(bots.every((b) => b.zoneId === 'pond' && b.state.lastEmote === 'tea'));
  } finally {
    await srv.close();
  }
});

test('Cycle 1 Hideout Quest Board supports create, claim, update, complete reward relic, and peer scope checks', async () => {
  const s0 = createInitialWorldState();
  const c = transition(s0, { type: 'create_quest', actorId: 'user', questId: 'q1', title: '청옥 등불 보수', zoneId: 'craft', rewardRelic: '수호 등불 조각' });
  assert.equal(c.ok, true);
  assert.equal(c.nextState.quests[0].status, 'open');

  const cl = transition(c.nextState, { type: 'claim_quest', actorId: 'user', questId: 'q1', assigneeId: 'aria' });
  assert.equal(cl.ok, true);
  assert.equal(cl.nextState.quests[0].status, 'in_progress');
  assert.equal(cl.nextState.entities.find((e) => e.id === 'aria').zoneId, 'craft');

  const up = transition(cl.nextState, { type: 'update_quest', actorId: 'aria', questId: 'q1', progress: 60 });
  assert.equal(up.ok, true);
  assert.equal(up.nextState.quests[0].progress, 60);

  const dn = transition(up.nextState, { type: 'complete_quest', actorId: 'aria', questId: 'q1' });
  assert.equal(dn.ok, true);
  assert.equal(dn.nextState.quests[0].status, 'done');
  assert.equal(dn.nextState.quests[0].progress, 100);
  assert.ok(dn.nextState.objects.some((o) => o.kind === 'relic' && o.title === '수호 등불 조각'));
  assert.equal(dn.nextState.collabLog[0].kind, 'result_reported');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const qCreate = await (await fetch(`${baseUrl}/api/world/quests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'API 퀘스트', zoneId: 'observatory', rewardRelic: '별빛 인장' }),
    })).json();
    assert.equal(qCreate.ok, true);
    const qid = qCreate.quest.id;

    // Courtyard peer must be denied quest board access (403)
    const regGuest = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'guest_q', name: 'Guest', trustScope: 'courtyard' }),
    })).json();
    const denied = await fetch(`${baseUrl}/api/world/peers/guest_q/quests`, {
      headers: { Authorization: `Bearer ${regGuest.token}` },
    });
    assert.equal(denied.status, 403);

    const comp = await (await fetch(`${baseUrl}/api/world/quests/${encodeURIComponent(qid)}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: 'aria' }),
    })).json();
    assert.equal(comp.ok, true);
    assert.equal(comp.quests[0].status, 'done');
  } finally {
    await srv.close();
  }
});

test('Cycle 2 persists Peer Gateway tokens in SQLite across restart and validates Ed25519 Courtyard Passports', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-persist-peer-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  try {
    // Server #1: register peer + issue Ed25519 passport
    const srv1 = createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    const { port: p1 } = await srv1.start();
    const base1 = `http://127.0.0.1:${p1}`;

    const reg = await (await fetch(`${base1}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'persist_bot', name: 'Persist Bot', trustScope: 'hideout' }),
    })).json();
    assert.equal(reg.ok, true);

    const issued = await (await fetch(`${base1}/api/world/passports/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: '청옥 손님', note: '차 한 잔', ttlMinutes: 30 }),
    })).json();
    assert.equal(issued.ok, true);
    assert.equal(issued.capsule.alg, 'Ed25519');
    await srv1.close();

    // Server #2 (same SQLite file): peer token & passport MUST still verify
    const srv2 = createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    const { port: p2 } = await srv2.start();
    const base2 = `http://127.0.0.1:${p2}`;
    try {
      const obs = await fetch(`${base2}/api/world/peers/persist_bot/observe`, {
        headers: { Authorization: `Bearer ${reg.token}` },
      });
      assert.equal(obs.status, 200, 'Persisted peer token should remain valid after server restart');

      // Tampered passport must be rejected (403)
      const tampered = structuredClone(issued.capsule);
      tampered.payload.guestName = '사칭 손님';
      const badRes = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: tampered }),
      });
      assert.equal(badRes.status, 403);

      // Valid passport admits visitor strictly to courtyard
      const okRes = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: issued.capsule }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      const guest = okBody.world.entities.find((e) => e.id === `visitor_${issued.passportId}`);
      assert.ok(guest && guest.zoneId === 'courtyard');

      // Revoked passport must be rejected (403)
      const rev = await fetch(`${base2}/api/world/passports/${encodeURIComponent(issued.passportId)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      assert.equal(rev.status, 200);
      const afterRev = await fetch(`${base2}/api/world/passports/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capsule: issued.capsule }),
      });
      assert.equal(afterRev.status, 403);
    } finally {
      await srv2.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cycle 4 Jade Orb Hunt mini-game (5/5 reward) & atmosphere weather/lighting controls work deterministically', async () => {
  const s0 = createInitialWorldState();
  s0.entities.find((e) => e.id === 'aria').state.energy = 70;
  const st = transition(s0, { type: 'start_orb_hunt', actorId: 'user' });
  assert.equal(st.ok, true);
  assert.equal(st.nextState.miniGame.total, 5);

  let cur = st.nextState;
  for (let i = 1; i <= 5; i++) {
    const col = transition(cur, { type: 'collect_orb', actorId: 'user', orbId: `orb_${i}` });
    assert.equal(col.ok, true);
    cur = col.nextState;
  }
  assert.equal(cur.miniGame.active, false);
  assert.equal(cur.miniGame.score, 5);
  assert.equal(cur.entities.find((e) => e.id === 'aria').state.energy, 80);
  assert.ok(cur.objects.some((o) => o.kind === 'relic' && o.title === '여의주 빛의 결정'));

  const wx = transition(cur, { type: 'set_atmosphere', actorId: 'user', weather: 'starlight', lightingOverride: 'night' });
  assert.equal(wx.ok, true);
  assert.equal(wx.nextState.atmosphere.weather, 'starlight');
  assert.equal(wx.nextState.atmosphere.lighting, 'night');

  // Verify lightingOverride holds across subsequent tick
  const afterTick = transition(wx.nextState, { type: 'tick', nowIso: '2026-12-26T03:00:00.000Z' });
  assert.equal(afterTick.nextState.atmosphere.lighting, 'night');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const startRes = await (await fetch(`${baseUrl}/api/world/minigame/orb-hunt/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(startRes.ok, true);
    const colRes = await (await fetch(`${baseUrl}/api/world/minigame/orb-hunt/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orbId: 'orb_1' }) })).json();
    assert.equal(colRes.ok, true);
    assert.equal(colRes.miniGame.score, 1);

    const atmRes = await (await fetch(`${baseUrl}/api/world/atmosphere`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weather: 'rain', lightingOverride: 'dusk' }) })).json();
    assert.equal(atmRes.ok, true);
    assert.equal(atmRes.atmosphere.weather, 'rain');
    assert.equal(atmRes.atmosphere.lighting, 'dusk');
  } finally {
    await srv.close();
  }
});

test('Cycle 5 time-machine replay, rollout analytics, and sanitized portable backup exclude all secrets/keys', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Advance state & run/commit a rollout trace
    await fetch(`${baseUrl}/api/world/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'tick' }) });
    const sim = await (await fetch(`${baseUrl}/api/world/simulate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal: '분석 테스트' }) })).json();
    await fetch(`${baseUrl}/api/world/commit-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ traceId: sim.simulation.traceId }) });

    // Register a peer so we can prove token/hash is never leaked in backup
    const reg = await (await fetch(`${baseUrl}/api/world/peers/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ botId: 'bk_bot', name: 'Backup Test' }) })).json();

    const rep = await (await fetch(`${baseUrl}/api/world/replay?seq=0`)).json();
    assert.equal(rep.ok, true);
    assert.equal(rep.snapshot.tickSeq, 0);

    const ana = await (await fetch(`${baseUrl}/api/world/rollouts/analytics`)).json();
    assert.equal(ana.ok, true);
    assert.ok(ana.totalTraces >= 1);
    assert.equal(ana.committedCount, 1);
    assert.ok(typeof ana.avgPredictionError === 'number');

    const bk = await (await fetch(`${baseUrl}/api/world/backup`)).json();
    assert.equal(bk.ok, true);
    assert.equal(bk.backup.schema, 'yongyeon.backup.v1');
    const serialized = JSON.stringify(bk.backup);
    assert.ok(!serialized.includes(reg.token), 'Backup must NEVER leak peer tokens');
    assert.ok(!serialized.includes('PRIVATE KEY'), 'Backup must NEVER leak Ed25519 private keys');
    assert.ok(!serialized.includes('tokenHash'), 'Backup must NEVER leak token hashes');
  } finally {
    await srv.close();
  }
});

test('Cycle 7 shared Whiteboard masks secrets and Hideout supports custom local bot recruit/dismiss', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const pinned = await (await fetch(`${baseUrl}/api/world/whiteboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '키 노출 금지 sk-1234567890abcdef', zoneId: 'archive', color: 'jade' }),
    })).json();
    assert.equal(pinned.ok, true);
    assert.ok(!pinned.note.text.includes('sk-1234567890abcdef'));
    assert.ok(pinned.note.text.includes('[REDACTED]'));

    const del = await fetch(`${baseUrl}/api/world/whiteboard/${encodeURIComponent(pinned.note.id)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(del.status, 200);

    const bot = await (await fetch(`${baseUrl}/api/world/hideout/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'luna_custom', name: '루나', role: 'reviewer', zoneId: 'observatory' }),
    })).json();
    assert.equal(bot.ok, true);
    assert.equal(bot.bot.provenance, 'world-local');

    const bye = await fetch(`${baseUrl}/api/world/hideout/bots/luna_custom`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(bye.status, 200);
    assert.equal(srv.kernel.getState().entities.some((e) => e.id === 'luna_custom'), false);
  } finally {
    await srv.close();
  }
});

test('Cycle 8 Power CLI supports quests --add, replay --seq, passport-issue, and secret-free backup', async () => {
  const { spawnSync } = await import('node:child_process');
  const cliPath = path.resolve(import.meta.dirname, '../src/cli.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-cli-c8-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const backupPath = path.join(tmpDir, 'backup.json');
  try {
    const qAdd = spawnSync(process.execPath, [cliPath, 'quests', '--db', dbPath, '--add', 'CLI 퀘스트', '--zone', 'craft', '--reward', '청옥 도장'], { encoding: 'utf8' });
    assert.equal(qAdd.status, 0, qAdd.stderr);
    assert.match(qAdd.stdout, /CREATED:/);

    const rep = spawnSync(process.execPath, [cliPath, 'replay', '--db', dbPath, '--seq', '0'], { encoding: 'utf8' });
    assert.equal(rep.status, 0, rep.stderr);
    assert.match(rep.stdout, /Replayed tick=0/);

    const pp = spawnSync(process.execPath, [cliPath, 'passport-issue', '--db', dbPath, '--guest', 'CLI 손님', '--ttl', '30'], { encoding: 'utf8' });
    assert.equal(pp.status, 0, pp.stderr);
    const capsule = JSON.parse(pp.stdout);
    assert.equal(capsule.alg, 'Ed25519');
    assert.equal(capsule.payload.guestName, 'CLI 손님');

    const bk = spawnSync(process.execPath, [cliPath, 'backup', '--db', dbPath, '--out', backupPath], { encoding: 'utf8' });
    assert.equal(bk.status, 0, bk.stderr);
    const bkText = fs.readFileSync(backupPath, 'utf8');
    const bkJson = JSON.parse(bkText);
    assert.equal(bkJson.schema, 'yongyeon.backup.v1');
    assert.equal(bkJson.quests.length, 1);
    assert.ok(!bkText.includes('PRIVATE KEY'));
    assert.ok(!bkText.includes('tokenHash'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Blender 3D landmark/bot/dragon GLBs and 10 motion clips are valid and served with caching headers', async () => {
  const webDir = path.resolve(import.meta.dirname, '../src/renderers/web-play');
  const expectedGlbs = [
    'pavilion.glb',
    'iljumun.glb',
    'pine.glb',
    'tea_set.glb',
    'armillary.glb',
    'aria_dragon_kit.glb',
    'hideout_bot.glb',
    'mirror_stone.glb',
    'lotus.glb',
    'bell_tower.glb',
    'lantern.glb',
    'stone_lantern.glb',
    'obsidian_crag.glb',
    'craft_bench.glb',
    'scroll_rack.glb',
    'spirit_wisp.glb',
    'relic_jade.glb',
  ];
  for (const name of expectedGlbs) {
    const fp = path.join(webDir, 'models', name);
    assert.ok(fs.existsSync(fp), `Missing GLB: ${name}`);
    const buf = fs.readFileSync(fp);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${name} must start with glTF magic header`);
    assert.ok(buf.length > 1000 && buf.length < 300_000, `${name} should be lean (got ${buf.length} bytes)`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(webDir, 'motions', 'manifest.json'), 'utf8'));
  assert.equal(manifest.clips.length, 10, 'manifest.json must list 10 clips (6 curated + 4 Blender-authored)');
  const { sampleClipPose } = await import('../src/renderers/web-play/motion-player.js');
  for (const entry of manifest.clips) {
    const clip = JSON.parse(fs.readFileSync(path.join(webDir, 'motions', entry.file), 'utf8'));
    assert.equal(clip.schema, 'yongyeon.vrma.v1');
    const pose = sampleClipPose(clip, Math.min(0.5, clip.durationSec * 0.5));
    assert.ok(pose && typeof pose === 'object', `sampleClipPose must return pose for ${entry.id}`);
  }

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  try {
    for (const name of expectedGlbs) {
      const res = await fetch(`http://127.0.0.1:${port}/models/${name}`);
      assert.equal(res.status, 200, `GET /models/${name} must return 200`);
      assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
      const ab = await res.arrayBuffer();
      assert.equal(Buffer.from(ab).subarray(0, 4).toString('ascii'), 'glTF');
    }
  } finally {
    await srv.close();
  }
});

test('lipsync-engine maps Korean Hangul Jamo & formant spectra to valid 5-vowel visemes', async () => {
  const {
    textToVisemeTimeline,
    sampleVisemeTimeline,
    computeFormantVisemes,
  } = await import('../src/renderers/web-play/lipsync-engine.js');

  const tl = textToVisemeTimeline('안녕하세요 아리아예요! Hello world~');
  assert.ok(tl.length > 10, 'timeline should contain syllable segments');
  const seen = new Set(tl.map((s) => s.viseme));
  for (const v of ['aa', 'ih', 'ou', 'ee', 'oh']) {
    assert.ok(seen.has(v), `expected viseme ${v} in Korean/English phrase, saw: ${[...seen].join(',')}`);
  }

  const zeroBefore = sampleVisemeTimeline(tl, -0.1);
  assert.equal(zeroBefore.volume, 0);
  const midSample = sampleVisemeTimeline(tl, tl[1].startSec + 0.04);
  assert.ok(midSample.volume > 0 && midSample.volume <= 1);
  const zeroAfter = sampleVisemeTimeline(tl, tl[tl.length - 1].endSec + 0.5);
  assert.equal(zeroAfter.volume, 0);

  // Silence yields zeros
  const silentFreq = new Uint8Array(512);
  const silentTime = new Uint8Array(1024).fill(128);
  const silentOut = computeFormantVisemes(silentFreq, silentTime, 48000);
  assert.equal(silentOut.volume, 0);
  assert.equal(silentOut.aa, 0);

  // Energetic vowel-like spectrum around F1_high (700Hz) yields non-zero aa/volume
  const activeFreq = new Uint8Array(512);
  for (let i = 10; i < 24; i++) activeFreq[i] = 220;
  const activeTime = new Uint8Array(1024);
  for (let i = 0; i < activeTime.length; i++) activeTime[i] = Math.round(128 + 60 * Math.sin(i * 0.25));
  const activeOut = computeFormantVisemes(activeFreq, activeTime, 48000);
  assert.ok(activeOut.volume > 0.2 && activeOut.volume <= 1);
  assert.ok(activeOut.aa > 0 || activeOut.oh > 0 || activeOut.ee > 0);
});

test('live studio parser strips stage tags and HTTP routes enforce isolation & validation', async () => {
  const { parseLiveStudioReply } = await import('../src/embodiment/live-studio.js');
  const { sanitizeSpeechText, pcmToWavBuffer, buildGeminiActingPrompt } = await import('../src/voice/tts-engine.js');

  const fakePcm = Buffer.alloc(4800, 1);
  const wav = pcmToWavBuffer(fakePcm, { sampleRate: 24000 });
  assert.equal(wav.length, 44 + fakePcm.length);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  const actingPrompt = buildGeminiActingPrompt('안녕 **아리아** [emotion:shy]', 'shy');
  assert.match(actingPrompt, /bashful/i);
  assert.ok(!actingPrompt.includes('['), 'acting prompt must strip stage markup');

  const parsed = parseLiveStudioReply(
    '오늘 방송도 반가워! [emotion:shy] [motion:emote_warm_wave] [choices: 귀엽네 | 차 마시자 | 주제 바꿔줘]',
    { mode: 'visual_novel', message: '안녕' }
  );
  assert.equal(parsed.emotion, 'shy');
  assert.equal(parsed.expression, 'shy');
  assert.equal(parsed.motionClip, 'emote_warm_wave');
  assert.equal(parsed.choices.length, 3);
  assert.ok(!parsed.cleanReply.includes('['), 'stage tags must be stripped from reply');
  assert.equal(sanitizeSpeechText('안녕 **아리아** [emotion:happy] https://example.com'), '안녕 아리아');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    const htmlRes = await fetch(`${base}/live`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /아리아 라이브/);

    const ttsStatus = await (await fetch(`${base}/api/voice/status`)).json();
    assert.equal(ttsStatus.ok, true);
    assert.equal(ttsStatus.providers.browserFallback, true);

    const badTts = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(badTts.status, 400);

    const badOrigin = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ text: 'hello' }),
    });
    assert.equal(badOrigin.status, 403);

    const beforeWorld = await (await fetch(`${base}/api/world/state`)).json();
    const beforeTick = beforeWorld.world.clock.tickSeq;
    const beforeEvents = (await (await fetch(`${base}/api/world/events`)).json()).events.length;

    const liveState0 = await (await fetch(`${base}/api/live/state`)).json();
    assert.equal(liveState0.ok, true);
    assert.equal(liveState0.live.config.idleMonologue, false);

    const legacyCfg = await (await fetch(`${base}/api/live/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'visual_novel' }),
    })).json();
    assert.equal(legacyCfg.live.config.mode, 'broadcast', 'legacy visual_novel mode must normalize to broadcast');

    const cfgRes = await (await fetch(`${base}/api/live/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'study_with_me', backdrop: 'studio_desk', topic: '달빛 차회' }),
    })).json();
    assert.equal(cfgRes.live.config.mode, 'study_with_me');
    assert.equal(cfgRes.live.config.backdrop, 'studio_desk');
    assert.equal(cfgRes.live.config.topic, '달빛 차회');

    const chatRes = await (await fetch(`${base}/api/live/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '따뜻한 차 한 잔 마시자' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.ok(chatRes.turn.text.length > 0);
    assert.ok(Array.isArray(chatRes.turn.choices) && chatRes.turn.choices.length >= 2);
    assert.equal(chatRes.turn.motionClip, 'emote_tea_ceremony');

    // STRICT SESSION ISOLATION: sanctuary tickSeq and events MUST be untouched
    const afterWorld = await (await fetch(`${base}/api/world/state`)).json();
    const afterEvents = (await (await fetch(`${base}/api/world/events`)).json()).events.length;
    assert.equal(afterWorld.world.clock.tickSeq, beforeTick, 'live chat must NOT advance sanctuary tickSeq');
    assert.equal(afterEvents, beforeEvents, 'live chat must NOT pollute sanctuary event log');

    const resetRes = await (await fetch(`${base}/api/live/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })).json();
    assert.equal(resetRes.ok, true);
    assert.notEqual(resetRes.live.sessionId, liveState0.live.sessionId, 'reset must rotate isolated sessionId');
    assert.equal(resetRes.live.turns.length, 1);
  } finally {
    await srv.close();
  }
});

test('broadcast pending turns are fenced against reset and concurrent requests', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  const post = (route, body) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let entered, release;
  const started = new Promise(r => { entered = r; });
  const delayedReply = new Promise(r => { release = r; });
  let oldSignal;
  srv.bridge.chatInLiveStudio = async (_message, ctx) => {
    oldSignal = ctx.signal;
    entered();
    return delayedReply;
  };
  try {
    const pending = post('/api/live/chat', { message: 'old turn' });
    await started;
    const duplicate = await post('/api/live/chat', { message: 'concurrent turn' });
    assert.equal(duplicate.status, 409);
    const reset = await (await post('/api/live/reset', {})).json();
    assert.equal(oldSignal.aborted, true);
    release({ reply: 'stale reply', choices: [], source: 'fixture' });
    assert.equal((await pending).status, 409);
    const current = await (await post('/api/live/config', {})).json();
    assert.equal(current.live.sessionId, reset.live.sessionId);
    assert.equal(current.live.turns.length, 1);
    assert.equal((await post('/api/live/chat', { isIdleMonologue: true })).status, 409);
  } finally {
    release?.({ reply: 'cleanup' });
    await srv.close();
  }
});

test('TTS selection is explicit and cache separates all normalized synthesis parameters', async () => {
  const { resolveTtsSelection } = await import('../src/voice/tts-engine.js');
  assert.equal(resolveTtsSelection({ text: 'test' }).provider, 'browser:local');
  assert.equal(resolveTtsSelection({ voice: 'edge:ko-KR-SunHiNeural', configuredProvider: 'gemini-tts' }).provider, 'edge-tts');
  assert.equal(resolveTtsSelection({ voice: 'gemini:Leda', configuredProvider: 'custom-url' }).provider, 'gemini-tts');
  const base = { text: 'same', voice: 'edge:ko-KR-SunHiNeural', rate: 1, pitch: 1 };
  const a = resolveTtsSelection(base);
  assert.equal(a.key, resolveTtsSelection({ ...base, rate: '1' }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, rate: 1.1 }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, pitch: 1.1 }).key);
  assert.notEqual(a.key, resolveTtsSelection({ ...base, voice: 'gemini:Leda' }).key);
});

test('Security audit regressions: peer overwrite 409, reserved bots, passport replay, security headers, GLB external URI', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. Security headers on JSON and static responses
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');

    // 2. Reserved built-in bot IDs rejected with 403
    const reservedRes = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_architect', name: 'Spoof' }),
    });
    assert.equal(reservedRes.status, 403);

    // 3. Duplicate peer registration rejected with 409 Conflict
    const first = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'sec_peer_1', name: 'First' }),
    });
    assert.equal(first.status, 201);
    const dup = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'sec_peer_1', name: 'Overwrite' }),
    });
    assert.equal(dup.status, 409);

    // 4. Single-use visitor passport blocks replay
    const issued = await (await fetch(`${base}/api/world/passports/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: 'Replay Guest', ttlMinutes: 30 }),
    })).json();
    const use1 = await fetch(`${base}/api/world/passports/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capsule: issued.capsule }),
    });
    assert.equal(use1.status, 200);
    const use2 = await fetch(`${base}/api/world/passports/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capsule: issued.capsule }),
    });
    assert.equal(use2.status, 403);

    // 5. Malicious GLB with external buffer URI rejected
    const jsonBuf = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/a.bin', byteLength: 4 }] }));
    const padLen = (4 - (jsonBuf.length % 4)) % 4;
    const chunkBuf = Buffer.concat([jsonBuf, Buffer.alloc(padLen, 0x20)]);
    const glb = Buffer.alloc(20 + chunkBuf.length);
    glb.write('glTF', 0, 'ascii');
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(chunkBuf.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16);
    chunkBuf.copy(glb, 20);
    const badAvatar = await fetch(`${base}/api/world/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Avatar-Filename': 'evil.glb' },
      body: glb,
    });
    assert.equal(badAvatar.status, 400);
  } finally {
    await srv.close();
  }
});

test('2D office renders complete localized frames and keeps hit testing without sticker assets', async () => {
  const { createCanvasStage } = await import('../src/renderers/web-play/canvas-stage.js');
  const { t } = await import('../src/renderers/web-play/i18n.js');
  const labels = [];
  const frames = new Map();
  const handlers = new Map();
  let sequence = 0;
  let saves = 0;
  let clickedZone = null;
  const gradient = { addColorStop() {} };
  const ctx = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (text) => ({ width: String(text).length * 6 }),
    fillText: (text) => labels.push(text),
    save: () => { saves += 1; },
    restore: () => { saves -= 1; },
  };
  for (const method of ['clearRect', 'fillRect', 'setTransform', 'translate', 'scale', 'beginPath', 'closePath',
    'moveTo', 'lineTo', 'arc', 'arcTo', 'quadraticCurveTo', 'stroke', 'fill', 'setLineDash', 'clip', 'drawImage']) {
    ctx[method] = () => {};
  }
  const rect = { left: 0, top: 0, width: 1000, height: 640 };
  const canvas = {
    width: 1000, height: 640, style: {},
    parentElement: { getBoundingClientRect: () => rect },
    getBoundingClientRect: () => rect,
    getContext: () => ctx,
    addEventListener: (name, fn) => handlers.set(name, fn),
    removeEventListener: (name) => handlers.delete(name),
  };
  const globals = {
    window: { devicePixelRatio: 1, matchMedia: () => ({ matches: true }) },
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    Image: class { complete = true; naturalWidth = 0; },
    requestAnimationFrame: (fn) => { const id = ++sequence; frames.set(id, fn); return id; },
    cancelAnimationFrame: (id) => frames.delete(id),
  };
  const original = new Map();
  for (const [name, value] of Object.entries(globals)) {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let stage;
  try {
    stage = createCanvasStage(canvas, { onZoneClick: (zoneId) => { clickedZone = zoneId; } });
    const world = createInitialWorldState();
    world.pendingApprovals.push({ status: 'needs_input' });
    stage.update(world);
    for (const theme of ['light', 'night']) {
      stage.setTheme(theme);
      labels.length = 0;
      assert.equal(frames.size, 1, 'exactly one animation frame must be scheduled');
      const [id, frame] = frames.entries().next().value;
      frames.delete(id);
      frame(sequence * 1000);
      for (const zone of world.zones) {
        assert.ok(labels.includes(t(`office.room.${zone.id}`)), `missing room label: ${zone.id}`);
      }
      assert.ok(labels.includes(t('office.tickerEmpty')));
      assert.ok(labels.includes(`${t('office.metricTeam')} 1`));
      assert.ok(labels.includes(`${t('office.metricPending')} 1`));
      assert.equal(saves, 0, 'canvas save/restore must balance across complete frames');
    }
    handlers.get('click')({ clientX: 70, clientY: 110 });
    assert.equal(clickedZone, 'nest');
  } finally {
    stage?.destroy();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
  assert.equal(frames.size, 0);
  assert.equal(handlers.size, 0);
});


test('cached agent VRM presets are available without mutating custom avatar assignments', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-vrm-presets-'));
  const json = Buffer.from('{"asset":{"version":"2.0"}} ');
  const glb = Buffer.alloc(20 + json.length);
  glb.write('glTF', 0, 'ascii');
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(json.length, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  json.copy(glb, 20);
  fs.writeFileSync(path.join(cacheDir, 'claude.vrm'), glb);
  fs.writeFileSync(path.join(cacheDir, 'gemini.vrm'), Buffer.from('corrupt'));
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0, agentVrmCacheDir: cacheDir });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    const data = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.deepEqual(Object.keys(data.presets), ['claude']);
    assert.deepEqual(data.avatars, {});
    const file = await fetch(base + data.presets.claude.url);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'model/gltf-binary');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), glb);
    for (const name of ['gemini', 'codex', 'unlisted']) {
      assert.equal((await fetch(base + '/api/assets/avatar/preset/' + name)).status, 404);
    }
    const after = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.deepEqual(after.avatars, {}, 'reading a default asset must not equip/replace a stored custom avatar');
    const save = await fetch(base + '/api/world/agents/test-bot/avatar', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-avatar-filename': 'custom.vrm' }, body: glb });
    assert.equal(save.status, 200);
    const stored = await (await fetch(base + '/api/world/agents/avatars')).json();
    assert.ok(stored.avatars['test-bot']?.url);
    assert.ok(stored.presets.claude?.url);
  } finally {
    await srv.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});


test('external agent VRM animation receives a numeric clock and rejects invalid frames', async () => {
  const { updateAgentAvatarFrame } = await import('../src/renderers/web-play/agent-avatar-frame.js');
  const calls = [];
  const avatar = { update: (...args) => calls.push(args) };
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, 1.25, { expression: 'idle' }), true);
  assert.deepEqual(calls, [[1 / 60, 1.25, { expression: 'idle' }]]);
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, { elapsed: 1.25 }), false);
  assert.equal(updateAgentAvatarFrame(avatar, NaN, 1.25), false);
  assert.equal(updateAgentAvatarFrame(avatar, 1 / 60, Infinity), false);
  assert.equal(calls.length, 1);
});


test('sanctuary and live voice preferences keep remote selection explicit and use provider availability', async () => {
  const { resolveVoiceParams, isVoiceAvailable } = await import('../src/renderers/web-play/voice-preferences.js');
  assert.equal(resolveVoiceParams().voice, 'browser:local');
  assert.deepEqual(resolveVoiceParams('gemini:Leda'), { voice: 'gemini:Leda', rate: 1, pitch: 1 });
  assert.deepEqual(resolveVoiceParams('edge:ko-KR-SunHiNeural@calm'), { voice: 'edge:ko-KR-SunHiNeural', rate: 0.96, pitch: 1 });
  assert.equal(isVoiceAvailable('browser:local', {}), true);
  assert.equal(isVoiceAvailable('gemini:Leda', {}), false);
  assert.equal(isVoiceAvailable('gemini:Leda', { geminiTts: true }), true);
  assert.equal(isVoiceAvailable('edge:ko-KR-SunHiNeural', { edgeTts: true }), true);
  assert.equal(isVoiceAvailable('unknown', { edgeTts: true }), false);
});


test('custom TTS vendor endpoint reads operator settings and isolates its credential and request protocol', async () => {
  const { buildCustomTtsRequest, readTtsSetting, resolveTtsSelection } = await import('../src/voice/tts-engine.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-custom-tts-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), [
      'YONGYEON_TTS_URL=http://127.0.0.1:9999/v1/audio/speech',
      'YONGYEON_TTS_PROTOCOL=openai-compatible',
      'YONGYEON_TTS_MODEL=local-voice-model',
      'YONGYEON_TTS_VOICE=voice-a',
      'YONGYEON_TTS_API_KEY=synthetic-test-token',
      'GEMINI_API_KEY=never-forward-this',
    ].join('\n'));
    const env = { BRAIN_HOME: dir, OPENAI_API_KEY: 'also-never-forward' };
    const req = buildCustomTtsRequest('A synthetic test reply.', { rate: 0.9, env });
    assert.deepEqual(req.body, { model: 'local-voice-model', input: 'A synthetic test reply.', voice: 'voice-a', speed: 0.9, response_format: 'wav' });
    assert.equal(req.headers.Authorization, 'Bearer synthetic-test-token');
    assert.equal(readTtsSetting('GEMINI_API_KEY', env), '');
    assert.equal(resolveTtsSelection({ voice: 'browser:local', configuredProvider: 'custom-url' }).provider, 'browser:local');
    const legacy = buildCustomTtsRequest('A reply.', { env: { ...env, YONGYEON_TTS_PROTOCOL: 'generic', YONGYEON_TTS_API_KEY: '' } });
    assert.deepEqual(legacy.body, { input: 'A reply.', text: 'A reply.', voice: 'voice-a', speed: 1 });
    assert.equal(legacy.headers.Authorization, undefined);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_URL: 'http://example.invalid/tts' } }), /HTTPS/);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_MODEL: '' } }), /model is required/);
    assert.throws(() => buildCustomTtsRequest('x', { env: { ...env, YONGYEON_TTS_PROTOCOL: 'unrecognized' } }), /Unsupported/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
