// tests/harness/dolls-integrity.test.ts
// Verifies Doll R1 + R2 Integrity (ROADMAP.md T01-T08, T17):
// - Mount singleton + monotonic epoch + legacy 0/1/2+ migration ambiguity gate
// - Channel patch preservation + fail-closed dedicated dispatch (no shared fallback)
// - Atomic evolution + policy-preserving belief/genome rollback
// - Fenced heartbeat lease generation + durable proactive outbox + uncertain reconcile
// - Strict autonomous JSON schema validation + event source classification & replay dedup

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import {
  DollManager,
  DollStore,
  classifyTurnCompletedEvent,
  createCoreDollTables,
  createDefaultDollGenome,
  handleTurnCompletedForDoll,
} from '../../src/modules/dolls/index.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Dolls Integrity Suite] Verifying R1+R2 (T01-T08, T17)...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-integrity-'));

  try {
    // ── T01: Mount singleton + monotonic epoch ──
    {
      const mgr = new DollManager(path.join(tmpDir, 't01.db'));
      try {
        const a = mgr.initDefaultDoll({ id: 'doll-a', name: 'Aria' });
        const ms1 = mgr.store.getMountState();
        assert.strictEqual(ms1.mountedDollId, 'doll-a');
        assert.strictEqual(ms1.ambiguous, false);
        assert.ok(ms1.mountEpoch >= 1);

        // Saving a second enabled Doll must NOT steal the singleton mount pointer
        const b = createDefaultDollGenome({ id: 'doll-b', name: 'Bora', enabled: true });
        mgr.store.saveDoll(b);
        assert.strictEqual(mgr.getMountedDoll()?.id, 'doll-a');
        assert.strictEqual(mgr.store.getMountState().mountEpoch, ms1.mountEpoch);

        // Explicit mount switches pointer & monotonically increments epoch
        const mountedB = mgr.store.mountDoll('doll-b');
        assert.ok(mountedB);
        assert.strictEqual(mountedB!.mountState.mountedDollId, 'doll-b');
        assert.strictEqual(mountedB!.mountState.mountEpoch, ms1.mountEpoch + 1);
        assert.strictEqual(mgr.getMountedDoll()?.id, 'doll-b');

        // Explicit unmount clears pointer & increments epoch again
        const unmounted = mgr.store.unmountDoll();
        assert.strictEqual(unmounted.mountedDollId, null);
        assert.strictEqual(unmounted.mountEpoch, ms1.mountEpoch + 2);
        assert.strictEqual(mgr.getMountedDoll(), null);
        assert.strictEqual(a.id, 'doll-a');
      } finally {
        mgr.close();
      }
      console.log('  ✅ T01: Mount singleton & monotonic epoch verified');
    }

    // ── T03: Channel patch-preserve + fail-closed dedicated dispatch ──
    {
      const mgr = new DollManager(path.join(tmpDir, 't03.db'));
      try {
        const g = mgr.initDefaultDoll({ id: 'chan-doll', name: 'Chani' });
        mgr.store.saveDoll({
          ...g,
          channel: {
            ...g.channel,
            interactionDensity: 'minimal',
            sendStickers: false,
            proactiveTarget: 'slack',
          },
        });

        process.env.TEST_DOLL_BOT_TOKEN = 'synthetic-token-value';
        const switched = mgr.channelBridge.configureChannel(g.id, 'dedicated', 'TEST_DOLL_BOT_TOKEN', []);
        assert.strictEqual(switched.channel.mode, 'dedicated');
        assert.strictEqual(switched.channel.interactionDensity, 'minimal');
        assert.strictEqual(switched.channel.sendStickers, false);
        assert.strictEqual(switched.channel.proactiveTarget, 'slack');

        // Fail closed when allowedChatIds is empty (no fallback to TELEGRAM_CHAT_ID or shared)
        const noTargetReceipt = await mgr.channelBridge.dispatchProactiveMessageDetailed(switched, 'Hello!');
        assert.strictEqual(noTargetReceipt.ok, false);
        assert.strictEqual(noTargetReceipt.status, 'definitively_rejected');
        assert.strictEqual(noTargetReceipt.errorCode, 'DEDICATED_TARGET_MISSING');

        // With explicit chatId, HTTP 500 -> uncertain (never silent shared fallback)
        const withTarget = mgr.channelBridge.configureChannel(g.id, 'dedicated', 'TEST_DOLL_BOT_TOKEN', ['12345']);
        const uncertainReceipt = await mgr.channelBridge.dispatchProactiveMessageDetailed(withTarget, 'Ping', {
          fetchFn: (async () => ({ ok: false, status: 503, json: async () => ({}) })) as any,
        });
        assert.strictEqual(uncertainReceipt.ok, false);
        assert.strictEqual(uncertainReceipt.status, 'uncertain');
        assert.strictEqual(uncertainReceipt.errorCode, 'HTTP_503');
      } finally {
        delete process.env.TEST_DOLL_BOT_TOKEN;
        mgr.close();
      }
      console.log('  ✅ T03: Channel patch-preserve & fail-closed dedicated dispatch verified');
    }

    // ── T04: Atomic evolution + policy-preserving belief/genome rollback ──
    {
      const mgr = new DollManager(path.join(tmpDir, 't04.db'));
      try {
        const g = mgr.initDefaultDoll({ id: 'evo-doll', name: 'Eva' });
        const cand = mgr.store.upsertBelief({
          dollId: g.id,
          category: 'interest',
          statement: 'Prefers concise deterministic audits',
          confidence: 0.9,
          evidenceCount: 3,
          origin: 'evolved',
          status: 'candidate',
        });

        const evolved = mgr.evolution.runEvolutionCycle(g.id, {
          traitDeltas: { rigor: 0.04 },
          now: new Date('2027-01-02T10:00:00Z'),
        });
        assert.strictEqual(evolved.evolved, true);
        assert.strictEqual(evolved.toVersion, g.version + 1);
        assert.strictEqual(mgr.store.getBelief(cand.id)?.status, 'active');

        // Modify live policy after evolution; rollback must preserve live channel/autonomy/enabled
        const liveAfterEvo = mgr.store.getDoll(g.id)!;
        mgr.store.saveDoll({
          ...liveAfterEvo,
          autonomy: { ...liveAfterEvo.autonomy, maxDailyAutonomousRuns: 1 },
          channel: { ...liveAfterEvo.channel, interactionDensity: 'off' },
        });

        const rb = mgr.evolution.rollbackToVersion(g.id, g.version);
        assert.strictEqual(rb.success, true);
        const restored = mgr.store.getDoll(g.id)!;
        assert.strictEqual(restored.autonomy.maxDailyAutonomousRuns, 1, 'Rollback must preserve live autonomy policy');
        assert.strictEqual(restored.channel.interactionDensity, 'off', 'Rollback must preserve live channel policy');
        assert.strictEqual(mgr.store.getBelief(cand.id)?.status, 'candidate', 'Rollback must restore belief snapshot');
      } finally {
        mgr.close();
      }
      console.log('  ✅ T04: Atomic evolution & policy-preserving rollback verified');
    }

    // ── T05 + T06: Fenced heartbeat lease + durable outbox uncertain block & reconcile ──
    {
      const mgr = new DollManager(path.join(tmpDir, 't05-06.db'));
      try {
        const g = mgr.initDefaultDoll({ id: 'lease-doll', name: 'Lia' });
        const ms = mgr.store.getMountState();

        const lease1 = mgr.store.claimHeartbeatFenced(g.id, 1000, { ttlMs: 5000, mountEpoch: ms.mountEpoch });
        assert.ok(lease1);
        assert.strictEqual(lease1!.generation, 1);
        // Contended claim before expiry fails
        assert.strictEqual(mgr.store.claimHeartbeatFenced(g.id, 2000, { ttlMs: 5000, mountEpoch: ms.mountEpoch }), null);

        // After expiry, new worker claims generation 2
        const lease2 = mgr.store.claimHeartbeatFenced(g.id, 7000, { ttlMs: 5000, mountEpoch: ms.mountEpoch });
        assert.ok(lease2);
        assert.strictEqual(lease2!.generation, 2);

        // Stale generation 1 cannot renew, is not current, and cannot release generation 2
        assert.strictEqual(mgr.store.renewHeartbeatLease(g.id, lease1!.leaseId, lease1!.generation, 7500, 5000), false);
        assert.strictEqual(mgr.store.isHeartbeatLeaseCurrent(g.id, lease1!.leaseId, lease1!.generation, ms.mountEpoch, 7500), false);
        mgr.store.releaseHeartbeat(g.id, lease1!.leaseId, lease1!.generation);
        assert.strictEqual(mgr.store.isHeartbeatLeaseCurrent(g.id, lease2!.leaseId, lease2!.generation, ms.mountEpoch, 7500), true);

        // Outbox uncertain blocks further proactive sends until reconciled
        const opKey = 'hb:lease-doll:1:2:int-1';
        mgr.store.createOutbox({
          operationKey: opKey,
          dollId: g.id,
          mountEpoch: ms.mountEpoch,
          leaseGeneration: 2,
          driveId: 'curiosity',
          channelMode: 'shared',
          target: 'telegram',
          message: 'Check this out',
          status: 'uncertain',
        });
        assert.strictEqual(mgr.store.hasUnresolvedUncertainOutbox(g.id, 'curiosity'), true);
        const rec = mgr.store.reconcileOutbox(opKey, 'confirmed', { providerMessageId: 'msg-99' });
        assert.strictEqual(rec.updated, true);
        assert.strictEqual(rec.entry?.status, 'confirmed');
        assert.strictEqual(rec.entry?.providerMessageId, 'msg-99');
        assert.strictEqual(mgr.store.hasUnresolvedUncertainOutbox(g.id, 'curiosity'), false);
      } finally {
        mgr.close();
      }
      console.log('  ✅ T05/T06: Fenced lease generations & outbox uncertain/reconcile verified');
    }

    // ── T07: Strict autonomous JSON output validation ──
    {
      const mgr = new DollManager(path.join(tmpDir, 't07.db'));
      try {
        const g = mgr.initDefaultDoll({ id: 'json-doll', name: 'Juno' });
        mgr.store.saveDoll({
          ...g,
          autonomy: { ...g.autonomy, quietHoursStart: 0, quietHoursEnd: 0, minCooldownMinutes: 0 },
        });
        const tick = await mgr.heartbeat.tick({
          force: true,
          now: new Date('2027-01-02T12:00:00Z'),
          runner: {
            async run() {
              return { output: 'not-valid-json-output', stats: { tokens: 12 } };
            },
          },
        });
        assert.strictEqual(tick.executed, true);
        assert.strictEqual(tick.failed, true);
        assert.strictEqual(tick.sharedWithUser, false);
      } finally {
        mgr.close();
      }
      console.log('  ✅ T07: Malformed autonomous JSON fails closed without false completion');
    }

    // ── T08: Event source classification & replay deduplication ──
    {
      assert.strictEqual(classifyTurnCompletedEvent({ interrupted: true } as any), 'ignored');
      assert.strictEqual(classifyTurnCompletedEvent({ session: { context: { unattendedDoll: true } } } as any), 'autonomous_doll');
      assert.strictEqual(classifyTurnCompletedEvent({ sessionId: 'saas_tenant_1' } as any), 'non_owner');
      assert.strictEqual(classifyTurnCompletedEvent({ sessionId: 'cron-daily-1' } as any), 'background_task');
      assert.strictEqual(classifyTurnCompletedEvent({ sessionId: 'main-chat', isSuccess: true } as any), 'owner_interaction');

      const mgr = new DollManager(path.join(tmpDir, 't08.db'));
      try {
        const g = mgr.initDefaultDoll({ id: 'ev-doll', name: 'Evi' });
        const beforeAttach = mgr.store.getState(g.id).attachment;

        // Non-owner & background must not bump owner attachment
        const bgRes = handleTurnCompletedForDoll(mgr, { sessionId: 'cron-job-1', isSuccess: true, isConversational: false } as any);
        assert.strictEqual(bgRes.sourceClass, 'background_task');
        assert.strictEqual(mgr.store.getState(g.id).attachment, beforeAttach);

        // Owner interaction bumps attachment once; replaying same turnId is deduplicated
        const first = handleTurnCompletedForDoll(mgr, {
          turnId: 'turn-abc-1',
          sessionId: 'cli-owner',
          isSuccess: true,
          isConversational: true,
        } as any);
        assert.strictEqual(first.applied, true);
        const afterFirst = mgr.store.getState(g.id).attachment;
        assert.ok(afterFirst >= beforeAttach);

        const replay = handleTurnCompletedForDoll(mgr, {
          turnId: 'turn-abc-1',
          sessionId: 'cli-owner',
          isSuccess: true,
          isConversational: true,
        } as any);
        assert.strictEqual(replay.applied, false);
        assert.strictEqual(replay.deduplicated, true);
        assert.strictEqual(mgr.store.getState(g.id).attachment, afterFirst);
      } finally {
        mgr.close();
      }
      console.log('  ✅ T08: Event source classification & turn replay dedup verified');
    }

    // ── T17: Legacy DB migration (0 / 1 / 2+ enabled dolls) ──
    {
      const ambigPath = path.join(tmpDir, 't17-ambig.db');
      const rawDb = new Database(ambigPath);
      createCoreDollTables(rawDb);
      const d1 = createDefaultDollGenome({ id: 'legacy-a', name: 'Legacy A', enabled: true });
      const d2 = createDefaultDollGenome({ id: 'legacy-b', name: 'Legacy B', enabled: true });
      const nowIso = new Date().toISOString();
      rawDb.prepare('INSERT INTO dolls (id, version, enabled, genome_json, updated_at) VALUES (?, ?, 1, ?, ?)').run(d1.id, 1, JSON.stringify(d1), nowIso);
      rawDb.prepare('INSERT INTO dolls (id, version, enabled, genome_json, updated_at) VALUES (?, ?, 1, ?, ?)').run(d2.id, 1, JSON.stringify(d2), nowIso);
      rawDb.close();

      const mgr = new DollManager(ambigPath);
      try {
        const ms = mgr.store.getMountState();
        assert.strictEqual(ms.ambiguous, true);
        assert.strictEqual(ms.mountedDollId, null);
        assert.strictEqual(ms.ambiguousCandidateIds.length, 2);
        assert.strictEqual(mgr.getMountedDoll(), null);

        // Heartbeat & evolution must block while ambiguous
        const hb = await mgr.heartbeat.tick({ force: true });
        assert.strictEqual(hb.executed, false);
        assert.strictEqual(hb.skippedReason, 'mount_ambiguous');

        const evo = mgr.evolution.runEvolutionCycle('legacy-a');
        assert.strictEqual(evo.evolved, false);
        assert.strictEqual(evo.skippedReason, 'mount_ambiguous');

        // Explicit mount resolves ambiguity without deleting other candidate
        const resolved = mgr.store.mountDoll('legacy-a');
        assert.ok(resolved);
        assert.strictEqual(resolved!.mountState.ambiguous, false);
        assert.strictEqual(resolved!.mountState.mountedDollId, 'legacy-a');
        assert.ok(mgr.store.getDoll('legacy-b'), 'Unselected legacy candidate must be preserved');
      } finally {
        mgr.close();
      }
      console.log('  ✅ T17: Legacy multi-enabled migration ambiguity gate & resolution verified');
    }

    console.log('\n🎉 All Dolls R1+R2 integrity tests passed!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ Dolls Integrity Suite failed:', err);
  process.exit(1);
});
