// tests/core/cache-and-state.test.ts
// Hermetic tests for TtlLruCache, StateManager Snapshot Isolation/Schema Migration/Summaries, and Business API Response Caching

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import test, { after, before } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cache-state-'));
const prevTestRun = process.env.BRAIN_TEST_RUN;
const prevDataDir = process.env.BRAIN_DATA_DIR;

process.env.BRAIN_TEST_RUN = '1';
process.env.BRAIN_DATA_DIR = tmpDir;

const { TtlLruCache, apiResponseCache } = await import('../../src/infra/cache/index.js');
const { StateManager } = await import('../../src/infra/state/index.js');
const { handleOpenAiCompatRoutes } = await import('../../src/server/routes/openai-compat-routes.js');
const { handleSystemRoutes } = await import('../../src/server/routes/system-routes.js');
const { default: modelManager } = await import('../../src/models/index.js');
const { default: agentBackend } = await import('../../src/server/agent-backend/index.js');
const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

function makeMockReq(method: string, reqUrl: string, body?: any, headers: Record<string, string> = {}): any {
  const stream = new PassThrough();
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = {
    'content-type': 'application/json',
    ...headers,
  };
  if (body !== undefined) stream.end(JSON.stringify(body));
  else stream.end();
  return stream;
}

function makeMockRes() {
  let statusCode = 200;
  let hdrs: Record<string, string> = {};
  let rawBody = '';
  return {
    setHeader(k: string, v: string) {
      hdrs[k.toLowerCase()] = v;
    },
    writeHead(code: number, h: Record<string, string> = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(h)) hdrs[k.toLowerCase()] = v;
    },
    write(chunk: any) {
      rawBody += String(chunk);
    },
    end(chunk?: any) {
      if (chunk) rawBody += String(chunk);
    },
    getStatus: () => statusCode,
    getHeaders: () => hdrs,
    getJson: () => (rawBody ? JSON.parse(rawBody) : null),
  } as any;
}

before(() => {
  apiResponseCache.clear();
});

