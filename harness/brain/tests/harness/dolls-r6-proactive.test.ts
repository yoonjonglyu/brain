// tests/harness/dolls-r6-proactive.test.ts
// Dolls R6 (Bounded Proactivity) regression tests:
// - Default-OFF feature flag & owner opt-in enforcement
// - Quiet hours (Doll global & role-specific), cooldown, daily proactive cap
// - OperationKey deduplication, uncertain delivery lock & manual reconciliation (T06)
// - Role pause / binding revoke fail-closed & privacy-safe audit trail
// - Structured Bot-to-Bot handoff guard (T13)

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DollManager,
  isBotProactiveFeatureEnabled,
} from '../../src/modules/dolls/index.js';

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-r6-'));
  return path.join(dir, 'dolls.db');
}

describe('Dolls R6 — Bounded Proactivity, Uncertain Fencing, Audit & Handoff Guard', () => {
  let dbPath: string;
  let mgr: DollManager;
  let sendBehavior: 'ok' | 'timeout' | 'reject' = 'ok';
  let sentCount = 0;

  beforeEach(() => {
    dbPath = createTempDbPath();
    mgr = new DollManager(dbPath);
    sendBehavior = 'ok';
    sentCount = 0;

    const doll = mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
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
  });

  afterEach(async () => {
    await mgr.botConnections.stopAll();
    try {
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    } catch {}
  });

  it('keeps proactive feature flag disabled by default and requires explicit owner opt-in', async () => {
    expect(isBotProactiveFeatureEnabled()).toBe(false);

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
    expect(noOptIn.ok).toBe(false);
    expect(noOptIn.code).toBe('PROACTIVE_OPT_IN_REQUIRED');
    expect(sentCount).toBe(0);
  });

  it('enforces quiet hours, cooldown, deduplication, and privacy-safe audit trail', async () => {
    mgr.botProactive.setPolicy('aria-ops', {
      enabled: true,
      quietHours: { start: 22, end: 7 },
      timezone: 'UTC',
      cooldownMs: 60_000,
      maxDailyProactive: 3,
      allowedProactiveTargets: ['chat-owner-1'],
    });

    // 1. Blocked during quiet hours (02:00 UTC)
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
    expect(quietRes.ok).toBe(false);
    expect(quietRes.code).toBe('QUIET_HOURS_ACTIVE');

    // 2. Allowed during daytime (14:00 UTC)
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
    expect(okRes.ok).toBe(true);
    expect(okRes.status).toBe('sent');
    expect(sentCount).toBe(1);

    // 3. Duplicate operationKey returns deduplicated without resending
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
    expect(dupRes.ok).toBe(true);
    expect(dupRes.deduplicated).toBe(true);
    expect(sentCount).toBe(1);

    // 4. New operationKey within cooldown is blocked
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
    expect(coolRes.ok).toBe(false);
    expect(coolRes.code).toBe('COOLDOWN_ACTIVE');

    // 5. Privacy-safe audit trail records trace IDs, never raw message text
    const audit = mgr.botProactive.listAudit('aria');
    expect(audit.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(audit)).not.toContain('Secret personal note');
    expect(JSON.stringify(audit)).not.toContain('Build green on main');
  });

  it('locks uncertain external sends against auto-retry until manually reconciled and blocks on revoke (T06/T11)', async () => {
    mgr.botProactive.setPolicy('aria-ops', {
      enabled: true,
      quietHours: { start: 23, end: 8 },
      timezone: 'UTC',
      cooldownMs: 0,
      maxDailyProactive: 5,
      allowedProactiveTargets: ['chat-owner-1'],
    });

    // Timeout produces 'uncertain' status
    sendBehavior = 'timeout';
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
    expect(unc.ok).toBe(false);
    expect(unc.status).toBe('uncertain');
    expect(sentCount).toBe(1);

    // Retry of same operationKey is strictly blocked (0 auto-retries)
    sendBehavior = 'ok';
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
    expect(retrySame.ok).toBe(false);
    expect(retrySame.code).toBe('OUTBOX_UNCERTAIN_LOCKED');
    expect(sentCount).toBe(1);

    // New operationKey to the same target is also fenced until reconciled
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
    expect(fencedNew.ok).toBe(false);
    expect(fencedNew.code).toBe('UNRESOLVED_UNCERTAIN_OUTBOX');

    // Manual reconciliation clears the fence
    const rec = mgr.botProactive.reconcileOutbox('op-unc-1', 'confirmed', { providerMessageId: 'prov-late-ack' });
    expect(rec.updated).toBe(true);
    expect(rec.entry?.status).toBe('confirmed');

    // Revoking binding blocks subsequent proactive sends fail-closed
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
    expect(afterRevoke.ok).toBe(false);
    expect(afterRevoke.code).toBe('BINDING_NOT_VERIFIED');
  });

  it('validates structured Bot-to-Bot handoffs against loops, hop limits, and missing approval (T13)', () => {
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
    expect(selfLoop.ok).toBe(false);
    expect(selfLoop.code).toBe('HANDOFF_SELF_LOOP');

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
    expect(tooManyHops.ok).toBe(false);
    expect(tooManyHops.code).toBe('HANDOFF_HOP_LIMIT_EXCEEDED');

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
    expect(unapproved.ok).toBe(false);
    expect(unapproved.code).toBe('HANDOFF_APPROVAL_REQUIRED');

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
    expect(valid.ok).toBe(true);
  });
});
