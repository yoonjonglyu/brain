// apps/gateway/tests/doll-bot-role-runtime.test.ts
// Verifies DollBotRoleDaemonRuntime & createBrainRunnerTurnAdapter wiring (zero network).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DollManager, stateManager } from 'ryuis-brain/runtime';
import { createDollBotRoleDaemonRuntime } from '../src/doll-bot-role-runtime.js';

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-gw-bot-rt-'));
  const dbPath = path.join(tmpDir, 'dolls.db');
  const mgr = new DollManager(dbPath);
  const prevStateDir = (stateManager as any).stateDir;
  stateManager.setStateDir(path.join(tmpDir, 'sessions'));

  try {
    const aria = mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
    aria.autonomy.allowedTools = ['file.readFileAsync', 'web.searchWebAsync'];
    mgr.store.saveDoll(aria);

    mgr.botRoles.createRole({
      botId: 'aria-ops',
      dollId: 'aria',
      profileRef: 'developer',
      publicAlias: 'Aria Ops',
      purpose: 'Scoped runtime verification',
      audienceKind: 'team',
      allowedTools: ['file.readFileAsync', 'shell.execCommand'],
    });
    mgr.botRoles.setRoleStatus('aria-ops', 'active');
    mgr.botRoles.createBinding({
      connectionId: 'tg-ops',
      botId: 'aria-ops',
      platform: 'telegram',
      installationRef: 'bot-ops-1',
      credentialRef: 'TEST_RUNTIME_OPS_TOKEN',
      allowedTargetIds: ['chat-1'],
      allowedActorIds: ['actor-1'],
    });
    mgr.botRoles.verifyBinding('tg-ops', 'bot-ops-1');

    mgr.botRoles.createBinding({
      connectionId: 'tg-missing-env',
      botId: 'aria-ops',
      platform: 'telegram',
      installationRef: 'bot-ops-2',
      credentialRef: 'TEST_MISSING_ENV_TOKEN',
      allowedTargetIds: ['chat-2'],
    });
    mgr.botRoles.verifyBinding('tg-missing-env', 'bot-ops-2');

    // 1. Default-OFF no-op
    const offRt = createDollBotRoleDaemonRuntime({
      dollMgr: mgr,
      inboundEnabled: false,
      runner: { run: async () => ({ output: 'never' }) },
    });
    const offRes = await offRt.start();
    assert.equal(offRes.started, false);
    assert.equal(offRes.skippedReason, 'feature_disabled');
    console.log('  ✅ 1. Default-OFF runtime starts as clean no-op');

    // 2. Opt-in multi-role start with missing-env skip isolation
    process.env.TEST_RUNTIME_OPS_TOKEN = 'synthetic-token-123';
    const seenContexts: any[] = [];
    const delivered: Array<{ targetId: string; text: string }> = [];
    let resumedArgs: any = null;
    let sawSignalAborted = false;

    const rt = createDollBotRoleDaemonRuntime({
      dollMgr: mgr,
      inboundEnabled: true,
      multiRoleEnabled: true,
      runner: {
        run: async (session, input, _history, _onProgress, signal) => {
          seenContexts.push({ input, context: { ...session.context } });
          if (input === 'hang') {
            await new Promise<void>((resolve) => {
              signal?.addEventListener('abort', () => {
                sawSignalAborted = true;
                resolve();
              });
            });
            return { output: 'aborted', stats: { tokens: 10 } };
          }
          return { output: `ok:${input}`, stats: { tokens: 120 } };
        },
        resume: async (session, interruptId, approved, feedback, scope) => {
          resumedArgs = { sessionId: session.sessionId, interruptId, approved, feedback, scope };
          return { output: 'resumed' };
        },
      },
      providerFactory: async (binding) => ({
        connectionId: binding.connectionId,
        platform: binding.platform,
        installationRef: binding.installationRef,
        credentialRef: binding.credentialRef,
        sendReply: async (targetId, text) => {
          delivered.push({ targetId, text });
          return { messageId: `m-${delivered.length}` };
        },
      }),
    });

    const startRes = await rt.start();
    assert.equal(startRes.started, true);
    assert.deepEqual(startRes.activeConnections, ['tg-ops']);
    assert.equal(startRes.skippedConnections.length, 1);
    assert.equal(startRes.skippedConnections[0].reason, 'CREDENTIAL_ENV_MISSING');
    console.log('  ✅ 2. Opt-in runtime boots verified bindings and isolates missing env vars');

    // 3. Real inbound turn through BrainRunner adapter + token settlement
    const turnRes = await rt.adapter!.dispatchMultiConnectionInbound(
      {
        connectionId: 'tg-ops',
        providerEventId: 'ev-rt-1',
        installationId: 'bot-ops-1',
        targetId: 'chat-1',
        verifiedActorId: 'actor-1',
        kind: 'human_message',
      },
      'hello runtime'
    );
    assert.equal(turnRes.ok, true);
    assert.equal(turnRes.delivered, true);
    assert.equal(delivered[0].text, 'ok:hello runtime');
    assert.equal(seenContexts[0].context.botId, 'aria-ops');
    assert.equal(seenContexts[0].context.audience, 'team');
    assert.equal(seenContexts[0].context.canAccessOwnerMemory, false);
    assert.deepEqual(seenContexts[0].context.dollAllowedTools, ['file.readFileAsync']);

    const budgetSnap = mgr.botBudgets.getSnapshot('aria');
    assert.equal(budgetSnap.globalUsage.runsUsed, 1);
    assert.equal(budgetSnap.globalUsage.tokensUsed, 120);
    console.log('  ✅ 3. Live BrainRunner adapter scopes context & settles budget tokens');

    // 4. Live /stop AbortSignal propagation
    const pendingHang = rt.adapter!.dispatchMultiConnectionInbound(
      {
        connectionId: 'tg-ops',
        providerEventId: 'ev-rt-hang',
        installationId: 'bot-ops-1',
        targetId: 'chat-1',
        verifiedActorId: 'actor-1',
        kind: 'human_message',
      },
      'hang'
    );
    await new Promise((r) => setTimeout(r, 25));
    const stopRes = rt.adapter!.stopActiveRun('tg-ops', turnRes.sessionKey!, 'user_stop');
    assert.equal(stopRes.stopped, true);
    await pendingHang;
    assert.equal(sawSignalAborted, true);
    console.log('  ✅ 4. Live /stop propagates AbortSignal to runner.run');

    // 5. dollcb: approval callback resumes matching interrupted session
    const sess = stateManager.loadSession(turnRes.sessionKey!);
    sess.interrupted = { interruptId: 'gate-rt-1', reason: 'approval' } as any;
    stateManager.saveSession(sess);

    const issued = mgr.botInbound.issueApprovalCallbackToken({
      gateId: 'gate-rt-1',
      runId: 'run-1',
      botId: 'aria-ops',
      connectionId: 'tg-ops',
      targetId: 'chat-1',
      allowedActorIds: ['actor-1'],
      decision: 'approve_once',
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) throw new Error('expected ok');
    const cbRes = await rt.adapter!.handleApprovalCallback(issued.data.callbackData, {
      connectionId: 'tg-ops',
      providerEventId: 'ev-cb-1',
      installationId: 'bot-ops-1',
      targetId: 'chat-1',
      verifiedActorId: 'actor-1',
      kind: 'approval_callback',
    });
    assert.equal(cbRes.ok, true);
    assert.equal(resumedArgs?.interruptId, 'gate-rt-1');
    assert.equal(resumedArgs?.approved, true);
    console.log('  ✅ 5. dollcb: approval callback triggers runner.resume');

    await rt.stop();
    assert.deepEqual(rt.getActiveConnections(), []);
    console.log('  ✅ 6. Clean runtime stop() unregisters all active connections');
  } finally {
    delete process.env.TEST_RUNTIME_OPS_TOKEN;
    mgr.store.close();
    if (prevStateDir) stateManager.setStateDir(prevStateDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ doll-bot-role-runtime.test.ts failed:', err);
  process.exit(1);
});
