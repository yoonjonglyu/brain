import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskStore } from '../../src/modules/tasks/task-store.js';
import { TaskWorker } from '../../src/modules/tasks/worker.js';
import { syncAssistantHitlDecision } from '../../src/modules/tasks/task-executor.js';
import type { AssistantTask } from '../../src/modules/tasks/types.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-task-fence-'));
const store = new TaskStore(home);
const other = new TaskStore(home);
const now = () => new Date().toISOString();
function fixture(id: string, cron: string | null = null): AssistantTask {
  const ts = new Date(Date.now() - 500).toISOString();
  return { id, title: id, prompt: 'synthetic fixture', profileId: 'developer', priority: 'normal',
    status: 'pending', scheduledAt: ts, cron, result: null, error: null,
    createdAt: ts, updatedAt: ts, startedAt: null, finishedAt: null, logs: [], metadata: { leaseDurationMs: 60000 } };
}
function claim(id: string) { return store.claimNextDueTask(now(), process.pid, id)!; }

try {
  store.saveTask(fixture('lease', '* * * * *'));
  const pendingSnapshot = store.getTask('lease')!;
  const first = claim('lease');
  const staleCronEdit = structuredClone(pendingSnapshot);
  staleCronEdit.scheduledAt = now();
  assert.equal(other.saveTaskIfIdle(staleCronEdit,pendingSnapshot),false);
  assert.equal(other.prepareManualTaskRun(first.id),null);
  assert.equal(TaskWorker.recoverOrphanedTasks(other), 0, 'Unexpired same-PID claim is live');
  assert.equal(store.getTask(first.id)?.status, 'running');
  assert.equal(store.renewTaskLease(first.id, first.metadata.claimGeneration, 'wrong-owner'), false);
  // Ensure new heartbeat timestamp differs from observed one even on fast machines.
  const waitUntil = Date.now() + 3; while (Date.now() < waitUntil) {}
  assert.equal(store.renewTaskLease(first.id, first.metadata.claimGeneration, first.metadata.ownerId), true);
  const staleRecovery = structuredClone(first);
  staleRecovery.status = 'failed';
  assert.equal(other.recoverTaskIfUnchanged(staleRecovery, first), false, 'Renewal fences recovery from stale snapshot');
  const expiring = store.getTask(first.id)!;
  expiring.metadata.leaseExpiresAt = new Date(Date.now() - 1).toISOString();
  store.saveTask(expiring);
  assert.equal(store.renewTaskLease(first.id, first.metadata.claimGeneration, first.metadata.ownerId), false, 'Expired lease cannot be revived');
  assert.equal(TaskWorker.recoverOrphanedTasks(other), 1);
  assert.equal(store.getTask(first.id)?.status, 'paused');
  assert.equal(store.getTask(first.id)?.metadata.executionOutcome, 'uncertain');
  assert.equal(store.prepareManualTaskRun(first.id),null);
  first.status = 'completed';
  assert.equal(store.saveTaskIfRunning(first, first.metadata.claimGeneration), false);

  const a = fixture('hitl');
  a.metadata = { interrupted: true, interruptId: 'int-1', claimGeneration: 4 };
  store.saveTask(a);
  const briefs: any[] = [];
  const deps = { store, wrapTask: (t: AssistantTask) => t, recordBriefing: (e: any) => { briefs.push(e); return e; } };
  assert.equal(syncAssistantHitlDecision(deps, a.id, true, { output: 'wrong' }, '', 'wrong-id'), null);
  assert.equal(briefs.length, 0);
  assert.equal(store.claimHitlResume(a.id, 'wrong-id'), false);
  const hitlToken = store.claimHitlResume(a.id, 'int-1');
  assert.equal(typeof hitlToken, 'string');
  assert.equal(other.claimHitlResume(a.id, 'int-1'), false);
  assert.equal(other.prepareManualTaskRun(a.id,true),null);
  assert.equal(store.renewHitlResumeClaim(a.id,'wrong-token'),false);
  assert.equal(store.renewHitlResumeClaim(a.id,hitlToken as string),true);
  assert.equal(syncAssistantHitlDecision(deps, a.id, true, { output: 'wrong token' }, '', 'int-1', 'wrong'), null);
  assert.equal(syncAssistantHitlDecision(deps, a.id, true, { output: 'aborted', isAborted: true }, '', 'int-1', hitlToken as string)?.status, 'failed');
  assert.equal(briefs[0].status, 'failed');
  assert.equal(syncAssistantHitlDecision(deps, a.id, true, { output: 'late' }, '', 'int-1'), null);
  const cancelled = fixture('cancelled');
  cancelled.metadata = { interrupted: true, interruptId: 'int-2', claimGeneration: 2 };
  store.saveTask(cancelled);
  const cancelToken = store.claimHitlResume(cancelled.id, 'int-2');
  assert.equal(typeof cancelToken, 'string');
  other.cancelCurrentTask(cancelled.id, 'cancelled fixture');
  assert.equal(syncAssistantHitlDecision(deps, cancelled.id, true, { output: 'late' }, '', 'int-2', cancelToken as string), null);
  assert.equal(store.getTask(cancelled.id)?.status, 'cancelled');
  assert.equal(store.prepareManualTaskRun(cancelled.id,true),null);
  assert.equal(briefs.length, 1);
  const crashed = fixture('hitl-crash');
  crashed.metadata = { interrupted: true, interruptId: 'int-3', claimGeneration: 1 };
  store.saveTask(crashed);
  const crashedToken = store.claimHitlResume(crashed.id, 'int-3');
  assert.equal(typeof crashedToken, 'string');
  assert.equal(other.recoverHitlResumeClaims(Date.now()+16*60_000),1);
  assert.equal(store.getTask(crashed.id)?.status,'failed');
  assert.equal(store.getTask(crashed.id)?.metadata.executionOutcome,'uncertain');
  assert.equal(syncAssistantHitlDecision(deps, crashed.id, true, {output:'late'}, '', 'int-3',crashedToken as string),null);
  assert.equal(store.prepareManualTaskRun(crashed.id),null);
  assert.equal(store.prepareManualTaskRun(crashed.id,true)?.status,'pending');

  store.saveTask(fixture('delivery', '* * * * *'));
  const d1 = claim('delivery');
  const gen1 = d1.metadata.claimGeneration;
  const key1 = d1.metadata.occurrenceKey + ':outcome:fixture';
  d1.status = 'pending'; d1.scheduledAt = new Date(Date.now()+60_000).toISOString();
  d1.metadata = { ...d1.metadata, deliveryIdempotencyKey: key1, deliveryStatus: 'pending' };
  assert.equal(store.saveTaskIfRunning(d1,gen1), true);
  assert.equal(store.beginTaskDelivery(d1.id,key1,gen1), true);
  assert.equal(other.beginTaskDelivery(d1.id,key1,gen1), false);
  const d2 = claim('delivery'); const gen2 = d2.metadata.claimGeneration;
  assert.equal(gen2, gen1+1);
  const key2 = d2.metadata.occurrenceKey + ':outcome:fixture';
  d2.status = 'pending'; d2.scheduledAt = new Date(Date.now()+120_000).toISOString();
  d2.metadata = { ...d2.metadata, deliveryIdempotencyKey: key2, deliveryStatus: 'pending' };
  assert.equal(store.saveTaskIfRunning(d2,gen2), true);
  assert.equal(other.finishTaskDelivery(d1.id,key1,gen1,'delivered',null), true);
  assert.equal(store.getTask(d2.id)?.metadata.deliveryIdempotencyKey,key2);
  assert.equal(store.getTask(d2.id)?.metadata.deliveryStatus,'pending');
  assert.equal(store.beginTaskDelivery(d2.id,key2,gen2),true);
  assert.equal(other.recoverTaskDeliveries(Date.now()+16*60_000),1);
  assert.equal(store.getTask(d2.id)?.metadata.deliveryStatus,'uncertain');
  assert.equal(other.finishTaskDelivery(d2.id,key2,gen2,'delivered',null),false);
  assert.equal(other.beginTaskDelivery(d2.id,key2,gen2),false);
  console.log('PASS: lease renewal/recovery CAS, exact HITL and failure fencing, delivery occurrence CAS/uncertainty');
} finally { other.close(); store.close(); fs.rmSync(home,{recursive:true,force:true}); }
