// apps/yongyeon/tests/office-botrole-p3.test.mjs
// Phase 3 verification: BotRole 2D/3D office projection, honest offline reconciliation,
// proactive outbox deduplication, incognito guard, and deterministic Doll event choreography.

import test from 'node:test';
import assert from 'node:assert/strict';

import { YongyeonKernel } from '../src/kernel/world-kernel.js';
import { normalizeBotRoles } from '../src/bridge/bot-role-normalizer.js';
import { projectBrainSnapshotToActions, reconcileOfflineBotRoles } from '../src/embodiment/mapper.js';
import { buildOfficeProjection } from '../src/embodiment/office-projection.js';
import { resolveDollEventChoreography } from '../src/embodiment/choreography.js';
import { createBridgeLifecycle } from '../src/server/bridge-lifecycle.js';

function createKernel() {
  return new YongyeonKernel({ dbPath: ':memory:', seedOptions: { seed: 42 } });
}

test('normalizeBotRoles honors publicAlias and purpose and strips secrets/paths', () => {
  const roles = normalizeBotRoles([
    {
      botId: 'ops-bot',
      publicAlias: 'Ops Guardian',
      purpose: 'Monitor prod alerts at C:\\Users\\me\\secret\\file.env',
      status: 'active',
      audienceKind: 'team',
      allowedTools: ['shell', 'git'],
    },
  ]);
  assert.equal(roles.length, 1);
  assert.equal(roles[0].name, 'Ops Guardian');
  assert.equal(roles[0].displayName, 'Ops Guardian');
  assert.equal(roles[0].provenance, 'brain-bot-role');
  assert.ok(!roles[0].purpose.includes('C:\\Users\\'));
  assert.ok(roles[0].purpose.includes('[local-path]'));
});

test('projectBrainSnapshotToActions projects BotRoles idempotently and removes archived roles', () => {
  const kernel = createKernel();
  const snap = {
    mode: 'brain-api',
    botRoles: [
      { id: 'ops-bot', displayName: 'Ops Guardian', purpose: 'Monitor alerts', status: 'active', audienceKind: 'team', allowedTools: ['git'] },
      { id: 'helper-bot', displayName: 'Public Helper', purpose: 'Answer questions', status: 'active', audienceKind: 'public_community', allowedTools: [] },
      { id: 'old-bot', displayName: 'Old Bot', purpose: 'Retired', status: 'archived', audienceKind: 'owner', allowedTools: [] },
    ],
    botBindings: [{ id: 'b1', botId: 'ops-bot', connectionId: 'c1', channel: 'telegram', status: 'active' }],
    connectionsHealth: [{ connectionId: 'c1', platform: 'telegram', status: 'healthy', healthy: true }],
    botBudgets: {
      globalDailyLimit: 500000,
      globalDailyUsed: 1200,
      roles: [{ botId: 'ops-bot', dailyTokensUsed: 500, dailyTokenLimit: 20000, dailyRunsUsed: 2, dailyRunLimit: 50 }],
    },
    companion: { enabled: true, openingStyle: 'concise', incognitoDefault: false },
  };

  const firstActions = projectBrainSnapshotToActions(kernel.getState(), snap);
  for (const act of firstActions) {
    const res = kernel.act(act);
    assert.equal(res.ok, true, `Action failed: ${JSON.stringify(act)} -> ${res.violations}`);
  }

  const ops = kernel.getState().entities.find((e) => e.id === 'ops-bot');
  const helper = kernel.getState().entities.find((e) => e.id === 'helper-bot');
  const old = kernel.getState().entities.find((e) => e.id === 'old-bot');
  assert.ok(ops, 'ops-bot should be projected');
  assert.equal(ops.provenance, 'brain-bot-role');
  assert.equal(ops.zoneId, 'observatory');
  assert.equal(ops.state.role, 'operator');
  assert.equal(ops.state.status, 'idle');
  assert.equal(ops.state.budgetUsed, 500);
  assert.equal(ops.state.budgetLimit, 20000);
  assert.equal(ops.state.connectionHealthy, true);
  assert.ok(helper);
  assert.equal(helper.zoneId, 'courtyard');
  assert.equal(old, undefined, 'archived BotRole must not be projected');
  assert.deepEqual(kernel.getState().companion, { enabled: true, openingStyle: 'concise', incognitoDefault: false });

  // Second pass with identical snapshot must emit 0 actions
  const secondActions = projectBrainSnapshotToActions(kernel.getState(), snap);
  assert.equal(secondActions.length, 0, `Expected idempotent 0 actions, got ${secondActions.length}`);

  // Remove helper-bot from upstream list -> emits remove_bot
  const trimmedActions = projectBrainSnapshotToActions(kernel.getState(), {
    ...snap,
    botRoles: [snap.botRoles[0]],
  });
  assert.equal(trimmedActions.some((a) => a.type === 'remove_bot' && a.botId === 'helper-bot'), true);
  for (const act of trimmedActions) kernel.act(act);
  assert.equal(kernel.getState().entities.find((e) => e.id === 'helper-bot'), undefined);
});

