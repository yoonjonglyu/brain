// scripts/test_cli_and_config.js
// Verification suite for CLI commands modernization, /setup choice wizard, /model CRUD & presets, /profile switching, and /config management

import assert from 'assert';
import runner from '../../src/core/engine/runner.js';
import modelManager from '../../src/models/index.js';
import config from '../../src/infra/config/index.js';

async function testCliAndConfig() {
  console.log('🧪 [Test Suite] Starting Modernized CLI, Choice-based Setup, Model CRUD & Config Tests...\n');

  const session = await runner.initialize();
  const runCmd = async (cmd: string): Promise<any> => {
    const res = await runner.handleSlashCommand(session, cmd);
    assert.ok(res, `Command '${cmd}' must return result`);
    return res;
  };

  // ── 1. /help Categorized Output Check ──────────────────────────────────────
  console.log('▶ 1. Testing /help categorized output...');
  const helpRes = await runCmd('/help');
  assert.ok(helpRes.output.includes('[1. ⚙️ Quick Setup & Modes (Recommended)]'), 'Must include Category 1');
  assert.ok(helpRes.output.includes('[2. 🛠️ Advanced Developer Settings (Custom)]'), 'Must include Category 2');
  assert.ok(helpRes.output.includes('[3. Session & Memory Management]'), 'Must include Category 3');
  assert.ok(helpRes.output.includes('[4. 24/7 Autonomous Assistant & Advanced Controls]'), 'Must include Category 4');
  assert.ok(helpRes.output.includes('/doll'), 'Main /help must list /doll');
  const dollHelpRes = await runCmd('/help doll');
  assert.ok(dollHelpRes.output.includes('/doll heartbeat'), '/help doll must explain /doll heartbeat');
  assert.ok(dollHelpRes.output.includes('/doll drives'), '/help doll must explain /doll drives');
  console.log('  ✅ /help categorized menu verified');

  // ── 2. Choice-based /setup Wizard & /key ──────────────────────────────────
  console.log('\n▶ 2. Testing /setup wizard and choice-based configuration...');

  // 2-A: /setup main menu
  const setupMain = await runCmd('/setup');
  assert.ok(setupMain.output.includes('Brain Setup Wizard'));
  assert.ok(setupMain.output.includes('[1] 🤖 AI Model Selection'));
  assert.ok(setupMain.output.includes('[2] 🔑 API Key Status'));

  // 2-B: /setup 1 (3-stage Pipeline & Preset list)
  const setupModels = await runCmd('/setup 1');
  assert.ok(setupModels.output.includes('3-Stage Collaborative Pipeline'));
  assert.ok(setupModels.output.includes('Gemma'));

  // 2-C: /setup 1 1 (Apply 1st 3-stage pipeline preset dynamically — provider-agnostic)
  const firstPipePreset = modelManager.getPipelinePresets()[0];
  assert.ok(firstPipePreset && firstPipePreset.stages, 'Expected at least 1 pipeline preset');
  const applyPreset = await runCmd('/setup 1 1');
  assert.ok(applyPreset.output.includes('3-Stage Pipeline Configured'));
  const stages = modelManager.getStageModels();
  assert.strictEqual(stages.planner, firstPipePreset.stages.planner);
  assert.strictEqual(stages.worker, firstPipePreset.stages.worker);
  assert.strictEqual(stages.verifier, firstPipePreset.stages.verifier);

  // 2-C-2: /model pipeline and /model role
  const pipeInfo = await runCmd('/model pipeline');
  assert.ok(pipeInfo.output.includes('3-Stage Model Pipeline'));
  assert.ok(pipeInfo.output.includes('Planner'));
  assert.ok(pipeInfo.output.includes('Worker'));
  assert.ok(pipeInfo.output.includes('Verifier'));

  const roleRes = await runCmd('/model role plan gemma-4-26b');
  assert.ok(roleRes.output.includes('Role Model Updated'));
  assert.strictEqual(modelManager.getStageModel('planner'), 'gemma-4-26b');
  // Revert
  await runCmd('/model role plan gemma-4-31b');

  const statusRes = await runCmd('/status');
  assert.ok(statusRes.output.includes('3-Stage Pipeline:'));

  // 2-D: /key list and numeric key registration
  const keyList = await runCmd('/key');
  assert.ok(keyList.output.includes('API Key Status'));
  assert.ok(keyList.output.includes('[1] Google Gemini'));

  const setKeyRes = await runCmd('/key 3 sk-or-choice-key-test');
  assert.ok(setKeyRes.output.includes('API Key Saved'));
  assert.strictEqual(config.get('keys.openrouter'), 'sk-or-choice-key-test');

  // 2-E: Choice-based profile switching via /profile 2
  const profileList = await runCmd('/profile');
  assert.ok(profileList.output.includes('Agent Profile Selection'));
  assert.ok(profileList.output.includes('developer'));
  assert.ok(profileList.output.includes('chat'));

  const switchRes = await runCmd('/profile 2');
  assert.ok(switchRes.output.includes('chat'));
  assert.strictEqual(session.profile?.profileId, 'chat');

  // Switch to developer (choice 3)
  await runCmd('/profile 3');
  assert.strictEqual(session.profile?.profileId, 'developer');
  console.log('  ✅ Choice-based /setup, /key, /preset, and /profile 1..N verified');

  // ── 3. /plan Mode Keyword & Toggle ─────────────────────────────────────────
  console.log('\n▶ 3. Testing /plan keyword execution and flag support...');
  const planInfo = await runCmd('/plan');
  assert.ok(planInfo.output.includes('Autonomous Planning Guide (Plan Mode)'));

  const planOn = await runCmd('/plan on');
  assert.strictEqual(session.context.activeTask, true);
  assert.ok(planOn.output.includes('Plan Mode ON'));

  const planOff = await runCmd('/plan off');
  assert.strictEqual(session.context.activeTask, false);
  assert.ok(planOff.output.includes('Plan Mode OFF'));
  console.log('  ✅ /plan (keyword info & legacy on/off toggle) verified');

  // ── 4. /model Management (Numbered choice, add, info, use, remove) ──────────
  console.log('\n▶ 4. Testing /model CRUD & numeric switching lifecycle...');

  // 4-A: /model list with numbers
  const modelList = await runCmd('/model');
  assert.ok(modelList.output.includes('AI Model List'));
  assert.ok(modelList.output.includes('[1]'));

  // 4-B: /model 1 (Switch by number)
  const switchModelNo = await runCmd('/model 1');
  assert.ok(switchModelNo.output.includes('Active model switched to [1]'));

  // 4-C: /model add (Developer custom)
  const testModelId = `test-custom-gemini-${Date.now()}`;
  const addRes = await runCmd(
    `/model add ${testModelId} google gemini-2.5-flash 500000`
  );
  assert.ok(addRes.output.includes('registered and persisted'), 'Model add must acknowledge success');
  assert.ok(modelManager.models.has(testModelId), 'Model must be present in modelManager');

  // 4-D: /model info
  const infoRes = await runCmd(`/model info ${testModelId}`);
  assert.ok(infoRes.output.includes(`Model Info: [${testModelId}]`));
  assert.ok(infoRes.output.includes('ContextWindow: 500000'));

  // 4-E: /model remove
  const origDefault = modelManager.defaultModelId;
  const rmRes = await runCmd(`/model remove ${testModelId}`);
  assert.ok(rmRes.output.includes('permanently removed'));
  assert.strictEqual(modelManager.models.has(testModelId), false);
  console.log('  ✅ /model (number selection, add, info, remove) lifecycle verified');

  // ── 5. Task-Specialized Models & Dynamic Routing ──────────────────────────
  console.log('\n▶ 5. Testing Task-Specialized Models & Dynamic Routing...');

  // 5-A: /model specialize list
  const specList = await runCmd('/model specialize');
  assert.ok(specList.output.includes('Specialized Task Models'));
  assert.ok(specList.output.includes('Vision/Image'));
  assert.ok(specList.output.includes('Coding'));

  // 5-B: /model specialize image gemma-4-26b
  const setSpecRes = await runCmd('/model specialize image gemma-4-26b');
  assert.ok(setSpecRes.output.includes('Specialized Model Set'));
  assert.strictEqual(modelManager.getSpecializedModel('image'), 'gemma-4-26b');

  // Revert back
  await runCmd('/model specialize image gemma-4-31b');

  // 5-C: Dynamic specialized task detection (semantic & tag)
  const imgDetected = modelManager.detectSpecializedTask('Analyze this image and screenshot');
  assert.ok(imgDetected, 'Image keyword must trigger specialized detection');
  assert.strictEqual(imgDetected.task, 'image');

  const reasoningDetected = modelManager.detectSpecializedTask('[reasoning] Solve this math problem');
  assert.ok(reasoningDetected, 'Tag must trigger specialized detection');
  assert.strictEqual(reasoningDetected.task, 'reasoning');
  assert.strictEqual(reasoningDetected.cleanInput, 'Solve this math problem');

  const normalDetected = modelManager.detectSpecializedTask('General greeting: Hello, nice to meet you');
  assert.strictEqual(normalDetected, null, 'Normal query must not trigger specialized detection (stays on default model)');
  console.log('  ✅ Task-Specialized models and dynamic routing verified');

  // ── 6. /config Management (list, get, set, key) ────────────────────────────
  console.log('\n▶ 6. Testing /config inspection and key updates...');

  // 5-A: /config list (masked)
  const configList = await runCmd('/config list');
  assert.ok(configList.output.includes('=== Brain System & User Configuration ==='));
  assert.ok(configList.output.includes('/setup'));

  // 6-B: /config set (--temp runtime & default persistent) & get
  const setTempRes = await runCmd('/config set test.runtime.key "hello-temp" --temp');
  assert.ok(setTempRes.output.includes('temporarily at runtime'));
  const getTempRes = await runCmd('/config get test.runtime.key');
  assert.ok(getTempRes.output.includes('hello-temp'));
  const setRes = await runCmd('/config set test.persisted.key "hello-world"');
  assert.ok(setRes.output.includes('persisted to'));
  const getRes = await runCmd('/config get test.persisted.key');
  assert.ok(getRes.output.includes('hello-world'));

  // 6-C: /config key provider update
  const keyRes = await runCmd('/config key openrouter sk-or-v1-testkey123456');
  assert.ok(keyRes.output.includes('API Key Saved'));
  assert.strictEqual(config.get('keys.openrouter'), 'sk-or-v1-testkey123456');
  console.log('  ✅ /config (list, get, set, key) verified');

  // ── 7. Persona Backward-Compatibility Bridge ───────────────────────────────
  console.log('\n▶ 7. Testing /persona backward-compat bridge...');
  const personaPlan = await runCmd('/persona plan');
  assert.ok(personaPlan.output.includes('Plan Mode'));

  const personaList = await runCmd('/persona list');
  assert.ok(personaList.output.includes('Agent Profile Selection'));
  console.log('  ✅ /persona backward-compatibility bridge verified');

  console.log('\n🎉 [Success] All Modernized CLI, Choice-based Setup, and Config tests passed 100% cleanly!\n');
  process.exit(0);
}

testCliAndConfig().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

export {};
