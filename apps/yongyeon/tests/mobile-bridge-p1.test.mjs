// apps/yongyeon/tests/mobile-bridge-p1.test.mjs
// Phase 1 tests: BotRole bridge, secret stripping, partial failure fallback,
// unified TTS delegation, /api/mobile/* API (briefing, dispatch, cancel, companion), and scope=mobile SSE.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createYongyeonServer } from '../src/server/http-server.js';
import {
  normalizeBotRoles,
  normalizeBotConnectionsHealth,
  normalizeProactiveOutbox,
} from '../src/bridge/bot-role-normalizer.js';

function startMockBrainServer({ failRoles = false, failTts = false } = {}) {
  const state = {
    companion: {
      enabled: true,
      incognitoDefault: false,
      recallCuesEnabled: true,
      conversationalHeartbeat: true,
      cadenceAdaptive: false,
      openingStyle: 'warm',
      liveBindDoll: true,
      collapseToolLogsInUi: true,
    },
    chatCalls: [],
    ttsCalls: [],
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = req.method || 'GET';
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;

    const json = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (url.pathname === '/v1/dashboard/overview') {
      return json(200, { activeSessions: 1, timestamp: new Date().toISOString() });
    }
    if (url.pathname === '/v1/dolls/status') {
      return json(200, {
        mounted: true,
        genome: {
          id: 'aria',
          enabled: true,
          anchor: { name: 'Aria' },
          autonomy: { dailyTokenBudget: 120000, maxDailyAutonomousRuns: 12 },
        },
        state: { activity: 'observing', mood: 'calm', energy: 0.9, dailyTokensUsed: 1200, dailyRunsUsed: 2 },
        recentJournal: [{ id: 'j1', summary: 'Checked project status', sharedWithUser: true, createdAt: '2027-01-03T01:00:00Z' }],
      });
    }
    if (url.pathname === '/v1/dolls/roles') {
      if (failRoles) return json(500, { error: 'boom' });
      return json(200, {
        success: true,
        roles: [
          {
            botId: 'ops-bot',
            name: 'ops-bot',
            displayName: 'Ops Bot',
            status: 'active',
            audienceKind: 'team',
            allowedTools: ['shell', 'git'],
            maxTokensPerRun: 4000,
            botToken: 'SECRET_SHOULD_BE_STRIPPED',
          },
        ],
      });
    }
    if (url.pathname === '/v1/dolls/bindings') {
      return json(200, {
        success: true,
        bindings: [{ bindingId: 'b1', botId: 'ops-bot', channel: 'telegram', status: 'active', connectionId: 'conn-1', token: 'SECRET' }],
      });
    }
    if (url.pathname === '/v1/dolls/connections/health') {
      return json(200, {
        success: true,
        connections: [
          { connectionId: 'conn-1', platform: 'telegram', status: 'healthy', healthy: true, consecutiveFailures: 0, lastError: 'failed reading C:\\secret\\.env sk-1234567890abcdef' },
        ],
      });
    }
    if (url.pathname === '/v1/dolls/budgets') {
      return json(200, {
        success: true,
        snapshot: {
          globalDailyLimit: 200000,
          globalDailyUsed: 3400,
          roles: [{ botId: 'ops-bot', dailyMaxTokens: 50000, tokensUsed: 2200, dailyMaxRuns: 10, runsUsed: 3 }],
        },
      });
    }
    if (url.pathname === '/v1/dolls/proactive/outbox') {
      return json(200, {
        success: true,
        entries: [
          { operationKey: 'op-1', botId: 'ops-bot', channel: 'telegram', status: 'confirmed', summary: 'Build finished at /Users/me/secret', createdAt: '2027-01-03T02:00:00Z' },
        ],
      });
    }
    if (url.pathname === '/v1/dolls/companion' && method === 'GET') {
      return json(200, { success: true, config: state.companion, mounted: true, dollId: 'aria' });
    }
    if (url.pathname === '/v1/dolls/companion' && (method === 'PUT' || method === 'POST')) {
      state.companion = { ...state.companion, ...(body || {}) };
      return json(200, { success: true, config: state.companion, mounted: true, dollId: 'aria' });
    }
    if (url.pathname === '/v1/voice/status' && method === 'GET') {
      return json(200, { success: true, tts: { provider: 'gemini', voice: 'Leda', ready: true } });
    }
    if (url.pathname === '/v1/voice/tts' && method === 'POST') {
      state.ttsCalls.push(body);
      if (failTts) {
        return json(200, { success: false, fallback: 'browser-local', error: 'tts unavailable' });
      }
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'X-TTS-Provider': 'gemini',
      });
      res.end(Buffer.from('RIFF_FAKE_WAV'));
      return;
    }
    const chatMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/chat$/);
    if (chatMatch && method === 'POST') {
      const sessionId = decodeURIComponent(chatMatch[1]);
      state.chatCalls.push({ sessionId, body });
      if (body?.message?.includes('SLOW_CANCEL')) {
        await new Promise((r) => setTimeout(r, 800));
      }
      return json(200, { output: `Brain reply for ${sessionId}: ${body?.message || ''}` });
    }
    if (url.pathname === '/v1/events/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': ok\n\n');
      req.on('close', () => res.end());
      return;
    }
    json(404, { error: `unhandled ${url.pathname}` });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        state,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

