// apps/gateway/tests/bot-briefing-adapter.test.ts
// Hermetic unit tests for Gateway /bot [list|briefing|send] command adapter.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleGatewayBotCommand,
  isBotSlashCommand,
} from '../src/bot-briefing-adapter.js';

function createMockDollManager() {
  const roles = [
    {
      botId: 'ops-bot',
      dollId: 'aria',
      publicAlias: 'Ops Bot',
      status: 'active',
      audienceKind: 'team',
      allowedTools: ['git', 'shell'],
    },
  ];
  return {
    getMountedDoll: () => ({
      id: 'aria',
      anchor: { name: 'Aria' },
      autonomy: { dailyTokenBudget: 120000, maxDailyAutonomousRuns: 10 },
    }),
    store: {
      getState: () => ({ activity: 'observing', mood: 'calm', dailyTokensUsed: 1200, dailyRunsUsed: 2 }),
      listJournal: () => [{ summary: 'Reviewed CI pipeline' }],
    },
    botRoles: {
      listRoles: () => roles,
      getRole: (id: string) => roles.find((r) => r.botId === id) || null,
    },
    botBudgets: {
      getSnapshot: () => ({
        roles: [{ botId: 'ops-bot', limit: { dailyMaxTokens: 20000 }, usage: { tokensUsed: 500 } }],
      }),
    },
    botProactive: {
      listOutbox: () => [{ botId: 'ops-bot', status: 'confirmed', message: 'Deploy completed' }],
    },
  } as any;
}

test('isBotSlashCommand recognizes /bot commands accurately', () => {
  assert.equal(isBotSlashCommand('/bot'), true);
  assert.equal(isBotSlashCommand('/bot list'), true);
  assert.equal(isBotSlashCommand('/bot send ops-bot check'), true);
  assert.equal(isBotSlashCommand('/bots'), false);
  assert.equal(isBotSlashCommand('/deck'), false);
});

test('/bot list and /bot briefing return formatted Doll + BotRole + outbox summary', async () => {
  const mgr = createMockDollManager();
  const listRes = await handleGatewayBotCommand('telegram', '/bot list', { _brainGatewayLocale: 'ko' }, { dollMgr: mgr });
  assert.equal(listRes.handled, true);
  assert.ok(listRes.output.includes('Aria'));
  assert.ok(listRes.output.includes('ops-bot'));
  assert.ok(listRes.output.includes('500/20000'));

  const briefRes = await handleGatewayBotCommand('telegram', '/bot briefing', { _brainGatewayLocale: 'en' }, { dollMgr: mgr });
  assert.equal(briefRes.handled, true);
  assert.ok(briefRes.output.includes('Reviewed CI pipeline'));
  assert.ok(briefRes.output.includes('Deploy completed'));
});

test('/bot send enforces RBAC, isolates session context, and rejects unknown bots', async () => {
  const mgr = createMockDollManager();
  const sessions = new Map<string, any>();
  const runnerCalls: any[] = [];
  const deps = {
    dollMgr: mgr,
    resolveRole: (id: any) => (String(id) === 'admin1' ? 'admin' : 'viewer'),
    loadSession: (k: string) => {
      if (!sessions.has(k)) sessions.set(k, { sessionId: k, history: [], context: {} });
      return sessions.get(k);
    },
    saveSession: (s: any) => sessions.set(s.sessionId, s),
    runner: {
      run: async (session: any, input: string) => {
        runnerCalls.push({ sessionId: session.sessionId, context: session.context, input });
        return { output: `OK: ${input}` };
      },
    },
  };

  // Viewer denied
  const denied = await handleGatewayBotCommand('telegram', '/bot send ops-bot hi', { from: { id: 'viewer1' }, _brainGatewayLocale: 'en' }, deps);
  assert.equal(denied.handled, true);
  assert.ok(denied.output.includes('RBAC'));
  assert.equal(runnerCalls.length, 0);

  // Unknown bot rejected
  const missing = await handleGatewayBotCommand('telegram', '/bot send nope-bot hi', { from: { id: 'admin1' }, _brainGatewayLocale: 'en' }, deps);
  assert.ok(missing.output.includes('nope-bot'));
  assert.equal(runnerCalls.length, 0);

  // Admin succeeds with isolated role session context
  const ok = await handleGatewayBotCommand('telegram', '/bot send ops-bot Check logs', { from: { id: 'admin1' }, _brainGatewayLocale: 'en' }, deps);
  assert.ok(ok.output.includes('[ops-bot] OK: Check logs'));
  assert.equal(runnerCalls.length, 1);
  assert.equal(runnerCalls[0].sessionId, 'gw-bot:telegram:ops-bot');
  assert.deepEqual(runnerCalls[0].context.dollAllowedTools, ['git', 'shell']);
  assert.equal(runnerCalls[0].context.memoryScopeId, 'bot:ops-bot');
});
