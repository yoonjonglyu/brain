const assert = require('assert');
const { AssistantEngine } = require('../../src/modules/tasks/assistant');
const fs = require('fs');
const path = require('path');

async function runSecretaryTests() {
  console.log('🧪 [Test] Starting 24/7 Secretary Engine test suite...');

  // Use a custom test data directory
  const testDir = path.resolve(__dirname, '../data/test_tasks');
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