test('offline reconciliation clears fake working status and office projection reports offline', () => {
  const kernel = createKernel();
  kernel.act({
    type: 'register_bot',
    actorId: 'system',
    botId: 'ops-bot',
    name: 'Ops Bot',
    zoneId: 'observatory',
    role: 'operator',
    provenance: 'brain-bot-role',
    status: 'working',
    currentTask: 'Active job',
  });

  const offlineActs = reconcileOfflineBotRoles(kernel.getState());
  assert.equal(offlineActs.length, 1);
  assert.equal(offlineActs[0].status, 'offline');
  assert.equal(offlineActs[0].currentTask, null);
  assert.equal(kernel.act(offlineActs[0]).ok, true);

  const opsAfter = kernel.getState().entities.find((e) => e.id === 'ops-bot');
  assert.equal(opsAfter.state.status, 'offline');
  assert.equal(opsAfter.state.currentTask, null);

  // Also check buildOfficeProjection forces liveStatus='offline' when stale or standalone
  const officeOffline = buildOfficeProjection({
    worldState: kernel.getState(),
    bridgeStatus: { mode: 'standalone', lastSyncedAt: null },
    botRoles: [{ id: 'ops-bot', displayName: 'Ops Bot', status: 'active', audienceKind: 'team', allowedTools: [] }],
  });
  assert.equal(officeOffline.botRoles.length, 1);
  assert.equal(officeOffline.botRoles[0].liveStatus, 'offline');
  assert.equal(officeOffline.botRoles[0].provenance, 'brain-bot-role');

  const officeStale = buildOfficeProjection({
    worldState: kernel.getState(),
    bridgeStatus: { mode: 'brain-api', lastSyncedAt: new Date(Date.now() - 120_000).toISOString() },
    botRoles: [{ id: 'ops-bot', displayName: 'Ops Bot', status: 'active', audienceKind: 'team', allowedTools: [] }],
    nowMs: Date.now(),
  });
  assert.equal(officeStale.stale, true);
  assert.equal(officeStale.botRoles[0].liveStatus, 'offline');
});

test('proactive outbox cards deduplicate and incognito events never leak', () => {
  const kernel = createKernel();
  const snap = {
    mode: 'brain-api',
    proactiveOutbox: [
      { id: 'op1', operationKey: 'op1', botId: 'ops-bot', status: 'confirmed', channel: 'telegram', summary: 'Deploy finished cleanly' },
      { id: 'op2', operationKey: 'op2', botId: 'ops-bot', status: 'confirmed', channel: 'telegram', summary: 'SECRET INCOGNITO', incognito: true },
    ],
    companion: { enabled: true, openingStyle: 'warm', incognitoDefault: true },
  };
  const acts = projectBrainSnapshotToActions(kernel.getState(), snap);
  for (const act of acts) assert.equal(kernel.act(act).ok, true);

  const cards = kernel.getState().feedCards.filter((c) => c.kind === 'proactive');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].meta.botId, 'ops-bot');
  assert.ok(!JSON.stringify(kernel.getState().feedCards).includes('SECRET INCOGNITO'));

  // Re-running emits 0 duplicate proactive cards
  const second = projectBrainSnapshotToActions(kernel.getState(), snap).filter((a) => a.type === 'record_card');
  assert.equal(second.length, 0);
});

