// scripts/test_path_security.js
// OS 시스템 폴더 접근 차단 및 작업 드라이브 허용 정책 E2E 검증 테스트

'use strict';

const assert = require('assert');
const path = require('path');
const pathGuard = require('../../src/guards/path-guard');
const fileSkill = require('../../src/agent-tools/file');
const editorSkill = require('../../src/agent-tools/editor');
const shellSkill = require('../../src/agent-tools/shell');
const systemSkill = require('../../src/agent-tools/system');
const engine = require('../../src/core/engine/engine');

async function testPathGuardUnit() {
  console.log('\n--- 1. Testing OS System Directory Protection & Cross-Drive Workspaces ---');

  // Case 1: Windows OS 핵심 시스템 폴더 차단 (System32, Windows)
  const r1 = pathGuard.isPathSafe('C:\\Windows\\System32\\calc.exe');
  assert.strictEqual(r1.isSafe, false, 'Should block C:\\Windows\\System32');
  console.log('  ✔ Blocked: C:\\Windows\\System32 (OS Core)');

  // Case 2: Program Files 및 ProgramData 차단
  const r2 = pathGuard.isPathSafe('C:\\Program Files\\app.exe');
  assert.strictEqual(r2.isSafe, false, 'Should block Program Files');
  const r3 = pathGuard.isPathSafe('C:\\ProgramData\\secret.dat');
  assert.strictEqual(r3.isSafe, false, 'Should block ProgramData');
  console.log('  ✔ Blocked: Program Files & ProgramData');

  // Case 3: POSIX /etc/passwd, /root 차단
  const r4 = pathGuard.isPathSafe('/etc/passwd');
  assert.strictEqual(r4.isSafe, false, 'Should block /etc/passwd');
  const r5 = pathGuard.isPathSafe('/root/.bashrc');
  assert.strictEqual(r5.isSafe, false, 'Should block /root');
  console.log('  ✔ Blocked: /etc/passwd & /root (POSIX System Folders)');

  // Case 4: 사용자 민감 자격증명 폴더 (.ssh, .aws 등) 차단
  const r6 = pathGuard.isPathSafe('C:\\Users\\withc\\.ssh\\id_rsa');
  assert.strictEqual(r6.isSafe, false, 'Should block .ssh directory');
  const r7 = pathGuard.isPathSafe('D:\\my_folder\\.aws\\credentials');
  assert.strictEqual(r7.isSafe, false, 'Should block .aws directory');
  console.log('  ✔ Blocked: Sensitive credential vaults (.ssh, .aws)');

  // Case 5: 다른 작업 드라이브(C:, D:, E:)의 일반 개발/작업 폴더는 정상 허용!
  const r8 = pathGuard.isPathSafe('C:\\Users\\withc\\Documents\\coding\\projectB\\index.js');
  assert.strictEqual(r8.isSafe, true, 'Should allow other developer workspaces on C: drive');
  const r9 = pathGuard.isPathSafe('D:\\workspace\\game\\main.py');
  assert.strictEqual(r9.isSafe, true, 'Should allow developer workspaces on D: drive');
  const r10 = pathGuard.isPathSafe('package.json');
  assert.strictEqual(r10.isSafe, true, 'Should allow relative project paths');
  console.log('  ✔ Allowed valid developer workspaces across C: and D: drives (Not system folders)');

  // Case 6: 민감 설정 파일 (.env, .git, 키) 보호 검증
  const rEnv = pathGuard.isPathSafe('.env');
  assert.strictEqual(rEnv.isSafe, false, 'Should block direct .env access');
  const rEnvLocal = pathGuard.isPathSafe('.env.local');
  assert.strictEqual(rEnvLocal.isSafe, false, 'Should block .env.local');
  const rEnvExample = pathGuard.isPathSafe('.env.example');
  assert.strictEqual(rEnvExample.isSafe, true, 'Should allow .env.example template');
  const rGit = pathGuard.isPathSafe('.git/config');
  assert.strictEqual(rGit.isSafe, false, 'Should block .git repository metadata');
  const rKey = pathGuard.isPathSafe('secrets/cert.key');
  assert.strictEqual(rKey.isSafe, false, 'Should block cryptographic keys');
  console.log('  ✔ Blocked: Sensitive config & key files (.env, .git, *.key)');

  // Case 7: Shell 명령어 시스템 폴더 및 .env 열람 탐지
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cat C:\\Windows\\win.ini').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cat /etc/shadow').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('dir "C:\\Program Files"').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cat .env').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('type .env.local').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('findstr . .env').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('copy .env leaked.txt').isSafe, false);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('grep -i key .env').isSafe, false);
  // 일반 작업 드라이브 이동 및 명령어는 허용
  assert.strictEqual(pathGuard.isShellCommandPathSafe('cd C:\\Users\\withc\\Documents\\coding').isSafe, true);
  assert.strictEqual(pathGuard.isShellCommandPathSafe('git status').isSafe, true);
  console.log('  ✔ Shell command system folder & .env secret dump detection verified');

  // Case 8: Windows Extended Device Path (\\?\) & NTFS Alternate Data Streams (ADS) 차단 검증
  const rDev = pathGuard.isPathSafe('\\\\?\\C:\\Windows\\System32\\cmd.exe');
  assert.strictEqual(rDev.isSafe, false, 'Should block Windows device namespace paths targeting system directories');
  const rAds1 = pathGuard.isPathSafe('.env::$DATA');
  assert.strictEqual(rAds1.isSafe, false, 'Should block .env::$DATA ADS bypass');
  const rAds2 = pathGuard.isPathSafe('.env:stream');
  assert.strictEqual(rAds2.isSafe, false, 'Should block .env:stream ADS bypass');
  const rTrailingSpace = pathGuard.isPathSafe('.env ');
  assert.strictEqual(rTrailingSpace.isSafe, false, 'Should block .env with trailing space');
  console.log('  ✔ Blocked: Windows Extended Device Paths & NTFS Alternate Data Streams (.env::$DATA, .env:stream)');

  // Case 9: Windows 8.3 짧은 이름(Short-Name) 차단 검증
  const rShort1 = pathGuard.isPathSafe('C:\\progra~1\\test.exe');
  assert.strictEqual(rShort1.isSafe, false, 'Should block C:\\progra~1');
  const rShort2 = pathGuard.isPathSafe('C:\\window~1\\test.exe');
  assert.strictEqual(rShort2.isSafe, false, 'Should block C:\\window~1');
  console.log('  ✔ Blocked: Windows 8.3 Short-Name Aliases (progra~1, window~1)');
}

