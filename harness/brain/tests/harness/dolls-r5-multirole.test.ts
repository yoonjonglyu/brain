// tests/harness/dolls-r5-multirole.test.ts
// Dolls R5 (Multi-Role & Multi-Connection) regression tests:
// - 3+ roles on 1 mounted Doll (including 2 Telegram bots on the same platform + 1 Slack bot)
// - T09: same chatId across 2 connections -> distinct session keys, memory/policy isolation, per-session FIFO + cross-role concurrency
// - Duplicate connectionId / credentialRef ownership rejection
// - T12: per-connection failure isolation, 429 rate-limit backoff, circuit open, no false green status, process restart dedup recovery
// - T16: global & per-role budget caps, idempotent settlement, unobserved cost tracking

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

describe('Dolls R5 — Multi-Role Registry, Failure Isolation & Dual Budget Control', () => {
  let dbPath: string;
  let mgr: DollManager;

  beforeEach(() => {
    dbPath = createTempDbPath();
    mgr = new DollManager(dbPath);
    setupThreeRoles(mgr);
  });

  afterEach(async () => {
    await mgr.botConnections.stopAll();
    try {
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    } catch {}
  });

  it('keeps multi-role feature flag disabled by default', () => {
    expect(isBotMultiRoleFeatureEnabled()).toBe(false);
  });

  it('rejects duplicate connectionId and duplicate credentialRef ownership', () => {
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
    expect(mgr.botConnections.registerConnection(p1).ok).toBe(true);

    // Duplicate connectionId rejected
    const dupConn = mgr.botConnections.registerConnection(p1);
    expect(dupConn.ok).toBe(false);
    expect(dupConn.code).toBe('DUPLICATE_CONNECTION_ID');

    // Duplicate credentialRef in BotRoleStore is also rejected
    const dupBinding = mgr.botRoles.createBinding({
      connectionId: 'tg-hijack-3',
      botId: 'aria-community',
      platform: 'telegram',
      installationRef: 'tg-bot-3003',
      credentialRef: 'ENV_TG_PERSONAL_TOKEN',
      allowedTargetIds: ['chat-shared-999'],
    });
    expect(dupBinding.ok).toBe(false);
    expect(dupBinding.code).toBe('DUPLICATE_CREDENTIAL_REF');
  });

  it('isolates 3 roles (including 2 Telegram bots on same chatId) with distinct sessions, memory, policies & per-session FIFO (T09)', async () => {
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

    expect(mgr.botConnections.registerConnection(makeProvider('tg-personal-1', 'telegram', 'tg-bot-1001', 'ENV_TG_PERSONAL_TOKEN')).ok).toBe(true);
    expect(mgr.botConnections.registerConnection(makeProvider('tg-community-2', 'telegram', 'tg-bot-2002', 'ENV_TG_COMMUNITY_TOKEN')).ok).toBe(true);
    expect(mgr.botConnections.registerConnection(makeProvider('slack-dev-1', 'slack', 'T-WORKSPACE-1', 'ENV_SLACK_DEV_TOKEN')).ok).toBe(true);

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

    expect(rP1.ok && rP1.delivered).toBe(true);
    expect(rP2.ok && rP2.delivered).toBe(true);
    expect(rC1.ok && rC1.delivered).toBe(true);
    expect(rS1.ok && rS1.delivered).toBe(true);

    // Per-session FIFO ordering preserved for tg-personal-1
    expect(fifoOrder).toEqual(['p1', 'p2']);

    // Distinct session keys even for identical Telegram chatId
    expect(seenSessions.get('aria-personal')).not.toBe(seenSessions.get('aria-community'));
    expect(seenSessions.get('aria-personal')).not.toBe(seenSessions.get('aria-dev'));

    // Effective policies & memory scopes isolated
    expect(seenPolicies.get('aria-personal')).toEqual(['read_file', 'run_command', 'search_web']);
    expect(seenPolicies.get('aria-community')).toEqual(['search_web']);
    expect(seenPolicies.get('aria-dev')).toEqual(['read_file', 'search_web']);

    const rolePersonal = mgr.botRoles.getRole('aria-personal')!;
    const roleCommunity = mgr.botRoles.getRole('aria-community')!;
    expect(canRoleAccessMemoryScope(rolePersonal, 'doll:aria:owner:private')).toBe(true);
    expect(canRoleAccessMemoryScope(roleCommunity, 'doll:aria:owner:private')).toBe(false);
    expect(canRoleAccessMemoryScope(roleCommunity, rolePersonal.memoryScopeId)).toBe(false);
  });

  it('isolates connection failures & 429 rate-limits without false green status and deduplicates across restart (T12)', async () => {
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
    expect(failRes.ok).toBe(false);
    expect(failRes.code).toBe('PROVIDER_RATE_LIMITED');
    expect(failRes.connectionStatus).toBe('rate_limited');

    // Status must NOT falsely report healthy (green) during backoff
    const h1 = mgr.botConnections.getConnectionHealth('tg-personal-1', baseNow + 1000)!;
    expect(h1.status).toBe('rate_limited');
    expect(h1.consecutiveFailures).toBe(1);

    // Immediate retry on tg-personal-1 is blocked by per-connection backoff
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
    expect(blockedRetry.ok).toBe(false);
    expect(blockedRetry.code).toBe('CONNECTION_RATE_LIMITED');

    // Meanwhile tg-community-2 on the SAME platform continues unaffected and healthy!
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
    expect(commRes.ok).toBe(true);
    expect(commRes.delivered).toBe(true);
    expect(mgr.botConnections.getConnectionHealth('tg-community-2', baseNow + 1000)?.status).toBe('healthy');

    // Simulated process restart: fresh DollManager against same SQLite DB deduplicates ev-comm-healthy
    const restartedMgr = new DollManager(dbPath);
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
    expect(dupAfterRestart.deduplicated).toBe(true);
    expect(runnerCalledAfterRestart).toBe(false);
    await restartedMgr.botConnections.stopAll();
    tg1Should429 = false;
  });

  it('enforces per-role and global budgets, prevents double-settlement, and tracks unobserved costs (T16)', async () => {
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

    // Turn 1: unknown/unobserved usage -> flagged as unobservedCost, still counts against budget
    const t1 = await mgr.botInbound.handleInboundTurn(
      env('ev-b1'),
      'q1',
      async () => ({ reply: 'a1' }), // omits usage
      { inboundEnabled: true, estimatedTokens: 300, estimatedCostUsd: 0.05 }
    );
    expect(t1.ok).toBe(true);
    expect(t1.unobservedCost).toBe(true);

    // Double-settlement on the same reservationId is a no-op (no double billing)
    const doubleSettle = mgr.botBudgets.settle(t1.budgetReservationId!, { actualTokens: 999, actualCostUsd: 9.99 });
    expect(doubleSettle.ok).toBe(true);
    expect(doubleSettle.deduplicated).toBe(true);

    // Turn 2: observed usage
    const t2 = await mgr.botInbound.handleInboundTurn(
      env('ev-b2'),
      'q2',
      async () => ({ reply: 'a2', usage: { tokens: 250, costUsd: 0.04 } }),
      { inboundEnabled: true, estimatedTokens: 300, estimatedCostUsd: 0.05 }
    );
    expect(t2.ok).toBe(true);
    expect(t2.unobservedCost).toBe(false);

    // Turn 3: exceeds per-role dailyMaxRuns (2) -> blocked before runTurn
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
    expect(t3.ok).toBe(false);
    expect(t3.code).toBe('ROLE_BUDGET_EXCEEDED');
    expect(ranT3).toBe(false);

    // Global budget ceiling blocks another role when global cap is reached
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
    expect(tGlobal.ok).toBe(false);
    expect(tGlobal.code).toBe('GLOBAL_BUDGET_EXCEEDED');

    const snap = mgr.botBudgets.getSnapshot('aria');
    expect(snap.globalUsage.runsUsed).toBe(2);
    expect(snap.globalUsage.unobservedCostCount).toBe(1);
    // Turn 1 retained conservative estimate (300 tokens, $0.05) + Turn 2 actual (250 tokens, $0.04)
    expect(snap.globalUsage.tokensUsed).toBe(550);
    expect(snap.globalUsage.costUsdUsed).toBeCloseTo(0.09, 5);
  });
});