test('resolveDollEventChoreography and bridge-lifecycle drive deterministic choreography & collab beams', () => {
  const failChoreo = resolveDollEventChoreography('doll_activity', { event: 'heartbeat_failed', summary: 'Error' });
  assert.equal(failChoreo.targetZoneId, 'nest');
  assert.equal(failChoreo.expression, 'resting');
  assert.equal(failChoreo.bubbleText, null);

  const craftChoreo = resolveDollEventChoreography('doll_activity', {
    event: 'heartbeat_completed',
    driveId: 'craft',
    sharedWithUser: true,
    summary: 'Built a lantern note',
  });
  assert.equal(craftChoreo.targetZoneId, 'craft');
  assert.equal(craftChoreo.expression, 'success');
  assert.equal(craftChoreo.emote, 'sparkle');
  assert.equal(craftChoreo.bubbleText, 'Built a lantern note');

  const incognitoChoreo = resolveDollEventChoreography('bot_proactive', {
    botId: 'ops-bot',
    summary: 'Private DM note',
    incognito: true,
  });
  assert.equal(incognitoChoreo.bubbleText, null);
  assert.deepEqual(incognitoChoreo.collabBeam, { fromId: 'ops-bot', toId: 'aria', kind: 'result_reported' });

  const kernel = createKernel();
  kernel.act({
    type: 'register_bot',
    actorId: 'system',
    botId: 'ops-bot',
    name: 'Ops Bot',
    zoneId: 'observatory',
    role: 'operator',
    provenance: 'brain-bot-role',
  });

  const emitted = [];
  const recordedBriefings = [];
  const lifecycle = createBridgeLifecycle(
    {
      kernel,
      bridge: { syncIntoKernel: async () => ({}), startEventStream: () => {}, stopEventStream: () => {} },
      broadcast: (event, data) => emitted.push({ event, data }),
      recordMobileBriefingEvent: (ev) => recordedBriefings.push(ev),
      getLastUserActivityAt: () => Date.now(),
      nextAmbientStepIndex: () => 1,
    },
    { enableBrainBridge: false, syncIntervalMs: 0, ambientIntervalMs: 0 }
  );

  lifecycle.handleLiveBrainEvent('doll_activity', {
    event: 'heartbeat_completed',
    driveId: 'curiosity',
    sharedWithUser: false,
    summary: 'Explored archive notes',
  });
  assert.equal(kernel.getState().entities.find((e) => e.id === 'aria').zoneId, 'archive');
  assert.ok(emitted.some((e) => e.event === 'choreography' && e.data.zoneId === 'archive'));

  lifecycle.handleLiveBrainEvent('bot_proactive', {
    botId: 'ops-bot',
    summary: 'All pipelines green',
    status: 'confirmed',
  });
  assert.ok(emitted.some((e) => e.event === 'collab' && e.data.fromId === 'ops-bot' && e.data.toId === 'aria' && e.data.worldLocal === false));
  assert.ok(emitted.some((e) => e.event === 'character_react' && e.data.botId === 'ops-bot'));

  // Incognito proactive event must NOT be recorded in mobile briefing log or leak bubbleText
  const beforeLen = recordedBriefings.length;
  lifecycle.handleLiveBrainEvent('bot_proactive', {
    botId: 'ops-bot',
    summary: 'Hidden incognito ping',
    incognito: true,
  });
  assert.equal(recordedBriefings.length, beforeLen);
});