async function testFileSkillSecurity() {
  console.log('\n--- 2. Testing File Skill Security ---');

  // Read system directory
  let threw = false;
  try {
    await fileSkill.readFileAsync('C:\\Windows\\System32\\drivers\\etc\\hosts');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('strictly prohibited') || err.message.includes('system directory'));
  }
  assert(threw, 'file.readFileAsync should reject system path');
  console.log('  ✔ file.readFileAsync blocked C:\\Windows access');

  // Write to system directory
  threw = false;
  try {
    await fileSkill.writeFileAsync('C:\\Program Files\\malicious.dll', 'test');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('strictly prohibited') || err.message.includes('system directory'));
  }
  assert(threw, 'file.writeFileAsync should reject Program Files');
  console.log('  ✔ file.writeFileAsync blocked Program Files write');
}

async function testEditorSkillSecurity() {
  console.log('\n--- 3. Testing Editor Skill Security ---');

  // Grep inside system directory
  let threw = false;
  try {
    await editorSkill.grepSearchAsync('password', 'C:\\Windows');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('system directory'));
  }
  assert(threw, 'editor.grepSearchAsync should reject system searchPath');
  console.log('  ✔ editor.grepSearchAsync blocked C:\\Windows grep');
}

async function testShellSkillSecurity() {
  console.log('\n--- 4. Testing Shell Skill Security ---');

  const r1 = await shellSkill.executeCommandAsync('cat C:\\Windows\\System32\\cmd.exe');
  assert(r1.includes('Security Violation') || r1.includes('blocked'), 'Shell system folder read should be blocked');
  console.log('  ✔ shell.executeCommandAsync blocked "cat C:\\Windows\\System32\\cmd.exe"');

  const r2 = await shellSkill.executeCommandAsync('type "C:\\Program Files\\test"');
  assert(r2.includes('Security Violation') || r2.includes('blocked'), 'Shell Program Files should be blocked');
  console.log('  ✔ shell.executeCommandAsync blocked "type Program Files"');
}

