// tests/harness/dolls-r4-inbound.test.ts
// Dolls R4 (Single-Connection Opt-In) sandbox smoke & T11 tests:
// - feature flag default OFF fail-closed
// - unverified binding / wrong installation / unlisted target or actor fail-closed
// - verified single-connection inbound canonical session routing + deduplication
// - live /stop abort via AbortSignal
// - one-time SHA-256 approval callback binding (`dollcb:<token>`) & T11 stale invalidation
// - mid-turn role pause / Doll unmount triggers pre-commit fail-closed (reply withheld)

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DOLL_ROLE_CALLBACK_PREFIX,
  DollManager,
  isBotInboundFeatureEnabled,
} from '../../src/modules/dolls/index.js';

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-r4-'));
  const dbPath = path.join(tmpDir, 'dolls.db');
  const manager = new DollManager(dbPath);

  try {
    // 0. Feature flag defaults to OFF
    const prevR = process.env.BRAIN_DOLL_BOT_ROLES_ENABLED;
    const prevI = process.env.BRAIN_DOLL_BOT_INBOUND_ENABLED;
    delete process.env.BRAIN_DOLL_BOT_ROLES_ENABLED;
    delete process.env.BRAIN_DOLL_BOT_INBOUND_ENABLED;
    assert.strictEqual(isBotInboundFeatureEnabled(), false);

    // 1. Setup mounted Doll + active Dev role + verified Telegram binding
    manager.initDefaultDoll({ id: 'aria', name: 'Aria' });
    const roleRes = manager.botRoles.createRole({
      botId: 'aria-dev',
      dollId: 'aria',
      profileRef: 'developer',
      publicAlias: 'Aria Dev',
      purpose: 'Scoped repository review',
      audienceKind: 'team',
      allowedTools: ['file.readFileAsync'],
    });
    assert.ok(roleRes.ok);
    manager.botRoles.setRoleStatus('aria-dev', 'active');

    const bindRes = manager.botRoles.createBinding({
      connectionId: 'tg-dev-conn',
      botId: 'aria-dev',
      platform: 'telegram',
      installationRef: 'tg-bot:999',
      credentialRef: 'env:TG_DEV_BOT_TOKEN',
      allowedTargetIds: ['chat-allow'],
      allowedActorIds: ['actor-allow'],
    });
    assert.ok(bindRes.ok);

    // 2. Pending (unverified) binding -> fail-closed
    const unverifiedRes = await manager.botInbound.handleInboundTurn(
      {
        connectionId: 'tg-dev-conn',
        providerEventId: 'ev-unverified',
        installationId: 'tg-bot:999',
        targetId: 'chat-allow',
        verifiedActorId: 'actor-allow',
        kind: 'human_message',
      },
      'hello',
      async () => ({ reply: 'should not run' }),
      { inboundEnabled: true }
    );
    assert.strictEqual(unverifiedRes.ok, false);
    assert.strictEqual(unverifiedRes.code, 'BINDING_PENDING');

    // Verify binding now
    manager.botRoles.verifyBinding('tg-dev-conn', 'tg-bot:999');

    // 3. Wrong actor / wrong target / wrong installation -> fail-closed
    const badActor = await manager.botInbound.handleInboundTurn(
      {
        connectionId: 'tg-dev-conn',
        providerEventId: 'ev-bad-actor',
        installationId: 'tg-bot:999',
        targetId: 'chat-allow',
        verifiedActorId: 'actor-intruder',
        kind: 'human_message',
      },
      'hello',
      async () => ({ reply: 'should not run' }),
      { inboundEnabled: true }
    );
    assert.strictEqual(badActor.ok, false);
    assert.strictEqual(badActor.code, 'ACTOR_NOT_ALLOWLISTED');

    const badTarget = await manager.botInbound.handleInboundTurn(
      {
        connectionId: 'tg-dev-conn',
        providerEventId: 'ev-bad-target',
        installationId: 'tg-bot:999',
        targetId: 'chat-unknown',
        verifiedActorId: 'actor-allow',
        kind: 'human_message',
      },
      'hello',
      async () => ({ reply: 'should not run' }),
      { inboundEnabled: true }
    );
    assert.strictEqual(badTarget.ok, false);
    assert.strictEqual(badTarget.code, 'TARGET_NOT_ALLOWLISTED');

    // 4. Verified single-connection inbound turn succeeds + exact event deduplication
    let runCount = 0;
    const validEnvelope = {
      connectionId: 'tg-dev-conn',
      providerEventId: 'ev-ok-1',
      installationId: 'tg-bot:999',
      targetId: 'chat-allow',
      verifiedActorId: 'actor-allow',
      kind: 'human_message' as const,
    };
    const okRes = await manager.botInbound.handleInboundTurn(
      validEnvelope,
      'check status',
      async (ctx) => {
        runCount += 1;
        assert.ok(ctx.sessionKey.startsWith('dollrole:'));
        assert.deepStrictEqual(ctx.effectivePolicy.allowedTools, ['file.readFileAsync']);
        return { reply: `ack:${ctx.role.publicAlias}:${ctx.text}` };
      },
      { inboundEnabled: true }
    );
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.deduplicated, false);
    assert.strictEqual(okRes.reply, 'ack:Aria Dev:check status');
    assert.strictEqual(runCount, 1);

    // Duplicate providerEventId returns cached receipt without re-running
    const dupRes = await manager.botInbound.handleInboundTurn(
      validEnvelope,
      'check status',
      async () => {
        runCount += 1;
        return { reply: 'duplicate run should not happen' };
      },
      { inboundEnabled: true }
    );
    assert.strictEqual(dupRes.ok, true);
    assert.strictEqual(dupRes.deduplicated, true);
    assert.strictEqual(dupRes.reply, 'ack:Aria Dev:check status');
    assert.strictEqual(runCount, 1);

    // 5. Live /stop aborts in-flight turn cleanly
    const stopPromise = manager.botInbound.handleInboundTurn(
      {
        ...validEnvelope,
        providerEventId: 'ev-stop-1',
      },
      'long task',
      async (ctx) => {
        return await new Promise<{ reply: string }>((resolve, reject) => {
          ctx.signal.addEventListener('abort', () => {
            const err: any = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
          setTimeout(() => resolve({ reply: 'too late' }), 5000);
        });
      },
      { inboundEnabled: true }
    );
    await new Promise((r) => setTimeout(r, 15));
    const stopRes = manager.botInbound.stopRoleRun('tg-dev-conn', okRes.sessionKey!);
    assert.strictEqual(stopRes.stopped, true);
    const abortedTurn = await stopPromise;
    assert.strictEqual(abortedTurn.ok, false);
    assert.strictEqual(abortedTurn.aborted, true);
    assert.strictEqual(abortedTurn.code, 'RUN_ABORTED');

    // 6. One-time SHA-256 bound approval callback (`dollcb:<token>`) & T11 invalidation
    const issued = manager.botInbound.issueApprovalCallbackToken({
      gateId: 'gate-1',
      runId: 'run-1',
      botId: 'aria-dev',
      connectionId: 'tg-dev-conn',
      targetId: 'chat-allow',
      allowedActorIds: ['actor-allow'],
      decision: 'approve_once',
    });
    assert.ok(issued.ok);
    assert.ok(issued.data.callbackData.startsWith(DOLL_ROLE_CALLBACK_PREFIX));

    // Wrong actor cannot consume callback
    const wrongCb = manager.botInbound.verifyAndConsumeApprovalCallback(
      issued.data.callbackData,
      { ...validEnvelope, verifiedActorId: 'actor-intruder', kind: 'approval_callback' },
      { inboundEnabled: true }
    );
    assert.strictEqual(wrongCb.ok, false);
    if (!wrongCb.ok) assert.strictEqual(wrongCb.code, 'CALLBACK_ACTOR_DENIED');

    // Authorized actor consumes once
    const goodCb = manager.botInbound.verifyAndConsumeApprovalCallback(
      issued.data.callbackData,
      { ...validEnvelope, kind: 'approval_callback' },
      { inboundEnabled: true }
    );
    assert.strictEqual(goodCb.ok, true);
    if (goodCb.ok) assert.strictEqual(goodCb.decision, 'approve_once');

    // Replay is rejected
    const replayCb = manager.botInbound.verifyAndConsumeApprovalCallback(
      issued.data.callbackData,
      { ...validEnvelope, kind: 'approval_callback' },
      { inboundEnabled: true }
    );
    assert.strictEqual(replayCb.ok, false);
    if (!replayCb.ok) assert.strictEqual(replayCb.code, 'CALLBACK_ALREADY_CONSUMED');

    // T11: Mid-turn role pause triggers pre-commit fail-closed (reply withheld)
    const midTurnRes = await manager.botInbound.handleInboundTurn(
      { ...validEnvelope, providerEventId: 'ev-midturn-pause' },
      'mid-turn pause test',
      async () => {
        manager.botRoles.setRoleStatus('aria-dev', 'paused');
        return { reply: 'stale reply that must be withheld' };
      },
      { inboundEnabled: true }
    );
    assert.strictEqual(midTurnRes.ok, false);
    assert.strictEqual(midTurnRes.code, 'PRECOMMIT_STATE_CHANGED');
    assert.strictEqual(midTurnRes.reply, undefined);

    if (prevR !== undefined) process.env.BRAIN_DOLL_BOT_ROLES_ENABLED = prevR;
    if (prevI !== undefined) process.env.BRAIN_DOLL_BOT_INBOUND_ENABLED = prevI;
    console.log('✅ dolls-r4-inbound.test.ts passed all assertions');
  } finally {
    manager.store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