test('bot-role-normalizer strips secrets, tokens, and local filesystem paths', () => {
  const roles = normalizeBotRoles([{ botId: 'ops', displayName: 'Ops', allowedTools: ['git'], apiKey: 'sk-1234567890abcdef' }]);
  assert.equal(roles[0].id, 'ops');
  assert.equal(roles[0].provenance, 'brain-bot-role');
  assert.equal('apiKey' in roles[0], false);

  const health = normalizeBotConnectionsHealth([{ connectionId: 'c1', platform: 'telegram', lastError: 'err C:\\Users\\bob\\.env sk-abcdef1234567890' }]);
  assert.equal(health[0].lastError.includes('C:\\Users\\bob'), false);
  assert.equal(health[0].lastError.includes('sk-abcdef'), false);

  const outbox = normalizeProactiveOutbox([{ operationKey: 'k1', botId: 'ops', summary: 'read /home/alice/secret.key' }]);
  assert.equal(outbox[0].summary.includes('/home/alice'), false);
});

test('Phase 1 live bridge, /api/mobile/*, unified TTS delegation, and scope=mobile SSE', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-mobile-p1-'));
  const brain = await startMockBrainServer();
  const yongyeon = createYongyeonServer({
    dbPath: path.join(tmpDir, 'world.db'),
    port: 0,
    syncIntervalMs: 0,
    enableEventStream: false,
    bridgeOptions: { apiUrl: brain.url, token: 'test-token', enableLocalMirror: false },
  });
  const addr = await yongyeon.start();
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Briefing merges aria, brain-bot-role, budgets, outbox, journal with provenance
    const briefRes = await fetch(`${base}/api/mobile/briefing?limit=20`);
    assert.equal(briefRes.status, 200);
    const brief = await briefRes.json();
    assert.equal(brief.ok, true);
    assert.equal(brief.bridgeMode, 'brain-api');
    const opsBot = brief.bots.find((b) => b.id === 'ops-bot');
    assert.ok(opsBot);
    assert.equal(opsBot.provenance, 'brain-bot-role');
    assert.equal(opsBot.budget.dailyTokensUsed, 2200);
    assert.equal(opsBot.connections[0].health.healthy, true);
    assert.equal(opsBot.connections[0].health.lastError.includes('sk-1234567890'), false);
    assert.ok(brief.events.some((e) => e.provenance === 'brain-proactive'));
    assert.ok(brief.events.some((e) => e.provenance === 'brain-doll'));
    assert.equal(brief.companion.enabled, true);

    // Filter by botId
    const filteredRes = await fetch(`${base}/api/mobile/briefing?botId=ops-bot`);
    const filtered = await filteredRes.json();
    assert.ok(filtered.events.every((e) => e.botId === 'ops-bot'));

    // 2. Companion GET/PUT proxy
    const compPut = await fetch(`${base}/api/mobile/companion`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingStyle: 'concise', incognitoDefault: true }),
    });
    assert.equal(compPut.status, 200);
    const compData = await compPut.json();
    assert.equal(compData.companion.openingStyle, 'concise');
    assert.equal(compData.companion.incognitoDefault, true);

    // 3. Dispatch task to brain BotRole -> brain-session runtime
    const dispTask = await fetch(`${base}/api/mobile/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: 'ops-bot', mode: 'task', text: 'Check CI status' }),
    });
    assert.equal(dispTask.status, 200);
    const dispTaskJson = await dispTask.json();
    assert.equal(dispTaskJson.ok, true);
    assert.equal(dispTaskJson.runtime, 'brain-session');
    assert.equal(dispTaskJson.status, 'succeeded');

    // 4. Dispatch task to world-local bot -> company-queue + cancel
    const localTask = await fetch(`${base}/api/mobile/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: 'helper-local', mode: 'task', text: 'Organize notes', kind: 'read' }),
    });
    assert.equal(localTask.status, 201);
    const localTaskJson = await localTask.json();
    assert.equal(localTaskJson.runtime, 'company-queue');

    const cancelLocal = await fetch(`${base}/api/mobile/dispatch/${localTaskJson.itemId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(cancelLocal.status, 200);
    const cancelJson = await cancelLocal.json();
    assert.equal(cancelJson.status, 'cancelled');

    // 5. Incognito chat must NOT leak into briefing log
    const incChat = await fetch(`${base}/api/mobile/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: 'ops-bot', mode: 'chat', text: 'PRIVATE_SECRET_PHRASE', incognito: true }),
    });
    assert.equal(incChat.status, 200);
    const incJson = await incChat.json();
    assert.equal(incJson.incognito, true);
    assert.equal(brain.state.chatCalls.some((c) => c.body?.incognito === true), true);

    const briefAfterInc = await (await fetch(`${base}/api/mobile/briefing?limit=50`)).json();
    assert.equal(briefAfterInc.events.some((e) => String(e.summary || '').includes('PRIVATE_SECRET_PHRASE')), false);

    // 6. Unified Voice delegation (Brain /v1/voice/status + /v1/voice/tts)
    const vsRes = await fetch(`${base}/api/voice/status`);
    const vs = await vsRes.json();
    assert.equal(vs.providerSource, 'brain-api');
    assert.equal(vs.tts.provider, 'gemini');

    const ttsRes = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '안녕하세요', lang: 'ko' }),
    });
    assert.equal(ttsRes.status, 200);
    assert.equal(ttsRes.headers.get('x-tts-source'), 'brain-api');
    assert.equal(ttsRes.headers.get('x-tts-provider'), 'gemini');
    assert.equal(await ttsRes.text(), 'RIFF_FAKE_WAV');

    // 7. Mobile SSE scope works and emits initial state
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${base}/api/events?scope=mobile`, { signal: sseAbort.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const firstChunk = await reader.read();
    const textChunk = new TextDecoder().decode(firstChunk.value);
    assert.ok(textChunk.includes('"scope":"mobile"'), textChunk);
    sseAbort.abort();
  } finally {
    await yongyeon.close();
    await brain.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 1 handles partial Brain endpoint failure and offline fallback gracefully', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-mobile-p1-fb-'));
  const brain = await startMockBrainServer({ failRoles: true, failTts: true });
  const yongyeon = createYongyeonServer({
    dbPath: path.join(tmpDir, 'world.db'),
    port: 0,
    syncIntervalMs: 0,
    enableEventStream: false,
    bridgeOptions: { apiUrl: brain.url, token: 'test-token', enableLocalMirror: false },
  });
  const addr = await yongyeon.start();
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // Partial failure on /v1/dolls/roles still keeps bridge alive
    const brief = await (await fetch(`${base}/api/mobile/briefing`)).json();
    assert.equal(brief.ok, true);
    assert.equal(brief.bridgeMode, 'brain-api');
    assert.ok(brief.bots.some((b) => b.id === 'aria'));

    // Offline companion fallback
    const offlineY = createYongyeonServer({
      dbPath: path.join(tmpDir, 'offline.db'),
      port: 0,
      syncIntervalMs: 0,
      enableBrainBridge: false,
      bridgeOptions: { enableApi: false, enableLocalMirror: false },
    });
    const offAddr = await offlineY.start();
    try {
      const compOff = await (await fetch(`http://127.0.0.1:${offAddr.port}/api/mobile/companion`)).json();
      assert.equal(compOff.ok, true);
      assert.equal(compOff.available, false);
      assert.equal(compOff.offline, true);
      const vsOff = await (await fetch(`http://127.0.0.1:${offAddr.port}/api/voice/status`)).json();
      assert.equal(vsOff.providerSource, 'yongyeon-local');
    } finally {
      await offlineY.close();
    }
  } finally {
    await yongyeon.close();
    await brain.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
