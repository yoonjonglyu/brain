// scripts/test_cli_and_config.js
// Verification suite for CLI commands modernization, /setup choice wizard, /model CRUD & presets, /profile switching, and /config management

import assert from 'assert';
import '../../src/composition/bootstrap.js';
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
  assert.ok(/\[1\]\s+🤖 AI Model Selection/.test(setupMain.output));
  assert.ok(/\[2\]\s+🔑 API Key Status/.test(setupMain.output));

  // 2-B: /setup 1 (3-stage Pipeline & Preset list)
  const firstPipePreset = modelManager.getPipelinePresets()[0];
  assert.ok(firstPipePreset && firstPipePreset.stages, 'Expected at least 1 pipeline preset');
  const setupModels = await runCmd('/setup 1');
  assert.ok(setupModels.output.includes('3-Stage Collaborative Pipeline'));
  assert.ok(setupModels.output.includes(firstPipePreset.name), `Expected preset '${firstPipePreset.name}' in /setup 1 output`);

  // 2-C: /setup 1 1 (Apply 1st 3-stage pipeline preset dynamically — provider-agnostic)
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

  const registeredChatIds = Array.from(modelManager.models.keys()).filter((id) => modelManager.isChatModel(id));
  const origPlanner = modelManager.getStageModel('planner');
  const altPlanner = registeredChatIds.find((id) => id !== origPlanner) || origPlanner;
  const roleRes = await runCmd(`/model role plan ${altPlanner}`);
  assert.ok(roleRes.output.includes('Role Model Updated'));
  assert.strictEqual(modelManager.getStageModel('planner'), altPlanner);
  // Revert
  await runCmd(`/model role plan ${origPlanner}`);

  const statusRes = await runCmd('/status');
  assert.ok(statusRes.output.includes('3-Stage Pipeline:'));

  // 2-D: /key list and numeric key registration (fully dynamic from registry)
  const keyEntries = config.getKeyRegistryEntries();
  assert.ok(keyEntries.length >= 2, 'Expected at least 2 key registry entries');
  const firstKeyEntry = keyEntries[0];
  const targetKeyEntry = keyEntries.find((p: any) => p.id === 'openrouter') || keyEntries[1];
  const keyList = await runCmd('/key');
  assert.ok(keyList.output.includes('API Key Status'));
  assert.ok(
    new RegExp(`\\[\\s*${firstKeyEntry.no}\\]\\s+${firstKeyEntry.id}\\s+`).test(keyList.output),
    `Expected entry [${firstKeyEntry.no}] ${firstKeyEntry.id} in /key output`
  );

  const setKeyRes = await runCmd(`/key ${targetKeyEntry.no} sk-or-choice-key-test`);
  assert.ok(setKeyRes.output.includes('API Key Saved'));
  assert.strictEqual(config.get(targetKeyEntry.configPath), 'sk-or-choice-key-test');

  // 2-E: Choice-based profile switching (resolve numbers dynamically from /profile output)
  const profileList = await runCmd('/profile');
  assert.ok(profileList.output.includes('Agent Profile Selection'));
  assert.ok(profileList.output.includes('developer'));
  assert.ok(profileList.output.includes('chat'));

  const findProfileNo = (profileId: string): string => {
    const match = profileList.output.match(new RegExp(`\\[\\s*(\\d+)\\][^\\n]*\\b${profileId}\\b`));
    assert.ok(match, `Expected profile '${profileId}' number in /profile output`);
    return match[1];
  };

  const chatNo = findProfileNo('chat');
  const devNo = findProfileNo('developer');

  const switchRes = await runCmd(`/profile ${chatNo}`);
  assert.ok(switchRes.output.includes('chat'));
  assert.strictEqual(session.profile?.profileId, 'chat');

  await runCmd(`/profile ${devNo}`);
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

  // 5-B: /model specialize image (dynamic model selection + restore)
  const origImageSpec = modelManager.getSpecializedModel('image');
  const altImageSpec = registeredChatIds.find((id) => id !== origImageSpec) || origImageSpec;
  const setSpecRes = await runCmd(`/model specialize image ${altImageSpec}`);
  assert.ok(setSpecRes.output.includes('Specialized Model Set'));
  assert.strictEqual(modelManager.getSpecializedModel('image'), altImageSpec);

  // Revert back
  await runCmd(`/model specialize image ${origImageSpec}`);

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

  // 6-C: /config key provider update (dynamic from registry)
  const keyRes = await runCmd(`/config key ${targetKeyEntry.id} sk-or-v1-testkey123456`);
  assert.ok(keyRes.output.includes('API Key Saved'));
  assert.strictEqual(config.get(targetKeyEntry.configPath), 'sk-or-v1-testkey123456');
  console.log('  ✅ /config (list, get, set, key) verified');

  // ── 7. Direct /plan & /profile commands (legacy /persona bridge removed) ────
  console.log('\n▶ 7. Testing direct /plan & /profile commands...');
  const planRes = await runCmd('/plan');
  assert.ok(planRes.output.includes('Plan Mode'));

  const profileListRes = await runCmd('/profile list');
  assert.ok(profileListRes.output.includes('Agent Profile Selection'));
  console.log('  ✅ Direct /plan & /profile commands verified');

  console.log('\n🎉 [Success] All Modernized CLI, Choice-based Setup, and Config tests passed 100% cleanly!\n');
  process.exit(0);
}

testCliAndConfig().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

export {};
