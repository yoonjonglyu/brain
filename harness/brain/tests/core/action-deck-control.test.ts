// tests/core/action-deck-control.test.ts
// Phase 3 execution control suite: ToolExecutionJournal linkage, HITL approval/rejection,
// explicit cancellation, uncertain outcome fencing, crash recovery/reconcile, and builtin.control handlers.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import { ActionDeckStore } from '../../src/infra/action-deck/store.js';
import { ToolExecutionJournal } from '../../src/infra/tool-execution-journal.js';
import {
  ActionDeckService,
  DeckUncertainOutcomeError,
} from '../../src/modules/action-deck/service.js';
import { createBuiltinControlHandlers } from '../../src/modules/action-deck/builtin-handlers.js';
import type { DeckHandlerAdapter, DeckPrincipal } from '../../src/kernel/contracts/action-deck.js';

function createControlEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-p3-'));
  const deckDbPath = path.join(tmpDir, 'action_deck.db');
  const journalDbPath = path.join(tmpDir, 'tool_executions.db');
  const store = new ActionDeckStore(deckDbPath);
  const journal = new ToolExecutionJournal(journalDbPath);
  const service = new ActionDeckService(store, journal);

  const owner: DeckPrincipal = {
    actorId: 'local-owner',
    ownerId: 'local-owner',
    role: 'owner',
    transport: 'cli',
  };

  return {
    tmpDir,
    deckDbPath,
    journalDbPath,
    store,
    journal,
    service,
    owner,
    cleanup: () => {
      service.close();
      journal.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('always_confirm links ToolExecutionJournal, executes once on approve, and rejects duplicate approve or reject', async () => {
  const env = createControlEnv();
  try {
    let runCount = 0;
    const mutateHandler: DeckHandlerAdapter = {
      descriptor: {
        id: 'builtin.control.test-mutate',
        version: '1.0.0',
        category: 'builtin.control',
        executionKind: 'direct',
        description: 'Test mutating control handler',
        riskTier: 3,
        exclusiveResourceLock: true,
        defaultTimeoutMs: 5000,
      },
      async execute() {
        runCount += 1;
        return { summary: `mutated #${runCount}`, data: { runCount } };
      },
    };
    env.service.registerHandler(mutateHandler);

    const reg = env.service.registerAction(env.owner, {
      slug: 'safe-mutate',
      handlerId: 'builtin.control.test-mutate',
      approvalMode: 'always_confirm',
      resourceKeys: ['res:alpha'],
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    // 1. Initial invoke pauses in awaiting_approval without running handler
    const inv1 = await env.service.invoke(env.owner, { actionId: 'safe-mutate' });
    assert.ok(inv1.ok);
    assert.strictEqual(inv1.data.status, 'awaiting_approval');
    assert.strictEqual(runCount, 0);

    const jRowPending = env.journal.getByCallId(inv1.data.invocationId);
    assert.ok(jRowPending);
    assert.strictEqual(jRowPending.status, 'awaiting_approval');

    // 2. Approve executes handler exactly once and settles journal
    const approved = await env.service.approveInvocation(env.owner, inv1.data.invocationId);
    assert.ok(approved.ok);
    assert.strictEqual(approved.data.status, 'succeeded');
    assert.strictEqual(runCount, 1);

    const jRowDone = env.journal.getByCallId(inv1.data.invocationId);
    assert.strictEqual(jRowDone?.status, 'succeeded');

    // 3. Duplicate approve fails closed
    const dupApprove = await env.service.approveInvocation(env.owner, inv1.data.invocationId);
    assert.strictEqual(dupApprove.ok, false);
    if (!dupApprove.ok) {
      assert.strictEqual(dupApprove.errorCode, 'INVALID_STATE_TRANSITION');
    }
    assert.strictEqual(runCount, 1);

    // 4. Reject flow prevents execution completely
    const inv2 = await env.service.invoke(env.owner, { actionId: 'safe-mutate' });
    assert.ok(inv2.ok);
    assert.strictEqual(inv2.data.status, 'awaiting_approval');

    const rejected = env.service.rejectInvocation(env.owner, inv2.data.invocationId, 'Operator declined');
    assert.ok(rejected.ok);
    assert.strictEqual(rejected.data.status, 'rejected');
    assert.strictEqual(runCount, 1);
    assert.strictEqual(env.journal.getByCallId(inv2.data.invocationId)?.status, 'rejected');
  } finally {
    env.cleanup();
  }
});

test('cancelInvocation aborts in-flight handler via AbortSignal and settles as cancelled', async () => {
  const env = createControlEnv();
  try {
    let startedResolve!: () => void;
    const startedPromise = new Promise<void>((r) => {
      startedResolve = r;
    });

    const slowHandler: DeckHandlerAdapter = {
      descriptor: {
        id: 'builtin.control.test-slow',
        version: '1.0.0',
        category: 'builtin.control',
        executionKind: 'direct',
        description: 'Slow abortable handler',
        riskTier: 2,
        exclusiveResourceLock: true,
        defaultTimeoutMs: 10000,
      },
      async execute(ctx) {
        startedResolve();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 5000);
          ctx.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Aborted by operator'));
          });
        });
        return { summary: 'completed' };
      },
    };
    env.service.registerHandler(slowHandler);

    const reg = env.service.registerAction(env.owner, {
      slug: 'slow-op',
      handlerId: 'builtin.control.test-slow',
      resourceKeys: ['res:slow'],
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    const runPromise = env.service.invoke(env.owner, {
      actionId: 'slow-op',
      invocationId: 'inv_cancel_target',
    });
    await startedPromise;

    const cancelRes = env.service.cancelInvocation(env.owner, 'inv_cancel_target', 'Stop requested');
    assert.ok(cancelRes.ok);
    assert.strictEqual(cancelRes.data.status, 'cancelling');

    const finalRes = await runPromise;
    assert.ok(finalRes.ok);
    assert.strictEqual(finalRes.data.status, 'cancelled');
    assert.strictEqual(finalRes.data.errorCode, 'EXECUTION_CANCELLED');
  } finally {
    env.cleanup();
  }
});

test('uncertain outcome fences exclusive resource until operator reconciles, and crash recovery marks executing rows uncertain', async () => {
  const env = createControlEnv();
  try {
    let shouldFailUncertain = true;
    const flakyHandler: DeckHandlerAdapter = {
      descriptor: {
        id: 'builtin.control.test-uncertain',
        version: '1.0.0',
        category: 'builtin.control',
        executionKind: 'direct',
        description: 'Simulates lost confirmation after external side effect',
        riskTier: 2,
        exclusiveResourceLock: true,
        defaultTimeoutMs: 5000,
      },
      async execute() {
        if (shouldFailUncertain) {
          throw new DeckUncertainOutcomeError('External call dispatched but response lost');
        }
        return { summary: 'clean run' };
      },
    };
    env.service.registerHandler(flakyHandler);

    const reg = env.service.registerAction(env.owner, {
      slug: 'flaky-op',
      handlerId: 'builtin.control.test-uncertain',
      resourceKeys: ['res:fenced'],
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    // 1. Trigger uncertain outcome
    const inv1 = await env.service.invoke(env.owner, { actionId: 'flaky-op' });
    assert.ok(inv1.ok);
    assert.strictEqual(inv1.data.status, 'uncertain');
    assert.strictEqual(inv1.data.errorCode, 'OUTCOME_UNKNOWN');
    assert.strictEqual(env.journal.getByCallId(inv1.data.invocationId)?.status, 'uncertain');

    // 2. Subsequent mutation on the same exclusive resource is blocked with OUTCOME_UNKNOWN
    shouldFailUncertain = false;
    const blocked = await env.service.invoke(env.owner, { actionId: 'flaky-op' });
    assert.strictEqual(blocked.ok, false);
    if (!blocked.ok) {
      assert.strictEqual(blocked.errorCode, 'OUTCOME_UNKNOWN');
    }

    // 3. Operator reconciles uncertain record -> lock released
    const reconciled = env.service.reconcileInvocation(
      env.owner,
      inv1.data.invocationId,
      'failed',
      'Verified remote side effect did not apply'
    );
    assert.ok(reconciled.ok);
    assert.strictEqual(reconciled.data.status, 'failed');

    // 4. Subsequent execution now succeeds
    const inv2 = await env.service.invoke(env.owner, { actionId: 'flaky-op' });
    assert.ok(inv2.ok);
    assert.strictEqual(inv2.data.status, 'succeeded');

    // 5. Simulate process crash leaving a row in 'executing' -> recoverInterruptedInvocations marks it 'uncertain'
    const reserved = env.store.reserveAndClaimInvocation({
      invocationId: 'inv_crashed_1',
      actionIdOrSlug: 'flaky-op',
      ownerId: env.owner.actorId,
      actorId: env.owner.actorId,
      transport: 'cli',
      requestFingerprint: 'fp_crashed',
      exclusiveResourceLock: true,
      initialStatus: 'executing',
    });
    assert.ok(reserved.ok);

    const recoveredCount = env.service.recoverInterruptedInvocations();
    assert.strictEqual(recoveredCount, 1);
    const crashedRec = env.store.getInvocation('inv_crashed_1');
    assert.strictEqual(crashedRec?.status, 'uncertain');
    assert.strictEqual(crashedRec?.errorCode, 'OUTCOME_UNKNOWN');
  } finally {
    env.cleanup();
  }
});

test('builtin.control handlers enforce strict input validation and block viewers', async () => {
  const env = createControlEnv();
  try {
    let killedSession: string | undefined;
    let checkpointed = false;
    for (const h of createBuiltinControlHandlers({
      triggerKillSwitch: async (sessionId) => {
        killedSession = sessionId;
        return { abortedSessions: sessionId ? [sessionId] : ['all'], liveHooksNotified: 1 };
      },
      checkpointDatabases: () => {
        checkpointed = true;
        return { checkpointed: 3, failed: 0 };
      },
    })) {
      env.service.registerHandler(h);
    }

    const regKill = env.service.registerAction(env.owner, {
      slug: 'stop-tg',
      handlerId: 'builtin.control.session-kill-switch',
      input: { scope: 'session', sessionId: 'telegram-123' },
      enableImmediately: true,
    });
    assert.ok(regKill.ok);

    const regWal = env.service.registerAction(env.owner, {
      slug: 'flush-wal',
      handlerId: 'builtin.control.sqlite-checkpoint',
      enableImmediately: true,
    });
    assert.ok(regWal.ok);

    // Invalid input rejected before registration
    const badVoice = env.service.registerAction(env.owner, {
      slug: 'bad-voice',
      handlerId: 'builtin.control.voice-channel-policy',
      input: { platform: 'irc', inboundStt: false },
    });
    assert.strictEqual(badVoice.ok, false);
    if (!badVoice.ok) {
      assert.strictEqual(badVoice.errorCode, 'INVALID_INPUT');
    }

    // Viewer blocked from builtin.control
    const viewer: DeckPrincipal = { actorId: 'viewer-1', role: 'viewer', transport: 'cli' };
    const viewerBlocked = await env.service.invoke(viewer, { actionId: 'stop-tg' });
    assert.strictEqual(viewerBlocked.ok, false);
    if (!viewerBlocked.ok) {
      assert.strictEqual(viewerBlocked.errorCode, 'PERMISSION_DENIED');
    }

    // Owner executes both control handlers cleanly
    const killRes = await env.service.invoke(env.owner, { actionId: 'stop-tg' });
    assert.ok(killRes.ok);
    assert.strictEqual(killRes.data.status, 'succeeded');
    assert.strictEqual(killedSession, 'telegram-123');

    const walRes = await env.service.invoke(env.owner, { actionId: 'flush-wal' });
    assert.ok(walRes.ok);
    assert.strictEqual(walRes.data.status, 'succeeded');
    assert.strictEqual(checkpointed, true);
  } finally {
    env.cleanup();
  }
});

test('builtin.control.launch-app and open-url enforce strict allow/block rules and zero-LLM macro lifecycle', async () => {
  const env = createControlEnv();
  const launchedTargets: string[] = [];
  try {
    for (const h of createBuiltinControlHandlers({
      launchApp: async (target) => {
        launchedTargets.push(target);
        return {
          success: true,
          target,
          resolvedName: target,
          resolvedPath: target.startsWith('http') ? target : `C:\\Apps\\${target}.exe`,
          pid: 4321,
          verified: true,
          message: `Launched ${target} (PID: 4321)`,
        };
      },
    })) {
      env.service.registerHandler(h);
    }

    // Valid app and URL macros register and execute with zero LLM calls
    const appReg = env.service.registerAction(env.owner, {
      slug: 'open-chrome',
      handlerId: 'builtin.control.launch-app',
      display: { label: 'Chrome' },
      input: { target: 'chrome' },
      enableImmediately: true,
    });
    assert.ok(appReg.ok);

    const urlReg = env.service.registerAction(env.owner, {
      slug: 'open-chatgpt-web',
      handlerId: 'builtin.control.open-url',
      display: { label: 'ChatGPT' },
      input: { url: 'https://chatgpt.com' },
      enableImmediately: true,
    });
    assert.ok(urlReg.ok);

    const localUrlReg = env.service.registerAction(env.owner, {
      slug: 'open-local-yy',
      handlerId: 'builtin.control.open-url',
      display: { label: 'Yongyeon' },
      input: { url: 'http://127.0.0.1:3299' },
      enableImmediately: true,
    });
    assert.ok(localUrlReg.ok);

    // Reject dangerous binaries, scripts, args, metacharacters, URLs in launch-app, traversal
    const badApps: Array<Record<string, unknown>> = [
      { target: 'cmd' },
      { target: 'powershell.exe' },
      { target: 'pwsh' },
      { target: 'bash' },
      { target: 'mshta.exe' },
      { target: 'C:\\Tools\\script.bat' },
      { target: 'C:\\Tools\\evil.ps1' },
      { target: 'chrome && calc' },
      { target: 'https://chatgpt.com' },
      { target: '../system32/notepad.exe' },
      { target: 'chrome', args: ['--remote-debugging-port=9222'] },
    ];
    for (const [i, input] of badApps.entries()) {
      const r = env.service.registerAction(env.owner, {
        slug: `bad-app-${i}`,
        handlerId: 'builtin.control.launch-app',
        input,
      });
      assert.strictEqual(r.ok, false, `Expected launch-app rejection for ${JSON.stringify(input)}`);
      if (!r.ok) assert.strictEqual(r.errorCode, 'INVALID_INPUT');
    }

    // Reject unsafe URL schemes, non-loopback http, credentials, metacharacters
    const badUrls: Array<Record<string, unknown>> = [
      { url: 'file:///C:/Windows/win.ini' },
      { url: 'javascript:alert(1)' },
      { url: 'http://example.com' },
      { url: 'https://user:pass@chatgpt.com' },
      { url: 'https://chatgpt.com/$(calc)' },
    ];
    for (const [i, input] of badUrls.entries()) {
      const r = env.service.registerAction(env.owner, {
        slug: `bad-url-${i}`,
        handlerId: 'builtin.control.open-url',
        input,
      });
      assert.strictEqual(r.ok, false, `Expected open-url rejection for ${JSON.stringify(input)}`);
      if (!r.ok) assert.strictEqual(r.errorCode, 'INVALID_INPUT');
    }

    // Viewer cannot invoke launch-app or open-url
    const viewer: DeckPrincipal = { actorId: 'viewer-1', role: 'viewer', transport: 'cli' };
    const blockedApp = await env.service.invoke(viewer, { actionId: 'open-chrome' });
    assert.strictEqual(blockedApp.ok, false);
    if (!blockedApp.ok) assert.strictEqual(blockedApp.errorCode, 'PERMISSION_DENIED');

    // Owner executes launch-app and open-url cleanly
    const runApp = await env.service.invoke(env.owner, { actionId: 'open-chrome' });
    assert.ok(runApp.ok);
    assert.strictEqual(runApp.data.status, 'succeeded');

    const runUrl = await env.service.invoke(env.owner, { actionId: 'open-chatgpt-web' });
    assert.ok(runUrl.ok);
    assert.strictEqual(runUrl.data.status, 'succeeded');

    // Update macro revision & target (semantics change moves action back to draft for safety)
    const updated = env.service.updateAction(env.owner, 'open-chrome', 1, {
      display: { label: 'ChatGPT App' },
      input: { target: 'chatgpt' },
    });
    assert.ok(updated.ok);
    assert.strictEqual(updated.data.revision, 2);
    assert.strictEqual(updated.data.state, 'draft');

    // Draft cannot run until re-enabled
    const draftBlocked = await env.service.invoke(env.owner, { actionId: 'open-chrome', revision: 2 });
    assert.strictEqual(draftBlocked.ok, false);
    if (!draftBlocked.ok) assert.strictEqual(draftBlocked.errorCode, 'ACTION_DRAFT');

    const enabledRev2 = env.service.setActionState(env.owner, 'open-chrome', 'enabled');
    assert.ok(enabledRev2.ok && enabledRev2.data.state === 'enabled');

    const runUpdated = await env.service.invoke(env.owner, { actionId: 'open-chrome', revision: 2 });
    assert.ok(runUpdated.ok);
    assert.strictEqual(runUpdated.data.status, 'succeeded');
    assert.deepStrictEqual(launchedTargets, ['chrome', 'https://chatgpt.com/', 'chatgpt']);

    const disabled = env.service.setActionState(env.owner, 'open-chrome', 'disabled');
    assert.ok(disabled.ok && disabled.data.state === 'disabled');
    const reenabled = env.service.setActionState(env.owner, 'open-chrome', 'enabled');
    assert.ok(reenabled.ok && reenabled.data.state === 'enabled');
    const revoked = env.service.setActionState(env.owner, 'open-chrome', 'revoked');
    assert.ok(revoked.ok && revoked.data.state === 'revoked');
  } finally {
    env.cleanup();
  }
});
