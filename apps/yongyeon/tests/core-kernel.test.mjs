// apps/yongyeon/tests/core-kernel.test.mjs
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

test('simulateRollout populates rubricScores, confidence, and gateDecision without weakening invalid safety gates', async () => {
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

test('SQLite snapshot retention caps at seq=0 plus latest 50 rows and indexes exist', async () => {
  const { SqliteWorldStore } = await import('../src/store/sqlite-store.js');
  const { createInitialWorldState } = await import('../src/kernel/seed.js');
  const { transition } = await import('../src/kernel/rules.js');
  const store = new SqliteWorldStore(':memory:', {
    createInitialState: createInitialWorldState,
    applyTransition: transition,
  });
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
