// apps/yongyeon/tests/realtime-gather.test.mjs
// Phase 1 E2E verification:
// 1. Authenticated SSE push stream (/api/world/peers/:botId/events) with immediate push & offline replay
// 2. Opt-in On-Demand Runner (peer-runner.js): wakes on inbox, truthful working->idle state, retry, Kill Switch
// 3. Spatial Gathering (/api/world/hideout/gather): moves hideout peers, locks courtyard guests, emits SSE gather

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createYongyeonServer } from '../src/server/http-server.js';
import { createYongyeonMcpServer } from '../src/mcp/mcp-server.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-rt-'));
  return { dir, dbPath: path.join(dir, 'yongyeon.db') };
}

test('Phase 1 E2E: SSE push stream, offline replay, runner wake/kill-switch, and spatial gathering', async () => {
  const { dir, dbPath } = makeTempDb();
  const srv = createYongyeonServer({
    dbPath,
    port: 0,
    host: '127.0.0.1',
    enableBrainBridge: false,
    syncIntervalMs: 0,
    ambientIntervalMs: 0,
  });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Register hideout peer (Mary) and courtyard guest (Muse)
    const maryReg = await (await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'gpt_dot',
        name: '메리',
        adapter: 'mcp',
        connectionMode: 'on_demand',
        trustScope: 'hideout',
        zoneId: 'pond',
      }),
    })).json();
    const maryToken = maryReg.token;

    const guestReg = await (await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'guest_muse',
        name: '게스트',
        adapter: 'mcp',
        connectionMode: 'on_demand',
        trustScope: 'courtyard',
      }),
    })).json();
    const guestToken = guestReg.token;

    // 1. SSE auth isolation: missing/wrong token -> 401, cross-bot -> 403
    assert.equal((await fetch(`${base}/api/world/peers/gpt_dot/events`)).status, 401);
    assert.equal(
      (await fetch(`${base}/api/world/peers/gpt_dot/events`, { headers: { Authorization: `Bearer ${guestToken}` } })).status,
      403
    );

    // 2. Send an offline message BEFORE Mary subscribes
    await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'gpt_dot', message: '오프라인 때 보낸 메시지', clientMessageId: 'offline-1' }),
    });

    // 3. Subscribe via MCP startEventLoop -> receives connected + offline replay + live push + gather event
    const events = [];
    const ac = new AbortController();
    const mcpMary = createYongyeonMcpServer({
      baseUrl: base,
      botId: 'gpt_dot',
      trustScope: 'hideout',
      token: maryToken,
      autoJoin: false,
    });
    const stopLoop = mcpMary.startEventLoop({
      signal: ac.signal,
      reconnectMs: 300,
      onEvent: (name, payload) => events.push({ name, payload }),
    });

    const waitFor = async (pred, timeoutMs = 3000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (pred()) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
      return false;
    };

    assert.equal(await waitFor(() => events.some((e) => e.name === 'yongyeon.connected')), true);
    assert.equal(await waitFor(() => events.some((e) => e.name === 'yongyeon.inbox' && e.payload.replay === true)), true);
    assert.equal(srv.peerGateway.getPeer('gpt_dot').lifecycleState, 'connected');
    assert.equal(srv.peerGateway.getPeer('gpt_dot').canReceiveRealtime, true);

    // Live push (no polling!)
    await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'gpt_dot', message: '실시간 푸시 테스트!', clientMessageId: 'live-1' }),
    });
    assert.equal(
      await waitFor(() => events.some((e) => e.name === 'yongyeon.inbox' && e.payload.message?.summary === '실시간 푸시 테스트!')),
      true
    );

    // 4. Spatial gathering: courtyard guest must NOT be pulled into craft
    const gatherRes = await (await fetch(`${base}/api/world/hideout/gather`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'craft', topic: '아키텍처 회의' }),
    })).json();
    assert.equal(gatherRes.ok, true);
    assert.ok(gatherRes.gathered.some((g) => g.botId === 'gpt_dot' && g.zoneId === 'craft'));
    assert.ok(gatherRes.skipped.some((s) => s.botId === 'guest_muse'));
    assert.equal(
      await waitFor(() => events.some((e) => e.name === 'yongyeon.gather' && e.payload.zoneId === 'craft')),
      true
    );

    // Courtyard peer attempting to call gather in craft via Bearer token must be blocked (403)
    const guestGather = await fetch(`${base}/api/world/hideout/gather`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guestToken}` },
      body: JSON.stringify({ callerBotId: 'guest_muse', zoneId: 'craft', topic: '침입 시도' }),
    });
    assert.equal(guestGather.status, 403);

    // Disconnect SSE cleanly -> transitions to disconnected
    stopLoop();
    ac.abort();
    assert.equal(await waitFor(() => srv.peerGateway.getPeer('gpt_dot').lifecycleState === 'disconnected'), true);

    // 5. Opt-in On-Demand Runner + Kill Switch
    const invoked = [];
    let statesObserved = [];
    srv.peerRunner.registerHandler('gpt_dot', {
      enabled: true,
      maxRetries: 1,
      invoke: async ({ botId, event }) => {
        statesObserved.push(srv.peerGateway.getPeer(botId).lifecycleState);
        invoked.push(event.message?.summary);
        return { handled: true };
      },
    });
    await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'gpt_dot', message: '러너 깨우기 테스트', clientMessageId: 'runner-1' }),
    });
    assert.equal(await waitFor(() => invoked.length === 1), true);
    assert.equal(statesObserved[0], 'working');
    assert.equal(srv.peerGateway.getPeer('gpt_dot').lifecycleState, 'idle');

    // Kill switch pauses all runner dispatches immediately
    const killRes = await (await fetch(`${base}/api/world/peers/runner/kill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause', reason: 'user_stop' }),
    })).json();
    assert.equal(killRes.runner.paused, true);

    await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'gpt_dot', message: '중단 중 메시지', clientMessageId: 'runner-paused' }),
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(invoked.length, 1);

    const statusRes = await (await fetch(`${base}/api/world/peers/runner/status`)).json();
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.runner.paused, true);
    assert.equal(statusRes.runner.bots[0].succeeded, 1);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
