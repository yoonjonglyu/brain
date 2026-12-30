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


test('Authenticated replies, partial receipts, replay and review transitions', async (t) => {
  const { dir, dbPath } = makeTempDb();
  const srv = createYongyeonServer({ dbPath, port: 0, host: '127.0.0.1', enableBrainBridge: false, syncIntervalMs: 0, ambientIntervalMs: 0 });
  const baseUrl = loopback((await srv.start()).port);
  t.after(async () => { await srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const post = (route, body, token) => fetch(baseUrl + '/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}) },
    body: JSON.stringify(body),
  });
  async function register(botId) {
    const reg = await (await post('world/peers/register', { botId, name: botId, adapter: 'mcp', trustScope: 'hideout' })).json();
    assert.ok(reg.token);
    return { token: reg.token, mcp: createYongyeonMcpServer({ baseUrl, botId, token: reg.token, autoJoin: false }) };
  }
  const a = await register('audit_a');
  const b = await register('audit_b');
  const send = async id => (await (await post('world/hideout/chat', { botId:'audit_a', message:id, clientMessageId:id })).json()).message;
  const first = await send('alpha');
  const second = await send('beta');
  await t.test('do not accept a changed payload for an existing direct message key', async () => {
    const conflict = await post('world/hideout/chat', {botId:'audit_a',message:'changed',clientMessageId:'alpha'});
    assert.equal(conflict.status,409);
  });
  await t.test('read receipt only affects the addressed peer and message', async () => {
    const wrong = await post('world/peers/audit_b/messages/' + first.id + '/read', {}, b.token);
    assert.equal(wrong.status, 404);
    const ack = await a.mcp.callTool('yongyeon_inbox', { messageId: first.id, ack:true });
    assert.equal(ack.messages.length, 1);
    assert.equal(ack.messages[0].status, 'read');
    assert.deepEqual((await a.mcp.callTool('yongyeon_inbox')).messages.map(m => m.id), [second.id]);
  });
  await t.test('one peer inbox delivery per concurrent reply retry', async () => {
    const body = { toId:'audit_b', summary:'one handoff', clientMessageId:'handoff-1' };
    const receipts = await Promise.all([1,2].map(() => a.mcp.callTool('yongyeon_reply', body)));
    assert.equal(receipts.filter(r => r.duplicate).length, 1);
    assert.equal((await b.mcp.callTool('yongyeon_inbox')).messages.length, 1);
    const conflict = await post('world/peers/audit_a/reply', { ...body, summary:'unrelated' }, a.token);
    assert.equal(conflict.status, 409);
  });
  await t.test('a peer handoff cannot mark an unrelated user request replied', async () => {
    await a.mcp.callTool('yongyeon_reply', { toId:'audit_b', summary:'context', correlationId:second.id });
    assert.equal(srv.peerGateway.getThread('audit_a').find(m => m.id === second.id).status, 'delivered');
  });
  await t.test('a late read cannot undo a correlated reply', async () => {
    const reply = await a.mcp.callTool('yongyeon_reply', {summary:'answer',correlationId:second.id,clientMessageId:'answer-2'});
    assert.ok(reply.ok);
    await post('world/peers/audit_a/messages/' + second.id + '/read', {}, a.token);
    const thread = await (await fetch(baseUrl + '/api/world/hideout/threads/audit_a')).json();
    assert.equal(thread.messages.find(m=>m.id === second.id).status,'replied');
    assert.equal(thread.messages.filter(m=>m.summary === 'answer').length,1);
  });
  await t.test('runner rejection stays visible and can be recovered by the addressed peer', async () => {
    srv.peerRunner.registerHandler('audit_a', {maxRetries:0, async invoke() { return { ok:false }; }});
    const rejected = await send('runner-declined');
    const row = srv.peerGateway.getThread('audit_a').find(m => m.id === rejected.id);
    assert.equal(row.status, 'failed');
    const recovered = (await a.mcp.callTool('yongyeon_inbox')).messages.find(m => m.id === rejected.id);
    assert.equal(recovered.status, 'delivered');
    assert.equal(recovered.errorReason, null);
    srv.peerRunner.unregisterHandler('audit_a');
  });
  await t.test('review is not completion, stale operations do not reopen work', async () => {
    const seen = [];
    srv.eventBus.on('work.task.completed', e => seen.push(e.id));
    const route = 'world/dag/tasks';
    await post(route, {id:'work_a', title:'Audit', assigneeId:'audit_a', requireApproval:true});
    await post(route, {id:'work_b', title:'Blocked', dependsOn:['work_a']});
    const op = name => post(route + '/work_a/' + name, {});
    await op('start');
    const review = await (await op('complete')).json();
    assert.equal(review.task.status,'review');
    assert.equal(seen.length,0);
    assert.equal((await post(route + '/work_b/complete',{})).status,409);
    assert.equal((await op('approve')).status,200);
    assert.equal(seen.length,1);
    for (const name of ['start','complete','fail','retry','approve']) assert.equal((await op(name)).status,409);
  });
});


test('Chat controller retries the same send and ignores late thread data after switching bots', async () => {
  const { createChatVoiceController } = await import('../src/renderers/web-play/ui/chat-voice-controller.js');
  const state = { selectedChatTargetId:'alpha', selectedBotThread:[] };
  const keys = [];
  let finish;
  const chat = createChatVoiceController({
    state, showSpeech() {}, renderHideoutPanel() {},
    api: async (url, opts) => {
      if (url.endsWith('/chat')) {
        keys.push(JSON.parse(opts.body).clientMessageId);
        if (keys.length === 1) throw new Error('response lost');
        return {ok:true, botName:'Alpha', message:{ status:'sent' }};
      }
      if (url.includes('/threads/alpha') && keys.length === 0) return new Promise(r => { finish = r; });
      return {ok:true, messages:[{id:'latest'}]};
    },
  });
  const old = chat.refreshSelectedBotThread('alpha');
  state.selectedChatTargetId = 'beta';
  await chat.refreshSelectedBotThread('beta');
  finish({ok:true,messages:[{id:'old'}]});
  await old;
  assert.equal(state.selectedBotThread[0].id,'latest');
  assert.equal(await chat.sendSanctuaryChat('check'), false);
  await chat.sendSanctuaryChat('check');
  assert.ok(keys[0]);
  assert.equal(keys[0], keys[1]);
});

test('MCP reconnect serializes async delivery, deduplicates completed replay and stops the stream', async () => {
  const delivered = [];
  let attempts = 0;
  let closed = false;
  let attemptsB = 0;
  const mcp = createYongyeonMcpServer({
    baseUrl:loopback(1), botId:'test', token:'local-fixture', autoJoin:false,
    fetchImpl: async (_url, {signal}) => {
      const n = ++attempts;
      const body = new ReadableStream({
        start(controller) {
          const ids = n === 1 ? ['a', 'b'] : ['a','b','c'];
          const frame = ids.map(id => 'event: yongyeon.inbox\ndata: ' + JSON.stringify({message:{id},replay:n>1}) + '\n\n').join('');
          controller.enqueue(new TextEncoder().encode(frame));
          if (n === 1) controller.close();
          else signal?.addEventListener('abort', () => { closed = true; controller.close(); });
        },
        cancel() { closed = true; },
      });
      return new Response(body);
    },
  });
  const stop = mcp.startEventLoop({ reconnectMs:250, async onEvent(_, data) {
    const id = data.message.id;
    if (id === 'a') await new Promise(r => setTimeout(r, 25));
    if (id === 'b' && ++attemptsB === 1) throw new Error('consumer failed');
    delivered.push(id);
  }});
  try {
    for (let n=0; n<100 && !delivered.includes('c'); n++) await new Promise(r=>setTimeout(r,20));
  } finally { stop(); }
  assert.deepEqual(delivered, ['a','b','c']);
  assert.equal(attemptsB, 2);
  assert.equal(closed, true);
});


test('Unified work assignment and chat round trip over a real peer stream', async (t) => {
  const { createChatVoiceController } = await import('../src/renderers/web-play/ui/chat-voice-controller.js');
  const { dir, dbPath } = makeTempDb();
  const srv = createYongyeonServer({ dbPath, port:0, host:'127.0.0.1', enableBrainBridge:false, syncIntervalMs:0 });
  const baseUrl = loopback((await srv.start()).port);
  const api = async (url, opts) => (await fetch(baseUrl + url, { headers:{'Content-Type':'application/json'}, ...opts })).json();
  const post = (url, body) => api(url, {method:'POST',body:JSON.stringify(body)});
  const botId = 'fixture_runner';
  const mcp = createYongyeonMcpServer({ baseUrl, botId, token:'', trustScope:'hideout' });
  let stop;
  t.after(async () => { stop?.(); await srv.close(); fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}); });
  await Promise.all([mcp.callTool('yongyeon_join'),mcp.callTool('yongyeon_inbox')]);
  const state = { selectedChatTargetId:botId, selectedBotThread:[] };
  const chat = createChatVoiceController({state, api, showSpeech(){}, applyWorld(){}, renderHideoutPanel(){}});
  for (let i=0; i<42; i++) srv.peerGateway.enqueueInbox(botId, { summary:String(i), at:'2026-01-01T00:00:00Z' });
  await chat.sendSanctuaryChat('agent check');
  const pending = state.selectedBotThread.at(-1);
  assert.equal(pending.status,'sent');
  assert.equal(srv.peerGateway.getPeer(botId).unreadCount, 43);
  const events = [];
  const ids = [];
  const until = async (check) => {
    for (let i=0; i<120 && !check(); i++) await new Promise(r => setTimeout(r,25));
    assert.ok(check(), 'expected peer event or receipt');
  };
  stop = mcp.startEventLoop({ async onEvent(name, payload) {
    events.push(name);
    if (name !== 'yongyeon.inbox') return;
    ids.push(payload.message.summary);
    if (payload.message.id === pending.id) {
      await mcp.callTool('yongyeon_inbox', {messageId:pending.id,ack:true});
      await mcp.callTool('yongyeon_reply',{summary:'agent response',correlationId:pending.id,clientMessageId:'once'});
    }
  }});
  await until(() => srv.peerGateway.getThread(botId).at(-1)?.summary === 'agent response');
  assert.deepEqual(ids, [...Array.from({length:42},(_,i)=>String(i)), 'agent check']);
  await chat.refreshSelectedBotThread(botId);
  assert.equal(state.selectedBotThread.at(-2).status,'replied');
  assert.equal(state.selectedBotThread.at(-1).correlationId,pending.id);
  const task = await post('/api/work/items',{ source:'dag', title:'linked', assigneeId:botId });
  assert.equal(task.ok,true);
  await until(() => events.includes('yongyeon.task_ready'));
  assert.ok(events.every(name => name.startsWith('yongyeon.')));
  const transitions = [];
  srv.eventBus.on('work.task.started', e => transitions.push(e.id));
  const move = action => post('/api/work/items/' + task.item.id + '/transition', {action});
  assert.equal((await move('start')).item.status, 'in_progress');
  assert.equal((await move('fail')).item.status, 'failed');
  assert.equal((await move('retry')).item.status, 'ready');
  await until(() => events.filter(name => name === 'yongyeon.task_ready').length === 2);
  assert.equal(transitions.length,1);
  assert.equal((await move('start')).item.status,'in_progress');
  assert.equal((await move('complete')).item.status,'done');
  stop();
  await until(() => !srv.peerGateway.hasActiveSubscribers(botId));
});

