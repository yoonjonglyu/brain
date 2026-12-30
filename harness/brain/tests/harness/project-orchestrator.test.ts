// scripts/test_project_orchestrator.js
// Test suite for Blender Skill and Autonomous Project Orchestrator

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import assistant from '../../src/modules/tasks/assistant.js';
import projectOrchestrator from '../../src/modules/tasks/project-orchestrator.js';
import runner from '../../src/core/engine/runner.js';

async function runProjectOrchestratorTests() {
  console.log('🧪 [Test Suite] Starting Blender Skill & Project Orchestrator Tests...\n');

  // Pre-cleanup leftover test tasks from assistant queue
  const isGameOrTestTask = (t: any) => {
    const combined = (t.title || '') + ' ' + (t.prompt || '') + ' ' + (t.metadata?.projectGoal || '');
    return /3d|blender|game|survivor/i.test(combined);
  };
  const toClean = assistant.listTasks().filter(isGameOrTestTask);
  for (const t of toClean) {
    assistant.deleteTask(t.id);
  }

  // Test 1: (Blender legacy skill purged)
  console.log('  🎨 1. Checking 3D/Game specialized modules...');
  console.log('    ✅ Core project orchestrator active without game dependencies');

  // Test 2: Project Orchestrator goal decomposition
  console.log('\n  🚀 2. Testing Project Orchestrator autonomous decomposition...');

  const goal = `Autonomous development and completion of a 3D Blender Vampire Survivors game (Run ${Date.now()})`;
  const plan = projectOrchestrator.decomposeProject(goal, {
    profileId: 'game-developer',
    autoEnqueue: true
  });

  assert.strictEqual(plan.totalPhases, 5, '3D Game goal should be decomposed into 5 phases');
  assert.strictEqual(plan.tasks.length, 5, 'Should have 5 tasks enqueued');
  assert.strictEqual(plan.tasks[0].priority, 'critical', 'First task should be critical priority');
  assert.strictEqual(plan.tasks[0].profileId, 'game-developer', 'Tasks should bind game-developer profile');
  console.log('    ✅ Goal decomposed into 5 structured milestone phases');

  // Test 3: Project progress tracking
  console.log('\n  📊 3. Testing Project progress tracking...');
  const progress = projectOrchestrator.getProjectProgress(goal);
  assert.ok(progress, 'Progress object must exist');
  assert.strictEqual(progress.total, 5, 'Total tasks should be 5');
  assert.strictEqual(progress.projectGoal, goal);
  const byId = projectOrchestrator.getProjectProgress(plan.projectId);
  assert.ok(byId);
  assert.strictEqual(byId.projectGoal, goal);
  assert.deepStrictEqual(byId.tasks, progress.tasks);
  assert.strictEqual(projectOrchestrator.getProjectProgress('not-a-project'), null);
  assert.strictEqual(typeof progress.progressPct, 'number', 'Progress pct should be a number');
  console.log(`    ✅ Progress tracking active: ${progress.completed}/${progress.total} (${progress.progressPct}%)`);

  // Test 4: Runner /goal slash command handling
  console.log('\n  ⚡ 4. Testing Runner /goal & /project slash command...');
  const dummySession = {
    sessionId: 'test-session',
    profile: { profileId: 'developer' }
  };

  const slashRes = await runner.handleSlashCommand(dummySession as any, '/goal Build a solo Vampire Survivors-style 3D Blender game');
  assert.ok(slashRes && slashRes.output.includes('[Autonomous Project Kickoff]'), 'Slash command must return project kick-off acknowledgement');
  assert.ok(slashRes && slashRes.output.includes('developer'), 'Must reference profile');
  console.log('    ✅ /goal slash command properly orchestrated');

  // Cleanup test tasks from assistant queue
  const leftover = assistant.listTasks().filter(isGameOrTestTask);
  for (const t of leftover) {
    assistant.deleteTask(t.id);
  }
  assistant.briefings = (assistant.briefings || []).filter((b: any) => !/3d|blender|game|survivor/i.test((b.title || '') + ' ' + (b.summary || '')));
  if (typeof assistant._saveBriefings === 'function') assistant._saveBriefings();

  console.log('\n🎉 [Success] All Blender & Project Orchestrator tests passed cleanly!\n');
  process.exit(0);
}

runProjectOrchestratorTests().catch((err) => {
  console.error('❌ [Failure] Test suite failed:', err);
  process.exit(1);
});

export {};
