import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JobStore } from '../src/saas/queue/job-store.js';
import { JobQueue } from '../src/saas/queue/job-queue.js';
import { JobWorkerPool } from '../src/saas/queue/job-worker.js';
import type { AgentJob } from '../src/saas/types.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-saas-fence-'));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate: () => boolean, message: string) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) await wait(10);
  assert.ok(predicate(), message);
}
function fixture(name: string) {
  const dir = path.join(root, name);
  const a = new JobStore(dir), b = new JobStore(dir);
  return { a, b, qa: new JobQueue(a), qb: new JobQueue(b) };
}
function queueJob(queue: JobQueue, sessionId: string) {
  return queue.enqueueJob({ tenantId: 'tenant_fixture', sessionId, prompt: 'synthetic' });
}
function toApproval(queue: JobQueue, job: AgentJob, interruptId: string) {
  const claim = queue.claimNextQueuedJob('fixture');
  assert.equal(claim?.id, job.id);
  const saved = queue.mutateClaim(claim!, latest => ({
    ...latest, status: 'awaiting_approval',
    interrupt: { interruptId, payload: {}, requiresConfirmation: true, timestamp: new Date().toISOString() },
  }));
  assert.equal(saved?.status, 'awaiting_approval');
}

async function run() {
  // Independent connection fencing, no stale completion or resurrection.
  {
    const { a,b,qa,qb } = fixture('cas');
    const j = qa.enqueueJob({tenantId:'tenant_fixture',sessionId:'same',prompt:'synthetic',
      metadata:{ approvalIntent:{ approved:true, interruptId:'fake' }, pendingResume:{}, claimGeneration:99, model:'allowed' }});
    assert.deepEqual(j.metadata, { model:'allowed' });
    const c = qa.claimNextQueuedJob('a')!;
    assert.equal(c.id,j.id);
    assert.equal(c.metadata?.claimGeneration,1);
    assert.equal(qb.claimNextQueuedJob('b'),null);
    const same = queueJob(qb,'same');
    assert.equal(qb.claimNextQueuedJob('b'),null);
    let events=0;qb.subscribe(j.id,e=>{if(e.type==='job:failed')events++;});
    assert.equal(qb.cancelJob(j.id)?.status,'uncertain');
    assert.equal(qb.cancelJob(j.id)?.status,'uncertain');
    assert.equal(events,1);
    assert.equal(qa.updateJob({...c,status:'completed'}),null);
    assert.equal(qa.mutateClaim(c,latest=>({...latest,status:'completed'})),null);
    assert.equal(qa.getJob(j.id)?.status,'uncertain');
    assert.equal(qa.getJob(same.id)?.status,'queued');
    assert.equal(qa.claimNextQueuedJob('a'),null,'uncertain turn blocks same session');
    a.deleteJob(j.id);
    assert.equal(qa.updateJob({...c,status:'completed'}),null);
    assert.equal(qa.getJob(j.id),null);
    a.close(); b.close();
  }

  // Lease recovery uses the persisted deadline: healthy owner remains, expired claim becomes uncertain.
  {
    const { a,b,qa,qb } = fixture('lease');
    const j = queueJob(qa,'lease');
    const now = Date.now();
    const c = a.claimNextQueuedJob('owner',1000,now)!;
    assert.equal(c.id,j.id);
    assert.equal(b.recoverStaleJobs(now+500).length,0);
    assert.equal(a.renewClaim(c,1000,now+500),true);
    assert.equal(b.recoverStaleJobs(now+1200).length,0);
    const recovered=b.recoverStaleJobs(now+1501);
    assert.equal(recovered.length,1);assert.equal(recovered[0].status,'uncertain');
    assert.equal(b.recoverStaleJobs(now+1600).length,0);
    assert.equal(a.renewClaim(c,1000,now+1600),false);
    assert.equal(a.mutateClaim(c,latest=>({...latest,status:'completed'}),now+1600),null);
    assert.equal(qb.claimNextQueuedJob('replacement'),null);
    a.close();b.close();
  }

  // Durable approval/rejection is exact, one concurrently recorded decision wins.
  {
    const { a,b,qa,qb } = fixture('intent');
    const first = queueJob(qa,'intent');
    toApproval(qa,first,'interrupt_1');
    const follow = queueJob(qa,'intent');
    assert.equal(qb.claimNextQueuedJob('b'),null);
    assert.equal(qa.decideApproval(first.id,'default',{approved:true}),null);
    const decided=qa.decideApproval(first.id,'interrupt_1',{approved:true,feedback:'approved fixture'})!;
    assert.equal(decided.status,'queued');
    assert.equal(qb.decideApproval(first.id,'interrupt_1',{approved:false}),null);
    const c=qb.claimNextQueuedJob('replacement')!;
    assert.equal(c.id,first.id,'resume intent has priority over a new same-session prompt');
    assert.equal(c.metadata?.approvalIntent?.phase,'claimed');
    assert.equal(c.metadata?.approvalIntent?.approved,true);
    // Simulate crash after claim, before dispatch: keep decision and block replay.
    const expiry=Date.parse(c.metadata?.leaseExpiresAt);
    assert.equal(a.recoverStaleJobs(expiry+1)[0].status,'uncertain');
    assert.equal(qa.getJob(first.id)?.metadata?.approvalIntent?.interruptId,'interrupt_1');
    assert.equal(qa.claimNextQueuedJob('retry'),null);
    assert.equal(qa.getJob(follow.id)?.status,'queued');
    a.close();b.close();
  }

  // Legacy jobs from an interrupted deployment have no durable/verifiable decision.
  {
    const {a,b,qa,qb}=fixture('legacy');
    const source=queueJob(qa,'legacy-source');
    const legacy=a.saveJob({...source,id:'legacy-job',sessionId:'legacy',
      startedAt:new Date().toISOString(),metadata:{lastConsumedResumeInterruptId:'lost'}});
    assert.equal(b.recoverStaleJobs().find(x=>x.id===legacy.id)?.status,'uncertain');
    assert.equal(qb.getJob(legacy.id)?.metadata?.lastConsumedResumeInterruptId,'lost');
    a.close();b.close();
  }

  // A recorded decision survives replacement before claim; only the selected resume is called.
  {
    const {a,b,qa,qb}=fixture('resume');
    const j=queueJob(qa,'resume');toApproval(qa,j,'reject_1');
    const decision=qa.decideApproval(j.id,'reject_1',{approved:false,feedback:'user rejected'});
    assert.equal(decision?.status,'queued');
    let calls=0, billed=0;
    const pool=new JobWorkerPool(qb,{updateTenantQuotas(){billed++;}} as any,1,{
      execute:async(_job,options)=>{calls++;assert.equal(options?.resume?.interruptId,'reject_1');assert.equal(options?.resume?.approved,false);return {output:'rejection synced'};}
    });
    pool.triggerProcessing();
    await until(()=>qb.getJob(j.id)?.status==='cancelled','durable reject was not synchronized');
    assert.equal(calls,1);assert.equal(billed,0);
    assert.equal(qb.getJob(j.id)?.metadata?.approvalIntent?.phase,'settled');
    pool.stop();a.close();b.close();
  }

  // Exact local job controller abort and no late progress/terminal event or quota.
  {
    const {a,b,qa,qb}=fixture('cancel');
    let started=false, aborted=false, lateTerminal=0, billed=0, calls=0;
    const pool=new JobWorkerPool(qa,{updateTenantQuotas(){billed++;}} as any,1,{
      execute:async(_job,options)=>{
        calls++;started=true;
        assert.ok(options?.signal);
        await new Promise<void>(resolve=>{
          if(options.signal!.aborted){aborted=true;resolve();return;}
          options.signal!.addEventListener('abort',()=>{aborted=true;resolve();},{once:true});
        });
        options.onProgress?.({type:'thinking',thought:'late'});
        return {output:'late completion',stats:{tokens:777}};
      }
    });
    const j=queueJob(qa,'cancel');
    await until(()=>started,'executor did not start');
    qa.subscribe(j.id,e=>{if(e.type==='job:completed'||e.type==='job:thought')lateTerminal++;});
    // A different connection cannot deliver local events; worker heartbeat observes the DB fence.
    qb.cancelJob(j.id,'cross-connection cancellation');
    await until(()=>aborted,'worker cancellation signal not delivered');
    await wait(20);
    assert.equal(qa.getJob(j.id)?.status,'uncertain');
    assert.equal(qa.getJob(j.id)?.metadata?.cancelAcknowledged,false);
    assert.equal(lateTerminal,0);assert.equal(billed,0);assert.equal(calls,1);
    pool.stop();a.close();b.close();
  }
  // Different jobs use independent controllers; a same-session follower stays queued.
  {
    const {a,b,qa,qb}=fixture('independent');
    let otherSignal: AbortSignal|undefined, releaseOther: ()=>void = ()=>{};
    let targetSignal: AbortSignal|undefined, releaseTarget: ()=>void = ()=>{};
    let billed=0, targetCalls=0, otherCalls=0, followerCalls=0;
    const pool=new JobWorkerPool(qa,{updateTenantQuotas(_id:string,tokens:number){billed+=tokens;}} as any,2,{
      execute:async(job,opts)=>{
        if(job.prompt==='target'){
          targetCalls++;targetSignal=opts?.signal;
          await new Promise<void>(r=>{releaseTarget=r;});return {output:'late target',stats:{tokens:9}};
        }
        if(job.prompt==='other'){
          otherCalls++;otherSignal=opts?.signal;
          await new Promise<void>(r=>{releaseOther=r;});return {output:'other',stats:{tokens:7}};
        }
        followerCalls++;return {output:'should not execute'};
      }
    });
    const target=qa.enqueueJob({tenantId:'tenant_fixture',sessionId:'same',prompt:'target'});
    const follower=qa.enqueueJob({tenantId:'tenant_fixture',sessionId:'same',prompt:'follower'});
    const other=qa.enqueueJob({tenantId:'tenant_fixture',sessionId:'other',prompt:'other'});
    await until(()=>!!targetSignal&&!!otherSignal,'independent jobs did not start');
    assert.equal(qa.getJob(follower.id)?.status,'queued');
    qa.cancelJob(target.id,'target only');
    assert.ok(targetSignal?.aborted);
    assert.equal(otherSignal?.aborted,false);
    releaseTarget();releaseOther();
    await until(()=>qa.getJob(other.id)?.status==='completed','other job was incorrectly stopped');
    assert.equal(qa.getJob(target.id)?.status,'uncertain');
    assert.equal(qa.getJob(follower.id)?.status,'queued');
    assert.equal(targetCalls,1);assert.equal(otherCalls,1);assert.equal(followerCalls,0);
    assert.equal(billed,7);
    pool.stop();a.close();b.close();
  }
  console.log('✅ SaaS queue fencing, recovery, durable intent and exact cancellation passed');
}

run().then(()=>{fs.rmSync(root,{recursive:true,force:true});}).catch(err=>{console.error(err);process.exitCode=1;});