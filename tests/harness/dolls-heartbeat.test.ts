// tests/harness/dolls-heartbeat.test.ts
// Verifies Doll-2: Pluggable Drives (curiosity/care/craft/order), Quiet Hours, Token/Run Caps, Backoff & Isolated PathGuard

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import pathGuard from '../../src/guards/path-guard.js';
import { DollManager, isInQuietHours } from '../../src/modules/dolls/index.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Dolls Heartbeat Suite] Verifying Pluggable Drives, Guardrails & Isolated Workspace...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-hb-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = tmpDir;

  const manager = new DollManager(path.join(tmpDir, 'dolls.db'));
  try {
    const genome = manager.initDefaultDoll({ name: 'Aria' });
    genome.autonomy.timezone = 'UTC';
    genome.autonomy.quietHours = { start: 23, end: 8 };
    genome.autonomy.maxDailyAutonomousRuns = 2;
    genome.autonomy.dailyTokenBudget = 500;
    genome.autonomy.maxUnansweredPings = 1;
    manager.store.saveDoll(genome);

    // 1. Quiet Hours wrap-around check
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T23:30:00Z'), { start: 23, end: 8 }, 'UTC'), true);
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T07:59:00Z'), { start: 23, end: 8 }, 'UTC'), true);
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T14:00:00Z'), { start: 23, end: 8 }, 'UTC'), false);
    console.log('  ✅ 1. Wrap-around Quiet Hours calculation verified');

    // 2. Pluggable Drive Enable/Disable & Weight Scoring
    const dryCare = await manager.tickHeartbeatIfDueAsync({
      force: true,
      dryRun: true,
      now: new Date('2026-12-03T14:00:00Z'),
    });
    assert.strictEqual(dryCare.dryRun, true);
    assert.ok(dryCare.selectedDrive, 'Dry-run must select highest scoring eligible drive');

    // Disable curiosity and raise craft weight above all others
    manager.updateDriveConfig(genome.id, 'curiosity', { enabled: false });
    manager.updateDriveConfig(genome.id, 'care', { enabled: false });
    manager.updateDriveConfig(genome.id, 'order', { weight: 0.1 });
    manager.updateDriveConfig(genome.id, 'craft', { enabled: true, weight: 0.99 });

    const dryCraft = await manager.tickHeartbeatIfDueAsync({
      force: true,
      dryRun: true,
      now: new Date('2026-12-03T14:00:00Z'),
    });
    assert.strictEqual(dryCraft.selectedDrive, 'craft', 'Drive registry must respect disabled drives and weight ranking');
    console.log('  ✅ 2. Pluggable drive enable/disable & weight-based ranking verified');

    // 3. Quiet Hours suppresses proactive ping while still executing & journaling inside isolated Doll workspace
    let pingCount = 0;
    let observedWorkspace = '';
    const quietRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T02:00:00Z'), // Inside 23..8 Quiet Hours UTC
      runner: {
        run: async (sess) => {
          observedWorkspace = pathGuard.getWorkspaceRoot();
          assert.strictEqual(sess.context?.unattendedDoll, true);
          return {
            output: JSON.stringify({
              summary: 'Quiet nocturnal sketch drafted in Doll workspace.',
              shareWithUser: true,
              shareMessage: 'Good late night!',
              artifacts: ['notes/sketch.md'],
            }),
            stats: { tokens: 120, apiCalls: 1 },
          };
        },
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(quietRes.executed, true);
    assert.strictEqual(quietRes.sharedWithUser, false, 'Quiet Hours must block proactive user ping');
    assert.strictEqual(pingCount, 0, 'Dispatcher must not fire during Quiet Hours');
    assert.ok(
      observedWorkspace.endsWith(path.join('dolls', 'aria', 'workspace')),
      `Heartbeat execution must bind PathGuard workspaceRoot to isolated Doll workspace, got: ${observedWorkspace}`
    );
    const journalAfterQuiet = manager.store.listJournal(genome.id, 5);
    assert.strictEqual(journalAfterQuiet.length, 1, 'Journal entry must be recorded');
    console.log('  ✅ 3. Quiet Hours ping block, journal persistence & isolated Doll PathGuard binding verified');

    // 4. Non-quiet Hours ping + maxUnansweredPings backoff + dailyRunCap enforcement
    manager.updateDriveConfig(genome.id, 'curiosity', { enabled: true, weight: 0.95, cooldownMinutes: 0 });
    const dayRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T15:00:00Z'), // Outside Quiet Hours
      runner: {
        run: async () => ({
          output: JSON.stringify({
            summary: 'Found an interesting article to share.',
            shareWithUser: true,
            shareMessage: 'Hey, I found something neat while exploring!',
          }),
          stats: { tokens: 150, apiCalls: 1 },
        }),
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(dayRes.executed, true);
    assert.strictEqual(dayRes.sharedWithUser, true, 'Daytime eligible run must dispatch proactive message');
    assert.strictEqual(pingCount, 1);

    // Next run hits maxDailyAutonomousRuns = 2
    const cappedRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T16:00:00Z'),
    });
    assert.strictEqual(cappedRes.executed, false);
    assert.strictEqual(cappedRes.skippedReason, 'daily_run_cap_reached');

    // Increase maxDailyAutonomousRuns, verify unansweredPingCount backoff blocks second ping before user replies
    const g2 = manager.store.getDoll(genome.id)!;
    g2.autonomy.maxDailyAutonomousRuns = 5;
    manager.store.saveDoll(g2);
    const backoffRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T17:00:00Z'),
      runner: {
        run: async () => ({
          output: JSON.stringify({ summary: 'Quiet follow-up', shareWithUser: true, shareMessage: 'Second ping' }),
          stats: { tokens: 50, apiCalls: 1 },
        }),
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(backoffRes.executed, true);
    assert.strictEqual(backoffRes.sharedWithUser, false, 'unansweredPingCount backoff must suppress spam');
    assert.strictEqual(pingCount, 1);

    // Daily token budget exhaustion check
    const st = manager.store.getState(genome.id, new Date('2026-12-03T17:00:00Z'));
    st.dailyTokensUsed = g2.autonomy.dailyTokenBudget;
    manager.store.saveState(st);
    const budgetBlocked = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T18:00:00Z'),
    });
    assert.strictEqual(budgetBlocked.executed, false);
    assert.strictEqual(budgetBlocked.skippedReason, 'daily_token_budget_exhausted');
    console.log('  ✅ 4. Daytime dispatch, unansweredPingCount backoff, daily run cap & token budget verified');

    console.log('\n🎉 [Success] Dolls Heartbeat Suite passed cleanly!');
  } finally {
    manager.store.close();
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Dolls Heartbeat test failed:', err);
  process.exit(1);
});
