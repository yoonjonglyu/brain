// scripts/test_project_orchestrator.js
// Test suite for Blender Skill and Autonomous Project Orchestrator

const assert = require('assert');
const path = require('path');
const fs = require('fs');

async function runProjectOrchestratorTests() {
  console.log('🧪 [Test Suite] Starting Blender Skill & Project Orchestrator Tests...\n');

  // Test 1: Test Blender Skill directly
  console.log('  🎨 1. Testing skillbook/blender tools...');
  const blenderSkill = require('../skillbook/blender');

  const testAssetDir = path.resolve(__dirname, '../data/test_3d_assets');
  if (fs.existsSync(testAssetDir)) fs.rmSync(testAssetDir, { recursive: true, force: true });
  fs.mkdirSync(testAssetDir, { recursive: true });

  const testObjPath = path.join(testAssetDir, 'test_box.obj');
  const genResult = await blenderSkill.generate3DMeshAsync(testObjPath, 'box', {
    width: 2,
    height: 3,
    depth: 4
  });

  assert.strictEqual(genResult.success, true, 'generate3DMeshAsync should succeed');
  assert.strictEqual(genResult.vertexCount, 8, 'Box should have 8 vertices');
  assert.strictEqual(genResult.faceCount, 12, 'Box should have 12 triangular faces');
  assert.ok(fs.existsSync(testObjPath), 'Generated OBJ file must exist on disk');
  console.log('    ✅ generate3DMeshAsync created valid Wavefront OBJ');

  // Inspect asset
  const inspectResult = await blenderSkill.inspect3DAssetAsync(testObjPath);
  assert.strictEqual(inspectResult.isValid, true, 'Asset must be valid');
  assert.strictEqual(inspectResult.vertexCount, 8, 'Inspected vertex count matches');
  assert.strictEqual(inspectResult.faceCount, 12, 'Inspected face count matches');
  console.log('    ✅ inspect3DAssetAsync verified mesh integrity');

  // Test 2: Project Orchestrator goal decomposition
  console.log('\n  🚀 2. Testing Project Orchestrator autonomous decomposition...');
  const projectOrchestrator = require('../core/project-orchestrator');

  const goal = `3D 블렌더 뱀파이어 서바이벌 게임 자율 개발 및 완성 (Run ${Date.now()})`;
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
  assert.strictEqual(typeof progress.progressPct, 'number', 'Progress pct should be a number');
  console.log(`    ✅ Progress tracking active: ${progress.completed}/${progress.total} (${progress.progressPct}%)`);

  // Test 4: Runner /goal slash command handling
  console.log('\n  ⚡ 4. Testing Runner /goal & /project slash command...');
  const runner = require('../core/runner');
  const dummySession = {
    sessionId: 'test-session',
    profile: { profileId: 'developer' }
  };

  const slashRes = await runner.handleSlashCommand(dummySession, '/goal 홀로 뱀파이어 서바이벌 장르 3d 블렌더 게임 완성');
  assert.ok(slashRes.output.includes('[자율 프로젝트 착수 완료]'), 'Slash command must return project kick-off acknowledgement');
  assert.ok(slashRes.output.includes('developer'), 'Must reference profile');
  console.log('    ✅ /goal slash command properly orchestrated');

  // Cleanup test directory & test tasks from assistant queue
  if (fs.existsSync(testAssetDir)) fs.rmSync(testAssetDir, { recursive: true, force: true });
  const assistant = require('../core/assistant');
  const isGameOrTestTask = (t) => {
    const combined = (t.title || '') + ' ' + (t.prompt || '') + ' ' + (t.metadata?.projectGoal || '');
    return /3d|blender|블렌더|게임|game|서바이벌|survivor/i.test(combined);
  };
  assistant.tasks = assistant.tasks.filter(t => !isGameOrTestTask(t));
  assistant._saveTasks();
  assistant.briefings = assistant.briefings.filter(b => !/3d|blender|블렌더|게임|game|서바이벌|survivor/i.test((b.title || '') + ' ' + (b.summary || '')));
  assistant._saveBriefings();

  console.log('\n🎉 [Success] All Blender & Project Orchestrator tests passed cleanly!\n');
  process.exit(0);
}

runProjectOrchestratorTests().catch((err) => {
  console.error('❌ [Failure] Test suite failed:', err);
  process.exit(1);
});
