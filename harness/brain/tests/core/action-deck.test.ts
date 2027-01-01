// tests/core/action-deck.test.ts
// Phase 1 Local MVP verification for Brain Action Deck (zero-LLM, SQLite persistence, revision/idempotency, RBAC, concurrency).

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import { ActionDeckStore, computeCanonicalSha256 } from '../../src/infra/action-deck/index.js';
import { ActionDeckService, registerBuiltinDeckHandlers } from '../../src/modules/action-deck/index.js';
import type { DeckHandlerAdapter, DeckPrincipal } from '../../src/kernel/contracts/action-deck.js';

const LOCAL_OWNER: DeckPrincipal = {
  actorId: 'local-owner',
  ownerId: 'local-owner',
  role: 'owner',
  transport: 'cli',
};

function makeTmpDb(): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-action-deck-'));
  return { dir, dbPath: path.join(dir, 'action_deck.db') };
}

test('Action Deck Phase 1: full lifecycle, revision fencing, restart persistence, and zero LLM calls', async () => {
  const { dir, dbPath } = makeTmpDb();
  const modelManager = (await import('../../src/models/index.js')).default;
  const origGenerate = (modelManager as any).generate;
  let llmCalls = 0;
  (modelManager as any).generate = async () => {
    llmCalls++;
    throw new Error('LLM must never be called by direct Action Deck execution');
  };

  try {
    const store1 = new ActionDeckStore(dbPath);
    const deck1 = new ActionDeckService(store1);
    registerBuiltinDeckHandlers(deck1, {
      getActiveModelId: () => 'fixture-model',
    });

    // 1. Register as draft -> cannot invoke while draft
    const reg = deck1.registerAction(LOCAL_OWNER, {
      id: 'act_sys_status',
      slug: 'sys-status',
      display: { label: 'System Status' },
      handlerId: 'builtin.read.system-status',
    });
    assert.ok(reg.ok);
    assert.strictEqual(reg.data.state, 'draft');
    assert.strictEqual(reg.data.revision, 1);

    const draftRun = await deck1.invoke(LOCAL_OWNER, { actionId: 'sys-status' });
    assert.ok(!draftRun.ok);
    assert.strictEqual(draftRun.errorCode, 'ACTION_DRAFT');

    // 2. Enable -> invoke succeeds deterministically
    const en = deck1.setActionState(LOCAL_OWNER, 'sys-status', 'enabled');
    assert.ok(en.ok);
    assert.strictEqual(en.data.state, 'enabled');

    const run1 = await deck1.invoke(LOCAL_OWNER, { actionId: 'sys-status', revision: 1 });
    assert.ok(run1.ok);
    assert.strictEqual(run1.data.status, 'succeeded');
    assert.ok(run1.data.summary?.includes('Brain v'));

    // 3. Presentation-only update preserves execution revision & enabled state
    const uiUp = deck1.updateAction(LOCAL_OWNER, 'sys-status', 1, {
      display: { label: 'Brain System Status', iconKey: 'activity' },
    });
    assert.ok(uiUp.ok);
    assert.strictEqual(uiUp.data.revision, 1);
    assert.strictEqual(uiUp.data.presentationRevision, 2);
    assert.strictEqual(uiUp.data.state, 'enabled');

    // 4. Semantic update increments revision and resets state to draft
    const semUp = deck1.updateAction(LOCAL_OWNER, 'sys-status', 1, {
      timeoutMs: 8000,
    });
    assert.ok(semUp.ok);
    assert.strictEqual(semUp.data.revision, 2);
    assert.strictEqual(semUp.data.state, 'draft');

    deck1.setActionState(LOCAL_OWNER, 'sys-status', 'enabled');

    // Stale revision rejected
    const staleRun = await deck1.invoke(LOCAL_OWNER, { actionId: 'sys-status', revision: 1 });
    assert.ok(!staleRun.ok);
    assert.strictEqual(staleRun.errorCode, 'REVISION_CONFLICT');

    // 5. Disable blocks execution
    deck1.setActionState(LOCAL_OWNER, 'sys-status', 'disabled');
    const disRun = await deck1.invoke(LOCAL_OWNER, { actionId: 'sys-status', revision: 2 });
    assert.ok(!disRun.ok);
    assert.strictEqual(disRun.errorCode, 'ACTION_DISABLED');

    // 6. Revoke permanently blocks and forbids ID/slug reuse
    deck1.setActionState(LOCAL_OWNER, 'sys-status', 'revoked');
    const revRun = await deck1.invoke(LOCAL_OWNER, { actionId: 'sys-status', revision: 2 });
    assert.ok(!revRun.ok);
    assert.strictEqual(revRun.errorCode, 'ACTION_REVOKED');

    const reuse = deck1.registerAction(LOCAL_OWNER, {
      id: 'act_sys_status',
      slug: 'sys-status-new',
      handlerId: 'builtin.read.system-status',
    });
    assert.ok(!reuse.ok);
    assert.strictEqual(reuse.errorCode, 'ACTION_ID_REUSE_FORBIDDEN');

    // 7. Close & reopen store (simulating restart) -> state & history persist
    deck1.close();
    const deck2 = new ActionDeckService(new ActionDeckStore(dbPath));
    const listAfterRestart = deck2.listActions(LOCAL_OWNER, { includeRevoked: true });
    assert.ok(listAfterRestart.ok);
    assert.strictEqual(listAfterRestart.data.length, 1);
    assert.strictEqual(listAfterRestart.data[0].state, 'revoked');
    assert.strictEqual(listAfterRestart.data[0].revision, 2);

    const historyAfterRestart = deck2.listInvocations(LOCAL_OWNER);
    assert.ok(historyAfterRestart.ok);
    assert.strictEqual(historyAfterRestart.data.length, 1);
    assert.strictEqual(historyAfterRestart.data[0].invocationId, run1.data.invocationId);

    deck2.close();
    assert.strictEqual(llmCalls, 0, 'Direct Action Deck execution must make zero LLM calls');
  } finally {
    (modelManager as any).generate = origGenerate;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Action Deck Phase 1: canonical SHA-256 idempotency, permission matrix, approval gate, and resource lock concurrency', async () => {
  const { dir, dbPath } = makeTmpDb();
  const deck = new ActionDeckService(new ActionDeckStore(dbPath));

  let execCount = 0;
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((r) => { releaseSlow = r; });

  const slowReadHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.slow-fixture',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Fixture handler for concurrency and idempotency testing.',
      riskTier: 1,
      exclusiveResourceLock: true,
      defaultTimeoutMs: 5000,
    },
    async execute(ctx) {
      execCount++;
      if (ctx.input.wait) await slowGate;
      return { summary: `ran #${execCount}`, data: { count: execCount } };
    },
  };

  const controlHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.control.fixture',
      version: '1.0.0',
      category: 'builtin.control',
      executionKind: 'direct',
      description: 'Fixture control handler for viewer permission checks.',
      riskTier: 2,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      return { summary: 'controlled' };
    },
  };

  deck.registerHandler(slowReadHandler);
  deck.registerHandler(controlHandler);

  try {
    // Canonical JSON hash invariance across key ordering
    assert.strictEqual(
      computeCanonicalSha256({ b: 2, a: { y: 1, x: 0 } }),
      computeCanonicalSha256({ a: { x: 0, y: 1 }, b: 2 })
    );

    const readAct = deck.registerAction(LOCAL_OWNER, {
      slug: 'slow-check',
      handlerId: 'builtin.read.slow-fixture',
      resourceKeys: ['res:alpha'],
      enableImmediately: true,
    });
    assert.ok(readAct.ok);

    const ctrlAct = deck.registerAction(LOCAL_OWNER, {
      slug: 'ctrl-op',
      handlerId: 'builtin.control.fixture',
      enableImmediately: true,
    });
    assert.ok(ctrlAct.ok);

    const confirmAct = deck.registerAction(LOCAL_OWNER, {
      slug: 'needs-confirm',
      handlerId: 'builtin.read.slow-fixture',
      approvalMode: 'always_confirm',
      enableImmediately: true,
    });
    assert.ok(confirmAct.ok);

    // 1. Idempotency: duplicate clientIdempotencyKey with reordered input keys executes once
    const i1 = await deck.invoke(LOCAL_OWNER, {
      actionId: 'slow-check',
      clientIdempotencyKey: 'key-1',
      input: { b: 2, a: 1 },
    });
    const i2 = await deck.invoke(LOCAL_OWNER, {
      actionId: 'slow-check',
      clientIdempotencyKey: 'key-1',
      input: { a: 1, b: 2 },
    });
    assert.ok(i1.ok);
    assert.ok(i2.ok);
    assert.strictEqual(i2.data.deduped, true);
    assert.strictEqual(i2.data.invocationId, i1.data.invocationId);
    assert.strictEqual(execCount, 1);

    // Same key with different payload -> IDEMPOTENCY_CONFLICT
    const conflict = await deck.invoke(LOCAL_OWNER, {
      actionId: 'slow-check',
      clientIdempotencyKey: 'key-1',
      input: { a: 999 },
    });
    assert.ok(!conflict.ok);
    assert.strictEqual(conflict.errorCode, 'IDEMPOTENCY_CONFLICT');

    // 2. Permission matrix: unmapped remote actor fails closed (ACTOR_UNBOUND)
    const unmappedTelegram: DeckPrincipal = {
      actorId: 'tg-user-999',
      role: 'admin',
      transport: 'telegram',
      channelId: 'chat-1',
    };
    const unboundList = deck.listActions(unmappedTelegram);
    assert.ok(!unboundList.ok);
    assert.strictEqual(unboundList.errorCode, 'ACTOR_UNBOUND');
    const unboundInvoke = await deck.invoke(unmappedTelegram, { actionId: 'slow-check' });
    assert.ok(!unboundInvoke.ok);
    assert.strictEqual(unboundInvoke.errorCode, 'ACTOR_UNBOUND');

    // Bind telegram actor as viewer -> can invoke builtin.read, denied on builtin.control & management
    deck.addBinding(LOCAL_OWNER, {
      profileId: 'default',
      actorId: 'tg-viewer-1',
      transport: 'telegram',
      channelId: 'chat-1',
      allowedRole: 'viewer',
    });
    const tgViewer: DeckPrincipal = {
      actorId: 'tg-viewer-1',
      role: 'admin', // elevated claim must be clamped to bound 'viewer' role
      transport: 'telegram',
      channelId: 'chat-1',
    };
    const viewerRead = await deck.invoke(tgViewer, { actionId: 'slow-check' });
    assert.ok(viewerRead.ok);
    assert.strictEqual(viewerRead.data.status, 'succeeded');

    const viewerCtrl = await deck.invoke(tgViewer, { actionId: 'ctrl-op' });
    assert.ok(!viewerCtrl.ok);
    assert.strictEqual(viewerCtrl.errorCode, 'PERMISSION_DENIED');

    const viewerReg = deck.registerAction(tgViewer, { slug: 'sneaky', handlerId: 'builtin.read.slow-fixture' });
    assert.ok(!viewerReg.ok);
    assert.strictEqual(viewerReg.errorCode, 'PERMISSION_DENIED');

    // 3. always_confirm pauses in awaiting_approval without running handler
    const beforeConfirmCount = execCount;
    const confirmRes = await deck.invoke(LOCAL_OWNER, { actionId: 'needs-confirm' });
    assert.ok(confirmRes.ok);
    assert.strictEqual(confirmRes.data.status, 'awaiting_approval');
    assert.strictEqual(confirmRes.data.errorCode, 'APPROVAL_REQUIRED');
    assert.strictEqual(execCount, beforeConfirmCount);

    // 4. Prototype-pollution input rejected
    const pollutedInput = JSON.parse('{"__proto__":{"polluted":true}}');
    const badInput = await deck.invoke(LOCAL_OWNER, { actionId: 'slow-check', input: pollutedInput });
    assert.ok(!badInput.ok);
    assert.strictEqual(badInput.errorCode, 'INVALID_INPUT');

    // 5. Exclusive resource lock prevents concurrent overlapping runs
    const firstSlow = deck.invoke(LOCAL_OWNER, { actionId: 'slow-check', input: { wait: true } });
    const busyAttempt = await deck.invoke(LOCAL_OWNER, { actionId: 'slow-check', input: { wait: false } });
    assert.ok(!busyAttempt.ok);
    assert.strictEqual(busyAttempt.errorCode, 'RESOURCE_BUSY');
    releaseSlow();
    const settledSlow = await firstSlow;
    assert.ok(settledSlow.ok);
    assert.strictEqual(settledSlow.data.status, 'succeeded');
  } finally {
    deck.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
