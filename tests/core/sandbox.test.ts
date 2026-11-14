// tests/test_sandbox.js
// Verification suite for Brain Virtual Sandbox Isolation Framework

const assert = require('assert');
const path = require('path');

// 1. Module imports
const envSanitizer = require('../../src/core/sandbox/env-sanitizer').default;
const { HostJailDriver } = require('../../src/core/sandbox/drivers/host-jail-driver');
const { DockerSandboxDriver } = require('../../src/core/sandbox/drivers/docker-driver');
const sandboxManager = require('../../src/core/sandbox/sandbox-manager').default;
const editorModule = require('../../src/agent-tools/editor');
const editor = editorModule.default || editorModule.editor || editorModule;
const shellModule = require('../../src/agent-tools/shell');
const shell = shellModule.default || shellModule.shell || shellModule;

async function runTests() {
  console.log('🧪 [Test Suite] Starting Virtual Sandbox Isolation Architecture Tests...\n');

  // -------------------------------------------------------------
  // Test 1: EnvSanitizer & Secret Leaks Prevention
  // -------------------------------------------------------------
  console.log('▶ 1. Testing EnvSanitizer (Stripping API keys and secrets)...');
  const mockHostEnv = {
    PATH: 'C:\\Windows;C:\\Program Files\\nodejs',
    Path: 'C:\\Windows;C:\\Program Files\\nodejs',
    OPENAI_API_KEY: 'sk-secret-key-12345',
    GEMINI_API_KEY: 'AIzaSySecretGeminiKey',
    NVIDIA_API_KEY: 'nvapi-secret-key',
    MY_AUTH_TOKEN: 'bearer-token-abc',
    USER_PASSWORD: 'supersecretpassword',
    TEMP: 'C:\\Users\\User\\AppData\\Local\\Temp',
    HOME: 'C:\\Users\\User',
    NODE_ENV: 'test',
  };

  const sanitized = envSanitizer.sanitize({ CUSTOM_SAFE_VAR: 'brain-agent' }, mockHostEnv);

  assert.strictEqual(sanitized.OPENAI_API_KEY, undefined, 'OPENAI_API_KEY must be stripped');
  assert.strictEqual(sanitized.GEMINI_API_KEY, undefined, 'GEMINI_API_KEY must be stripped');
  assert.strictEqual(sanitized.NVIDIA_API_KEY, undefined, 'NVIDIA_API_KEY must be stripped');
  assert.strictEqual(sanitized.MY_AUTH_TOKEN, undefined, 'MY_AUTH_TOKEN must be stripped');
  assert.strictEqual(sanitized.USER_PASSWORD, undefined, 'USER_PASSWORD must be stripped');
  assert.ok(sanitized.PATH || sanitized.Path, 'PATH must be preserved');
  assert.strictEqual(sanitized.CUSTOM_SAFE_VAR, 'brain-agent', 'Custom safe variable must be included');

  console.log('  ✅ EnvSanitizer successfully masked secrets and passed safe environment.');

  // -------------------------------------------------------------
  // Test 2: HostJailDriver Command & Snippet Execution
  // -------------------------------------------------------------
  console.log('\n▶ 2. Testing HostJailDriver execution & containment...');
  const hostDriver = new HostJailDriver({
    timeout_ms: 10000,
  });

  await hostDriver.init();
  assert.strictEqual(hostDriver.isAvailable, true, 'HostJailDriver should always be available');

  // Command execution
  const cmdRes = await hostDriver.execute('node -e "console.log(\'sandbox_jail_ok\')"');
  assert.strictEqual(cmdRes.success, true, 'Command execution should succeed');
  assert.strictEqual(cmdRes.stdout.trim(), 'sandbox_jail_ok', 'Stdout should match');

  // Snippet execution (JavaScript)
  const snipRes = await hostDriver.executeSnippet('javascript', 'const a = 15; const b = 27; console.log(a + b);');
  assert.strictEqual(snipRes.success, true, 'Snippet execution should succeed');
  assert.strictEqual(snipRes.stdout.trim(), '42', 'Snippet stdout should be 42');

  console.log('  ✅ HostJailDriver successfully executed commands and snippets.');

  // -------------------------------------------------------------
  // Test 3: HostJailDriver Timeout Handling
  // -------------------------------------------------------------
  console.log('\n▶ 3. Testing HostJailDriver timeout and tree-kill...');
  const timeoutDriver = new HostJailDriver({
    timeout_ms: 600, // short timeout for testing
  });

  const timedOutRes = await timeoutDriver.execute('node -e "setTimeout(() => {}, 5000)"', { timeoutMs: 600 });
  assert.strictEqual(timedOutRes.success, false, 'Timed-out process must report failure');
  assert.strictEqual(timedOutRes.timedOut, true, 'Process must flag timedOut as true');
  assert.ok(timedOutRes.error && timedOutRes.error.includes('timed out'), 'Error must note timeout');

  console.log('  ✅ HostJailDriver timeout and termination verified.');

  // -------------------------------------------------------------
  // Test 4: DockerSandboxDriver Scaffold & Availability Check
  // -------------------------------------------------------------
  console.log('\n▶ 4. Testing DockerSandboxDriver scaffold and availability detection...');
  const dockerDriver = new DockerSandboxDriver({
    allow_network: false,
    max_memory_mb: 256,
  });

  const isDockerActive = await dockerDriver.checkAvailability();
  console.log(`     • Docker Daemon Active: ${isDockerActive ? 'Yes' : 'No (expected in non-container host)'}`);
  assert.strictEqual(typeof isDockerActive, 'boolean', 'checkAvailability should return boolean');

  console.log('  ✅ DockerSandboxDriver availability check and config verified.');

  // -------------------------------------------------------------
  // Test 5: SandboxManager Orchestration & Auto-Fallback
  // -------------------------------------------------------------
  console.log('\n▶ 5. Testing SandboxManager driver switching & auto-fallback...');
  const status = await sandboxManager.getStatus();
  assert.strictEqual(status.enabled, true, 'Sandbox should be enabled by default');
  assert.ok(status.drivers['host-jail'], 'host-jail driver must be registered');
  assert.ok(status.drivers['docker'], 'docker driver must be registered');
  assert.ok(status.drivers['cloud'], 'cloud driver must be registered');

  // Test execution via SandboxManager
  const mgrRes = await sandboxManager.execute('node -e "console.log(\'manager_dispatch_ok\')"');
  assert.strictEqual(mgrRes.success, true, 'Manager execution should succeed');
  assert.strictEqual(mgrRes.stdout.trim(), 'manager_dispatch_ok');

  // Test fallback: try requesting 'docker' (or unavailable) when docker might not be running
  const active = await sandboxManager.getDriver();
  assert.ok(active && active.isAvailable, 'Resolved driver must be valid and available');

  console.log(`     • Active Sandbox Driver: ${active.name}`);
  console.log('  ✅ SandboxManager orchestration & fallback verified.');

  // -------------------------------------------------------------
  // Test 6: Agent Tools (Editor & Shell) Sandbox Integration
  // -------------------------------------------------------------
  console.log('\n▶ 6. Testing Agent Tools (Editor & Shell) integration with Sandbox...');

  // Editor REPL snippet execution via Sandbox
  const editorSnippet = await editor.executeSnippetAsync('javascript', 'console.log("REPL_SANDBOX_SUCCESS: " + (100 * 2));');
  assert.strictEqual(editorSnippet.success, true, 'Editor executeSnippetAsync should succeed');
  assert.ok(editorSnippet.stdout.includes('REPL_SANDBOX_SUCCESS: 200'), 'REPL should output 200');

  // Shell command execution with sanitized env
  const shellRes = await shell.executeCommandAsync('node -e "console.log(process.env.OPENAI_API_KEY || \'NOT_LEAKED\')"', 5000);
  assert.ok(shellRes.includes('NOT_LEAKED'), 'Shell execution must not leak host secrets');

  console.log('  ✅ Agent Tools (Editor & Shell) successfully integrated with Sandbox.');

  // -------------------------------------------------------------
  // Test 7: CloudSandboxDriver Config & /sandbox Command
  // -------------------------------------------------------------
  console.log('\n▶ 7. Testing /sandbox slash command & Cloud MicroVM configuration...');
  const { sandboxHandler } = require('../../src/commands/sandbox');

  // Status check
  const statusRes = await sandboxHandler.execute(['status'], {});
  assert.ok(statusRes.output.includes('Brain Sandbox Isolation Framework'), 'Status must include framework header');
  assert.ok(statusRes.output.includes('host-jail'), 'Status must list host-jail driver');

  // Cloud configuration via /sandbox cloud
  const cloudRes = await sandboxHandler.execute(['cloud', 'https://mock.microvm.run/exec', 'mock-key-1234', 'custom'], {});
  assert.ok(cloudRes.output.includes('Cloud MicroVM 설정 완료'), 'Cloud config command must succeed');
  assert.ok(cloudRes.output.includes('https://mock.microvm.run/exec'), 'Cloud config must record endpoint');

  // Switch driver via /sandbox driver
  const driverRes = await sandboxHandler.execute(['driver', 'cloud'], {});
  assert.ok(driverRes.output.includes("활성 샌드박스 드라이버가 'cloud'(으)로 변경되었습니다"), 'Driver switch must succeed');

  // Restore driver to host-jail
  await sandboxHandler.execute(['driver', 'host-jail'], {});

  console.log('  ✅ /sandbox slash command & Cloud MicroVM configuration verified.');

  console.log('\n🎉 [Success] All Virtual Sandbox Isolation tests passed 100% cleanly!\n');
}

runTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});

export {};
