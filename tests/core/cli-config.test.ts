// scripts/test_cli_and_config.js
// Verification suite for CLI commands modernization, /setup choice wizard, /model CRUD & presets, /profile switching, and /config management

'use strict';
const assert = require('assert');
const runner = require('../../src/core/engine/runner');
const modelManager = require('../../src/models');
const config = require('../../src/infra/config');

async function testCliAndConfig() {
  console.log('🧪 [Test Suite] Starting Modernized CLI, Choice-based Setup, Model CRUD & Config Tests...\n');

  const session = await runner.initialize();

  // ── 1. /help Categorized Output Check ──────────────────────────────────────
  console.log('▶ 1. Testing /help categorized output...');
  const helpRes = await runner.handleSlashCommand(session, '/help');
  assert.ok(helpRes.output.includes('[1. ⚙️ 간편 설정 및 모드 (추천)]'), 'Must include Category 1');
  assert.ok(helpRes.output.includes('[2. 🛠️ 고급 개발자 설정 (커스텀)]'), 'Must include Category 2');
  assert.ok(helpRes.output.includes('[3. 세션 & 기억 시스템]'), 'Must include Category 3');
  assert.ok(helpRes.output.includes('[4. 24/7 자율 비서 & 고급 제어]'), 'Must include Category 4');
  console.log('  ✅ /help categorized menu verified');

  // ── 2. Choice-based /setup Wizard & /key ──────────────────────────────────
  console.log('\n▶ 2. Testing /setup wizard and choice-based configuration...');

  // 2-A: /setup main menu
  const setupMain = await runner.handleSlashCommand(session, '/setup');
  assert.ok(setupMain.output.includes('Brain 간편 설정 마법사'));
  assert.ok(setupMain.output.includes('[1] 🤖 AI 모델 선택'));
  assert.ok(setupMain.output.includes('[2] 🔑 API 키 현황'));

  // 2-B: /setup 1 (3-stage Pipeline & Preset list)
  const setupModels = await runner.handleSlashCommand(session, '/setup 1');
  assert.ok(setupModels.output.includes('3단계 협업 파이프라인'));
  assert.ok(setupModels.output.includes('감마'));

  // 2-C: /setup 1 1 (Apply 3-stage balanced pipeline preset)
  const applyPreset = await runner.handleSlashCommand(session, '/setup 1 1');
  assert.ok(applyPreset.output.includes('3단계 작업 파이프라인 설정 완료'));
  const stages = modelManager.getStageModels();
  assert.strictEqual(stages.planner, 'gemma-4-31b');
  assert.strictEqual(stages.worker, 'gemma-4-26b');
  assert.strictEqual(stages.verifier, 'gemma-4-31b');

  // 2-C-2: /model pipeline and /model role
  const pipeInfo = await runner.handleSlashCommand(session, '/model pipeline');
  assert.ok(pipeInfo.output.includes('3단계 작업 모델 파이프라인'));
  assert.ok(pipeInfo.output.includes('Planner'));
  assert.ok(pipeInfo.output.includes('Worker'));
  assert.ok(pipeInfo.output.includes('Verifier'));

  const roleRes = await runner.handleSlashCommand(session, '/model role plan gemma-4-26b');
  assert.ok(roleRes.output.includes('역할 모델 변경 완료'));
  assert.strictEqual(modelManager.getStageModel('planner'), 'gemma-4-26b');
  // Revert
  await runner.handleSlashCommand(session, '/model role plan gemma-4-31b');

  const statusRes = await runner.handleSlashCommand(session, '/status');
  assert.ok(statusRes.output.includes('3-Stage Pipeline:'));

  // 2-D: /key list and numeric key registration
  const keyList = await runner.handleSlashCommand(session, '/key');
  assert.ok(keyList.output.includes('API 키 현황'));
  assert.ok(keyList.output.includes('[1] Google Gemini'));

  const setKeyRes = await runner.handleSlashCommand(session, '/key 3 sk-or-choice-key-test');
  assert.ok(setKeyRes.output.includes('API Key 저장 완료'));
  assert.strictEqual(config.get('keys.openrouter'), 'sk-or-choice-key-test');

  // 2-E: Choice-based profile switching via /profile 2
  const profileList = await runner.handleSlashCommand(session, '/profile');
  assert.ok(profileList.output.includes('에이전트 작업 모드 선택'));
  assert.ok(profileList.output.includes('developer'));
  assert.ok(profileList.output.includes('chat'));

  const switchRes = await runner.handleSlashCommand(session, '/profile 2');
  assert.ok(switchRes.output.includes('chat'));
  assert.strictEqual(session.profile?.profileId, 'chat');

  // Switch to developer (3번)
  await runner.handleSlashCommand(session, '/profile 3');
  assert.strictEqual(session.profile?.profileId, 'developer');
  console.log('  ✅ Choice-based /setup, /key, /preset, and /profile 1..N verified');

  // ── 3. /plan Mode Keyword & Toggle ─────────────────────────────────────────
  console.log('\n▶ 3. Testing /plan keyword execution and flag support...');
  const planInfo = await runner.handleSlashCommand(session, '/plan');
  assert.ok(planInfo.output.includes('Plan 모드 키워드 실행 안내'));

  const planOn = await runner.handleSlashCommand(session, '/plan on');
  assert.strictEqual(session.context.activeTask, true);
  assert.ok(planOn.output.includes('활성화(ON)'));

  const planOff = await runner.handleSlashCommand(session, '/plan off');
  assert.strictEqual(session.context.activeTask, false);
  assert.ok(planOff.output.includes('비활성화(OFF)'));
  console.log('  ✅ /plan (keyword info & legacy on/off toggle) verified');

  // ── 4. /model Management (Numbered choice, add, info, use, remove) ──────────
  console.log('\n▶ 4. Testing /model CRUD & numeric switching lifecycle...');

  // 4-A: /model list with numbers
  const modelList = await runner.handleSlashCommand(session, '/model');
  assert.ok(modelList.output.includes('AI 모델 목록'));
  assert.ok(modelList.output.includes('[1]'));

  // 4-B: /model 1 (Switch by number)
  const switchModelNo = await runner.handleSlashCommand(session, '/model 1');
  assert.ok(switchModelNo.output.includes('활성 모델이 [1]'));

  // 4-C: /model add (Developer custom)
  const testModelId = `test-custom-gemini-${Date.now()}`;
  const addRes = await runner.handleSlashCommand(
    session,
    `/model add ${testModelId} google gemini-2.5-flash 500000`
  );
  assert.ok(addRes.output.includes('등록 완료'), 'Model add must acknowledge success');
  assert.ok(modelManager.models.has(testModelId), 'Model must be present in modelManager');

  // 4-D: /model info
  const infoRes = await runner.handleSlashCommand(session, `/model info ${testModelId}`);
  assert.ok(infoRes.output.includes(`Model Info: [${testModelId}]`));
  assert.ok(infoRes.output.includes('ContextWindow: 500000'));

  // 4-E: /model remove
  const origDefault = modelManager.defaultModelId;
  const rmRes = await runner.handleSlashCommand(session, `/model remove ${testModelId}`);
  assert.ok(rmRes.output.includes('완전히 삭제되었습니다'));
  assert.strictEqual(modelManager.models.has(testModelId), false);
  console.log('  ✅ /model (number selection, add, info, remove) lifecycle verified');

  // ── 5. Task-Specialized Models & Dynamic Routing ──────────────────────────
  console.log('\n▶ 5. Testing Task-Specialized Models & Dynamic Routing...');

  // 5-A: /model specialize list
  const specList = await runner.handleSlashCommand(session, '/model specialize');
  assert.ok(specList.output.includes('작업 특화 모델 설정'));
  assert.ok(specList.output.includes('이미지/비전'));
  assert.ok(specList.output.includes('정밀 코딩'));

  // 5-B: /model specialize image gemma-4-26b
  const setSpecRes = await runner.handleSlashCommand(session, '/model specialize image gemma-4-26b');
  assert.ok(setSpecRes.output.includes('특화 모델 설정 완료'));
  assert.strictEqual(modelManager.getSpecializedModel('image'), 'gemma-4-26b');

  // Revert back
  await runner.handleSlashCommand(session, '/model specialize image gemma-4-31b');

  // 5-C: Dynamic specialized task detection (semantic & tag)
  const imgDetected = modelManager.detectSpecializedTask('이 사진/스크린샷 이미지를 분석해줘');
  assert.ok(imgDetected, 'Image keyword must trigger specialized detection');
  assert.strictEqual(imgDetected.task, 'image');

  const reasoningDetected = modelManager.detectSpecializedTask('[reasoning] 이 수학 문제를 풀어봐');
  assert.ok(reasoningDetected, 'Tag must trigger specialized detection');
  assert.strictEqual(reasoningDetected.task, 'reasoning');
  assert.strictEqual(reasoningDetected.cleanInput, '이 수학 문제를 풀어봐');

  const normalDetected = modelManager.detectSpecializedTask('일반 인사: 안녕하세요 반갑습니다');
  assert.strictEqual(normalDetected, null, 'Normal query must not trigger specialized detection (stays on default model)');
  console.log('  ✅ Task-Specialized models and dynamic routing verified');

  // ── 6. /config Management (list, get, set, key) ────────────────────────────
  console.log('\n▶ 6. Testing /config inspection and key updates...');

  // 5-A: /config list (masked)
  const configList = await runner.handleSlashCommand(session, '/config list');
  assert.ok(configList.output.includes('=== Brain 시스템 및 사용자 환경 설정 ==='));
  assert.ok(configList.output.includes('/setup'));

  // 6-B: /config set & get
  const setRes = await runner.handleSlashCommand(session, '/config set test.runtime.key "hello-world"');
  assert.ok(setRes.output.includes('런타임 적용되었습니다'));
  const getRes = await runner.handleSlashCommand(session, '/config get test.runtime.key');
  assert.ok(getRes.output.includes('hello-world'));

  // 6-C: /config key provider update
  const keyRes = await runner.handleSlashCommand(session, '/config key openrouter sk-or-v1-testkey123456');
  assert.ok(keyRes.output.includes('API Key 저장 완료'));
  assert.strictEqual(config.get('keys.openrouter'), 'sk-or-v1-testkey123456');
  console.log('  ✅ /config (list, get, set, key) verified');

  // ── 7. Persona Backward-Compatibility Bridge ───────────────────────────────
  console.log('\n▶ 7. Testing /persona backward-compat bridge...');
  const personaPlan = await runner.handleSlashCommand(session, '/persona plan');
  assert.ok(personaPlan.output.includes('Plan 모드'));

  const personaList = await runner.handleSlashCommand(session, '/persona list');
  assert.ok(personaList.output.includes('에이전트 작업 모드 선택'));
  console.log('  ✅ /persona backward-compatibility bridge verified');

  console.log('\n🎉 [Success] All Modernized CLI, Choice-based Setup, and Config tests passed 100% cleanly!\n');
  process.exit(0);
}

testCliAndConfig().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

export {};
