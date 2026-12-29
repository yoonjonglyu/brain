// apps/yongyeon/tests/collab-ui.test.mjs
// End-to-end tests for Collaboration Hub UI wiring, modular assets,
// collab/peers route-order independence, and live SSE event delivery.

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createYongyeonServer } from '../src/server/http-server.js';
import { createPeersRouter } from '../src/server/routes/peers.js';

function openSseCollector(url) {
  const events = [];
  let req = null;
  let buffer = '';
  const ready = new Promise((resolve, reject) => {
    req = http.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE failed with status ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let eventName = 'message';
          let dataRaw = '';
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (dataRaw) {
            try {
              events.push({ event: eventName, data: JSON.parse(dataRaw) });
            } catch {
              events.push({ event: eventName, data: dataRaw });
            }
          }
        }
      });
      resolve();
    });
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err);
    });
  });

  const waitFor = async (eventName, predicate = () => true, timeoutMs = 2500) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = events.find((e) => e.event === eventName && predicate(e.data));
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for SSE event '${eventName}' (seen: ${events.map((e) => e.event).join(', ')})`);
  };

  return { ready, events, waitFor, close: () => { try { req?.destroy(); } catch {} } };
}

test('Collab Hub HTML hooks and modular JS assets are served over HTTP', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /id="btn-collab-hub"/);
    assert.match(html, /id="collab-hub-panel"/);
    assert.match(html, /id="btn-hideout-rooms"/);

    for (const asset of [
      '/ui/world-stream.js',
      '/ui/collab-hub.js',
      '/ui/collab-rooms-view.js',
      '/ui/collab-dag-view.js',
      '/stage3d/terrain-builders.js',
      '/stage3d/bot-effects.js',
    ]) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200, `${asset} should return 200`);
      assert.match(res.headers.get('content-type') || '', /text\/javascript/);
      const body = await res.text();
      assert.ok(body.length > 200, `${asset} should not be empty`);
    }
  } finally {
    await srv.close();
  }
});

test('collab and peers routers are order-independent via RESERVED_PEER_SEGMENTS', async () => {
  let touched = false;
  const fakeCtx = {
    kernel: { getState: () => ({ entities: [] }) },
    peerGateway: {
      removePeer: () => { touched = true; return false; },
      authenticate: () => { touched = true; return { ok: false, status: 401, error: 'unexpected' }; },
      listPeers: () => [],
    },
    sseClients: new Set(),
    broadcast: () => {},
    touchUserActivity: () => {},
  };
  const handlePeers = createPeersRouter(fakeCtx);
  const res = {};
  const parsedUrl = new URL('http://127.0.0.1:3299/api/world/peers/runner/status');

  assert.equal(await handlePeers({}, res, { pathname: '/api/world/peers/runner/status', method: 'GET', parsedUrl }), false);
  assert.equal(await handlePeers({}, res, { pathname: '/api/world/peers/runner/kill', method: 'POST', parsedUrl }), false);
  assert.equal(await handlePeers({}, res, { pathname: '/api/world/peers/runner', method: 'DELETE', parsedUrl }), false);
  assert.equal(await handlePeers({}, res, { pathname: '/api/world/peers/register', method: 'DELETE', parsedUrl }), false);
  assert.equal(await handlePeers({}, res, { pathname: '/api/world/rooms', method: 'GET', parsedUrl }), false);
  assert.equal(touched, false);

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const stRes = await fetch(`${baseUrl}/api/world/peers/runner/status`);
    assert.equal(stRes.status, 200);
    const st = await stRes.json();
    assert.equal(st.ok, true);
    assert.equal(typeof st.runner.paused, 'boolean');

    const pauseRes = await fetch(`${baseUrl}/api/world/peers/runner/kill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause', reason: 'test_pause' }),
    });
    assert.equal(pauseRes.status, 200);
    assert.equal((await pauseRes.json()).runner.paused, true);

    const resumeRes = await fetch(`${baseUrl}/api/world/peers/runner/kill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resume' }),
    });
    assert.equal(resumeRes.status, 200);
    assert.equal((await resumeRes.json()).runner.paused, false);
  } finally {
    await srv.close();
  }
});

test('Collab Hub end-to-end API flow pushes room_state, room_message, artifact, and dag_task over SSE', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const sse = openSseCollector(`${baseUrl}/api/world/stream`);

  try {
    await sse.ready;

    // Seed crew bots
    const seedRes = await fetch(`${baseUrl}/api/world/hideout/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(seedRes.status, 200);
    const seeded = await seedRes.json();
    const bots = seeded.world.entities.filter((e) => e.kind === 'agent_bot');
    assert.ok(bots.length >= 2);

    // 1. Create room -> message -> pause -> resume -> close
    const roomRes = await fetch(`${baseUrl}/api/world/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic: 'UI 통합 점검',
        zoneId: 'pond',
        maxTurns: 4,
        participants: [bots[0].id, bots[1].id],
      }),
    });
    assert.equal(roomRes.status, 201);
    const { room } = await roomRes.json();
    await sse.waitFor('room_state', (d) => d?.room?.id === room.id && d?.room?.status === 'open');

    const msgRes = await fetch(`${baseUrl}/api/world/rooms/${encodeURIComponent(room.id)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromId: 'user',
        body: `@${bots[1].id} 체크리스트 확인해 주세요`,
        clientMessageId: 'ui_test_msg_1',
      }),
    });
    assert.equal(msgRes.status, 200);
    const msgJson = await msgRes.json();
    assert.equal(msgJson.message.nextSpeakerId, bots[1].id);
    await sse.waitFor('room_message', (d) => d?.message?.id === msgJson.message.id);

    for (const [action, expectedStatus] of [['pause', 'paused'], ['resume', 'open'], ['close', 'closed']]) {
      const ctrlRes = await fetch(`${baseUrl}/api/world/rooms/${encodeURIComponent(room.id)}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      assert.equal(ctrlRes.status, 200);
      assert.equal((await ctrlRes.json()).room.status, expectedStatus);
      await sse.waitFor('room_state', (d) => d?.room?.id === room.id && d?.room?.status === expectedStatus);
    }

    // 2. Publish artifact v1 & v2
    const art1Res = await fetch(`${baseUrl}/api/world/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: room.id, title: '설계 초안', kind: 'spec', content: 'v1 spec', authorId: 'user' }),
    });
    assert.equal(art1Res.status, 201);
    const art1 = (await art1Res.json()).artifact;
    assert.equal(art1.version, 1);
    await sse.waitFor('artifact', (d) => d?.artifact?.id === art1.id);

    const art2Res = await fetch(`${baseUrl}/api/world/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: room.id,
        title: '설계 초안',
        kind: 'spec',
        content: 'v2 spec refined',
        authorId: 'user',
        parentId: art1.id,
      }),
    });
    assert.equal(art2Res.status, 201);
    const art2 = (await art2Res.json()).artifact;
    assert.equal(art2.version, 2);
    assert.equal(art2.parentId, art1.id);
    await sse.waitFor('artifact', (d) => d?.artifact?.id === art2.id);

    // 3. Create 2 dependent DAG tasks with exclusive lockResource & review gate
    const t1Res = await fetch(`${baseUrl}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: room.id,
        title: '핵심 모듈 수정',
        assigneeId: bots[0].id,
        reviewerId: 'user',
        lockResource: 'src/app.js',
        requireApproval: true,
      }),
    });
    assert.equal(t1Res.status, 201);
    const t1 = (await t1Res.json()).task;
    assert.equal(t1.status, 'ready');
    await sse.waitFor('dag_task', (d) => d?.task?.id === t1.id && d?.task?.status === 'ready');

    const conflictTaskRes = await fetch(`${baseUrl}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: room.id,
        title: '동일 파일 충돌 작업',
        assigneeId: bots[1].id,
        lockResource: 'src/app.js',
      }),
    });
    assert.equal(conflictTaskRes.status, 201);
    const conflictTask = (await conflictTaskRes.json()).task;

    const t2Res = await fetch(`${baseUrl}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: room.id,
        title: '후속 검증',
        assigneeId: bots[1].id,
        dependsOn: [t1.id],
      }),
    });
    assert.equal(t2Res.status, 201);
    const t2 = (await t2Res.json()).task;
    assert.equal(t2.status, 'blocked');

    // Start t1 -> verify lock conflict 409 on conflictTask
    const start1 = await fetch(`${baseUrl}/api/world/dag/tasks/${encodeURIComponent(t1.id)}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(start1.status, 200);
    assert.equal((await start1.json()).task.status, 'in_progress');

    const lockErr = await fetch(`${baseUrl}/api/world/dag/tasks/${encodeURIComponent(conflictTask.id)}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(lockErr.status, 409);

    // Complete t1 -> review -> approve -> t2 auto-unblocks to ready
    const comp1 = await fetch(`${baseUrl}/api/world/dag/tasks/${encodeURIComponent(t1.id)}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outputArtifactId: art2.id }),
    });
    assert.equal(comp1.status, 200);
    assert.equal((await comp1.json()).task.status, 'review');

    const appr1 = await fetch(`${baseUrl}/api/world/dag/tasks/${encodeURIComponent(t1.id)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(appr1.status, 200);
    const apprJson = await appr1.json();
    assert.equal(apprJson.task.status, 'done');
    assert.equal(apprJson.unblockedTasks.length, 1);
    assert.equal(apprJson.unblockedTasks[0].id, t2.id);
    assert.equal(apprJson.unblockedTasks[0].status, 'ready');
    await sse.waitFor('dag_task', (d) => d?.task?.id === t2.id && d?.task?.status === 'ready');
  } finally {
    sse.close();
    await srv.close();
  }
});
