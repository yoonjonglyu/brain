// tests/harness/dolls-r5-multirole.test.ts
// Dolls R5 (Multi-Role & Multi-Connection) regression tests:
// - 3+ roles on 1 mounted Doll (including 2 Telegram bots on the same platform + 1 Slack bot)
// - T09: same chatId across 2 connections -> distinct session keys, memory/policy isolation, per-session FIFO + cross-role concurrency
// - Duplicate connectionId / credentialRef ownership rejection
// - T12: per-connection failure isolation, 429 rate-limit backoff, circuit open, no false green status, process restart dedup recovery
// - T16: global & per-role budget caps, idempotent settlement, unobserved cost tracking

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DollManager,
  canRoleAccessMemoryScope,
  isBotMultiRoleFeatureEnabled,
  type BotConnectionProvider,
  type IncomingRoleEnvelope,
} from '../../src/modules/dolls/index.js';

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-r5-'));
  return path.join(dir, 'dolls.db');
}

function setupThreeRoles(mgr: DollManager) {
  const doll = mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
  doll.autonomy.allowedTools = ['read_file', 'search_web', 'run_command'];
  mgr.store.saveDoll(doll);

  // Role 1: Owner personal bot on Telegram #1
  mgr.botRoles.createRole({
    botId: 'aria-personal',
    dollId: 'aria',
    profileRef: 'default',
    publicAlias: 'Aria Personal',
    purpose: 'Owner private assistant',
    audienceKind: 'owner',
    allowedTools: ['read_file', 'search_web', 'run_command'],
    exposePrivateMemory: true,
  });
  mgr.botRoles.setRoleStatus('aria-personal', 'active');
  mgr.botRoles.createBinding({
    connectionId: 'tg-personal-1',
    botId: 'aria-personal',
    platform: 'telegram',
    installationRef: 'tg-bot-1001',
    credentialRef: 'ENV_TG_PERSONAL_TOKEN',
    allowedTargetIds: ['chat-shared-999'],
    allowedActorIds: ['owner-1'],
  });
  mgr.botRoles.verifyBinding('tg-personal-1', 'tg-bot-1001');

  // Role 2: Public community bot on Telegram #2 (SAME platform + SAME chatId!)
  mgr.botRoles.createRole({
    botId: 'aria-community',
    dollId: 'aria',
    profileRef: 'community',
    publicAlias: 'Aria Community',
    purpose: 'Public FAQ helper',
    audienceKind: 'public_community',
    allowedTools: ['search_web', 'run_command'],
    deniedTools: ['run_command'],
    exposePrivateMemory: true, // Forced false for non-owner
  });
  mgr.botRoles.setRoleStatus('aria-community', 'active');
  mgr.botRoles.createBinding({
    connectionId: 'tg-community-2',
    botId: 'aria-community',
    platform: 'telegram',
    installationRef: 'tg-bot-2002',
    credentialRef: 'ENV_TG_COMMUNITY_TOKEN',
    allowedTargetIds: ['chat-shared-999'],
    allowedActorIds: [],
  });
  mgr.botRoles.verifyBinding('tg-community-2', 'tg-bot-2002');

  // Role 3: Team dev bot on Slack
  mgr.botRoles.createRole({
    botId: 'aria-dev',
    dollId: 'aria',
    profileRef: 'developer',
    publicAlias: 'Aria Dev',
    purpose: 'Team code review helper',
    audienceKind: 'team',
    allowedTools: ['read_file', 'search_web'],
    exposePrivateMemory: false,
  });
  mgr.botRoles.setRoleStatus('aria-dev', 'active');
  mgr.botRoles.createBinding({
    connectionId: 'slack-dev-1',
    botId: 'aria-dev',
    platform: 'slack',
    installationRef: 'T-WORKSPACE-1',
    credentialRef: 'ENV_SLACK_DEV_TOKEN',
    allowedTargetIds: ['C-DEV-1'],
    allowedActorIds: ['U-DEV-1'],
  });
  mgr.botRoles.verifyBinding('slack-dev-1', 'T-WORKSPACE-1');
}

