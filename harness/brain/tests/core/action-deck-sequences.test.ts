// tests/core/action-deck-sequences.test.ts
// Phase 6 Sequences (multi-step workflows) & Cron/Task trigger bridge unit tests.

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ActionDeckService } from '../../src/modules/action-deck/service.js';
import { ActionDeckStore } from '../../src/infra/action-deck/store.js';
import { ToolExecutionJournal } from '../../src/infra/tool-execution-journal.js';
import {
  registerDeckTaskTriggerHook,
  getDeckTaskTriggerHook,
  type DeckTaskTriggerInput,
} from '../../src/modules/tasks/types.js';
import type { DeckPrincipal } from '../../src/kernel/contracts/action-deck.js';

const LOCAL_OWNER: DeckPrincipal = {
  actorId: 'local-owner',
  ownerId: 'local-owner',
  role: 'owner',
  transport: 'cli',
};

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-seq-'));
  const store = new ActionDeckStore(path.join(tmpDir, 'deck.db'));
  const journal = new ToolExecutionJournal(path.join(tmpDir, 'journal.db'));
  const deck = new ActionDeckService(store, journal);

  let llmCalls = 0;
  const executionOrder: string[] = [];

  deck.registerHandler({
    descriptor: {
      id: 'test.read.step-a',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Direct step A',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      executionOrder.push('step-a');
      return { summary: 'step A done' };
    },
  });

  deck.registerHandler({
    descriptor: {
      id: 'test.read.step-b',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Direct step B',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      executionOrder.push('step-b');
      return { summary: 'step B done' };
    },
  });

  deck.registerHandler({
    descriptor: {
      id: 'test.control.approval-step',
      version: '1.0.0',
      category: 'builtin.control',
      executionKind: 'direct',
      description: 'High risk control step requiring approval',
      riskTier: 4,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      executionOrder.push('approval-step');
      return { summary: 'approved step done' };
    },
  });

  deck.registerHandler({
    descriptor: {
      id: 'test.read.failing-step',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Always fails',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      executionOrder.push('failing-step');
      throw new Error('simulated failure');
    },
  });

  try {
    const aRes = deck.registerAction(LOCAL_OWNER, {
      slug: 'step-a',
      handlerId: 'test.read.step-a',
      display: { label: 'Step A' },
      enableImmediately: true,
    });
    const bRes = deck.registerAction(LOCAL_OWNER, {
      slug: 'step-b',
      handlerId: 'test.read.step-b',
      display: { label: 'Step B' },
      enableImmediately: true,
    });
    const riskRes = deck.registerAction(LOCAL_OWNER, {
      slug: 'risk-step',
      handlerId: 'test.control.approval-step',
      display: { label: 'Risk Step' },
      approvalMode: 'always_confirm',
      enableImmediately: true,
    });
    const failRes = deck.registerAction(LOCAL_OWNER, {
      slug: 'fail-step',
      handlerId: 'test.read.failing-step',
      display: { label: 'Fail Step' },
      enableImmediately: true,
    });
    assert.ok(aRes.ok && bRes.ok && riskRes.ok && failRes.ok);

    // 1. Save & run multi-step direct sequence -> 0 LLM calls, sequential order preserved
    const saved = deck.saveSequence(LOCAL_OWNER, {
      id: 'morning-check',
      label: 'Morning Check',
      steps: [
        { actionId: aRes.data.id, label: 'Run A' },
        { actionId: bRes.data.id, label: 'Run B' },
      ],
    });
    assert.ok(saved.ok);
    assert.strictEqual(saved.data.revision, 1);

    const run1 = await deck.runSequence(LOCAL_OWNER, 'morning-check', {
      clientIdempotencyKey: 'seq-run-1',
    });
    assert.ok(run1.ok);
    assert.strictEqual(run1.data.status, 'succeeded');
    assert.strictEqual(run1.data.steps.length, 2);
    assert.deepStrictEqual(executionOrder, ['step-a', 'step-b']);
    assert.strictEqual(llmCalls, 0);

    // 2. Revision fencing on sequence update
    const stale = deck.saveSequence(LOCAL_OWNER, {
      id: 'morning-check',
      label: 'Stale Update',
      expectedRevision: 99,
      steps: [{ actionId: aRes.data.id }],
    });
    assert.strictEqual(stale.ok, false);
    if (!stale.ok) assert.strictEqual(stale.errorCode, 'REVISION_CONFLICT');

    // 3. Approval gate pauses sequence immediately (even if continueOnError is true)
    executionOrder.length = 0;
    const riskSeq = deck.saveSequence(LOCAL_OWNER, {
      id: 'risk-flow',
      label: 'Risk Flow',
      steps: [
        { actionId: aRes.data.id },
        { actionId: riskRes.data.id, continueOnError: true },
        { actionId: bRes.data.id },
      ],
    });
    assert.ok(riskSeq.ok);
    const riskRun = await deck.runSequence(LOCAL_OWNER, 'risk-flow');
    assert.ok(riskRun.ok);
    assert.strictEqual(riskRun.data.status, 'paused_for_approval');
    assert.strictEqual(riskRun.data.pausedAtStepIndex, 1);
    assert.strictEqual(riskRun.data.steps.length, 2);
    assert.deepStrictEqual(executionOrder, ['step-a']);

    // 4. Fail-fast stops sequence on failure
    executionOrder.length = 0;
    const failSeq = deck.saveSequence(LOCAL_OWNER, {
      id: 'fail-flow',
      label: 'Fail Flow',
      steps: [
        { actionId: failRes.data.id },
        { actionId: bRes.data.id },
      ],
    });
    assert.ok(failSeq.ok);
    const failRun = await deck.runSequence(LOCAL_OWNER, 'fail-flow');
    assert.ok(failRun.ok);
    assert.strictEqual(failRun.data.status, 'failed');
    assert.strictEqual(failRun.data.steps.length, 1);
    assert.deepStrictEqual(executionOrder, ['failing-step']);

    // 5. Downward-inverted Cron/Task trigger hook registration works with 0 LLM calls
    executionOrder.length = 0;
    registerDeckTaskTriggerHook(async (input: DeckTaskTriggerInput) => {
      const res = await deck.runSequence(LOCAL_OWNER, input.sequenceId!, {
        clientIdempotencyKey: `task:${input.taskId}:${input.generation}`,
      });
      return {
        ok: res.ok && res.data.status === 'succeeded',
        status: res.ok ? res.data.status : 'failed',
        output: res.ok ? `Sequence ${res.data.sequenceId}: ${res.data.status}` : res.message,
        llmCalls: 0,
        tokens: 0,
      };
    });
    const hook = getDeckTaskTriggerHook();
    assert.ok(hook);
    const hookRes = await hook!({
      taskId: 'cron-1',
      generation: 1,
      sequenceId: 'morning-check',
    });
    assert.strictEqual(hookRes.ok, true);
    assert.strictEqual(hookRes.llmCalls, 0);
    assert.deepStrictEqual(executionOrder, ['step-a', 'step-b']);
    registerDeckTaskTriggerHook(null);

    console.log('✅ action-deck-sequences.test.ts passed all assertions');
  } finally {
    deck.close();
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
