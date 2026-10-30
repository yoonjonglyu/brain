// scripts/test_artifact_system.js
// Antigravity & Claude Code 스타일 정적 파일 기반 플랜 및 스크래치패드 검증 테스트

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const artifactManager = require('../src/core/memory/artifact-manager');
const editorSkill = require('../src/agent-tools/editor');

async function testPlanLifecycle() {
  console.log('\n--- 1. Testing Transient Plan Markdown File Lifecycle ---');
  const sessionId = 'test-session-' + Date.now();
  const goal = 'Build 3D Procedural Terrain';
  const steps = [
    { id: '1', description: 'Setup Blender scene geometry', goal: 'Initialize grid mesh' },
    { id: '2', description: 'Apply noise displacement modifier', goal: 'Generate mountain bumps' },
    { id: '3', description: 'Render camera snapshot', goal: 'Save preview png' },
  ];

  // 1. Create plan file
  const planPath = artifactManager.createPlanFile(sessionId, goal, steps);
  assert(fs.existsSync(planPath), 'Plan file must exist on disk');
  const initialContent = fs.readFileSync(planPath, 'utf8');
  assert(initialContent.includes('- [ ] **Step 1**: Setup Blender scene geometry'));
  console.log('  ✔ Plan markdown file created on disk: .brain/plans/' + path.basename(planPath));

  // 2. Update step 1 to done
  const updated1 = artifactManager.updatePlanStep(sessionId, '1', true, 'Grid created with 128x128 vertices');
  assert(updated1, 'Update step 1 should succeed');
  const contentAfterStep1 = fs.readFileSync(planPath, 'utf8');
  assert(contentAfterStep1.includes('- [x] **Step 1**: Setup Blender scene geometry'));
  assert(contentAfterStep1.includes('Grid created with 128x128 vertices'));
  console.log('  ✔ Step 1 marked [x] in plan file with outcome');

  // 3. Pointer XML check (Ultra-compact context)
  const pointerXml = artifactManager.buildPlanPointerXml(sessionId);
  assert(pointerXml.includes('<active_plan_artifact'), 'Should produce compact pointer XML');
  assert(pointerXml.includes('Next: Step 2'), 'Should accurately point to next pending step');
  console.log('  ✔ Compact pointer XML built: ' + pointerXml);

  // 4. Cleanup plan file
  const cleaned = artifactManager.cleanupPlan(sessionId, false);
  assert(cleaned, 'Cleanup should succeed');
  assert(!fs.existsSync(planPath), 'Plan file should be deleted after completion');
  console.log('  ✔ Plan file automatically cleaned up after task completion');
}

async function testScratchpadLifecycle() {
  console.log('\n--- 2. Testing Scratchpad Lifecycle (ArtifactManager & Editor Skill) ---');
  const filename = 'temp_calc.js';
  const code = 'const a = 10; const b = 20; console.log(a + b);';

  // 1. Direct ArtifactManager test
  const fullPath = artifactManager.createScratchFile(filename, code);
  assert(fs.existsSync(fullPath), 'Scratch file should exist');
  const read = artifactManager.readScratchFile(filename);
  assert.strictEqual(read, code);
  console.log('  ✔ Scratchpad created and verified via ArtifactManager');

  // 2. Editor skill tool execution test
  const toolRes = await editorSkill.writeScratchAsync('eval_math.py', 'print(42 * 2)');
  assert(toolRes.success, 'writeScratchAsync should succeed');
  console.log('  ✔ editor.writeScratchAsync successfully created: ' + toolRes.file);

  // 3. Cleanup single scratch file
  const cleanSingle = await editorSkill.cleanScratchAsync('temp_calc.js');
  assert(cleanSingle.success, 'Single cleanup should succeed');
  console.log('  ✔ Cleaned up single scratch file');

  // 4. Cleanup all scratch files
  const cleanAll = await editorSkill.cleanScratchAsync();
  assert(cleanAll.success, 'Cleanup all should succeed');
  console.log('  ✔ Cleaned up all scratch files cleanly');
}

async function main() {
  try {
    console.log('========================================================');
    console.log('🛠️ Antigravity-Style Transient Artifacts & Scratchpad Test');
    console.log('========================================================');

    await testPlanLifecycle();
    await testScratchpadLifecycle();

    console.log('\n========================================================');
    console.log('🎉 ALL ARTIFACT & SCRATCHPAD TESTS PASSED CLEANLY!');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Artifact System Verification Failed:', err);
    process.exit(1);
  }
}

main();
