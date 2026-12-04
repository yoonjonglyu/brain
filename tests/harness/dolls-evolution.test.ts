// tests/harness/dolls-evolution.test.ts
// Verifies Doll-3: Bounded Trait Drift (<=0.03), Evidence-Gated Beliefs, Anchor HITL Lock, Rollback & Switchable ChannelBridge

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DollManager,
  ERR_DOLL_RAW_SECRET_FORBIDDEN,
  MAX_TRAIT_DELTA,
  TRAIT_MAX,
} from '../../src/modules/dolls/index.js';
import { globalEventBus } from '../../src/kernel/event-bus.js';
import type { DollActivityPayload } from '../../src/kernel/events.js';
import { buildDashboardOverview } from '../../src/server/routes/dashboard-routes.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Dolls Evolution & Channel Suite] Verifying Bounded Evolution, HITL Anchor, Rollback & ChannelBridge...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-evo-'));
  const manager = new DollManager(path.join(tmpDir, 'dolls.db'));

  try {
    const activityEvents: DollActivityPayload[] = [];
    const onDollActivity = (payload: DollActivityPayload) => {
      if (payload) activityEvents.push(payload);
    };
    globalEventBus.on<DollActivityPayload>('doll:activity', onDollActivity);

    const g0 = manager.initDefaultDoll({ name: 'Aria' });
    const initialCuriosity = g0.traits.curiosity;

    // 1. Evidence-gated belief promotion (needs >= 3 occurrences)
    const ev1 = manager.recordBeliefEvidence('interest', 'Prefers crisp architectural diagrams', g0.id);
    assert.strictEqual(ev1.status, 'candidate');
    assert.strictEqual(ev1.evidenceCount, 1);

    manager.recordBeliefEvidence('interest', 'prefers crisp architectural diagrams', g0.id); // case-insensitive accumulate
    const notYet = manager.runEvolutionCycle(g0.id, { force: true });
    assert.strictEqual(notYet.evolved, false, 'Belief with evidenceCount=2 must NOT auto-promote yet');

    manager.recordBeliefEvidence('interest', 'Prefers crisp architectural diagrams', g0.id); // evidenceCount = 3

    // 2. Bounded Trait Drift (request +0.50, must clamp strictly to +MAX_TRAIT_DELTA = +0.03)
    const evo1 = manager.runEvolutionCycle(g0.id, {
      force: true,
      now: new Date('2026-12-03T10:00:00Z'),
      traitDeltas: { curiosity: 0.5 },
    });
    assert.strictEqual(evo1.evolved, true);
    assert.strictEqual(evo1.fromVersion, 1);
    assert.strictEqual(evo1.toVersion, 2);
    assert.strictEqual(evo1.promotedBeliefs.length, 1);
    assert.strictEqual(evo1.promotedBeliefs[0].status, 'active');

    const gAfterEvo1 = manager.store.getDoll(g0.id)!;
    const actualDelta = Number((gAfterEvo1.traits.curiosity - initialCuriosity).toFixed(4));
    assert.strictEqual(actualDelta, MAX_TRAIT_DELTA, `Trait delta must be clamped to +${MAX_TRAIT_DELTA}`);
    assert.ok(gAfterEvo1.traits.curiosity <= TRAIT_MAX);

    // 24h reflection window cooldown check when force !== true
    const blockedWindow = manager.runEvolutionCycle(g0.id, {
      force: false,
      now: new Date('2026-12-03T14:00:00Z'), // Only 4h elapsed
      traitDeltas: { warmth: 0.02 },
    });
    assert.strictEqual(blockedWindow.evolved, false);
    assert.strictEqual(blockedWindow.skippedReason, 'reflection_window_not_elapsed');
    console.log('  ✅ 1 & 2. Bounded trait drift (<=0.03), evidence-gated belief promotion & 24h window verified');

    // 3. Anchor HITL Gate (cannot mutate Anchor automatically without human approval)
    const proposal = manager.evolution.proposeAnchorPrinciple(g0.id, 'Always summarize risk before proposing irreversible changes.');
    assert.strictEqual(proposal.status, 'pending_hitl');

    const autoEvoAttempt = manager.runEvolutionCycle(g0.id, { force: true, now: new Date('2026-12-05T10:00:00Z') });
    assert.strictEqual(autoEvoAttempt.evolved, false, 'pending_hitl anchor proposal must NOT auto-promote in runEvolutionCycle');
    assert.strictEqual(manager.store.getDoll(g0.id)!.anchor.nonNegotiablePrinciples.length, 2);

    const hitlApproved = manager.evolution.approveAnchorPrinciple(g0.id, proposal.id, 'tester');
    assert.strictEqual(hitlApproved.success, true);
    assert.strictEqual(hitlApproved.genome!.anchor.nonNegotiablePrinciples.length, 3);
    assert.strictEqual(hitlApproved.genome!.anchor.nonNegotiablePrinciples[2].locked, true);
    console.log('  ✅ 3. Anchor principle HITL lock & approval promotion verified');

    // 4. Snapshot Rollback
    const rb = manager.evolution.rollback(g0.id, 1);
    assert.strictEqual(rb.success, true);
    const rolledGenome = manager.store.getDoll(g0.id)!;
    assert.strictEqual(rolledGenome.traits.curiosity, initialCuriosity, 'Rollback to v1 must restore initial trait vector');
    assert.strictEqual(rolledGenome.anchor.nonNegotiablePrinciples.length, 2, 'Rollback to v1 must restore initial anchor principles');
    console.log('  ✅ 4. Genome snapshot creation & rollback verified');

    // 5. Switchable ChannelBridge (shared <-> dedicated) + Raw Secret Guard
    assert.throws(
      () =>
        manager.channelBridge.setChannelMode(g0.id, 'dedicated', {
          botTokenEnvKey: '123456:ABC-DEF-RAW-TELEGRAM-TOKEN',
        }),
      (err: any) => err?.code === ERR_DOLL_RAW_SECRET_FORBIDDEN,
      'ChannelBridge must reject raw bot tokens instead of .env key names'
    );

    const prevTokenEnv = process.env.TEST_DOLL_BOT_TOKEN;
    try {
      process.env.TEST_DOLL_BOT_TOKEN = 'mock-env-secret-value';
      const dedicatedGenome = manager.channelBridge.setChannelMode(g0.id, 'dedicated', {
        botTokenEnvKey: 'TEST_DOLL_BOT_TOKEN',
        allowedChatIds: ['9990001'],
      });
      assert.strictEqual(dedicatedGenome.channel.mode, 'dedicated');
      assert.strictEqual(dedicatedGenome.channel.botTokenEnvKey, 'TEST_DOLL_BOT_TOKEN');
      assert.strictEqual(manager.channelBridge.resolveDedicatedBotToken(dedicatedGenome), 'mock-env-secret-value');
      assert.ok(
        !JSON.stringify(dedicatedGenome).includes('mock-env-secret-value'),
        'Persisted genome JSON must never contain raw secret value'
      );

      const sharedBack = manager.channelBridge.setChannelMode(g0.id, 'shared');
      assert.strictEqual(sharedBack.channel.mode, 'shared');
      assert.strictEqual(sharedBack.channel.botTokenEnvKey, null);
    } finally {
      if (prevTokenEnv === undefined) delete process.env.TEST_DOLL_BOT_TOKEN;
      else process.env.TEST_DOLL_BOT_TOKEN = prevTokenEnv;
    }
    console.log('  ✅ 5. Switchable shared <-> dedicated ChannelBridge & zero-secret persistence verified');

    // 6. Doll-4 Live EventBus Telemetry (evolved, anchor_approved, rolled_back) & Overview Safety
    const recordedKinds = activityEvents.map((e) => e.event);
    assert.ok(recordedKinds.includes('evolved'), 'runEvolutionCycle must emit doll:activity(evolved)');
    assert.ok(recordedKinds.includes('anchor_approved'), 'approveAnchorPrinciple must emit doll:activity(anchor_approved)');
    assert.ok(recordedKinds.includes('rolled_back'), 'rollback must emit doll:activity(rolled_back)');
    globalEventBus.off('doll:activity', onDollActivity);

    const overview = buildDashboardOverview();
    assert.ok(overview.doll && typeof overview.doll.mounted === 'boolean', 'buildDashboardOverview() must expose doll summary');
    console.log('  ✅ 6. Doll-4 live doll:activity event emissions & dashboard overview summary verified');

    console.log('\n🎉 [Success] Dolls Evolution & Channel Suite passed cleanly!');
  } finally {
    manager.store.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Dolls Evolution test failed:', err);
  process.exit(1);
});