async function withFixture(fn: (mgr: DollManager, dbPath: string) => Promise<void> | void) {
  const dbPath = createTempDbPath();
  const mgr = new DollManager(dbPath);
  setupThreeRoles(mgr);
  try {
    await fn(mgr, dbPath);
  } finally {
    await mgr.botConnections.stopAll();
    mgr.store.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('🧪 [Dolls R5 Suite] Verifying Multi-Role Registry, Failure Isolation & Dual Budget Control...\n');

  await withFixture(() => {
    assert.strictEqual(isBotMultiRoleFeatureEnabled(), false);
    console.log('  ✅ 1. multi-role feature flag defaults to OFF');
  });

  await withFixture((mgr) => {
    const sent: string[] = [];
    const p1: BotConnectionProvider = {
      connectionId: 'tg-personal-1',
      platform: 'telegram',
      installationRef: 'tg-bot-1001',
      credentialRef: 'ENV_TG_PERSONAL_TOKEN',
      sendReply: async (_t, text) => {
        sent.push(text);
        return { messageId: 'm-1' };
      },
    };
    assert.strictEqual(mgr.botConnections.registerConnection(p1).ok, true);

    const dupConn = mgr.botConnections.registerConnection(p1);
    assert.strictEqual(dupConn.ok, false);
    assert.strictEqual(dupConn.code, 'DUPLICATE_CONNECTION_ID');

    const dupBinding = mgr.botRoles.createBinding({
      connectionId: 'tg-hijack-3',
      botId: 'aria-community',
      platform: 'telegram',
      installationRef: 'tg-bot-3003',
      credentialRef: 'ENV_TG_PERSONAL_TOKEN',
      allowedTargetIds: ['chat-shared-999'],
    });
    assert.strictEqual(dupBinding.ok, false);
    if (!dupBinding.ok) {
      assert.strictEqual(dupBinding.code, 'DUPLICATE_CREDENTIAL_REF');
    }
    console.log('  ✅ 2. duplicate connectionId & credentialRef ownership rejected');
  });

  await withFixture(async (mgr) => {
    const delivered: Array<{ conn: string; text: string }> = [];
    const makeProvider = (
      connectionId: string,
      platform: 'telegram' | 'slack',
      installationRef: string,
      credentialRef: string
    ): BotConnectionProvider => ({
      connectionId,
      platform,
      installationRef,
      credentialRef,
      sendReply: async (_target, text) => {
        delivered.push({ conn: connectionId, text });
        return { messageId: `msg-${delivered.length}` };
      },
    });

    assert.strictEqual(
      mgr.botConnections.registerConnection(makeProvider('tg-personal-1', 'telegram', 'tg-bot-1001', 'ENV_TG_PERSONAL_TOKEN')).ok,
      true
    );
    assert.strictEqual(
      mgr.botConnections.registerConnection(makeProvider('tg-community-2', 'telegram', 'tg-bot-2002', 'ENV_TG_COMMUNITY_TOKEN')).ok,
      true
    );
    assert.strictEqual(
      mgr.botConnections.registerConnection(makeProvider('slack-dev-1', 'slack', 'T-WORKSPACE-1', 'ENV_SLACK_DEV_TOKEN')).ok,
      true
    );

    const seenPolicies = new Map<string, string[]>();
    const seenSessions = new Map<string, string>();
    const fifoOrder: string[] = [];

    const envPersonal1: IncomingRoleEnvelope = {
      connectionId: 'tg-personal-1',
      providerEventId: 'ev-p1',
      installationId: 'tg-bot-1001',
      targetId: 'chat-shared-999',
      verifiedActorId: 'owner-1',
      kind: 'human_message',
    };
    const envPersonal2: IncomingRoleEnvelope = {
      ...envPersonal1,
      providerEventId: 'ev-p2',
    };
    const envCommunity: IncomingRoleEnvelope = {
      connectionId: 'tg-community-2',
      providerEventId: 'ev-c1',
      installationId: 'tg-bot-2002',
      targetId: 'chat-shared-999',
      verifiedActorId: 'stranger-42',
      kind: 'human_message',
    };
    const envSlack: IncomingRoleEnvelope = {
      connectionId: 'slack-dev-1',
      providerEventId: 'ev-s1',
      installationId: 'T-WORKSPACE-1',
      targetId: 'C-DEV-1',
      verifiedActorId: 'U-DEV-1',
      kind: 'human_message',
    };

    const [rP1, rP2, rC1, rS1] = await Promise.all([
      mgr.botConnections.dispatchInbound(
        envPersonal1,
        'first personal',
        async (ctx) => {
          await new Promise((r) => setTimeout(r, 25));
          fifoOrder.push('p1');
          seenPolicies.set(ctx.role.botId, ctx.effectivePolicy.allowedTools);
          seenSessions.set(ctx.role.botId, ctx.sessionKey);
          return { reply: 'personal-1', usage: { tokens: 120, costUsd: 0.002 } };
        },
        { multiRoleEnabled: true }
      ),
      mgr.botConnections.dispatchInbound(
        envPersonal2,
        'second personal',
        async () => {
          fifoOrder.push('p2');
          return { reply: 'personal-2', usage: { tokens: 100, costUsd: 0.001 } };
        },
        { multiRoleEnabled: true }
      ),
      mgr.botConnections.dispatchInbound(
        envCommunity,
        'public faq',
        async (ctx) => {
          seenPolicies.set(ctx.role.botId, ctx.effectivePolicy.allowedTools);
          seenSessions.set(ctx.role.botId, ctx.sessionKey);
          return { reply: 'community-1', usage: { tokens: 80, costUsd: 0.001 } };
        },
        { multiRoleEnabled: true }
      ),
      mgr.botConnections.dispatchInbound(
        envSlack,
        'review PR',
        async (ctx) => {
          seenPolicies.set(ctx.role.botId, ctx.effectivePolicy.allowedTools);
          seenSessions.set(ctx.role.botId, ctx.sessionKey);
          return { reply: 'dev-1', usage: { tokens: 150, costUsd: 0.003 } };
        },
        { multiRoleEnabled: true }
      ),
    ]);

    assert.strictEqual(Boolean(rP1.ok && rP1.delivered), true);
    assert.strictEqual(Boolean(rP2.ok && rP2.delivered), true);
    assert.strictEqual(Boolean(rC1.ok && rC1.delivered), true);
    assert.strictEqual(Boolean(rS1.ok && rS1.delivered), true);

    assert.deepStrictEqual(fifoOrder, ['p1', 'p2']);

    assert.notStrictEqual(seenSessions.get('aria-personal'), seenSessions.get('aria-community'));
    assert.notStrictEqual(seenSessions.get('aria-personal'), seenSessions.get('aria-dev'));

    assert.deepStrictEqual(seenPolicies.get('aria-personal'), ['read_file', 'run_command', 'search_web']);
    assert.deepStrictEqual(seenPolicies.get('aria-community'), ['search_web']);
    assert.deepStrictEqual(seenPolicies.get('aria-dev'), ['read_file', 'search_web']);

    const rolePersonal = mgr.botRoles.getRole('aria-personal')!;
    const roleCommunity = mgr.botRoles.getRole('aria-community')!;
    assert.strictEqual(canRoleAccessMemoryScope(rolePersonal, 'doll:aria:owner:private'), true);
    assert.strictEqual(canRoleAccessMemoryScope(roleCommunity, 'doll:aria:owner:private'), false);
    assert.strictEqual(canRoleAccessMemoryScope(roleCommunity, rolePersonal.memoryScopeId), false);
    console.log('  ✅ 3. 3-role isolation & per-session FIFO verified (T09)');
  });

  await withFixture(async (mgr, dbPath) => {
    let tg1Should429 = true;
    mgr.botConnections.registerConnection({
      connectionId: 'tg-personal-1',
      platform: 'telegram',
      installationRef: 'tg-bot-1001',
      credentialRef: 'ENV_TG_PERSONAL_TOKEN',
      sendReply: async () => {
        if (tg1Should429) {
          const err: any = new Error('Too Many Requests');
          err.status = 429;
          err.retryAfterMs = 5000;
          throw err;
        }
        return { messageId: 'ok-1' };
      },
    });
    mgr.botConnections.registerConnection({
      connectionId: 'tg-community-2',
      platform: 'telegram',
      installationRef: 'tg-bot-2002',
      credentialRef: 'ENV_TG_COMMUNITY_TOKEN',
      sendReply: async () => ({ messageId: 'comm-ok-1' }),
    });

    const baseNow = 1_750_000_000_000;
    const failRes = await mgr.botConnections.dispatchInbound(
      {
        connectionId: 'tg-personal-1',
        providerEventId: 'ev-429-1',
        installationId: 'tg-bot-1001',
        targetId: 'chat-shared-999',
        verifiedActorId: 'owner-1',
        kind: 'human_message',
      },
      'ping',
      async () => ({ reply: 'pong', usage: { tokens: 50, costUsd: 0.001 } }),
      { multiRoleEnabled: true, nowMs: baseNow }
    );
    assert.strictEqual(failRes.ok, false);
    assert.strictEqual(failRes.code, 'PROVIDER_RATE_LIMITED');
    assert.strictEqual(failRes.connectionStatus, 'rate_limited');

    const h1 = mgr.botConnections.getConnectionHealth('tg-personal-1', baseNow + 1000)!;
    assert.strictEqual(h1.status, 'rate_limited');
    assert.strictEqual(h1.consecutiveFailures, 1);

    const blockedRetry = await mgr.botConnections.dispatchInbound(
      {
        connectionId: 'tg-personal-1',
        providerEventId: 'ev-429-2',
        installationId: 'tg-bot-1001',
        targetId: 'chat-shared-999',
        verifiedActorId: 'owner-1',
        kind: 'human_message',
      },
      'ping2',
      async () => ({ reply: 'should-not-run' }),
      { multiRoleEnabled: true, nowMs: baseNow + 1000 }
    );
    assert.strictEqual(blockedRetry.ok, false);
    assert.strictEqual(blockedRetry.code, 'CONNECTION_RATE_LIMITED');

    const commRes = await mgr.botConnections.dispatchInbound(
      {
        connectionId: 'tg-community-2',
        providerEventId: 'ev-comm-healthy',
        installationId: 'tg-bot-2002',
        targetId: 'chat-shared-999',
        verifiedActorId: 'user-7',
        kind: 'human_message',
      },
      'hello community',
      async () => ({ reply: 'hi!', usage: { tokens: 40, costUsd: 0.001 } }),
      { multiRoleEnabled: true, nowMs: baseNow + 1000 }
    );
    assert.strictEqual(commRes.ok, true);
    assert.strictEqual(commRes.delivered, true);
    assert.strictEqual(mgr.botConnections.getConnectionHealth('tg-community-2', baseNow + 1000)?.status, 'healthy');

    const restartedMgr = new DollManager(dbPath);
    try {
      restartedMgr.botConnections.registerConnection({
        connectionId: 'tg-community-2',
        platform: 'telegram',
        installationRef: 'tg-bot-2002',
        credentialRef: 'ENV_TG_COMMUNITY_TOKEN',
        sendReply: async () => ({ messageId: 'should-not-resend' }),
      });
      let runnerCalledAfterRestart = false;
      const dupAfterRestart = await restartedMgr.botConnections.dispatchInbound(
        {
          connectionId: 'tg-community-2',
          providerEventId: 'ev-comm-healthy',
          installationId: 'tg-bot-2002',
          targetId: 'chat-shared-999',
          verifiedActorId: 'user-7',
          kind: 'human_message',
        },
        'hello community',
        async () => {
          runnerCalledAfterRestart = true;
          return { reply: 'duplicate' };
        },
        { multiRoleEnabled: true }
      );
      assert.strictEqual(dupAfterRestart.deduplicated, true);
      assert.strictEqual(runnerCalledAfterRestart, false);
    } finally {
      await restartedMgr.botConnections.stopAll();
      restartedMgr.store.close();
    }
    tg1Should429 = false;
    console.log('  ✅ 4. per-connection failure/429 isolation & restart dedup verified (T12)');
  });

  await withFixture(async (mgr) => {
    mgr.botBudgets.setRoleBudgetLimit('aria-community', 'aria', {
      dailyMaxRuns: 2,
      dailyMaxTokens: 1000,
      dailyMaxCostUsd: 0.5,
    });

    const env = (eventId: string): IncomingRoleEnvelope => ({
      connectionId: 'tg-community-2',
      providerEventId: eventId,
      installationId: 'tg-bot-2002',
      targetId: 'chat-shared-999',
      verifiedActorId: 'user-1',
      kind: 'human_message',
    });

    const t1 = await mgr.botInbound.handleInboundTurn(
      env('ev-b1'),
      'q1',
      async () => ({ reply: 'a1' }),
      { inboundEnabled: true, estimatedTokens: 300, estimatedCostUsd: 0.05 }
    );
    assert.strictEqual(t1.ok, true);
    assert.strictEqual(t1.unobservedCost, true);

    const doubleSettle = mgr.botBudgets.settle(t1.budgetReservationId!, { actualTokens: 999, actualCostUsd: 9.99 });
    assert.strictEqual(doubleSettle.ok, true);
    assert.strictEqual(doubleSettle.deduplicated, true);

    const t2 = await mgr.botInbound.handleInboundTurn(
      env('ev-b2'),
      'q2',
      async () => ({ reply: 'a2', usage: { tokens: 250, costUsd: 0.04 } }),
      { inboundEnabled: true, estimatedTokens: 300, estimatedCostUsd: 0.05 }
    );
    assert.strictEqual(t2.ok, true);
    assert.strictEqual(t2.unobservedCost, false);

    let ranT3 = false;
    const t3 = await mgr.botInbound.handleInboundTurn(
      env('ev-b3'),
      'q3',
      async () => {
        ranT3 = true;
        return { reply: 'a3' };
      },
      { inboundEnabled: true, estimatedTokens: 100, estimatedCostUsd: 0.01 }
    );
    assert.strictEqual(t3.ok, false);
    assert.strictEqual(t3.code, 'ROLE_BUDGET_EXCEEDED');
    assert.strictEqual(ranT3, false);

    const tGlobal = await mgr.botInbound.handleInboundTurn(
      {
        connectionId: 'tg-personal-1',
        providerEventId: 'ev-g1',
        installationId: 'tg-bot-1001',
        targetId: 'chat-shared-999',
        verifiedActorId: 'owner-1',
        kind: 'human_message',
      },
      'owner ping',
      async () => ({ reply: 'nope' }),
      {
        inboundEnabled: true,
        estimatedTokens: 100,
        estimatedCostUsd: 0.01,
        globalLimitOverride: { dailyMaxRuns: 2 },
      }
    );
    assert.strictEqual(tGlobal.ok, false);
    assert.strictEqual(tGlobal.code, 'GLOBAL_BUDGET_EXCEEDED');

    const snap = mgr.botBudgets.getSnapshot('aria');
    assert.strictEqual(snap.globalUsage.runsUsed, 2);
    assert.strictEqual(snap.globalUsage.unobservedCostCount, 1);
    assert.strictEqual(snap.globalUsage.tokensUsed, 550);
    assert.ok(Math.abs(snap.globalUsage.costUsdUsed - 0.09) < 1e-5);
    console.log('  ✅ 5. dual global+role budgets, idempotent settlement & unobserved cost verified (T16)');
  });

  console.log('\n🎉 All Dolls R5 multi-role tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Dolls R5 test failed:', err);
  process.exit(1);
});
