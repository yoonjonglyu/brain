// apps/yongyeon/tests/work-items-board.test.mjs
// End-to-end tests for Yongyeon v2 Phase 1B (Track B P0):
// 1. Unified WorkItem projection & CRUD across quests, collab_tasks (DAG), and company_task_queue.
// 2. Kanban board columns, DAG edges, filters, and transitions mirrored back to legacy APIs.
// 3. Brain ExecutionReceipt linking with EventBus work.item.receipt_linked & SQLite restart persistence.
// 4. AvatarPresetProvider read-only visuals exposed in /api/work/office and /api/world/office.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createYongyeonServer } from '../src/server/http-server.js';
import { normalizeWorkStatus, toKanbanColumn } from '../src/domains/work/tasks/work-item-service.js';

test('normalizeWorkStatus and toKanbanColumn map all 3 sources deterministically', () => {
  assert.equal(normalizeWorkStatus('quest', 'open'), 'open');
  assert.equal(normalizeWorkStatus('dag', 'blocked'), 'blocked');
  assert.equal(normalizeWorkStatus('company_queue', 'needs_approval'), 'review');
  assert.equal(normalizeWorkStatus('company_queue', 'queued'), 'ready');
  assert.equal(normalizeWorkStatus('company_queue', 'running'), 'in_progress');
  assert.equal(normalizeWorkStatus('company_queue', 'cancelled'), 'failed');

  assert.equal(toKanbanColumn('open'), 'todo');
  assert.equal(toKanbanColumn('ready'), 'todo');
  assert.equal(toKanbanColumn('blocked'), 'todo');
  assert.equal(toKanbanColumn('in_progress'), 'in_progress');
  assert.equal(toKanbanColumn('review'), 'review');
  assert.equal(toKanbanColumn('done'), 'done');
  assert.equal(toKanbanColumn('failed'), 'done');
});

