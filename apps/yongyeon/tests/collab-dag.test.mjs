// apps/yongyeon/tests/collab-dag.test.mjs
// Phase 3 E2E verification:
// 1. Versioned SHA-256 Artifact BlackBoard (parentId version bump)
// 2. Task DAG with dependsOn, DFS cycle guard (400), exclusive lockResource guard (409)
// 3. Reviewer / HITL approval gate (complete -> review -> approve -> done)
// 4. Automatic downstream unblock + real-time SSE yongyeon.task_ready push
// 5. Fail + Retry tracking & full SQLite persistence across server restart

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createYongyeonServer } from '../src/server/http-server.js';
import { createYongyeonMcpServer } from '../src/mcp/mcp-server.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-dag-'));
  return { dir, dbPath: path.join(dir, 'yongyeon.db') };
}

test('Phase 3 E2E: versioned artifacts, DAG auto-handoff, lock conflicts, approval gate, retry & restart persistence', async () => {
  const { dir, dbPath } = makeTempDb();
  let srv = null;
  let stopLoop = null;
  const ac = new AbortController();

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

    const hermesTok = (await (await fetch(`${base}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'hermes', name: '헤르메스', adapter: 'mcp', connectionMode: 'persistent', trustScope: 'hideout', zoneId: 'craft' }),
    })).json()).token;

    const hermesEvents = [];
    const mcpHermes = createYongyeonMcpServer({ baseUrl: base, botId: 'hermes', trustScope: 'hideout', token: hermesTok, autoJoin: false });
    stopLoop = mcpHermes.startEventLoop({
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

    // 1. Publish v1 spec artifact & v2 revision linked by parentId
    const spec1 = await (await fetch(`${base}/api/world/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'art_spec_v1', title: 'API Spec', kind: 'spec', content: 'v1 design notes', authorId: 'gpt_dot' }),
    })).json();
    assert.equal(spec1.ok, true);
    assert.equal(spec1.artifact.version, 1);
    assert.equal(spec1.artifact.sha256.length, 64);

    const spec2 = await (await fetch(`${base}/api/world/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'API Spec v2', kind: 'spec', content: 'v2 refined design', authorId: 'gpt_dot', parentId: spec1.artifact.id }),
    })).json();
    assert.equal(spec2.artifact.version, 2);
    assert.equal(spec2.artifact.parentId, spec1.artifact.id);

    // 2. Create 3-step DAG: design -> implement (with resource lock + approval) -> verify
    const tDesign = await (await fetch(`${base}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't_design', title: '설계 작성', assigneeId: 'gpt_dot', lockResource: 'file:api.js', inputArtifactIds: [spec2.artifact.id] }),
    })).json();
    assert.equal(tDesign.task.status, 'ready');

    const tImpl = await (await fetch(`${base}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't_impl', title: '구현', assigneeId: 'hermes', dependsOn: ['t_design'], lockResource: 'file:api.js', requireApproval: true }),
    })).json();
    assert.equal(tImpl.task.status, 'blocked');

    // Conflicting parallel task on same lockResource
    const tConflict = await (await fetch(`${base}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't_conflict', title: '동시 편집 시도', assigneeId: 'gpt_dot', lockResource: 'file:api.js' }),
    })).json();
    assert.equal(tConflict.task.status, 'ready');

    // Self-cycle rejected (400)
    const badCycle = await fetch(`${base}/api/world/dag/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't_self', title: 'cycle', dependsOn: ['t_self'] }),
    });
    assert.equal(badCycle.status, 400);

    // 3. Start design -> holds lockResource='file:api.js'; conflicting start must return 409
    await fetch(`${base}/api/world/dag/tasks/t_design/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const lockErr = await fetch(`${base}/api/world/dag/tasks/t_conflict/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(lockErr.status, 409);

    // Starting blocked downstream task must return 409
    const blockedErr = await fetch(`${base}/api/world/dag/tasks/t_impl/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(blockedErr.status, 409);

    // 4. Complete design -> auto-unblocks t_impl & wakes Hermes via real-time SSE!
    const doneDesign = await (await fetch(`${base}/api/world/dag/tasks/t_design/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outputArtifactId: spec2.artifact.id }),
    })).json();
    assert.equal(doneDesign.task.status, 'done');
    assert.ok(doneDesign.unblockedTasks.some((t) => t.id === 't_impl' && t.status === 'ready'));
    assert.equal(
      await waitFor(() => hermesEvents.some((e) => e.name === 'yongyeon.task_ready' && e.payload.task.id === 't_impl')),
      true
    );

    // 5. Start implement -> fail -> retry -> complete (enters review gate) -> owner approves (done!)
    await fetch(`${base}/api/world/dag/tasks/t_impl/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const failed = await (await fetch(`${base}/api/world/dag/tasks/t_impl/fail`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: '테스트 타임아웃' }),
    })).json();
    assert.equal(failed.task.status, 'failed');
    assert.equal(failed.task.failureReason, '테스트 타임아웃');

    const retried = await (await fetch(`${base}/api/world/dag/tasks/t_impl/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(retried.task.status, 'ready');
    assert.equal(retried.task.retryCount, 1);

    await fetch(`${base}/api/world/dag/tasks/t_impl/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const review = await (await fetch(`${base}/api/world/dag/tasks/t_impl/complete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(review.task.status, 'review');

    const approved = await (await fetch(`${base}/api/world/dag/tasks/t_impl/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(approved.task.status, 'done');

    stopLoop();
    ac.abort();

    // 6. Restart persistence check
    await stop();
    base = await start();
    const arts = await (await fetch(`${base}/api/world/artifacts`)).json();
    assert.equal(arts.artifacts.length, 2);
    const tasks = await (await fetch(`${base}/api/world/dag/tasks`)).json();
    assert.equal(tasks.tasks.find((t) => t.id === 't_impl').status, 'done');
  } finally {
    try { stopLoop?.(); } catch {}
    try { ac.abort(); } catch {}
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