after(() => {
  apiResponseCache.clear();
  try {
    closeAllSqliteDatabases();
  } catch {}
  if (prevTestRun === undefined) delete process.env.BRAIN_TEST_RUN;
  else process.env.BRAIN_TEST_RUN = prevTestRun;
  if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
  else process.env.BRAIN_DATA_DIR = prevDataDir;
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('TtlLruCache supports LRU eviction, TTL expiration, prefix invalidation, and stats', () => {
  let fakeNow = 1000;
  const cache = new TtlLruCache<string, { val: number }>({
    maxEntries: 2,
    defaultTtlMs: 500,
    cloneOnRead: true,
    cloneOnWrite: true,
    nowFn: () => fakeNow,
  });

  cache.set('tenantA:k1', { val: 1 });
  cache.set('tenantA:k2', { val: 2 });
  // Touch k1 so k2 becomes least-recently-used
  const hit1 = cache.get('tenantA:k1');
  assert.strictEqual(hit1?.val, 1);
  hit1!.val = 999; // Caller mutation must not mutate cached copy
  assert.strictEqual(cache.get('tenantA:k1')?.val, 1);

  cache.set('tenantB:k3', { val: 3 });
  assert.strictEqual(cache.has('tenantA:k2'), false); // Evicted LRU
  assert.strictEqual(cache.has('tenantA:k1'), true);

  // Advance clock past TTL
  fakeNow += 600;
  assert.strictEqual(cache.get('tenantA:k1'), undefined);
  assert.strictEqual(cache.invalidatePrefix('tenantB:'), 1);

  const stats = cache.getStats();
  assert.strictEqual(stats.hits, 2);
  assert.strictEqual(stats.evictions, 1);
  assert.ok(stats.misses >= 1);
});

test('StateManager provides snapshot isolation, single-source schema cleanup, flushPending, and lightweight listSessionSummaries', () => {
  const sessDir = path.join(tmpDir, 'sessions-iso');
  const sm = new StateManager(sessDir);

  try {
    const s = sm.initSession('api-t1-chat1');
    assert.strictEqual((s.context as any).context_layer, undefined);
    assert.strictEqual((s.context as any).taskContext, undefined);
    s.context!.channel = 'api';
    (s.context as any).tenantId = 't1';
    s.history.push({ turn: 1, input: 'Check billing API', output: 'OK' });
    s.metadata!.totalTokensUsed = 420;
    s.metadata!.totalApiCalls = 2;

    // Pending save must clone snapshot so external mutations don't corrupt debounced buffer or hot cache
    sm.saveSession(s);
    s.history.push({ turn: 2, input: 'Mutated caller obj', output: 'X' });

    const loadedPending = sm.loadSession('api-t1-chat1');
    assert.strictEqual(loadedPending.history.length, 1);
    loadedPending.history.push({ turn: 99, input: 'Another caller mutation', output: 'Y' });
    assert.strictEqual(sm.loadSession('api-t1-chat1').history.length, 1);

    // Flush pending immediately and verify SQLite summary query (including tenantId/channel filters)
    const flushedCount = sm.flushPending();
    assert.strictEqual(flushedCount, 1);

    const s2 = sm.initSession('telegram-999');
    s2.history.push({ turn: 1, input: 'Hello from TG', output: 'Hi' });
    sm.saveSessionSync(s2);

    const t1Summaries = sm.listSessionSummaries({ tenantId: 't1' });
    assert.strictEqual(t1Summaries.length, 1);
    assert.strictEqual(t1Summaries[0].sessionId, 'api-t1-chat1');
    assert.strictEqual(t1Summaries[0].channel, 'api');
    assert.strictEqual(t1Summaries[0].turnCount, 1);
    assert.strictEqual(t1Summaries[0].totalTokensUsed, 420);
    assert.strictEqual(t1Summaries[0].totalApiCalls, 2);
    assert.strictEqual(t1Summaries[0].lastInput, 'Check billing API');

    const tgSummaries = sm.listSessionSummaries({ channel: 'telegram' });
    assert.strictEqual(tgSummaries.length, 1);
    assert.strictEqual(tgSummaries[0].sessionId, 'telegram-999');

    // Legacy context_layer / taskContext row migration
    const legacy = {
      schemaVersion: '1.0.0',
      sessionId: 'legacy-migrated',
      profile: { profileId: 'developer' },
      context: {
        role: 'developer',
        context_layer: { chat_summary: 'Legacy summary', working_memory: ['step1'], active_plan: [] },
        taskContext: { taskGoal: 'Old goal', discoveredAssets: ['a.ts'], processedAssets: [], findings: {} },
      },
      history: [],
    };
    const migrated = sm._normalizeSession(legacy);
    assert.strictEqual((migrated.context as any).context_layer, undefined);
    assert.strictEqual((migrated.context as any).taskContext, undefined);
    assert.strictEqual(migrated.context?.layer?.chat_summary, 'Legacy summary');
    assert.strictEqual(migrated.context?.cache?.taskGoal, 'Old goal');
  } finally {
    sm.close();
  }
});

test('Business API direct mode caches tenant-isolated responses and exposes GET/DELETE /v1/system/cache', async () => {
  apiResponseCache.clear();
  const tenantA = agentBackend.tenantStore.createTenant({ name: 'TenantA', tier: 'pro' });
  const tenantB = agentBackend.tenantStore.createTenant({ name: 'TenantB', tier: 'pro' });
  const keyA = agentBackend.tenantStore.createApiKey({ tenantId: tenantA.tenantId, label: 'a' }).rawKey;
  const keyB = agentBackend.tenantStore.createApiKey({ tenantId: tenantB.tenantId, label: 'b' }).rawKey;

  let providerCalls = 0;
  modelManager.registerModel(
    'mock-cache-model',
    {
      generate: async (prompt: string) => {
        providerCalls++;
        return {
          text: `CALL#${providerCalls}: ${prompt}`,
          metrics: { tokens: { prompt: 10, completion: 5, total: 15 } },
        };
      },
    },
    { contextWindow: 128000, tier: 1 }
  );

  try {
    const reqBody = {
      model: 'mock-cache-model',
      brain_mode: 'direct',
      temperature: 0.1,
      messages: [{ role: 'user', content: 'What is our SLA?' }],
    };

    // 1. Tenant A first call -> MISS
    const res1 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${keyA}` }),
      res1,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(res1.getStatus(), 200);
    assert.strictEqual(res1.getHeaders()['x-brain-cache'], 'MISS');
    assert.strictEqual(res1.getJson().brain.cacheHit, false);
    assert.strictEqual(providerCalls, 1);

    // 2. Tenant A identical repeat -> HIT (0 new provider calls, quota unchanged)
    const usedAfterFirst = agentBackend.tenantStore.getTenant(tenantA.tenantId)!.quotas.usedTokens;
    const res2 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${keyA}` }),
      res2,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(res2.getStatus(), 200);
    assert.strictEqual(res2.getHeaders()['x-brain-cache'], 'HIT');
    assert.strictEqual(res2.getJson().brain.cacheHit, true);
    assert.strictEqual(res2.getJson().choices[0].message.content, 'CALL#1: What is our SLA?');
    assert.strictEqual(providerCalls, 1);
    assert.strictEqual(agentBackend.tenantStore.getTenant(tenantA.tenantId)!.quotas.usedTokens, usedAfterFirst);

    // 3. Tenant B identical prompt -> MISS (strict tenant isolation!)
    const res3 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${keyB}` }),
      res3,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(res3.getHeaders()['x-brain-cache'], 'MISS');
    assert.strictEqual(providerCalls, 2);

    // 4. Tenant A with bypass header -> MISS & fresh call
    const res4 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, {
        authorization: `Bearer ${keyA}`,
        'x-brain-cache': 'bypass',
      }),
      res4,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(res4.getHeaders()['x-brain-cache'], 'MISS');
    assert.strictEqual(providerCalls, 3);

    // 5. System Cache Admin endpoints
    const statsRes = makeMockRes();
    await handleSystemRoutes(makeMockReq('GET', '/v1/system/cache'), statsRes, '/v1/system/cache', 'GET', { query: {} } as any);
    assert.strictEqual(statsRes.getStatus(), 200);
    assert.ok(statsRes.getJson().stats.apiResponse.hits >= 1);

    const clearRes = makeMockRes();
    await handleSystemRoutes(
      makeMockReq('DELETE', '/v1/system/cache'),
      clearRes,
      '/v1/system/cache',
      'DELETE',
      { query: {} } as any
    );
    assert.strictEqual(clearRes.getStatus(), 200);
    assert.strictEqual(clearRes.getJson().stats.apiResponse.size, 0);
  } finally {
    modelManager.models.delete('mock-cache-model');
    delete modelManager.modelSettings['mock-cache-model'];
  }
});

test('StateManager caps profileHistories, supports WAL checkpointing, and orchestrator hands off non-persona profile switches', async () => {
  const { default: orchestrator } = await import('../../src/core/skills/orchestrator.js');
  const sessDir = path.join(tmpDir, 'sessions-wal-handoff');
  const sm = new StateManager(sessDir);

  try {
    const sess = sm.initSession('telegram-handoff-test', 'chat');
    sess.profileHistories = {
      developer: Array.from({ length: 75 }, (_, idx) => ({
        turn: idx + 1,
        input: `old dev turn ${idx + 1}`,
        output: `old dev reply ${idx + 1}`,
      })),
    };
    sess.history = [
      {
        turn: 1,
        input: '안티그래비티 IDE와 지미니 PC앱을 실행해줘',
        output: '<agent_response><final_response>chat 프로필에서는 실행 도구가 없어 developer로 전환이 필요합니다.</final_response></agent_response>',
      },
    ];

    sm.saveSessionSync(sess);
    const reloaded = sm.loadSession('telegram-handoff-test');
    assert.strictEqual(reloaded.profileHistories?.developer?.length, 40, 'Inactive profileHistories over 60 turns must trim to 40');
    assert.strictEqual(sm.checkpointWal('TRUNCATE'), true, 'Manual WAL TRUNCATE checkpoint must succeed');

    // Operational switch (chat -> developer) should inject [SYSTEM HANDOFF] with immediate user request
    orchestrator.switchProfile(reloaded, 'developer');
    const lastDevTurn = reloaded.history[reloaded.history.length - 1];
    assert.ok(lastDevTurn.input?.includes('[SYSTEM HANDOFF from \'chat\' to \'developer\''), 'Operational profile switch must include handoff header');
    assert.ok(lastDevTurn.input?.includes('안티그래비티 IDE와 지미니 PC앱을 실행해줘'), 'Handoff must carry over immediate user request');

    // Switching to persona profile (developer -> character-elena) must remain strictly isolated (no handoff leakage)
    orchestrator.switchProfile(reloaded, 'character-elena');
    const firstPersonaTurn = reloaded.history[reloaded.history.length - 1];
    assert.ok(firstPersonaTurn.input !== undefined && !firstPersonaTurn.input.includes('[SYSTEM HANDOFF'), 'Persona profile switch must not leak operational handoff');
  } finally {
    sm.close();
  }
});
