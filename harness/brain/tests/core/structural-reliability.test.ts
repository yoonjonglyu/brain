// tests/core/structural-reliability.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { ModelHealthStore, isAccountUnavailableError } from '../../src/models/model-health.js';
import { isChatCapableModelId } from '../../src/models/vendor-sync.js';
import { classifyShellCommand } from '../../src/guards/command-classifier.js';
import { ApprovalGrantManager } from '../../src/guards/approval-grants.js';
import { OutputInterceptor } from '../../src/guards/output-interceptor.js';
import { TelegramBotProvider } from '../../src/gateway/providers/telegram.js';

function test(name: string, fn: () => void | Promise<void>) {
  return { name, fn };
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rel-'));
  const origDateNow = Date.now;
  let fakeNow = origDateNow();
  Date.now = () => fakeNow;

  const tests = [
    test('CircuitBreaker HALF_OPEN preserves penalty and never outranks CLOSED degraded model', () => {
      const cb = new CircuitBreaker({ maxFailures: 2, cooldownMs: 60_000 });
      cb.recordOverload('healthy-primary', 30_000);
      cb.recordPermanentFailure('dead-nvidia', '404 not found', 60_000, 404);

      fakeNow += 65_000;
      assert.equal(cb.getState('dead-nvidia'), 'HALF_OPEN');
      assert.equal(cb.getState('healthy-primary'), 'HALF_OPEN');

      // Record one success on healthy-primary and then one transient overload
      cb.recordSuccess('healthy-primary', 1500);
      cb.recordOverload('healthy-primary', 5_000);
      fakeNow += 6_000;
      // Put a fresh CLOSED healthy candidate and degraded candidate vs HALF_OPEN dead-nvidia
      const cb2 = new CircuitBreaker({ maxFailures: 2, cooldownMs: 60_000 });
      cb2.recordPermanentFailure('dead-nvidia', '404', 60_000, 404);
      fakeNow += 65_000;
      assert.equal(cb2.getState('dead-nvidia'), 'HALF_OPEN');
      assert.ok(cb2.getHealthPenalty('dead-nvidia') >= 1000, 'HALF_OPEN penalty must be >= 1000');
      assert.ok(cb2.getHealthPenalty('fresh-closed') < 100, 'CLOSED healthy penalty must be < 100');

      const router = new FallbackRouter({ circuitBreaker: cb2 });
      const chain = router.buildCandidateChain({
        requestedId: 'dead-nvidia',
        configuredFallback: 'fresh-closed',
        defaultModelId: 'fresh-closed',
        registeredModelIds: ['dead-nvidia', 'fresh-closed'],
        estimatedTokens: 1000,
        normalizeModelId: (id) => id,
      });
      assert.equal(chain[0], 'fresh-closed', 'HALF_OPEN probe must NOT outrank healthy CLOSED model');

      // Transient overload (non-quarantined) HALF_OPEN primary should receive 1 periodic recovery probe after probe interval
      const cb3 = new CircuitBreaker({ maxFailures: 2, cooldownMs: 60_000 });
      cb3.recordOverload('transient-primary', 5_000);
      fakeNow += 6_000;
      assert.equal(cb3.getState('transient-primary'), 'HALF_OPEN');
      const probeRouter = new FallbackRouter({ circuitBreaker: cb3, halfOpenProbeIntervalMs: 60_000 });
      const beforeProbe = probeRouter.buildCandidateChain({
        requestedId: 'transient-primary',
        configuredFallback: 'fresh-closed',
        defaultModelId: 'fresh-closed',
        registeredModelIds: ['transient-primary', 'fresh-closed'],
        estimatedTokens: 1000,
        normalizeModelId: (id) => id,
      });
      assert.equal(beforeProbe[0], 'fresh-closed', 'Immediately after cooldown, CLOSED still outranks HALF_OPEN');
      fakeNow += 61_000;
      const periodicProbe = probeRouter.buildCandidateChain({
        requestedId: 'transient-primary',
        configuredFallback: 'fresh-closed',
        defaultModelId: 'fresh-closed',
        registeredModelIds: ['transient-primary', 'fresh-closed'],
        estimatedTokens: 1000,
        normalizeModelId: (id) => id,
      });
      assert.equal(periodicProbe[0], 'transient-primary', 'After halfOpenProbeIntervalMs, transient HALF_OPEN primary gets 1 recovery probe');
    }),

    test('CircuitBreaker exponential quarantine escalates 30m -> 6h -> 24h', () => {
      const cb = new CircuitBreaker();
      const q1 = cb.recordPermanentFailure('m1', '404', undefined, 404);
      const q2 = cb.recordPermanentFailure('m1', '404', undefined, 404);
      const q3 = cb.recordPermanentFailure('m1', '404', undefined, 404);
      assert.equal(q1.cooldownMs, 30 * 60_000);
      assert.equal(q2.cooldownMs, 6 * 60 * 60_000);
      assert.equal(q3.cooldownMs, 24 * 60 * 60_000);
    }),

    test('FallbackRouter excludes unverified fallback candidates via isFallbackEligible', () => {
      const cb = new CircuitBreaker();
      const router = new FallbackRouter({ circuitBreaker: cb });
      const chain = router.buildCandidateChain({
        requestedId: 'primary',
        configuredFallback: 'vendor-unverified',
        defaultModelId: 'verified-default',
        registeredModelIds: ['primary', 'vendor-unverified', 'verified-default'],
        estimatedTokens: 500,
        normalizeModelId: (id) => id,
        isFallbackEligible: (id) => id !== 'vendor-unverified',
      });
      assert.ok(!chain.includes('vendor-unverified'), 'Unverified model must not appear in fallback chain');
      assert.ok(chain.includes('verified-default'));
    }),

    test('ModelHealthStore persists runtimeStatus, breaker snapshot, and schema breach threshold', () => {
      const healthFile = path.join(tmpDir, 'model-health.json');
      const store = new ModelHealthStore();
      store.setFilePath(healthFile);

      assert.equal(store.getRuntimeStatus('synced-foo', 'vendor-sync'), 'unverified');
      assert.equal(store.isAutoRoutingEligible('synced-foo', { origin: 'vendor-sync' }), false);

      store.markStatus('gemini-2.5-flash', 'account_unavailable', 'no longer available to new users');
      for (let i = 0; i < 4; i++) {
        const res = store.recordSchemaBreach('bad-xml', 'missing root');
        assert.equal(res.becameIncompatible, false);
      }
      const fifth = store.recordSchemaBreach('bad-xml', 'missing root');
      assert.equal(fifth.becameIncompatible, true);
      assert.equal(store.getRuntimeStatus('bad-xml', 'vendor-sync'), 'incompatible');
      store.flushSync();

      const reloaded = new ModelHealthStore();
      reloaded.setFilePath(healthFile);
      assert.equal(reloaded.getRuntimeStatus('gemini-2.5-flash', 'builtin'), 'account_unavailable');
      assert.equal(reloaded.getRuntimeStatus('bad-xml', 'vendor-sync'), 'incompatible');
      assert.equal(
        isAccountUnavailableError(new Error('404 This model models/gemini-2.5-flash is no longer available to new users.')),
        true
      );
    }),

    test('vendor-sync NON_CHAT_MODEL_RE filters newly discovered non-chat NVIDIA models', () => {
      const badIds = [
        'nvidia/ai-synthetic-video-detector',
        'fastino/gliner2-pii',
        'nvidia/ising-calibration-1.5-31b',
        'nvidia/llama-3.1-nemoguard-8b-topic-control',
        'bigcode/starcoder2-15b',
        'nvidia/cosmos-reason2-8b',
        'nvidia/nemotron-3.5-decision-8b',
      ];
      for (const id of badIds) {
        assert.equal(isChatCapableModelId(id), false, `Expected ${id} to be filtered out`);
      }
      assert.equal(isChatCapableModelId('anthropic/claude-sonnet-4-5'), true);
      assert.equal(isChatCapableModelId('google/gemma-4-26b-a4b-it'), true);
    }),

    test('OutputInterceptor blocks raw pseudo-tool-call JSON leaked inside <final_response>', () => {
      const interceptor = new OutputInterceptor();
      const leaked = '<agent_response><final_response>writeFileAsync\n{\n  "filePath": "E:/tmp/test.md",\n  "data": "hi"\n}</final_response></agent_response>';
      const res = interceptor.intercept(leaked, 'developer');
      assert.equal(res.isValid, false);
      assert.match(String(res.reason || ''), /Schema Violation.*Raw tool call/i);

      const safeFence = '<agent_response><final_response>Example:\n```json\n{"filePath":"a"}\n```</final_response></agent_response>';
      const safeRes = interceptor.intercept(safeFence, 'developer');
      assert.equal(safeRes.isValid, true);
    }),

    test('Command classifier unwraps PowerShell read-only commands and keeps rm/download critical even in turbo', () => {
      const ro1 = classifyShellCommand(`powershell -Command "Get-ChildItem -Path 'E:\\.brain' -Recurse | Select-Object FullName"`);
      assert.equal(ro1.risk, 'read_only');
      assert.equal(ro1.primaryExecutable, 'get-childitem');

      const mixed = classifyShellCommand(`powershell -Command "Get-ChildItem 'F:\\'; Remove-Item 'F:\\secret' -Recurse"`);
      assert.equal(mixed.risk, 'critical');

      const dl1 = classifyShellCommand('curl https://example.com/setup.exe -o setup.exe');
      assert.equal(dl1.risk, 'critical');

      const dl2 = classifyShellCommand('powershell -Command "Invoke-WebRequest https://example.com/a.zip -OutFile a.zip"');
      assert.equal(dl2.risk, 'critical');

      const enc = classifyShellCommand('powershell -EncodedCommand SQBFAFgA');
      assert.equal(enc.risk, 'critical');

      const hard = classifyShellCommand('rm -rf /');
      assert.equal(hard.risk, 'hardline_blocked');

      const mgr = new ApprovalGrantManager();
      mgr.filePath = path.join(tmpDir, 'approval_grants.json');
      const session: any = { context: { approvalMode: 'auto', approvedGrants: [] } };
      const g1 = mgr.normalizeGrantSignature({
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: `powershell -Command "Get-ChildItem -Path 'F:\\'"` },
      });
      const g2 = mgr.normalizeGrantSignature({
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: `powershell -Command "Get-ChildItem -Path 'E:\\docs' -Recurse"` },
      });
      assert.ok(
        g1.patternSig.startsWith('shell.executeCommandAsync:ws=') &&
          g1.patternSig.endsWith(':read_only:get-childitem'),
        `Expected workspace-scoped read_only signature, got: ${g1.patternSig}`
      );
      assert.equal(g1.patternSig, g2.patternSig);

      mgr.recordApproval(
        session,
        { skill: 'shell', skillName: 'executeCommandAsync', args: { command: `powershell -Command "Get-ChildItem -Path 'F:\\'"` } },
        '',
        'session'
      );
      assert.equal(
        mgr.isPreAuthorized(session, {
          skill: 'shell',
          skillName: 'executeCommandAsync',
          args: { command: `powershell -Command "Get-ChildItem -Path 'E:\\docs' -Recurse"` },
        }).authorized,
        true
      );

      // Turbo mode MUST still ask confirmation for rm/download/deleteFileAsync
      const turboSession: any = { context: { approvalMode: 'turbo', approvedGrants: [] } };
      assert.equal(
        mgr.isPreAuthorized(turboSession, {
          skill: 'shell',
          skillName: 'executeCommandAsync',
          args: { command: 'rm -rf ./temp' },
        }).authorized,
        false
      );
      assert.equal(
        mgr.isPreAuthorized(turboSession, {
          skill: 'shell',
          skillName: 'executeCommandAsync',
          args: { command: 'curl -O https://example.com/tool.zip' },
        }).authorized,
        false
      );
      assert.equal(
        mgr.isPreAuthorized(turboSession, {
          skill: 'file',
          skillName: 'deleteFileAsync',
          args: { filePath: 'E:/tmp/foo.txt' },
        }).authorized,
        false
      );
    }),

    test('Telegram editMessageText stops retrying dead MESSAGE_ID_INVALID messages', async () => {
      const provider = new TelegramBotProvider({ botToken: 'test-token', chatId: '123' });
      let fetchCalls = 0;
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        fetchCalls++;
        return {
          ok: false,
          status: 400,
          json: async () => ({ ok: false, description: 'Bad Request: MESSAGE_ID_INVALID' }),
        } as any;
      }) as typeof fetch;

      try {
        await provider.editMessageText('123', 999, 'first');
        const skipped = await provider.editMessageText('123', 999, 'second');
        assert.equal(fetchCalls, 1, 'Dead messageId must not trigger a second HTTP edit');
        assert.equal(skipped?.skipped, true);
      } finally {
        globalThis.fetch = origFetch;
      }
    }),
  ];

  let passed = 0;
  try {
    for (const t of tests) {
      await t.fn();
      console.log(`PASS: ${t.name}`);
      passed++;
    }
    console.log(`\n${passed}/${tests.length} structural reliability tests passed.`);
  } finally {
    Date.now = origDateNow;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
