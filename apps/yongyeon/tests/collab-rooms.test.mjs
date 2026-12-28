// apps/yongyeon/tests/collab-rooms.test.mjs
// Phase 2 E2E verification:
// 1. Create shared room -> auto-gathers permitted participants, locks out courtyard guests
// 2. Turn-taking with @mention routing & SSE push delivery to nextSpeakerId
// 3. Deduplication via clientMessageId
// 4. Pause/resume Kill Switch (409 while paused)
// 5. Strict maxTurns budget auto-closes room (blocks infinite bot-to-bot ping-pong)
// 6. Restart persistence in SQLite & non-participant security guard (403)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createYongyeonServer } from '../src/server/http-server.js';
import { createYongyeonMcpServer } from '../src/mcp/mcp-server.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-room-'));
  return { dir, dbPath: path.join(dir, 'yongyeon.db') };
}

test('Phase 2 E2E: collab rooms, @mention routing, SSE push, pause/resume, maxTurns close & restart persistence', async () => {
  const { dir, dbPath } = makeTempDb();
  let srv = null;

  async function start() {
    srv = createYongyeonServer({
      dbPath,
      port: 0,
      host: '127.0.0.1',
      enableBrainBridge: false,
      syncIntervalMs: 0,
      ambientIntervalMs: 0,
    });
    const info = await srv.start();
    return `http://127.0.0.1:${info.port}`;
  }
  async function stop() {
    if (srv) await srv.close();
    srv = null;
  }

  try {
    let base = await start();

    const reg = async (botId, name, trustScope) =>
      (await (await fetch(`${base}/api/world/peers/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId, name, adapter: 'mcp', connectionMode: 'persistent', trustScope, zoneId: trustScope === 'hideout' ? 'pond' : 'courtyard' }),
      })).json()).token;

    const maryTok = await reg('gpt_dot', '메리', 'hideout');
    const hermesTok = await reg('hermes', '헤르메스', 'hideout');
    const guestTok = await reg('guest_muse', '게스트', 'courtyard');

    // Subscribe Hermes to real-time SSE room pushes
    const hermesEvents = [];
    const ac = new AbortController();
    const mcpHermes = createYongyeonMcpServer({ baseUrl: base, botId: 'hermes', trustScope: 'hideout', token: hermesTok, autoJoin: false });
    const mcpMary = createYongyeonMcpServer({ baseUrl: base, botId: 'gpt_dot', trustScope: 'hideout', token: maryTok, autoJoin: false });
    const stopLoop = mcpHermes.startEventLoop({
      signal: ac.signal,
      reconnectMs: 250,
      onEvent: (name, payload) => hermesEvents.push({ name, payload }),
    });

    const waitFor = async (pred, ms = 3000) => {
      const s = Date.now();
      while (Date.now() - s < ms) {
        if (pred()) return true;
        await new Promise((r) => setTimeout(r, 25));
      }
      return false;
    };
    assert.equal(await waitFor(() => hermesEvents.some((e) => e.name === 'yongyeon.connected')), true);

    // 1. Create room (maxTurns=3) -> gathers Mary & Hermes to craft, skips courtyard guest
    const createdRes = await fetch(`${base}/api/world/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic: '아키텍처 스탠드업',
        zoneId: 'craft',
        participants: ['gpt_dot', 'hermes', 'guest_muse'],
        maxTurns: 3,
      }),
    });
    assert.equal(createdRes.status, 201);
    const created = await createdRes.json();
    const roomId = created.room.id;
    assert.deepEqual(created.room.participants, ['gpt_dot', 'hermes']);
    assert.ok(created.skipped.some((s) => s.botId === 'guest_muse'));
    assert.equal(await waitFor(() => hermesEvents.some((e) => e.name === 'yongyeon.room_open' && e.payload.room.id === roomId)), true);

    // Security: non-participant guest cannot post (403)
    const guestPost = await fetch(`${base}/api/world/rooms/${roomId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guestTok}` },
      body: JSON.stringify({ fromId: 'guest_muse', body: '몰래 참여' }),
    });
    assert.equal(guestPost.status, 403);

    // 2. Turn 1: Mary mentions @hermes -> pushed to Hermes via SSE + nextSpeakerId='hermes'
    const t1 = await mcpMary.callTool('yongyeon_room_say', {
      roomId,
      body: '@hermes API 스키마 초안 확인해 줄래?',
      clientMessageId: 'turn-1',
    });
    assert.equal(t1.ok, true);
    assert.equal(t1.message.nextSpeakerId, 'hermes');
    assert.equal(t1.room.turnCount, 1);
    assert.equal(
      await waitFor(() => hermesEvents.some((e) => e.name === 'yongyeon.room_message' && e.payload.message.id === t1.message.id)),
      true
    );

    // Deduplication check
    const t1Dup = await mcpMary.callTool('yongyeon_room_say', {
      roomId,
      body: '@hermes API 스키마 초안 확인해 줄래?',
      clientMessageId: 'turn-1',
    });
    assert.equal(t1Dup.duplicate, true);
    assert.equal(t1Dup.message.id, t1.message.id);

    // 3. Pause Kill Switch blocks new turns (409), then resume allows
    const paused = await (await fetch(`${base}/api/world/rooms/${roomId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause' }),
    })).json();
    assert.equal(paused.room.status, 'paused');

    const blockedTurn = await fetch(`${base}/api/world/rooms/${roomId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hermesTok}` },
      body: JSON.stringify({ fromId: 'hermes', body: '정지 중 발언' }),
    });
    assert.equal(blockedTurn.status, 409);

    await fetch(`${base}/api/world/rooms/${roomId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resume' }),
    });

    // 4. Turn 2 & Turn 3 -> auto-closes room at maxTurns=3 (prevents infinite ping-pong)
    const t2 = await mcpHermes.callTool('yongyeon_room_say', { roomId, body: '@gpt_dot 확인 완료, 문제 없어요!' });
    assert.equal(t2.room.turnCount, 2);
    assert.equal(t2.autoClosed, false);

    const t3 = await mcpMary.callTool('yongyeon_room_say', { roomId, body: '좋아, 이대로 진행하자!' });
    assert.equal(t3.room.turnCount, 3);
    assert.equal(t3.autoClosed, true);
    assert.equal(t3.room.status, 'closed');

    // Overflow turn rejected (409)
    const overflow = await fetch(`${base}/api/world/rooms/${roomId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hermesTok}` },
      body: JSON.stringify({ fromId: 'hermes', body: '추가 발언' }),
    });
    assert.equal(overflow.status, 409);

    stopLoop();
    ac.abort();

    // 5. Restart persistence in SQLite
    await stop();
    base = await start();
    const persisted = await (await fetch(`${base}/api/world/rooms/${roomId}`)).json();
    assert.equal(persisted.ok, true);
    assert.equal(persisted.room.status, 'closed');
    assert.equal(persisted.room.messages.length, 3);
    assert.deepEqual(persisted.room.messages[0].mentions, ['hermes']);
  } finally {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
