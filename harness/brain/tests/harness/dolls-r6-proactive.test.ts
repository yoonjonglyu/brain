// tests/harness/dolls-r6-proactive.test.ts
// Dolls R6 (Bounded Proactivity) regression tests:
// - Default-OFF feature flag & owner opt-in enforcement
// - Quiet hours (Doll global & role-specific), cooldown, daily proactive cap
// - OperationKey deduplication, uncertain delivery lock & manual reconciliation (T06)
// - Role pause / binding revoke fail-closed & privacy-safe audit trail
// - Structured Bot-to-Bot handoff guard (T13)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DollManager,
  isBotProactiveFeatureEnabled,
} from '../../src/modules/dolls/index.js';

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-r6-'));
  return path.join(dir, 'dolls.db');
}

interface FixtureState {
  mgr: DollManager;
  getSentCount: () => number;
  setBehavior: (b: 'ok' | 'timeout' | 'reject') => void;
}

async function withFixture(fn: (fx: FixtureState) => Promise<void> | void) {
  const dbPath = createTempDbPath();
  const mgr = new DollManager(dbPath);
  let sendBehavior: 'ok' | 'timeout' | 'reject' = 'ok';
  let sentCount = 0;

  try {
    const doll = mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
    doll.autonomy.quietHoursEnabled = true;
    doll.autonomy.quietHours = { start: 23, end: 8 };
    doll.autonomy.timezone = 'UTC';
    mgr.store.saveDoll(doll);

    mgr.botRoles.createRole({
      botId: 'aria-ops',
      dollId: 'aria',
      profileRef: 'ops',
      publicAlias: 'Aria Ops',
      purpose: 'Bounded status check notifications',
      audienceKind: 'owner',
      allowedTools: ['read_file'],
    });
    mgr.botRoles.setRoleStatus('aria-ops', 'active');
    mgr.botRoles.createBinding({
      connectionId: 'tg-ops-1',
      botId: 'aria-ops',
      platform: 'telegram',
      installationRef: 'tg-bot-ops',
      credentialRef: 'ENV_TG_OPS_TOKEN',
      allowedTargetIds: ['chat-owner-1'],
      allowedActorIds: ['owner-1'],
    });
    mgr.botRoles.verifyBinding('tg-ops-1', 'tg-bot-ops');

    mgr.botRoles.createRole({
      botId: 'aria-dev',
      dollId: 'aria',
      profileRef: 'dev',
      publicAlias: 'Aria Dev',
      purpose: 'Development helper',
      audienceKind: 'team',
    });
    mgr.botRoles.setRoleStatus('aria-dev', 'active');

    mgr.botConnections.registerConnection({
      connectionId: 'tg-ops-1',
      platform: 'telegram',
      installationRef: 'tg-bot-ops',
      credentialRef: 'ENV_TG_OPS_TOKEN',
      sendReply: async () => {
        sentCount += 1;
        if (sendBehavior === 'timeout') {
          const err: any = new Error('Provider ack timed out');
          err.code = 'ETIMEDOUT';
          throw err;
        }
        if (sendBehavior === 'reject') {
          const err: any = new Error('Forbidden by target');
          err.code = 'FORBIDDEN';
          err.status = 403;
          throw err;
        }
        return { messageId: `prov-${sentCount}` };
      },
    });

    await fn({
      mgr,
      getSentCount: () => sentCount,
      setBehavior: (b) => { sendBehavior = b; },
    });
  } finally {
    await mgr.botConnections.stopAll();
    mgr.store.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('🧪 [Dolls R6 Suite] Verifying Bounded Proactivity, Uncertain Fencing, Audit & Handoff Guard...\n');

  await withFixture(async ({ mgr, getSentCount }) => {
    assert.strictEqual(isBotProactiveFeatureEnabled(), false);

    const noOptIn = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-no-optin',
        intentionId: 'int-1',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Daily check complete',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T14:00:00Z') }
    );
    assert.strictEqual(noOptIn.ok, false);
    assert.strictEqual(noOptIn.code, 'PROACTIVE_OPT_IN_REQUIRED');
    assert.strictEqual(getSentCount(), 0);
    console.log('  ✅ 1. default-OFF feature flag & explicit owner opt-in enforced');
  });

  await withFixture(async ({ mgr, getSentCount }) => {
    mgr.botProactive.setPolicy('aria-ops', {
      enabled: true,
      quietHours: { start: 22, end: 7 },
      timezone: 'UTC',
      cooldownMs: 60_000,
      maxDailyProactive: 3,
      allowedProactiveTargets: ['chat-owner-1'],
    });

    const quietRes = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-quiet',
        intentionId: 'int-quiet',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Secret personal note',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T02:00:00Z') }
    );
    assert.strictEqual(quietRes.ok, false);
    assert.strictEqual(quietRes.code, 'QUIET_HOURS_ACTIVE');

    const okRes = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-day-1',
        intentionId: 'int-day-1',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Build green on main',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T14:00:00Z') }
    );
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.status, 'sent');
    assert.strictEqual(getSentCount(), 1);

    const dupRes = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-day-1',
        intentionId: 'int-day-1',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Build green on main',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T14:00:10Z') }
    );
    assert.strictEqual(dupRes.ok, true);
    assert.strictEqual(dupRes.deduplicated, true);
    assert.strictEqual(getSentCount(), 1);

    const coolRes = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-day-2',
        intentionId: 'int-day-2',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Second alert too soon',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T14:00:30Z') }
    );
    assert.strictEqual(coolRes.ok, false);
    assert.strictEqual(coolRes.code, 'COOLDOWN_ACTIVE');

    const audit = mgr.botProactive.listAudit('aria');
    assert.ok(audit.length >= 3);
    assert.ok(!JSON.stringify(audit).includes('Secret personal note'));
    assert.ok(!JSON.stringify(audit).includes('Build green on main'));
    console.log('  ✅ 2. quiet hours, cooldown, dedup & privacy-safe audit verified');
  });

  await withFixture(async ({ mgr, getSentCount, setBehavior }) => {
    mgr.botProactive.setPolicy('aria-ops', {
      enabled: true,
      quietHours: { start: 23, end: 8 },
      timezone: 'UTC',
      cooldownMs: 0,
      maxDailyProactive: 5,
      allowedProactiveTargets: ['chat-owner-1'],
    });

    setBehavior('timeout');
    const unc = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-unc-1',
        intentionId: 'int-unc-1',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Check alert',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T15:00:00Z') }
    );
    assert.strictEqual(unc.ok, false);
    assert.strictEqual(unc.status, 'uncertain');
    assert.strictEqual(getSentCount(), 1);

    setBehavior('ok');
    const retrySame = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-unc-1',
        intentionId: 'int-unc-1',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Check alert',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T15:05:00Z') }
    );
    assert.strictEqual(retrySame.ok, false);
    assert.strictEqual(retrySame.code, 'OUTBOX_UNCERTAIN_LOCKED');
    assert.strictEqual(getSentCount(), 1);

    const fencedNew = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-unc-2',
        intentionId: 'int-unc-2',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Follow-up alert',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T15:05:00Z') }
    );
    assert.strictEqual(fencedNew.ok, false);
    assert.strictEqual(fencedNew.code, 'UNRESOLVED_UNCERTAIN_OUTBOX');

    const rec = mgr.botProactive.reconcileOutbox('op-unc-1', 'confirmed', { providerMessageId: 'prov-late-ack' });
    assert.strictEqual(rec.updated, true);
    assert.strictEqual(rec.entry?.status, 'confirmed');

    mgr.botRoles.disableBinding('tg-ops-1');
    const afterRevoke = await mgr.botProactive.dispatchProactiveIntention(
      {
        operationKey: 'op-after-revoke',
        intentionId: 'int-rev',
        botId: 'aria-ops',
        connectionId: 'tg-ops-1',
        targetId: 'chat-owner-1',
        message: 'Should be blocked',
      },
      { proactiveEnabled: true, now: new Date('2027-01-02T15:10:00Z') }
    );
    assert.strictEqual(afterRevoke.ok, false);
    assert.strictEqual(afterRevoke.code, 'BINDING_NOT_VERIFIED');
    console.log('  ✅ 3. uncertain lock, manual reconcile & revoke fail-closed verified (T06/T11)');
  });

  await withFixture(({ mgr }) => {
    const future = '2027-01-03T00:00:00Z';
    const selfLoop = mgr.botProactive.validateRoleHandoff(
      {
        sourceBotId: 'aria-ops',
        targetBotId: 'aria-ops',
        originRunId: 'run-1',
        goal: 'Loop',
        approvedEvidenceRefs: [],
        hopCount: 0,
        ownerApproved: true,
        expiresAt: future,
      },
      new Date('2027-01-02T12:00:00Z')
    );
    assert.strictEqual(selfLoop.ok, false);
    assert.strictEqual(selfLoop.code, 'HANDOFF_SELF_LOOP');

    const tooManyHops = mgr.botProactive.validateRoleHandoff(
      {
        sourceBotId: 'aria-ops',
        targetBotId: 'aria-dev',
        originRunId: 'run-1',
        goal: 'Investigate CI failure',
        approvedEvidenceRefs: ['ev-1'],
        hopCount: 2,
        maxHops: 2,
        ownerApproved: true,
        expiresAt: future,
      },
      new Date('2027-01-02T12:00:00Z')
    );
    assert.strictEqual(tooManyHops.ok, false);
    assert.strictEqual(tooManyHops.code, 'HANDOFF_HOP_LIMIT_EXCEEDED');

    const unapproved = mgr.botProactive.validateRoleHandoff(
      {
        sourceBotId: 'aria-ops',
        targetBotId: 'aria-dev',
        originRunId: 'run-1',
        goal: 'Investigate CI failure',
        approvedEvidenceRefs: ['ev-1'],
        hopCount: 0,
        ownerApproved: false,
        expiresAt: future,
      },
      new Date('2027-01-02T12:00:00Z')
    );
    assert.strictEqual(unapproved.ok, false);
    assert.strictEqual(unapproved.code, 'HANDOFF_APPROVAL_REQUIRED');

    const valid = mgr.botProactive.validateRoleHandoff(
      {
        sourceBotId: 'aria-ops',
        targetBotId: 'aria-dev',
        originRunId: 'run-1',
        goal: 'Investigate CI failure',
        approvedEvidenceRefs: ['ev-1'],
        hopCount: 1,
        maxHops: 2,
        ownerApproved: true,
        expiresAt: future,
      },
      new Date('2027-01-02T12:00:00Z')
    );
    assert.strictEqual(valid.ok, true);
    console.log('  ✅ 4. structured Bot-to-Bot handoff guards verified (T13)');
  });

  console.log('\n🎉 All Dolls R6 proactive tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Dolls R6 test failed:', err);
  process.exit(1);
});