test('E2E Track B P0: unified WorkItem board, transitions, ExecutionReceipt persistence, and Office avatar visuals', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-track-b-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  let srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  let info = await srv.start();
  let baseUrl = `http://127.0.0.1:${info.port}`;

  const postJson = (p, body = {}) =>
    fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  try {
    // 1. Static asset check for new Work Board UI module
    const jsRes = await fetch(`${baseUrl}/work/task-board.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type') || '', /text\/javascript/);

    // 2. Seed hideout bots
    const seedRes = await (await postJson('/api/work/hideout/seed', {})).json();
    assert.equal(seedRes.ok, true);
    const botId = seedRes.bots[0].id;

    // 3. Create items in all 3 sources (2 legacy + 1 unified)
    const questLegacy = await (await postJson('/api/world/quests', {
      title: '레거시 퀘스트 작업',
      zoneId: 'craft',
    })).json();
    assert.equal(questLegacy.ok, true);
    const questId = questLegacy.quest.id;

    const dag1 = await (await postJson('/api/work/items', {
      source: 'dag',
      title: '통합 DAG 선행 작업',
      assigneeId: botId,
      executionReceiptRef: 'rcpt_init_001',
      brainTaskRef: 'brain_t_1',
    })).json();
    assert.equal(dag1.ok, true);
    assert.equal(dag1.item.executionReceiptRef, 'rcpt_init_001');

    const dag2 = await (await postJson('/api/world/dag/tasks', {
      title: '후속 DAG 검증 작업',
      assigneeId: botId,
      dependsOn: [dag1.item.id],
    })).json();
    assert.equal(dag2.ok, true);
    assert.equal(dag2.task.status, 'blocked');

    const queueLegacy = await (await postJson('/api/world/company/queue', {
      botId,
      title: '컴퍼니 큐 작업',
      kind: 'read',
    })).json();
    assert.equal(queueLegacy.ok, true);
    const queueId = queueLegacy.task.id;

    // 4. Unified list & board summary & filters
    const listAll = await (await fetch(`${baseUrl}/api/work/items`)).json();
    assert.equal(listAll.ok, true);
    assert.equal(listAll.items.length, 4);
    assert.equal(listAll.board.bySource.quest, 1);
    assert.equal(listAll.board.bySource.dag, 2);
    assert.equal(listAll.board.bySource.company_queue, 1);
    assert.ok(listAll.board.edges.some((e) => e.from === dag1.item.id && e.to === dag2.task.id));

    const onlyDag = await (await fetch(`${baseUrl}/api/work/items?source=dag`)).json();
    assert.equal(onlyDag.items.length, 2);

    const onlyTodo = await (await fetch(`${baseUrl}/api/work/items?kanbanColumn=todo`)).json();
    assert.equal(onlyTodo.items.length, 4);

    // Ensure '/api/work/items/board' is NOT shadowed by '/api/work/items/:id'
    const boardOnly = await (await fetch(`${baseUrl}/api/work/items/board?source=dag`)).json();
    assert.equal(boardOnly.ok, true);
    assert.equal(boardOnly.board.total, 2);

    // 5. Transitions through unified endpoint reflect in legacy APIs
    const qStart = await (await postJson(`/api/work/items/${encodeURIComponent(questId)}/transition`, {
      source: 'quest',
      action: 'start',
      actorId: botId,
    })).json();
    assert.equal(qStart.ok, true);
    assert.equal(qStart.item.status, 'in_progress');
    const qLegacyCheck = await (await fetch(`${baseUrl}/api/world/quests`)).json();
    assert.equal(qLegacyCheck.quests.find((q) => q.id === questId).status, 'in_progress');

    await postJson(`/api/work/items/${encodeURIComponent(dag1.item.id)}/transition`, { action: 'start', actorId: botId });
    const d1Done = await (await postJson(`/api/work/items/${encodeURIComponent(dag1.item.id)}/transition`, { action: 'complete' })).json();
    assert.equal(d1Done.ok, true);
    assert.equal(d1Done.item.status, 'done');
    assert.equal(d1Done.unblockedTasks.length, 1);
    assert.equal(d1Done.unblockedTasks[0].id, dag2.task.id);

    const qQueueStart = await (await postJson(`/api/work/items/${encodeURIComponent(queueId)}/transition`, {
      source: 'company_queue',
      action: 'start',
    })).json();
    assert.equal(qQueueStart.ok, true);
    assert.equal(qQueueStart.item.status, 'in_progress');

    // 6. Link ExecutionReceipt + EventBus event + 404/400 validation
    const seenEvents = [];
    const offEvt = srv.eventBus.on('work.item.receipt_linked', (env) => seenEvents.push(env.payload));
    const rcptRes = await (await postJson(`/api/work/items/${encodeURIComponent(queueId)}/receipt`, {
      source: 'company_queue',
      executionReceiptRef: 'rcpt_brain_999',
      brainTaskRef: 'brain_task_42',
      receiptSummary: 'All checks passed',
    })).json();
    assert.equal(rcptRes.ok, true);
    assert.equal(rcptRes.item.executionReceiptRef, 'rcpt_brain_999');
    assert.equal(rcptRes.item.brainTaskRef, 'brain_task_42');
    assert.equal(seenEvents.length, 1);
    offEvt();

    assert.equal((await postJson('/api/work/items/nonexistent/receipt', { executionReceiptRef: 'x' })).status, 404);
    assert.equal((await postJson(`/api/work/items/${encodeURIComponent(queueId)}/receipt`, { executionReceiptRef: '' })).status, 400);

    // 7. AvatarPresetProvider read-only visuals in /api/work/office & /api/world/office
    const workOffice = await (await fetch(`${baseUrl}/api/work/office`)).json();
    assert.equal(workOffice.ok, true);
    assert.ok(workOffice.office.agentVisuals?.[botId]);
    assert.equal(workOffice.office.agentVisuals[botId].botId, botId);

    const worldOffice = await (await fetch(`${baseUrl}/api/world/office`)).json();
    assert.equal(worldOffice.ok, true);
    assert.ok(worldOffice.office.agentVisuals?.[botId]);

    // 8. Restart server on same DB -> linked ExecutionReceipt persists
    await srv.close();
    srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    info = await srv.start();
    baseUrl = `http://127.0.0.1:${info.port}`;

    const reloadedDag1 = await (await fetch(`${baseUrl}/api/work/items/${encodeURIComponent(dag1.item.id)}`)).json();
    assert.equal(reloadedDag1.ok, true);
    assert.equal(reloadedDag1.item.executionReceiptRef, 'rcpt_init_001');
    assert.equal(reloadedDag1.item.brainTaskRef, 'brain_t_1');

    const reloadedQueue = await (await fetch(`${baseUrl}/api/work/items/${encodeURIComponent(queueId)}`)).json();
    assert.equal(reloadedQueue.ok, true);
    assert.equal(reloadedQueue.item.executionReceiptRef, 'rcpt_brain_999');
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
