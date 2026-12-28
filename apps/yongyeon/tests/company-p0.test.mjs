// apps/yongyeon/tests/company-p0.test.mjs
// Phase 5 P0 tests: Aside 3-tier permissions, pre-execution audit trail,
// OpenBot per-bot task queue with context retention, and FallbackRouter model-switch notes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteWorldStore } from '../src/store/sqlite-store.js';
import { createCompanyService } from '../src/company/company-service.js';
import { createYongyeonServer } from '../src/server/http-server.js';

test('Aside 3-tier permission model enforces read_only, guard, and full_access', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });

    // Default tier is guard
    assert.equal(company.getBotPermission('bot_alpha').tier, 'guard');

    // guard allows read directly, holds mutate in needs_approval
    const readRes = company.enqueueTask({ botId: 'bot_alpha', title: 'Read workspace status', kind: 'read' });
    assert.equal(readRes.ok, true);
    assert.equal(readRes.task.status, 'queued');

    const guardedRes = company.enqueueTask({ botId: 'bot_alpha', title: 'Update release checklist', kind: 'mutate' });
    assert.equal(guardedRes.ok, true);
    assert.equal(guardedRes.needsApproval, true);
    assert.equal(guardedRes.task.status, 'needs_approval');

    // Non-human cannot self-approve a guarded task
    const selfApprove = company.transitionTask(guardedRes.task.id, { action: 'approve', actorId: 'bot_alpha' });
    assert.equal(selfApprove.ok, false);
    assert.equal(selfApprove.code, 'APPROVAL_FORBIDDEN');

    // Human user can approve -> moves to queued
    const userApprove = company.transitionTask(guardedRes.task.id, { action: 'approve', actorId: 'user' });
    assert.equal(userApprove.ok, true);
    assert.equal(userApprove.task.status, 'queued');

    // read_only blocks mutating/tool_call tasks and writes a denied audit row
    const setRo = company.setBotPermission('bot_alpha', 'read_only', { note: 'inspection window' });
    assert.equal(setRo.ok, true);
    assert.equal(setRo.permission.tier, 'read_only');

    const deniedRes = company.enqueueTask({ botId: 'bot_alpha', title: 'Run external tool', kind: 'tool_call' });
    assert.equal(deniedRes.ok, false);
    assert.equal(deniedRes.code, 'PERMISSION_DENIED');
    assert.equal(deniedRes.audit.phase, 'denied');

    // full_access allows tool_call directly into queued
    const setFull = company.setBotPermission('bot_alpha', 'full_access');
    assert.equal(setFull.ok, true);
    const fullRes = company.enqueueTask({ botId: 'bot_alpha', title: 'Run external tool', kind: 'tool_call' });
    assert.equal(fullRes.ok, true);
    assert.equal(fullRes.needsApproval, false);
    assert.equal(fullRes.task.status, 'queued');
  } finally {
    store.close();
  }
});

test('Pre-execution audit trail persists pending row BEFORE executor runs and redacts secrets', async () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });
    company.setBotPermission('bot_audit', 'full_access');

    let observedRowInsideExecutor = null;
    const runRes = await company.runWithPreAudit({
      botId: 'bot_audit',
      action: 'tool:inspect_repo',
      kind: 'tool_call',
      inputSummary: 'Checking with token sk-1234567890abcdef1234567890',
      executor: async ({ auditId }) => {
        // Verify the row is ALREADY persisted in SQLite as 'pending' before completion
        observedRowInsideExecutor = store.getCompanyAudit(auditId);
        return { summary: 'inspected 4 files' };
      },
    });

    assert.equal(runRes.ok, true);
    assert.ok(observedRowInsideExecutor, 'Expected pending audit row in DB prior to execution');
    assert.equal(observedRowInsideExecutor.phase, 'pending');
    assert.equal(observedRowInsideExecutor.finalizedAt, null);
    assert.ok(!observedRowInsideExecutor.inputSummary.includes('sk-1234567890abcdef1234567890'));

    // Finalized row is completed with outputSummary and durationMs
    assert.equal(runRes.audit.phase, 'completed');
    assert.equal(runRes.audit.outputSummary, 'inspected 4 files');
    assert.equal(typeof runRes.audit.durationMs, 'number');

    // Failing executor records 'failed' audit phase
    const failRes = await company.runWithPreAudit({
      botId: 'bot_audit',
      action: 'tool:failing_call',
      kind: 'tool_call',
      inputSummary: 'trigger failure',
      executor: async () => {
        throw new Error('upstream timeout');
      },
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.audit.phase, 'failed');
    assert.match(failRes.audit.outputSummary, /upstream timeout/);

    // read_only bot never invokes executor and logs 'denied'
    company.setBotPermission('bot_ro', 'read_only');
    let invoked = false;
    const blocked = await company.runWithPreAudit({
      botId: 'bot_ro',
      action: 'tool:write_file',
      kind: 'mutate',
      executor: async () => {
        invoked = true;
        return 'should not run';
      },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.denied, true);
    assert.equal(invoked, false);
    assert.equal(blocked.audit.phase, 'denied');
  } finally {
    store.close();
  }
});

