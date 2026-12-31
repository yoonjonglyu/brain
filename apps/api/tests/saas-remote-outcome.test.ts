import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { JobStore } from '../src/saas/queue/job-store.js';
import { JobQueue } from '../src/saas/queue/job-queue.js';
import { JobWorkerPool } from '../src/saas/queue/job-worker.js';
import { HttpBrainJobExecutor } from '../src/saas/queue/job-executor.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-remote-fault-'));
const fixture = { tenantId: 'synthetic', sessionId: 'shared', prompt: 'fixture' };
const normal = { output: 'ok', success: true, interrupted: false };
async function fault(mode: string) {
  const store = new JobStore(path.join(root, mode));
  const queue = new JobQueue(store);
  const job = queue.enqueueJob(fixture);
  if (mode === 'resume' || mode === 'reject') {
    const seed = queue.claimNextQueuedJob('seed')!;
    assert(queue.mutateClaim(seed, j => ({ ...j, status: 'awaiting_approval', interrupt: {
      interruptId: 'exact', requiresConfirmation: true, timestamp: new Date().toISOString(), payload: {},
    } })));
    assert(queue.decideApproval(job.id, 'exact', { approved: mode === 'resume' }));
  }
  let accepted = 0, billed = 0;
  const executor = new HttpBrainJobExecutor({ token: 'fixture', fetchFn: async () => {
    accepted++;
    if (mode === 'unmarked-400') return new Response(JSON.stringify({success:false,error:'bad request'}), {status:400});
    if (mode === 'disconnect') throw Error('connection lost after acceptance');
    const body = mode === 'negative' ? { ...normal, success: false } :
      mode === 'contradiction' ? { ...normal, error: 'failure' } :
      mode === 'missing-id' ? { ...normal, interrupted: true } : null;
    return new Response(body ? JSON.stringify(body) : '{"success":', { status: 200 });
  } });
  const pool = new JobWorkerPool(queue, { updateTenantQuotas: () => billed++ } as any, 1, executor);
  try {
    pool.triggerProcessing();
    const end = Date.now() + 3000;
    while (queue.getJob(job.id)?.status === 'running' && Date.now() < end) {
      await new Promise(r => setTimeout(r, 10));
    }
    assert.equal(queue.getJob(job.id)?.status, 'uncertain', mode);
    const next = queue.enqueueJob(fixture);
    assert.equal(queue.getJob(next.id)?.status, 'queued');
    assert.equal(accepted, 1);
    assert.equal(billed, 0);
  } finally {
    pool.stop();
    store.close();
  }
}

async function definitiveRefusal(resume: boolean, spoof = false) {
  const store = new JobStore(path.join(root, 'definitive-'+resume+'-'+spoof));
  const queue = new JobQueue(store);
  const job = queue.enqueueJob(fixture);
  if (resume) {
    const seed = queue.claimNextQueuedJob('seed')!;
    assert(queue.mutateClaim(seed, j => ({ ...j, status: 'awaiting_approval', interrupt: {
      interruptId: 'exact', requiresConfirmation: true, timestamp: new Date().toISOString(), payload: {},
    } })));
    assert(queue.decideApproval(job.id, 'exact', { approved: true }));
  }
  let calls=0,billed=0;
  const executor = new HttpBrainJobExecutor({ token:'fixture',fetchFn: async (target,init) => {
    calls++;
    const bound=JSON.parse(Buffer.from(new Headers(init?.headers).get('x-brain-saas-binding')!,'base64url').toString());
    const sessionId=decodeURIComponent(new URL(String(target)).pathname.split('/')[3]);
    const marker={success:false,acceptance:'rejected_before_execution',protocolVersion:1,jobId:bound.jobId,sessionId,
      claimGeneration:bound.claimGeneration+(spoof?1:0),operation:resume?'approve':'chat',httpStatus:400,error:'refused',
      ...(resume?{pendingInterruptId:'exact'}:{})};
    return new Response(JSON.stringify(marker),{status:400});
  }});
  const pool=new JobWorkerPool(queue,{updateTenantQuotas:()=>billed++} as any,1,executor);
  try {
    pool.triggerProcessing();
    const end=Date.now()+3000;
    while (queue.getJob(job.id)?.status === 'running' && Date.now()<end) await new Promise(r=>setTimeout(r,10));
    const outcome=queue.getJob(job.id)!;
    assert.equal(outcome.status,spoof?'uncertain':resume?'awaiting_approval':'failed');
    if(resume&&!spoof){ assert.equal(outcome.interrupt?.interruptId,'exact');assert.equal(outcome.metadata?.approvalIntent?.phase,'settled'); }
    assert.equal(calls,1);assert.equal(billed,0);
  } finally {pool.stop();store.close();}
}

async function lockedLease(renew: boolean) {
  const store = new JobStore(path.join(root, renew ? 'renew' : 'finish'));
  const queue = new JobQueue(store);
  queue.enqueueJob(fixture);
  const flags = new Int32Array(new SharedArrayBuffer(4));
  const writer = new Worker(`
    const { workerData: x } = require('node:worker_threads');
    const db = new (require(x.module))(x.file);
    const f = x.flags;
    Atomics.store(f, 0, 1); Atomics.notify(f, 0);
    Atomics.wait(f, 0, 1, 10000);
    db.exec('BEGIN IMMEDIATE');
    Atomics.store(f, 0, 3); Atomics.notify(f, 0);
    Atomics.wait(f, 0, 3, 750);
    db.exec('COMMIT');
    db.close();
  `, { eval: true, execArgv: [], workerData: {
    flags, module: createRequire(import.meta.url).resolve('better-sqlite3'), file: store.db.name,
  } });
  try {
    Atomics.wait(flags, 0, 0, 10000);
    assert.equal(flags[0], 1);
    const claim = store.claimNextQueuedJob('worker', 400)!;
    Atomics.store(flags, 0, 2);
    Atomics.notify(flags, 0);
    Atomics.wait(flags, 0, 2, 10000);
    assert.equal(flags[0], 3);
    const expiry = Date.parse(claim.metadata!.leaseExpiresAt);
    assert(Date.now() < expiry, 'must begin waiting while lease is valid');
    if (renew) assert.equal(store.renewClaim(claim, 60000), false);
    else assert.equal(store.mutateClaim(claim, j => ({ ...j, status: 'completed' })), null);
    assert(Date.now() > expiry, 'lock must cross lease expiry');
    assert.equal(store.recoverStaleJobs()[0]?.status, 'uncertain');
  } finally {
    await writer.terminate();
    store.close();
  }
}
try {
  for (const mode of ['truncated', 'resume', 'reject', 'negative', 'contradiction', 'disconnect', 'missing-id', 'unmarked-400']) await fault(mode);
  await definitiveRefusal(false);
  await definitiveRefusal(true);
  await definitiveRefusal(false,true);
  await lockedLease(false);
  await lockedLease(true);
  console.log('PASS HTTP ambiguity and write-lock expiry for renew and finish');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
