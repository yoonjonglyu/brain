// scripts/test_path_security.js
// 상위 디렉터리 접근 차단 및 워크스페이스 격리 보안 정책 E2E 검증 테스트

'use strict';

const assert = require('assert');
const path = require('path');
const pathGuard = require('../guards/path-guard');
const fileSkill = require('../skillbook/file');
const editorSkill = require('../skillbook/editor');
const shellSkill = require('../skillbook/shell');
const engine = require('../core/engine');

async function testPathGuardUnit() {
  console.log('\n--- 1. Testing pathGuard Unit Logic ---');

  // Case 1: Simple parent traversal
  const r1 = pathGuard.isPathSafe('../secret.txt');
  assert.strictEqual(r1.isSafe, false, 'Should block ../secret.txt');
  console.log('  ✔ Blocked: ../secret.txt');

  // Case 2: Deep parent traversal
  const r2 = pathGuard.isPathSafe('sub/../../outside.txt');
  assert.strictEqual(r2.isSafe, false, 'Should block sub/../../outside.txt');
  console.log('  ✔ Blocked: sub/../../outside.txt');

  // Case 3: URL encoded traversal (%2e%2e)
  const r3 = pathGuard.isPathSafe('%2e%2e%2fconfig.json');
  assert.strictEqual(r3.isSafe, false, 'Should block %2e%2e%2fconfig.json');
  console.log('  ✔ Blocked: %2e%2e%2fconfig.json (URL encoded)');

  // Case 4: Windows cross-drive or system path
  const r4 = pathGuard.isPathSafe('C:\\Windows\\System32\\drivers\\etc\\hosts');
  assert.strictEqual(r4.isSafe, false, 'Should block C:\\Windows');
  console.log('  ✔ Blocked: C:\\Windows\\System32 (System Path)');

  // Case 5: Safe valid workspace paths
  const r5 = pathGuard.isPathSafe('package.json');
  assert.strictEqual(r5.isSafe, true, 'Should allow package.json');
  const r6 = pathGuard.isPathSafe('src/ui.js');
  assert.strictEqual(r6.isSafe, true, 'Should allow src/ui.js');
  const r7 = pathGuard.isPathSafe('.');
  assert.strictEqual(r7.isSafe, true, 'Should allow current directory .');
  console.log('  ✔ Allowed valid workspace paths (package.json, src/ui.js, .)');

  // Case 6: Shell command traversal detection
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cd ..').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cat ../secret.txt').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('type ..\\something.txt').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('ls src').isSafe, true);
  console.log('  ✔ Shell traversal detection verified');
}

async function testFileSkillSecurity() {
  console.log('\n--- 2. Testing File Skill Security ---');

  // Read outside
  let threw = false;
  try {
    await fileSkill.readFileAsync('../../secret.txt');
  } catch (err) {
    threw = true;
    assert(err.message.includes('Path traversal blocked'), 'Error should be Path traversal blocked');
  }
  assert(threw, 'file.readFileAsync should reject outside path');
  console.log('  ✔ file.readFileAsync blocked ../ traversal');

  // Write outside
  threw = false;
  try {
    await fileSkill.writeFileAsync('../hacked.txt', 'malicious content');
  } catch (err) {
    threw = true;
    assert(err.message.includes('Path traversal blocked'));
  }
  assert(threw, 'file.writeFileAsync should reject outside path');
  console.log('  ✔ file.writeFileAsync blocked ../ traversal');
}

async function testEditorSkillSecurity() {
  console.log('\n--- 3. Testing Editor Skill Security ---');

  // Grep outside
  let threw = false;
  try {
    await editorSkill.grepSearchAsync('password', '../../');
  } catch (err) {
    threw = true;
    assert(err.message.includes('Path traversal blocked'));
  }
  assert(threw, 'editor.grepSearchAsync should reject outside searchPath');
  console.log('  ✔ editor.grepSearchAsync blocked outside searchPath');

  // Replace outside
  threw = false;
  try {
    await editorSkill.replaceInFileAsync('../outside.js', 'a', 'b');
  } catch (err) {
    threw = true;
    assert(err.message.includes('Path traversal blocked'));
  }
  assert(threw, 'editor.replaceInFileAsync should reject outside filePath');
  console.log('  ✔ editor.replaceInFileAsync blocked outside filePath');
}

async function testShellSkillSecurity() {
  console.log('\n--- 4. Testing Shell Skill Security ---');

  const r1 = await shellSkill.executeCommandAsync('cd ..');
  assert(r1.includes('Security Violation') || r1.includes('blocked'), 'Shell cd .. should be blocked');
  console.log('  ✔ shell.executeCommandAsync blocked "cd .."');

  const r2 = await shellSkill.executeCommandAsync('cat ../package.json');
  assert(r2.includes('Security Violation') || r2.includes('blocked'), 'Shell cat ../ should be blocked');
  console.log('  ✔ shell.executeCommandAsync blocked "cat ../package.json"');
}

async function testEngineCentralizedToolGuard() {
  console.log('\n--- 5. Testing Engine Centralized Tool Authorization Guard ---');

  // 모델이 도구를 호출하려 할 때 엔진의 사전 차단 검증
  const maliciousToolCall = {
    request_id: 'test-req-123',
    skill: 'file',
    skillName: 'readFileAsync',
    args: { filePath: '../../secret.txt' },
  };

  const { toolResult } = await engine._executeTool(maliciousToolCall);
  assert.strictEqual(toolResult.success, false, 'Tool execution must fail');
  assert.strictEqual(toolResult.errorType, 'PathSecurityError', 'Error type must be PathSecurityError');
  assert(toolResult.error.includes('Path traversal blocked'), 'Error message must reflect traversal block');
  console.log('  ✔ Engine centralized guard intercepted and returned safe tool_observation error');
}

async function main() {
  try {
    console.log('========================================================');
    console.log('🛡️ Brain Workspace Path Traversal Defense Verification');
    console.log('========================================================');

    await testPathGuardUnit();
    await testFileSkillSecurity();
    await testEditorSkillSecurity();
    await testShellSkillSecurity();
    await testEngineCentralizedToolGuard();

    console.log('\n========================================================');
    console.log('🎉 ALL PATH SECURITY POLICIES REALIZED & FULLY VERIFIED!');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Path Security Verification Failed:', err);
    process.exit(1);
  }
}

main();