test('Brain recovers after offline start and a closed event stream without resending chat', async (t) => {
  const {createServer} = await import('node:http');
  const {dir,dbPath} = makeTempDb();
  let online = false;
  let streams = 0;
  let chats = 0;
  const brain = createServer(async (req,res) => {
    if (req.headers.authorization !== 'Bearer fixture-token' || !online) { res.writeHead(503).end(); return; }
    if (req.url === '/v1/events/stream') {
      streams++;
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      res.write('event: snapshot\ndata: {"timestamp":"fixture"}\n\n');
      if (streams === 1) res.end();
      return;
    }
    if (req.url === '/v1/sessions/yongyeon-sanctuary/chat') {
      chats++;
      let raw = '';
      for await (const chunk of req) raw += chunk;
      res.end(JSON.stringify({ success:true,output:raw.includes('hello')?'bridge answer':'' }));
      return;
    }
    res.end('{}');
  });
  await new Promise(resolve=>brain.listen(0,'127.0.0.1',resolve));
  const srv = createYongyeonServer({ dbPath,port:0,syncIntervalMs:80,ambientIntervalMs:0,enableEventStream:true,
    bridgeOptions:{apiUrl:loopback(brain.address().port),token:'fixture-token',dataDir:dir} });
  t.after(async () => {
    await srv.close();
    brain.closeAllConnections();
    await new Promise(resolve=>brain.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const url = loopback((await srv.start()).port)+'/api/world/chat';
  const send = async()=> (await fetch(url, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'hello'})})).json();
  const offline = await send();
  assert.notEqual(offline.source,'brain-api');
  online = true;
  for (let i=0;i<100 && streams<2;i++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(streams,2);
  const result = await send();
  assert.equal(result.reply,'bridge answer');
  assert.equal(offline.brainUnavailable,true);
  assert.equal(result.brainUnavailable,false);
  assert.equal(chats,1);
  assert.equal(JSON.stringify(result).includes('fixture-token'),false);
});