test('OpenBot per-bot task queue supports priority dequeue, pause/resume context retention, and cancel', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });
    company.setBotPermission('bot_worker', 'full_access');

    const low = company.enqueueTask({
      botId: 'bot_worker',
      title: 'Low priority cleanup',
      kind: 'mutate',
      priority: 1,
      context: { step: 1, apiKey: 'super-secret-value' },
    });
    const high = company.enqueueTask({
      botId: 'bot_worker',
      title: 'High priority triage',
      kind: 'mutate',
      priority: 10,
      context: { ticket: 'OPS-42', cursor: 'init' },
    });

    // Secret keys in context are redacted
    assert.equal(low.task.context.apiKey, '[REDACTED]');

    // Dequeue picks highest priority task first
    const started = company.dequeueNext('bot_worker');
    assert.equal(started.ok, true);
    assert.equal(started.task.id, high.task.id);
    assert.equal(started.task.status, 'running');

    // Second dequeue while running returns BOT_BUSY
    const busy = company.dequeueNext('bot_worker');
    assert.equal(busy.ok, false);
    assert.equal(busy.code, 'BOT_BUSY');

    // Pause preserves and merges context
    const paused = company.transitionTask(high.task.id, {
      action: 'pause',
      contextPatch: { cursor: 'step-2', checkpoint: 'saved' },
    });
    assert.equal(paused.ok, true);
    assert.equal(paused.task.status, 'paused');
    assert.equal(paused.task.context.ticket, 'OPS-42');
    assert.equal(paused.task.context.cursor, 'step-2');
    assert.equal(paused.task.context.checkpoint, 'saved');

    // Resume -> queued -> start -> complete
    const resumed = company.transitionTask(high.task.id, { action: 'resume' });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.task.status, 'queued');

    const restarted = company.dequeueNext('bot_worker');
    assert.equal(restarted.ok, true);
    assert.equal(restarted.task.id, high.task.id);

    const completed = company.transitionTask(high.task.id, {
      action: 'complete',
      resultSummary: 'Triage finished cleanly',
    });
    assert.equal(completed.ok, true);
    assert.equal(completed.task.status, 'succeeded');
    assert.equal(completed.task.resultSummary, 'Triage finished cleanly');

    // Cancel remaining queued task
    const cancelled = company.transitionTask(low.task.id, {
      action: 'cancel',
      note: 'No longer needed',
    });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.task.status, 'cancelled');

    // Terminal tasks reject further transitions
    const afterCancel = company.transitionTask(low.task.id, { action: 'start' });
    assert.equal(afterCancel.ok, false);
    assert.equal(afterCancel.code, 'INVALID_TRANSITION');
  } finally {
    store.close();
  }
});

test('FallbackRouter model-switch notes persist and appear in snapshot', () => {
  const store = new SqliteWorldStore(':memory:');
  try {
    const company = createCompanyService({ store });
    const sw = company.recordModelSwitch({
      botId: 'bot_router',
      sessionId: 'sess_101',
      fromModel: 'primary-tier',
      toModel: 'fallback-tier',
      reason: 'rate_limit',
      note: 'Switched after 429 burst',
      provenance: 'brain-session',
    });
    assert.equal(sw.ok, true);
    assert.equal(sw.modelSwitch.fromModel, 'primary-tier');
    assert.equal(sw.modelSwitch.toModel, 'fallback-tier');
    assert.equal(sw.modelSwitch.provenance, 'brain-session');

    const snap = company.getSnapshot({ botIds: ['bot_router'] });
    assert.equal(snap.modelSwitches.length, 1);
    assert.equal(snap.modelSwitches[0].reason, 'rate_limit');
  } finally {
    store.close();
  }
});

test('HTTP API exposes Company P0 endpoints and includes company snapshot in /api/world/office', async () => {
  const srv = createYongyeonServer({
    port: 0,
    dbPath: ':memory:',
    enableBrainBridge: false,
    ambientIntervalMs: 0,
  });
  const { port } = await srv.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. Set bot permission via PUT
    const permResp = await fetch(`${base}/api/world/company/bots/bot_http/permission`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'full_access', note: 'e2e test' }),
    });
    assert.equal(permResp.status, 200);
    const permJson = await permResp.json();
    assert.equal(permJson.ok, true);
    assert.equal(permJson.permission.tier, 'full_access');

    // 2. Enqueue task via POST
    const qResp = await fetch(`${base}/api/world/company/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_http', title: 'Draft daily brief', kind: 'mutate', priority: 5 }),
    });
    assert.equal(qResp.status, 201);
    const qJson = await qResp.json();
    assert.equal(qJson.ok, true);
    assert.equal(qJson.task.status, 'queued');

    // 3. Dequeue next task via POST
    const dqResp = await fetch(`${base}/api/world/company/bots/bot_http/dequeue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: 'user' }),
    });
    assert.equal(dqResp.status, 200);
    const dqJson = await dqResp.json();
    assert.equal(dqJson.task.status, 'running');

    // 4. Record FallbackRouter model switch via POST
    const swResp = await fetch(`${base}/api/world/company/model-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: 'bot_http',
        fromModel: 'tier-a',
        toModel: 'tier-b',
        reason: 'timeout',
        note: 'Latency threshold exceeded',
      }),
    });
    assert.equal(swResp.status, 201);

    // 5. Verify /api/world/office includes company projection
    const officeResp = await fetch(`${base}/api/world/office`);
    assert.equal(officeResp.status, 200);
    const officeJson = await officeResp.json();
    assert.equal(officeJson.ok, true);
    assert.ok(officeJson.office.company);
    assert.equal(officeJson.office.company.permissionsByBot.bot_http.tier, 'full_access');
    assert.equal(officeJson.office.company.queueSummaryByBot.bot_http.running, 1);
    assert.equal(officeJson.office.company.modelSwitches.length, 1);
    assert.ok(officeJson.office.company.auditLog.length >= 3);
  } finally {
    await srv.close();
  }
});