async function testEngineCentralizedToolGuard() {
  console.log('\n--- 5. Testing Engine Centralized Tool Authorization Guard ---');

  const maliciousToolCall = {
    request_id: 'test-req-sys-1',
    skill: 'file',
    skillName: 'readFileAsync',
    args: { filePath: 'C:\\Windows\\System32\\drivers\\etc\\hosts' },
  };

  const { toolResult } = await engine._executeTool(maliciousToolCall);
  assert.strictEqual(toolResult.success, false, 'Tool execution must fail on system directory');
  assert.strictEqual(toolResult.errorType, 'PathSecurityError', 'Error type must be PathSecurityError');
  assert(toolResult.error.includes('system directory'), 'Error message must reflect system folder block');
  console.log('  ✔ Engine centralized guard intercepted and returned safe tool_observation error');
}

async function testSystemSkillSecurity() {
  console.log('\n--- 6. Testing System Skill Command Injection & Path Guarding ---');

  // killProcessAsync: 메타문자 인젝션 차단 검증
  let threw = false;
  try {
    await systemSkill.killProcessAsync('calc & whoami');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('Security Violation') || err.message.includes('Metacharacters are prohibited'));
  }
  assert(threw, 'killProcessAsync should reject commands with metacharacters (&)');
  console.log('  ✔ systemSkill.killProcessAsync blocked metacharacter injection ("calc & whoami")');

  threw = false;
  try {
    await systemSkill.killProcessAsync('1234; rm -rf /');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('Security Violation') || err.message.includes('Metacharacters are prohibited'));
  }
  assert(threw, 'killProcessAsync should reject commands with semicolons (;)');
  console.log('  ✔ systemSkill.killProcessAsync blocked semicolon injection ("1234; rm -rf /")');

  // openAppAsync: 셸 메타문자 및 민감 파일 경로 차단 검증
  threw = false;
  try {
    await systemSkill.openAppAsync('notepad.exe & calc.exe');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('Security Violation') || err.message.includes('shell metacharacters'));
  }
  assert(threw, 'openAppAsync should reject shell metacharacters (&)');
  console.log('  ✔ systemSkill.openAppAsync blocked metacharacter chaining ("notepad.exe & calc.exe")');

  threw = false;
  try {
    await systemSkill.openAppAsync('.env');
  } catch (err: any) {
    threw = true;
    assert(err.message.includes('strictly prohibited') || err.message.includes('Path access violation'));
  }
  assert(threw, 'openAppAsync should reject sensitive file .env');
  console.log('  ✔ systemSkill.openAppAsync blocked opening sensitive secret file (.env)');
}

async function main() {
  try {
    console.log('========================================================');
    console.log('🛡️ OS System Directory Protection & Workspace Verification');
    console.log('========================================================');

    await testPathGuardUnit();
    await testFileSkillSecurity();
    await testEditorSkillSecurity();
    await testShellSkillSecurity();
    await testEngineCentralizedToolGuard();
    await testSystemSkillSecurity();

    console.log('\n========================================================');
    console.log('🎉 ALL SYSTEM DIRECTORY DEFENSE TESTS PASSED CLEANLY!');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err: any) {
    console.error('\n❌ Path Security Verification Failed:', err);
    process.exit(1);
  }
}

main();

export {};
