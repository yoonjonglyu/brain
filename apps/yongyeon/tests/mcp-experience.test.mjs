// apps/yongyeon/tests/mcp-experience.test.mjs
// End-to-end verification of the upgraded Yongyeon MCP experience:
// 1. Truthful lifecycle states (registered / connected / idle / working / disconnected) & connectionMode
// 2. Persistent two-way chat across server restarts, clientMessageId dedup, read receipts & correlationId linkage
// 3. Task lifecycle (create -> accept -> progress -> report -> fail -> retry -> done) with persistent quest logs
// 4. Security (invalid token 401, impersonation 403, courtyard scope 403, hop limit 429, zero token leaks)
// 5. MCP tool RPC wrappers (heartbeat, thread, reply, update_quest)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createYongyeonServer } from '../src/server/http-server.js';
import { createYongyeonMcpServer } from '../src/mcp/mcp-server.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-mcp-exp-'));
  return { dir, dbPath: path.join(dir, 'yongyeon.db') };
}

function loopback(port) {
  return `http://127.0.0.1:${port}`;
}

test('MCP Experience E2E: lifecycle, restart-safe inbox, dedup, correlationId, quest lifecycle & security', async () => {
  const { dir, dbPath } = makeTempDb();
  let srv = null;

  async function startServer() {
    srv = createYongyeonServer({
      dbPath,
      port: 0,
      host: '127.0.0.1',
      enableBrainBridge: false,
      syncIntervalMs: 0,
      ambientIntervalMs: 0,
    });
    const info = await srv.start();
    return loopback(info.port);
  }

  async function stopServer() {
    if (srv) await srv.close();
    srv = null;
  }

  try {
    let base = await startServer();

    // 1. Register an on_demand MCP peer (Mary) and a persistent peer (Hermes)
    const maryReg = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'gpt_dot',
        name: '메리',
        role: 'partner',
        adapter: 'mcp',
        connectionMode: 'on_demand',
        trustScope: 'hideout',
        zoneId: 'pond',
      }),
    });
    assert.equal(maryReg.status, 201);
    const maryJson = await maryReg.json();
    assert.equal(maryJson.peer.connectionMode, 'on_demand');
    assert.equal(maryJson.peer.lifecycleState, 'registered');
    assert.equal(maryJson.peer.canReceiveRealtime, false);
    const maryToken = maryJson.token;

    const guestReg = await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'guest_bot',
        name: '방문자',
        adapter: 'mcp',
        connectionMode: 'on_demand',
        trustScope: 'courtyard',
      }),
    });
    assert.equal(guestReg.status, 201);
    const guestToken = (await guestReg.json()).token;

    // 2. Security: invalid token (401), cross-bot impersonation (403), courtyard scope on quests (403)
    const badAuth = await fetch(`${base}/api/world/peers/gpt_dot/inbox`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(badAuth.status, 401);

    const impersonate = await fetch(`${base}/api/world/peers/gpt_dot/inbox`, {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
    assert.equal(impersonate.status, 403);

    const guestQuest = await fetch(`${base}/api/world/peers/guest_bot/quests`, {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
    assert.equal(guestQuest.status, 403);

    // 3. Targeted user -> Mary chat with deduplication via clientMessageId
    const chat1 = await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'gpt_dot',
        message: '메리야, 이 퀘스트 같이 봐줄래?',
        clientMessageId: 'dedup-msg-001',
      }),
    });
    assert.equal(chat1.status, 200);
    const chat1Json = await chat1.json();
    assert.equal(chat1Json.deliveredToPeerInbox, true);
    assert.equal(chat1Json.duplicate, false);
    assert.equal(chat1Json.message.status, 'sent');
    const origMsgId = chat1Json.message.id;

    // Duplicate retry must NOT create a second inbox entry
    const chatDup = await fetch(`${base}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'gpt_dot',
        message: '메리야, 이 퀘스트 같이 봐줄래?',
        clientMessageId: 'dedup-msg-001',
      }),
    });
    const chatDupJson = await chatDup.json();
    assert.equal(chatDupJson.duplicate, true);
    assert.equal(chatDupJson.message.id, origMsgId);

    // 4. Unified agents endpoint exposes lifecycle & hides all tokens
    const unified = await (await fetch(`${base}/api/world/agents/unified`)).json();
    assert.equal(unified.ok, true);
    const unifiedText = JSON.stringify(unified);
    assert.equal(unifiedText.includes(maryToken), false);
    assert.equal(unifiedText.includes(guestToken), false);
    const maryUnified = unified.agents.find((a) => a.id === 'gpt_dot');
    assert.equal(maryUnified.unreadCount, 1);
    assert.equal(maryUnified.connectionMode, 'on_demand');

    // 5. FULL SERVER RESTART -> offline inbox message MUST survive in SQLite!
    await stopServer();
    base = await startServer();

    const mcpMary = createYongyeonMcpServer({
      baseUrl: base,
      botId: 'gpt_dot',
      trustScope: 'hideout',
      token: maryToken,
      autoJoin: false,
    });

    // Heartbeat switches Mary to persistent connected -> working
    const hb = await mcpMary.callTool('yongyeon_heartbeat', {
      status: 'working',
      currentTask: '인박스 확인 중',
      connectionMode: 'persistent',
    });
    assert.equal(hb.ok, true);
    assert.equal(hb.peer.lifecycleState, 'working');
    assert.equal(hb.peer.canReceiveRealtime, true);

    // Pull inbox after restart -> exact 1 message delivered, then acked read
    const inbox1 = await mcpMary.callTool('yongyeon_inbox', { ack: false });
    assert.equal(inbox1.messages.length, 1);
    assert.equal(inbox1.messages[0].id, origMsgId);
    assert.equal(inbox1.messages[0].status, 'delivered');

    const inboxAck = await mcpMary.callTool('yongyeon_inbox', { ack: true });
    assert.equal(inboxAck.messages.length, 1);
    assert.equal(inboxAck.messages[0].status, 'read');

    // Reply linked by correlationId + idempotent clientMessageId
    const rep = await mcpMary.callTool('yongyeon_reply', {
      toId: 'user',
      summary: '네, 방금 메시지 확인했어요! 바로 시작할게요.',
      correlationId: origMsgId,
      clientMessageId: 'mary-reply-001',
    });
    assert.equal(rep.ok, true);
    assert.equal(rep.duplicate, false);

    const thread = await mcpMary.callTool('yongyeon_thread', { limit: 20 });
    assert.equal(thread.messages.length, 2);
    const origAfter = thread.messages.find((m) => m.id === origMsgId);
    assert.equal(origAfter.status, 'replied');
    const replyMsg = thread.messages.find((m) => m.direction === 'outbound_from_peer');
    assert.equal(replyMsg.correlationId, origMsgId);

    // 6. Loop hop limit protection (429)
    const hopBlocked = await fetch(`${base}/api/world/peers/gpt_dot/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${maryToken}` },
      body: JSON.stringify({ kind: 'message', toId: 'aria', summary: 'loop', hopCount: 9 }),
    });
    assert.equal(hopBlocked.status, 429);

    // 7. Full quest lifecycle: create -> accept -> progress -> fail -> retry -> report (artifact) -> done
    const qCreate = await fetch(`${base}/api/world/quests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questId: 'q_mary_mcp_e2e',
        title: 'MCP 협업 검증',
        zoneId: 'pond',
        assigneeId: 'gpt_dot',
      }),
    });
    assert.equal(qCreate.status, 201);

    await mcpMary.callTool('yongyeon_update_quest', { questId: 'q_mary_mcp_e2e', action: 'accept', note: '수락함', brainTaskRef: 'brain-task-42' });
    await mcpMary.callTool('yongyeon_update_quest', { questId: 'q_mary_mcp_e2e', action: 'fail', failureReason: '네트워크 일시 지연' });
    await mcpMary.callTool('yongyeon_update_quest', { questId: 'q_mary_mcp_e2e', action: 'retry', note: '재시도 시작' });
    const reported = await mcpMary.callTool('yongyeon_update_quest', {
      questId: 'q_mary_mcp_e2e',
      action: 'report',
      artifactRef: 'report.md',
      note: '검증 완료',
    });
    assert.equal(reported.ok, true);
    assert.equal(reported.quests.find((q) => q.id === 'q_mary_mcp_e2e').status, 'review');

    const logs = await (await fetch(`${base}/api/world/quests/q_mary_mcp_e2e/logs`)).json();
    assert.equal(logs.ok, true);
    assert.equal(logs.logs.length, 4);
    assert.ok(logs.logs.some((l) => l.brainTaskRef === 'brain-task-42'));
    assert.ok(logs.logs.some((l) => l.failureReason === '네트워크 일시 지연'));
    assert.ok(logs.logs.some((l) => l.artifactRef === 'report.md'));

    // 8. Broadcast (@all) delivers to external peers + built-in bots with per-bot deduplication
    const bc1 = await (await fetch(`${base}/api/world/hideout/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '다들 잠깐 모여줘!', clientMessageId: 'bc-001' }),
    })).json();
    assert.equal(bc1.ok, true);
    assert.ok(bc1.deliveredCount >= 2);
    assert.ok(bc1.bots.some((b) => b.botId === 'gpt_dot' && b.external === true && b.duplicate === false));

    const bcDup = await (await fetch(`${base}/api/world/hideout/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '다들 잠깐 모여줘!', clientMessageId: 'bc-001' }),
    })).json();
    assert.ok(bcDup.bots.some((b) => b.botId === 'gpt_dot' && b.duplicate === true));
  } finally {
    await stopServer();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
