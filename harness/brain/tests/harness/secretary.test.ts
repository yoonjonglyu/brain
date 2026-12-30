import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { AssistantEngine } from '../../src/modules/tasks/assistant.js';
import { TaskWorker } from '../../src/modules/tasks/worker.js';

async function runSecretaryTests() {
  console.log('🧪 [Test] Starting 24/7 Secretary Engine test suite...');

  // Use a custom test data directory
  const testDir = path.resolve(import.meta.dirname, '../data/test_tasks');
  if (fs.existsSync(testDir)) {
    fs.rmSync(testDir, { recursive: true, force: true });
  }

  const secretary = new AssistantEngine({
    dataDir: testDir,
    pollIntervalMs: 200
  });

  // Test 1: Initial status
  const initialStatus = secretary.getStatus();
  assert.strictEqual(initialStatus.pending, 0, 'Pending tasks should start at 0');
  assert.strictEqual(initialStatus.workerRunning, false, 'Worker should start stopped');
  console.log('  ✅ Initial state is clean');

  // Test 2: Add tasks with priorities
  const taskLow = secretary.enqueueTask({
    title: 'Low priority maintenance',
    prompt: 'Clean cache',
    priority: 'low',
    profileId: 'developer'
  });
  const taskCrit = secretary.enqueueTask({
    title: 'Critical bugfix',
    prompt: 'Fix memory leak',
    priority: 'critical',
    profileId: 'developer'
  });
  const taskHigh = secretary.enqueueTask({
    title: 'Code review',
    prompt: 'Review PR 42',
    priority: 'high',
    profileId: 'developer'
  });

  assert.strictEqual(secretary.tasks.length, 3, 'Should have 3 tasks registered');
  
  // Priority ordering check
  const sorted = secretary.listTasks();
  assert.strictEqual(sorted[0].id, taskCrit.id, 'Critical task should be first');
  assert.strictEqual(sorted[1].id, taskHigh.id, 'High task should be second');
  assert.strictEqual(sorted[2].id, taskLow.id, 'Low task should be last');
  console.log('  ✅ Priority ordering verified (critical -> high -> normal -> low)');

  // Test 3: Record briefing
  const briefing = secretary.recordBriefing({
    taskId: taskCrit.id,
    title: 'Daily Standup Report',
    status: 'completed',
    summary: 'Resolved critical memory leak issue.',
    tokens: 340
  });
  assert.ok(briefing.id, 'Briefing ID should be generated');
  const briefings = secretary.getBriefings(5);
  assert.strictEqual(briefings.length, 1, 'Should have 1 briefing retrieved');
  assert.strictEqual(briefings[0].title, 'Daily Standup Report', 'Briefing title matches');
  console.log('  ✅ Briefing record and retrieval verified');

  // Test 4: Task cancellation
  const cancelled = secretary.cancelTask(taskLow.id, 'No longer needed');
  assert.ok(cancelled, 'Cancelled task must be returned');
  assert.strictEqual(cancelled.status, 'cancelled', 'Task status should be cancelled');
  console.log('  ✅ Task cancellation verified');

  // Test 5: Worker lifecycle (start -> check running -> stop)
  secretary.startWorker(200);
  assert.strictEqual(secretary.isWorkerRunning, true, 'Worker should be active');
  
  // Wait brief moment for worker cycle
  await new Promise(r => setTimeout(r, 450));
  
  secretary.stopWorker();
  assert.strictEqual(secretary.isWorkerRunning, false, 'Worker should be stopped');
  console.log('  ✅ 24/7 Background worker lifecycle verified');

  // Test 6: Clear completed & cancelled tasks
  const clearedCount = secretary.clearCompletedTasks();
  console.log(`  🧹 Cleared completed/cancelled tasks: ${clearedCount}`);
  
  // Status check
  const finalStatus = secretary.getStatus();
  assert.strictEqual(typeof finalStatus.totalTasks, 'number', 'Total tasks should be a number');
  assert.strictEqual(finalStatus.workerRunning, false, 'Worker should remain stopped');
  console.log('  ✅ Status metrics verified');

  // Test 7: Atomic claimNextDueTask & PID-aware Crash Recovery
  const testDir2 = path.resolve(import.meta.dirname, '../data/test_tasks_atomic');
  if (fs.existsSync(testDir2)) {
    fs.rmSync(testDir2, { recursive: true, force: true });
  }
  const sec2 = new AssistantEngine({ dataDir: testDir2, pollIntervalMs: 5000 });
  const tNorm = sec2.enqueueTask({ title: 'Normal atomic', prompt: 'echo 1', priority: 'normal' });
  const tCrit = sec2.enqueueTask({ title: 'Critical atomic', prompt: 'echo 2', priority: 'critical' });

  const nowIso = new Date().toISOString();
  const claimed1 = sec2.store.claimNextDueTask(nowIso, 9999999);
  assert.ok(claimed1, 'First atomic claim should return critical task');
  assert.strictEqual(claimed1.id, tCrit.id, 'Critical task must be claimed first');
  assert.strictEqual(claimed1.status, 'running', 'Claimed task status must be running');
  assert.strictEqual(claimed1.metadata.workerPid, 9999999, 'Claimed task must record workerPid');

  const claimed2 = sec2.store.claimNextDueTask(nowIso, process.ppid > 0 ? process.ppid : 22222);
  assert.ok(claimed2, 'Second atomic claim should return normal task');
  assert.strictEqual(claimed2.id, tNorm.id, 'Normal task must be claimed second');
  assert.strictEqual(sec2.store.claimNextDueTask(nowIso, 33333), null, 'Third atomic claim must return null');

  // A manual run can claim a particular future task, never another due task.
  const future = sec2.enqueueTask({ title: 'Manual future', prompt: 'fixture', scheduledAt: new Date(Date.now() + 60000) });
  assert.equal(sec2.store.claimNextDueTask(nowIso, process.pid), null);
  const manual = sec2.store.claimNextDueTask(nowIso, process.pid, future.id);
  assert.equal(manual?.id, future.id);
  assert.equal(manual?.metadata?.claimGeneration, 1);
  assert.equal(sec2.store.claimNextDueTask(nowIso, process.pid, future.id), null, 'Manual claim cannot run twice');
  sec2.deleteTask(future.id);
  assert.equal(sec2.store.claimNextDueTask(nowIso, process.pid, future.id), null, 'Deleted manual task cannot be resurrected');
  // Verify constructor of another AssistantEngine does NOT kill running tasks
  const sec3 = new AssistantEngine({ dataDir: testDir2, pollIntervalMs: 5000 });
  assert.strictEqual(sec3.store.getTask(tCrit.id)?.status, 'running', 'Constructor must not touch running tasks');

  // Verify recoverOrphanedTasks kills dead PID (9999999) but preserves alive PID (process.ppid)
  const recovered = TaskWorker.recoverOrphanedTasks(sec3.store);
  assert.strictEqual(sec3.store.getTask(tCrit.id)?.status, 'failed', 'Dead workerPid task must be recovered to failed');
  if (process.ppid > 0) {
    assert.strictEqual(sec3.store.getTask(tNorm.id)?.status, 'running', 'Alive workerPid task must NOT be killed');
    assert.strictEqual(recovered, 1, 'Only dead PID task should be recovered');
  }
  sec3.close();
  sec2.close();
  if (fs.existsSync(testDir2)) {
    fs.rmSync(testDir2, { recursive: true, force: true });
  }
  console.log('  ✅ Atomic task claim & PID-aware crash recovery verified');

  // Cleanup test directory
  secretary.close();
  if (fs.existsSync(testDir)) {
    fs.rmSync(testDir, { recursive: true, force: true });
  }

  console.log('🎉 [Success] All 24/7 Secretary Engine tests passed cleanly!\n');
  process.exit(0);
}

runSecretaryTests().catch(err => {
  console.error('❌ [Failure] Secretary test suite failed:', err);
  process.exit(1);
});

export {};
