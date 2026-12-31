import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assistant from '../../src/modules/tasks/assistant.js';
import { TaskStore } from '../../src/modules/tasks/task-store.js';
import { taskHandler } from '../../src/commands/task.js';
import { defaultSessionRuntime as runtime, getActiveAbortSignal } from '../../src/core/session/index.js';
import engine from '../../src/core/engine/engine.js';
import runner from '../../src/core/engine/runner.js';
import state from '../../src/infra/state/index.js';
import { ApprovalGrantManager } from '../../src/guards/approval-grants.js';
import { registerDeliveryProviderLoader } from '../../src/modules/tasks/delivery.js';
import config from '../../src/infra/config/index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-owner-'));
assistant.dataDir = dir;
const other = new TaskStore(dir);
const now = () => new Date().toISOString();
const ok = { output: 'synthetic', stats: { tokens: 0, apiCalls: 0 } };
const origResume = engine.resume;
const origSync = assistant.syncHitlDecision;
const origGet = config.get;
const origExecute = assistant.executeTask;
const origDispatch = assistant.dispatchDelivery;
const cron = { title: 'guard', prompt: 'fixture', cron: '* * * * *' };
const ctx = { session: { sessionId: 'fixture' }, runner } as any;

try {
  // Direct enqueue cannot bypass the scheduler's idle CAS.
  const task = assistant.enqueueTask(cron);
  const claim = other.claimNextDueTask(now(), process.pid, task.id)!;
  assert.throws(() => assistant.enqueueTask({ ...cron, prompt: 'changed' }), /active/);
  assert.equal(other.getTask(task.id)?.metadata.ownerId, claim.metadata.ownerId);
  assert.equal(other.claimNextDueTask(now(), process.pid), null);
  other.cancelCurrentTask(task.id, 'done');

  // Pause the CLI at the former prepare/claim gap. A second writer can no longer take the row.
  for (const recurrence of [null, cron.cron]) {
    const t = assistant.enqueueTask({ ...cron, title: recurrence || 'one-off', cron: recurrence });
    let ran = 0;
    assistant.runner = { run: async () => { ran++; return ok; } };
    assistant.executeTask = async (ready, owned) => {
      assert.equal(owned, true);
      assert.equal(other.claimNextDueTask(now(), process.pid, ready.id), null);
      return origExecute.call(assistant, ready, owned);
    };
    const response = await taskHandler.execute(['retry', t.id], ctx);
    assert(response);
    assert.match(response.output, /synthetic/);
    const saved = other.getTask(t.id)!;
    assert.equal(ran, 1);
    assert.equal(saved.metadata.claimGeneration, 1);
    if (recurrence) {
      assert(Date.parse(saved.scheduledAt) > Date.now());
      const stale = { ...saved, metadata: { ...saved.metadata, claimGeneration: 0 } };
      assert.equal(other.claimManualTaskRun(stale), null);
      assert.equal(await origExecute.call(assistant, stale), undefined);
      assert.equal(ran, 1);
    }
  }
  assistant.executeTask = origExecute;

  // Hold the actual session lock until the cancelled follower loses its real heartbeat.
  const pending = assistant.enqueueTask({ title: 'follower', prompt: 'fixture' });
  const session = state.loadSession('assistant-' + pending.id);
  let unlock!: () => void, queued!: () => void, entered!: () => void;
  const release = new Promise<void>(r => unlock = r);
  const waiting = new Promise<void>(r => queued = r);
  const active = new Promise<void>(r => entered = r);
  const leader = runtime.withSessionLock(session, async () => {
    entered();
    await release;
    assert.equal(getActiveAbortSignal(session)?.aborted, false);
  });
  await active;
  let bodies = 0;
  let followerSignal: AbortSignal | undefined;
  assistant.runner = { run: (s: any, _i: string, _h: any, _cb: any, sig?: AbortSignal) => {
    followerSignal = sig;
    queued();
    return runtime.withSessionLock(s, async () => { bodies++; return ok; }, sig);
  }};
  const follower = assistant.executeTask(pending);
  await waiting;
  other.cancelCurrentTask(pending.id, 'cross-connection');
  await new Promise(resolve => setTimeout(resolve, 5400));
  unlock();
  await leader;
  assert((await follower).cancelled);
  assert(followerSignal?.aborted);
  assert.equal(bodies, 0);

  const grants = new ApprovalGrantManager();
  const tenant = { sessionId: 'saas_fixture', context: { tenantId: 'alpha', workspaceRoot: dir } };
  const write = (data: string) => ({ skill: 'file', skillName: 'writeFileAsync', args: { filePath: 'fixture.txt', data } });
  grants.recordApproval(tenant, write('alpha'), '', 'session');
  assert(grants.isPreAuthorized(tenant, write('alpha')).authorized);
  assert(!grants.isPreAuthorized(tenant, write('beta')).authorized);
  tenant.context.workspaceRoot = path.join(dir, 'other');
  assert(!grants.isPreAuthorized(tenant, write('alpha')).authorized);
  assert.equal(grants.clearGrants(tenant), 1);

  // Cancellation wins after the last renewal, before final task CAS.
  const hit = assistant.enqueueTask({ title: 'cancel', prompt: 'fixture', metadata: {
    interrupted: true, interruptId: 'i0', claimGeneration: 7,
  } });
  const hs = state.loadSession('assistant-' + hit.id);
  engine.resume = async () => ({ ...ok });
  assistant.syncHitlDecision = function (...args) {
    other.cancelCurrentTask(hit.id, 'race');
    return origSync.apply(this, args);
  };
  assert((await runner.resume(hs, 'i0', true)).error);
  assert.equal(other.getTask(hit.id)?.status, 'cancelled');
  assert.equal(other.getBriefings().filter(x => x.taskId === hit.id).length, 0);
  assistant.syncHitlDecision = origSync;

  // A local cancellation stops only the admitted resume, without waiting for a heartbeat.
  const busy = assistant.enqueueTask({ title: 'active-resume', prompt: 'fixture',
    metadata: { interrupted: true, interruptId: 'busy', claimGeneration: 1 } });
  const bs = state.loadSession('assistant-' + busy.id);
  let stopped = false;
  engine.resume = async s => {
    assistant.cancelTask(busy.id);
    stopped = !!getActiveAbortSignal(s)?.aborted;
    return { ...ok };
  };
  assert((await runner.resume(bs, 'busy', true)).error);
  assert(stopped);
  assert.equal(other.getTask(busy.id)?.status, 'cancelled');

  const chain = assistant.enqueueTask({ title: 'chain', prompt: 'fixture', deliver: 'telegram:fixture',
    metadata: { requireHitl: true } });
  const keys: string[] = [];
  assistant.dispatchDelivery = async (_target, t) => { keys.push(t.metadata.deliveryIdempotencyKey); return true; };
  assistant.runner = { run: async () => ({ ...ok, interrupted: true, interruptId: 'i1' }) };
  await assistant.executeTask(chain);
  const cs = state.loadSession('assistant-' + chain.id);
  engine.resume = async () => ({ ...ok, interrupted: true, interruptId: 'i2' });
  assert.equal((await runner.resume(cs, 'i1', true)).assistantDeliveryStatus, 'delivered');
  assert((await runner.resume(cs, 'i1', true)).error);
  engine.resume = async () => ({ ...ok });
  assert.equal((await runner.resume(cs, 'i2', true)).assistantDeliveryStatus, 'delivered');
  assert.equal(new Set(keys).size, 3);
  assert.equal(keys.length, 3);
  assert.match(keys[1], /:interrupt:i2:/);
  assert.match(keys[2], /:outcome:/);
  assert.equal(other.getTask(chain.id)?.metadata.deliveryStatus, 'delivered');
  const rejection = assistant.enqueueTask({ title: 'reject', prompt: 'fixture', deliver: 'telegram:fixture',
    metadata: { requireHitl: true } });
  await assistant.executeTask(rejection);
  const rs = state.loadSession('assistant-' + rejection.id);
  assert.equal((await runner.resume(rs, 'i1', false)).assistantDeliveryStatus, 'delivered');
  assert.equal(other.getTask(rejection.id)?.status, 'cancelled');
  assert.equal(other.getTask(rejection.id)?.metadata.deliveryStatus, 'delivered');
  assert.equal(keys.length, 5);
  assistant.dispatchDelivery = origDispatch;

  // Acknowledgement loss and partial delivery are distinct faults.
  process.env.BRAIN_ALLOW_TEST_DELIVERY = '1';
  config.get = ((key: string, fallback?: any) => key === 'gateway.telegram.botToken'
    ? 'fixture-only' : origGet.call(config, key, fallback)) as typeof config.get;
  for (const mode of ['lost-ack', 'photo']) {
    let accepted = 0, photos = 0;
    registerDeliveryProviderLoader(async () => class {
      async sendMessage() {
        accepted++;
        if (mode === 'lost-ack' && accepted === 1) throw Error('ECONNRESET after acceptance');
        return { ok: true };
      }
      async sendPhoto() { photos++; throw Error('photo failed'); }
    });
    const item = assistant.enqueueTask({ title: mode, prompt: 'fixture', deliver: 'telegram:fixture' });
    assistant.runner = { run: async () => ({ ...ok, attachments: [{ type: 'photo', base64: 'Zg==' }] }) };
    await assistant.executeTask(item);
    assert.equal(accepted, 1);
    assert.equal(photos, mode === 'photo' ? 1 : 0);
    const meta = other.getTask(item.id)!.metadata;
    assert.equal(meta.deliveryStatus, 'uncertain');
    assert.deepEqual(other.deliveryParts(meta.deliveryIdempotencyKey),
      mode === 'photo' ? ['delivered', 'uncertain'] : ['uncertain']);
  }
  console.log('PASS task ownership, manual claim, exact grants, HITL settlement and delivery faults');
} finally {
  registerDeliveryProviderLoader(null);
  delete process.env.BRAIN_ALLOW_TEST_DELIVERY;
  config.get = origGet;
  engine.resume = origResume;
  assistant.syncHitlDecision = origSync;
  assistant.executeTask = origExecute;
  assistant.dispatchDelivery = origDispatch;
  other.close();
  assistant.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
