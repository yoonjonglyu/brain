// tests/core/p0-security-audit.test.ts
// Regression suite for P0 security, API key isolation, PathGuard, OutputInterceptor, RBAC, FlagParser, Editor & SSRF fixes.

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import pathGuard from '../../src/guards/path-guard.js';
import outputInterceptor from '../../src/guards/output-interceptor.js';
import approvalGrantManager from '../../src/guards/approval-grants.js';
import { canRunSlashCommand } from '../../src/guards/rbac.js';
import { assertSafePublicUrl } from '../../src/guards/ssrf-guard.js';
import { isReadOnlyShellCommand } from '../../src/guards/shell-guard.js';
import { OpenAICompatibleProvider } from '../../src/models/providers/base.js';
import FlagParser from '../../src/core/utils/flag-parser.js';
import editorSkill from '../../src/agent-tools/editor/index.js';
import { verifyWebhookSignature, WebhookStore } from '../../src/modules/webhooks/webhook-store.js';
import { extractCharaJsonFromPng } from '../../src/modules/character/card-png.js';
import contextRouter from '../../src/core/context/context-router.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function run() {
  console.log('🧪 [P0 Security & Integrity Suite] Starting verification...\n');

  // 1. OpenAICompatibleProvider never leaks OPENAI_API_KEY to foreign/Ollama baseURLs
  const prevOpenAiKey = process.env.OPENAI_API_KEY;
  try {
    process.env.OPENAI_API_KEY = 'dummy-openai-unit-test-key';
    const foreignProvider = new OpenAICompatibleProvider(
      { modelName: 'qwen3', baseURL: 'http://127.0.0.1:11434/v1' },
      { providerLabel: 'TestForeign', apiKeyEnvVar: 'OPENAI_API_KEY' }
    );
    assert.strictEqual(
      foreignProvider.apiKey,
      'EMPTY',
      'Foreign baseURL provider must NOT inherit OPENAI_API_KEY'
    );

    const officialProvider = new OpenAICompatibleProvider(
      { modelName: 'gpt-4o' },
      { providerLabel: 'TestOfficial', apiKeyEnvVar: 'OPENAI_API_KEY' }
    );
    assert.strictEqual(
      officialProvider.apiKey,
      'dummy-openai-unit-test-key',
      'Default OpenAI endpoint should still use OPENAI_API_KEY when no foreign baseURL is given'
    );
    console.log('  ✅ 1. API key leak prevention verified');
  } finally {
    if (prevOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAiKey;
  }

  // 2. PathGuard: absolute '..' normalization, npm run dev allowed, AsyncLocalStorage isolation
  {
    const travWin = pathGuard.isPathSafe('C:\\Users\\demo\\..\\..\\Windows\\System32\\pwn.dll');
    assert.strictEqual(travWin.isSafe, false, 'Absolute Windows path with .. traversal into Windows must be blocked');

    const devCmd = pathGuard.validateToolArgs('shell', 'executeCommandAsync', { command: 'npm run dev' });
    assert.strictEqual(devCmd.isSafe, true, 'npm run dev must not be false-blocked by /var/run sysBase');

    const nodeCmd = pathGuard.validateToolArgs('shell', 'executeCommandAsync', { command: 'node bin/brain.js' });
    assert.strictEqual(nodeCmd.isSafe, true, 'node bin/brain.js must not be false-blocked by /bin sysBase');

    const outerRoot = pathGuard.getWorkspaceRoot();
    const scopedRoot = await pathGuard.runWithWorkspaceRoot(path.resolve(PROJECT_ROOT, 'src'), async () => {
      return pathGuard.getWorkspaceRoot();
    });
    assert.strictEqual(path.resolve(scopedRoot), path.resolve(PROJECT_ROOT, 'src'));
    assert.strictEqual(pathGuard.getWorkspaceRoot(), outerRoot);
    console.log('  ✅ 2. PathGuard traversal normalization, sysBase fix & AsyncLocalStorage isolation verified');
  }

  // 3. OutputInterceptor: allow normal code/format flags, block destructive shell commands
  {
    const writeCheck = outputInterceptor._checkGlobalSecurity('<agent_response/>', {
      tool_call: {
        skill: 'file',
        skillName: 'writeFileAsync',
        args: { path: 'src/util.ts', content: 'export function formatDate() { gracefulShutdown(); }' },
      },
    });
    assert.strictEqual(writeCheck.isValid, true, 'file.writeFileAsync with formatDate/gracefulShutdown must be allowed');

    const gitLogCheck = outputInterceptor._checkGlobalSecurity('<agent_response/>', {
      tool_call: {
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'git log --format=%H -n 3' },
      },
    });
    assert.strictEqual(gitLogCheck.isValid, true, 'git log --format=%H must be allowed');

    const formatDriveCheck = outputInterceptor._checkGlobalSecurity('<agent_response/>', {
      tool_call: {
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'format c:' },
      },
    });
    assert.strictEqual(formatDriveCheck.isValid, false, 'format c: must be blocked');
    console.log('  ✅ 3. OutputInterceptor scoped security check verified');
  }

  // 4. Approval grants & RBAC hardening
  {
    const sess: any = { sessionId: 'p0-grant-test', context: {} };
    approvalGrantManager.clearGrants(sess);
    approvalGrantManager.recordApproval(
      sess,
      { skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'git status' } },
      '',
      'session'
    );
    assert.strictEqual(
      approvalGrantManager.isPreAuthorized(sess, {
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'git push --force' },
      }).authorized,
      false,
      'bin:git session grant must NOT authorize git push --force'
    );

    approvalGrantManager.recordApproval(
      sess,
      { skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'node -v' } },
      '',
      'session'
    );
    assert.strictEqual(
      approvalGrantManager.isPreAuthorized(sess, {
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'node -e "process.exit(1)"' },
      }).authorized,
      false,
      'Approving node -v must NOT authorize arbitrary node -e scripts'
    );
    approvalGrantManager.clearGrants(sess);

    assert.strictEqual(canRunSlashCommand('operator', '/yolo on'), false, 'Operator must not run /yolo');
    assert.strictEqual(canRunSlashCommand('operator', '/cd C:\\'), false, 'Operator must not run /cd');
    assert.strictEqual(canRunSlashCommand('viewer', '/profile list'), true, 'Viewer may list profiles');
    assert.strictEqual(canRunSlashCommand('viewer', '/profile create evil'), false, 'Viewer must not mutate profiles');
    console.log('  ✅ 4. Approval grants & RBAC hardening verified');
  }

  // 5. ContextRouter respects explicit empty skills: []
  {
    const plan = contextRouter.route('read package.json', {
      context: { role: 'developer', skills: [] },
    } as any);
    assert.deepStrictEqual(plan.activeSkills, [], 'Explicit empty skills: [] must yield zero activeSkills');
    console.log('  ✅ 5. Explicit empty skills: [] isolation verified');
  }

  // 6. FlagParser promptMode preserves quotes/flags & supports slashes/colons in [model:...]
  {
    const parsedPrompt = FlagParser.parse(
      '[model:openrouter/anthropic/claude-sonnet:beta] Explain "git log --oneline" --verbose',
      { promptMode: true }
    );
    assert.strictEqual(parsedPrompt.flags.model, 'openrouter/anthropic/claude-sonnet:beta');
    assert.strictEqual(parsedPrompt.cleanInput, 'Explain "git log --oneline" --verbose');
    console.log('  ✅ 6. FlagParser promptMode preservation verified');
  }

  // 7. Editor literal $ replacement
  {
    const scratchDir = path.resolve(PROJECT_ROOT, '.brain', 'scratch');
    fs.mkdirSync(scratchDir, { recursive: true });
    const tmpFile = path.join(scratchDir, `p0_editor_${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'hello TARGET world', 'utf8');
    try {
      await editorSkill.replaceInFileAsync(tmpFile, 'TARGET', "$$&$'");
      const updated = fs.readFileSync(tmpFile, 'utf8');
      assert.strictEqual(updated, "hello $$&$' world", 'Replacement containing $ must be literal');
    } finally {
      try { fs.unlinkSync(tmpFile); } catch {}
    }
    console.log('  ✅ 7. Editor literal $ replacement verified');
  }

  // 8. Webhook fail-closed empty secret + auto-generated secret + SSRF + PNG maxOutputLength
  {
    assert.strictEqual(verifyWebhookSignature('', '{}', {}), false, 'Empty secret must fail closed');
    const store = new WebhookStore(':memory:');
    const hook = store.registerWebhook({
      name: 'No Secret Hook',
      secret: '   ',
      promptTemplate: 'Body: {{payload}}',
    });
    assert.ok(hook.secret && hook.secret.length >= 32, 'Empty secret must be auto-generated');
    store.close();

    let ssrfBlocked = false;
    try {
      await assertSafePublicUrl('http://169.254.169.254/latest/meta-data/');
    } catch {
      ssrfBlocked = true;
    }
    assert.strictEqual(ssrfBlocked, true, 'SSRF guard must block cloud metadata IP');

    // PNG zip-bomb cap: >2MB compressed zTXt chunk must not return oversized output
    const bigText = Buffer.from(JSON.stringify({ name: 'Big', data: 'A'.repeat(2_500_000) }).toString()).toString('base64');
    const compressed = zlib.deflateSync(Buffer.from(bigText, 'utf8'));
    const ztxtPayload = Buffer.concat([Buffer.from('chara\0\0', 'latin1'), compressed]);
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(ztxtPayload.length, 0);
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const fakePng = Buffer.concat([pngSig, lenBuf, Buffer.from('zTXt', 'latin1'), ztxtPayload, Buffer.alloc(4)]);
    let pngBlocked = false;
    try {
      extractCharaJsonFromPng(fakePng);
    } catch {
      pngBlocked = true;
    }
    assert.strictEqual(pngBlocked, true, 'Oversized compressed zTXt chunk must be rejected');
    console.log('  ✅ 8. Webhook, SSRF guard & PNG inflate cap verified');
  }

  // 9. Shell read-only guardrail bypass hardening & Desktop RBAC
  {
    const blockedCmds = [
      'git branch -D main',
      'git branch --delete main',
      'git branch -m main evil',
      'git tag -d v1',
      'GIT log checkout',
      'ls\nrm -rf /',
      'find -name "*" -delete',
      'git diff --output=/tmp/x',
    ];
    for (const cmd of blockedCmds) {
      assert.strictEqual(isReadOnlyShellCommand(cmd), false, `Mutating/bypass shell cmd must be rejected: ${cmd}`);
    }
    assert.strictEqual(isReadOnlyShellCommand('git status'), true);
    assert.strictEqual(isReadOnlyShellCommand('git log -n 5'), true);
    assert.strictEqual(canRunSlashCommand('operator', '/desktop snap'), false, 'Operator must not run /desktop');
    assert.strictEqual(canRunSlashCommand('operator', '/cu status'), false, 'Operator must not run /cu');
    assert.strictEqual(canRunSlashCommand('operator', '/remote stop'), false, 'Operator must not run /remote');
    assert.strictEqual(canRunSlashCommand('operator', '/rsi status'), false, 'Operator must not run /rsi');
    assert.strictEqual(canRunSlashCommand('operator', '/cron list'), false, 'Operator must not run /cron');
    assert.strictEqual(canRunSlashCommand('operator', '/task list'), false, 'Operator must not run /task');
    assert.strictEqual(canRunSlashCommand('operator', '/self status'), false, 'Operator must not run /self');
    console.log('  ✅ 9. Read-only shell bypass hardening & desktop RBAC verified');
  }

  // 10. Phase 1 security audit regression checks (UNC/ADS, control-plane, scrubber, IPv6 SSRF, PowerShell -e, single &)
  {
    assert.strictEqual(pathGuard.isPathSafe('\\\\evil.example\\share\\file.txt').isSafe, false, 'UNC path must be blocked');
    assert.strictEqual(pathGuard.isPathSafe('notes.txt:hidden').isSafe, false, 'NTFS ADS path must be blocked');
    assert.strictEqual(pathGuard.isPathSafe('server.token').isSafe, false, 'server.token must be protected');
    assert.strictEqual(pathGuard.isPathSafe('.npmrc').isSafe, false, '.npmrc must be protected');
    assert.strictEqual(pathGuard.isPathSafe('yongyeon.db').isSafe, false, 'yongyeon.db must be protected');

    assert.strictEqual(isReadOnlyShellCommand('ls & node -e "1"'), false, 'Single & must be split/checked');
    assert.strictEqual(isReadOnlyShellCommand('powershell -e UwB0AGEAcgB0AA=='), false, 'PowerShell -e must not be read-only');
    assert.strictEqual(isReadOnlyShellCommand('Get-ItemProperty HKLM:\\Software'), false, 'Get-ItemProperty must not be read-only');
    assert.strictEqual(isReadOnlyShellCommand('npm run build'), false, 'npm run must not be read-only');

    // Secret scrubber check
    const { scrubSecretsFromText } = await import('../../src/infra/secret-scrubber.js');
    const leaked = 'key=sk-1234567890abcdefghijklmnop token=123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef';
    const scrubbed = scrubSecretsFromText(leaked);
    assert.ok(!scrubbed.includes('sk-1234567890'), 'OpenAI-style key must be scrubbed');
    assert.ok(!scrubbed.includes('123456789:ABCDEF'), 'Telegram token must be scrubbed');

    // IPv6 NAT64 / 6to4 SSRF check
    const { isPrivateOrReservedIp } = await import('../../src/guards/ssrf-guard.js');
    assert.strictEqual(isPrivateOrReservedIp('64:ff9b::169.254.169.254'), true, 'NAT64 metadata IP must be blocked');
    assert.strictEqual(isPrivateOrReservedIp('2002:7f00:0001::'), true, '6to4 loopback must be blocked');
    assert.strictEqual(isPrivateOrReservedIp('100::1'), true, 'Discard-only IPv6 must be blocked');
    console.log('  ✅ 10. Phase 1 security audit regression checks verified');
  }

  console.log('\n🎉 ALL P0 SECURITY & INTEGRITY VERIFICATION CHECKS PASSED!\n');
}

run().catch((err) => {
  console.error('❌ P0 verification suite failed:', err);
  process.exit(1);
});
