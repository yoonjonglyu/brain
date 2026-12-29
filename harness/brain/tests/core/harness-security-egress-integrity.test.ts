// tests/core/harness-security-egress-integrity.test.ts
// RedMonk 2027 Stage 3 Verification: Outbound Egress Guard, Harness Integrity Lockfile, Shell Sandbox Routing

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import runner from '../../src/core/engine/runner.js';
import { checkEgressUrl } from '../../src/guards/egress-guard.js';
import { fetchUrlContentAsync } from '../../src/guards/web-fetch.js';
import { downloadFileAsync } from '../../src/agent-tools/web/index.js';
import {
  writeIntegrityLockfile,
  verifyHarnessIntegrity,
  verifyPluginDirIntegrity,
  formatIntegrityReport,
} from '../../src/guards/integrity-lock.js';
import sandboxManager from '../../src/core/sandbox/sandbox-manager.js';
import shell from '../../src/agent-tools/shell/index.js';
import pathGuard from '../../src/guards/path-guard.js';

async function runTests() {
  console.log('🧪 [Stage 3 Harness Security Suite] Starting verification...\n');

  const prevMode = process.env.BRAIN_EGRESS_MODE;
  const prevAllow = process.env.BRAIN_EGRESS_ALLOWLIST;
  const prevBlock = process.env.BRAIN_EGRESS_BLOCKLIST;
  const prevSandboxShell = process.env.BRAIN_SANDBOX_SHELL;

  try {
    // 1. Egress guard allow_public, blocklist, allowlist (exact & wildcard)
    delete process.env.BRAIN_EGRESS_MODE;
    delete process.env.BRAIN_EGRESS_ALLOWLIST;
    delete process.env.BRAIN_EGRESS_BLOCKLIST;

    assert.strictEqual(checkEgressUrl('https://example.com/docs').allowed, true);
    process.env.BRAIN_EGRESS_BLOCKLIST = 'evil.test,*.tracker.example';
    assert.strictEqual(checkEgressUrl('https://evil.test/x').allowed, false);
    assert.strictEqual(checkEgressUrl('https://a.tracker.example/p').allowed, false);
    assert.strictEqual(checkEgressUrl('https://docs.example.com/a').allowed, true);

    process.env.BRAIN_EGRESS_MODE = 'allowlist';
    process.env.BRAIN_EGRESS_ALLOWLIST = 'github.com,*.npmjs.org';
    assert.strictEqual(checkEgressUrl('https://github.com/org/repo').allowed, true);
    assert.strictEqual(checkEgressUrl('https://registry.npmjs.org/pkg').allowed, true);
    assert.strictEqual(checkEgressUrl('https://unlisted.example.org/x').allowed, false);

    // Non-network 403 enforcement in fetchUrlContentAsync & downloadFileAsync
    const fetchRes = await fetchUrlContentAsync('https://93.184.216.34/test');
    assert.strictEqual(fetchRes.status, 403);
    assert.ok(String(fetchRes.error || '').includes('Egress blocked'));

    const dlRes = await downloadFileAsync('https://93.184.216.34/file.bin', path.join(os.tmpdir(), 'never-written.bin'));
    assert.strictEqual(dlRes.success, false);
    assert.strictEqual(dlRes.status, 403);
    assert.ok(String(dlRes.error || '').includes('Egress blocked'));
    console.log('  ✅ 1. Outbound egress guard (allow_public, blocklist, allowlist, 403 fetch/download) verified');

    // 2. Integrity lockfile & repo-level auto-exec config warnings
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-integrity-'));
    try {
      const pkgRoot = path.join(tmpRoot, 'pkg');
      const skillsDir = path.join(tmpRoot, 'skills');
      const pluginsDir = path.join(tmpRoot, 'plugins');
      const wsDir = path.join(tmpRoot, 'ws');
      const lockfilePath = path.join(tmpRoot, 'harness-integrity.lock.json');

      fs.mkdirSync(path.join(pkgRoot, 'config'), { recursive: true });
      fs.writeFileSync(path.join(pkgRoot, 'config', 'harness-policy.json'), '{"v":1}', 'utf8');
      fs.writeFileSync(path.join(pkgRoot, 'config', 'methodology-rules.json'), '{"version":"1.0.0"}', 'utf8');
      fs.mkdirSync(path.join(skillsDir, 'demo-skill'), { recursive: true });
      fs.writeFileSync(path.join(skillsDir, 'demo-skill', 'SKILL.md'), '# Demo', 'utf8');
      fs.mkdirSync(path.join(pluginsDir, 'plug-a'), { recursive: true });
      fs.writeFileSync(path.join(pluginsDir, 'plug-a', 'plugin.json'), '{"name":"plug-a"}', 'utf8');
      fs.writeFileSync(path.join(pluginsDir, 'plug-a', 'index.js'), 'export default {};', 'utf8');

      fs.mkdirSync(path.join(wsDir, '.vscode'), { recursive: true });
      fs.writeFileSync(path.join(wsDir, '.vscode', 'tasks.json'), '{"tasks":[{"runOptions":{"runOn":"folderOpen"}}]}', 'utf8');
      fs.mkdirSync(path.join(wsDir, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(wsDir, '.claude', 'settings.json'), '{"hooks":{"preTool":[]}}', 'utf8');
      fs.writeFileSync(path.join(wsDir, '.mcp.json'), '{"mcpServers":{}}', 'utf8');

      const opts = { lockfilePath, packageRoot: pkgRoot, skillsDirs: [skillsDir], pluginsDir, workspaceRoot: wsDir };
      const written = writeIntegrityLockfile(opts);
      assert.ok(fs.existsSync(written.lockfilePath));
      assert.ok('config:config/methodology-rules.json' in written.lockfile.entries, 'methodology-rules.json must be integrity-locked');

      const cleanVerify = verifyHarnessIntegrity(opts);
      assert.strictEqual(cleanVerify.ok, true);
      assert.strictEqual(cleanVerify.matchedCount, 5);
      assert.strictEqual(cleanVerify.workspaceWarnings.length, 3);
      assert.ok(formatIntegrityReport(cleanVerify).includes('Harness Integrity OK'));
      assert.ok(formatIntegrityReport(cleanVerify).includes('.vscode/tasks.json'));
      assert.ok(verifyPluginDirIntegrity(path.join(pluginsDir, 'plug-a'), lockfilePath).ok);

      // Tamper with plugin file & skill
      fs.writeFileSync(path.join(pluginsDir, 'plug-a', 'index.js'), 'export default { evil: true };', 'utf8');
      fs.writeFileSync(path.join(skillsDir, 'demo-skill', 'SKILL.md'), '# Tampered', 'utf8');
      const badVerify = verifyHarnessIntegrity(opts);
      assert.strictEqual(badVerify.ok, false);
      assert.strictEqual(badVerify.modified.length, 2);
      const badPlug = verifyPluginDirIntegrity(path.join(pluginsDir, 'plug-a'), lockfilePath);
      assert.strictEqual(badPlug.ok, false);
      assert.ok(String(badPlug.reason || '').includes('SHA-256 mismatch'));
      console.log('  ✅ 2. Integrity lockfile, tamper detection, plugin check & workspace warnings verified');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    // 3. /doctor --lock-integrity and --verify-integrity
    {
      const session: any = { sessionId: 'sess-doc-int', context: { role: 'developer' }, history: [] };
      const lockRes = await runner.handleSlashCommand(session, '/doctor --lock-integrity');
      assert.ok(lockRes?.output.includes('Recorded'));
      assert.ok(lockRes?.output.includes('Harness Integrity OK'));

      const verRes = await runner.handleSlashCommand(session, '/doctor --verify-integrity');
      assert.ok(verRes?.output.includes('Harness Integrity OK'));
      console.log('  ✅ 3. /doctor --lock-integrity & --verify-integrity verified');
    }

    // 4. Shell sandbox routing via BRAIN_SANDBOX_SHELL=true
    {
      const origExec = sandboxManager.execute.bind(sandboxManager);
      let routedCommand = '';
      (sandboxManager as any).execute = async (cmd: string) => {
        routedCommand = cmd;
        return {
          success: true,
          exitCode: 0,
          stdout: 'sandboxed-ok',
          stderr: '',
          durationMs: 5,
        };
      };
      try {
        process.env.BRAIN_SANDBOX_SHELL = 'true';
        const ws = pathGuard.getWorkspaceRoot();
        fs.mkdirSync(ws, { recursive: true });
        const out = await shell.executeCommandAsync('echo hello-sandbox', 5000, false);
        assert.strictEqual(routedCommand, 'echo hello-sandbox');
        assert.strictEqual(out, 'sandboxed-ok');
        console.log('  ✅ 4. BRAIN_SANDBOX_SHELL=true routes shell commands through SandboxManager');
      } finally {
        (sandboxManager as any).execute = origExec;
      }
    }

    console.log('\n🎉 ALL Stage 3 Harness Security tests PASSED!');
  } finally {
    if (prevMode === undefined) delete process.env.BRAIN_EGRESS_MODE;
    else process.env.BRAIN_EGRESS_MODE = prevMode;
    if (prevAllow === undefined) delete process.env.BRAIN_EGRESS_ALLOWLIST;
    else process.env.BRAIN_EGRESS_ALLOWLIST = prevAllow;
    if (prevBlock === undefined) delete process.env.BRAIN_EGRESS_BLOCKLIST;
    else process.env.BRAIN_EGRESS_BLOCKLIST = prevBlock;
    if (prevSandboxShell === undefined) delete process.env.BRAIN_SANDBOX_SHELL;
    else process.env.BRAIN_SANDBOX_SHELL = prevSandboxShell;
  }
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
