// tests/core/tool-execution-identity.test.ts
// P1 Verification Suite: Unified Tool Execution Identity
// Covers: request_id propagation, SQLite ToolExecutionJournal, retry chains, HITL approve/reject linkage, hardline blocks

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import runner from '../../src/core/engine/runner.js';
import harness from '../../src/harness/index.js';
import approvalGrantManager from '../../src/guards/approval-grants.js';
import toolExecutionJournal, { ToolExecutionJournal, computeArgsHash } from '../../src/infra/tool-execution-journal.js';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';

async function runTests() {
  console.log('🧪 [P1 Tool Execution Identity Suite] Starting verification...\n');

  // 1. Standalone SQLite journal: retry chains, secret redaction, idempotency
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-tool-journal-'));
    const dbPath = path.join(tmpDir, 'tool_executions.db');
    const journal = new ToolExecutionJournal(dbPath);
    try {
      const h1 = computeArgsHash({ b: 2, a: 1 });
      const h2 = computeArgsHash({ a: 1, b: 2 });
      assert.strictEqual(h1, h2, 'Args hash must be key-order independent');

      const r1 = journal.recordAttempt({
        toolCallId: 'call-1',
        sessionId: 'sess-j',
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'echo sk-1234567890abcdefghijklmnop' },
        riskTier: 4,
      });
      assert.ok(r1);
      assert.strictEqual(r1!.attempt, 1);
      assert.strictEqual(r1!.parentCallId, null);
      assert.ok(!r1!.argsPreview.includes('sk-1234567890'), 'Secrets must be scrubbed from argsPreview');

      // Idempotent duplicate recordAttempt must not bump attempt
      const r1Dup = journal.recordAttempt({
        toolCallId: 'call-1',
        sessionId: 'sess-j',
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'echo sk-1234567890abcdefghijklmnop' },
        riskTier: 4,
      });
      assert.strictEqual(r1Dup!.attempt, 1);

      journal.markOutcome('call-1', { status: 'failed', error: 'Exit code 1', executionMs: 42 });

      // Retry with new toolCallId & identical args links parent_call_id automatically
      const r2 = journal.recordAttempt({
        toolCallId: 'call-2',
        sessionId: 'sess-j',
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'echo sk-1234567890abcdefghijklmnop' },
        riskTier: 4,
      });
      assert.ok(r2);
      assert.strictEqual(r2!.attempt, 2);
      assert.strictEqual(r2!.parentCallId, 'call-1');
      journal.markOutcome('call-2', { status: 'succeeded', summary: 'ok', executionMs: 25 });

      const chain = journal.listRetryChain('call-2');
      assert.deepStrictEqual(
        chain.map((c) => c.toolCallId),
        ['call-1', 'call-2']
      );
      console.log('  ✅ 1. SQLite ToolExecutionJournal idempotency, secret scrubbing & retry chains verified');
    } finally {
      journal.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 2. End-to-end toolCallId propagation across onProgress -> history[].toolMeta -> factLedger -> journal
  {
    const session: any = {
      sessionId: `tei-prop-${Date.now()}`,
      profile: { profileId: 'developer', skills: ['file'], tools: ['file'] },
      context: { role: 'developer', skills: ['file'], tools: ['file'], layer: { user_answer: 'Check cwd' } },
      history: [],
    };
    const progressEvents: any[] = [];
    const currentHistory: any[] = [];
    const fixedCallId = `req-prop-${Date.now()}`;

    const dispatchRes = await responseDispatcher.handleToolCall(
      {
        tool_call: {
          request_id: fixedCallId,
          skill: 'file',
          skillName: 'readFileAsync',
          args: { filePath: 'package.json' },
        },
      },
      '',
      {
        session,
        currentInput: 'Check package.json',
        currentHistory,
        stats: { apiCalls: 1, tokens: 10 },
        iteration: 0,
        maxIterations: 5,
        onProgress: (evt) => progressEvents.push(evt),
        modelOverride: null,
        toolGuardrailTracker: { lastSignature: '', failureStreak: 0 },
      },
      async (tc) => ({
        toolResult: {
          request_id: tc.request_id,
          skill: tc.skill,
          skillName: tc.skillName,
          success: true,
          output: '{"name":"ryuis-brain"}',
          summary: 'Read package.json',
          tokens_used: 0,
          execution_ms: 5,
        },
      }),
      () => false,
      (s) => s
    );

    assert.strictEqual(dispatchRes.action, 'continue');
    const feedback = dispatchRes.nextInput as any;
    assert.strictEqual(feedback.toolResults[0].request_id, fixedCallId);
    assert.ok(progressEvents.some((e) => e.type === 'tool_call' && e.toolCallId === fixedCallId));
    assert.ok(progressEvents.some((e) => e.type === 'tool_result' && e.toolCallId === fixedCallId));
    assert.strictEqual(currentHistory[0].toolMeta.request_id, fixedCallId);
    assert.strictEqual(session.context.ledger.recentActions[0].requestId, fixedCallId);
    assert.ok(toolExecutionJournal.getByCallId(fixedCallId));
    console.log('  ✅ 2. Canonical toolCallId propagation across progress/history/ledger/journal verified');
  }

  // 3. HITL approval lifecycle (pause -> approve once -> succeeded under SAME toolCallId)
  {
    const originalExecute = harness.execute;
    const sess: any = await runner.initialize();
    sess.sessionId = `tei-hitl-approve-${Date.now()}`;
    sess.id = sess.sessionId;
    sess.history = [];
    sess.profileHistories = {};
    sess.interrupted = null;
    sess.metadata = { isTest: true };
    runner.switchProfile(sess, 'developer');
    sess.history = [];
    sess.profileHistories = {};
    approvalGrantManager.setMode('auto', sess, true);
    approvalGrantManager.clearGrants(sess);

    const callId = `req-hitl-app-${Date.now()}`;
    let step = 0;
    harness.execute = async () => {
      step++;
      if (step === 1) {
        return `<agent_response><tool_call><request_id>${callId}</request_id><skill>shell</skill><skillName>executeCommandAsync</skillName><args>{"command":"node -v"}</args></tool_call></agent_response>`;
      }
      return `<agent_response><final_response>Done.</final_response></agent_response>`;
    };

    try {
      const r1 = await runner.run(sess, 'Check node version');
      assert.strictEqual(r1.interrupted, true);
      assert.strictEqual(r1.interruptPayload.toolCallId, callId);

      const pausedRec = toolExecutionJournal.getByCallId(callId);
      assert.ok(pausedRec);
      assert.strictEqual(pausedRec!.status, 'awaiting_approval');
      assert.strictEqual(pausedRec!.interruptId, r1.interruptId);

      const r2 = await runner.run(sess, '/approve once');
      assert.ok(r2.output.includes('Done.'));

      const doneRec = toolExecutionJournal.getByCallId(callId);
      assert.ok(doneRec);
      assert.strictEqual(doneRec!.status, 'succeeded');
      assert.strictEqual(doneRec!.interruptId, r1.interruptId);
      assert.strictEqual(doneRec!.approvalScope, 'once');
      assert.ok(r1.interruptId);
      assert.strictEqual(toolExecutionJournal.getByInterruptId(r1.interruptId!)?.toolCallId, callId);
      console.log('  ✅ 3. HITL approval lifecycle linkage verified');
    } finally {
      approvalGrantManager.setMode('auto', sess, true);
      approvalGrantManager.clearGrants(sess);
      harness.execute = originalExecute;
    }
  }

  // 4. HITL rejection lifecycle (pause -> reject -> rejected under SAME toolCallId)
  {
    const originalExecute = harness.execute;
    const sess: any = await runner.initialize();
    sess.sessionId = `tei-hitl-reject-${Date.now()}`;
    sess.id = sess.sessionId;
    sess.history = [];
    sess.profileHistories = {};
    sess.interrupted = null;
    sess.metadata = { isTest: true };
    runner.switchProfile(sess, 'developer');
    sess.history = [];
    sess.profileHistories = {};
    approvalGrantManager.setMode('auto', sess, true);
    approvalGrantManager.clearGrants(sess);

    const callId = `req-hitl-rej-${Date.now()}`;
    let step = 0;
    harness.execute = async () => {
      step++;
      if (step === 1) {
        return `<agent_response><tool_call><request_id>${callId}</request_id><skill>shell</skill><skillName>executeCommandAsync</skillName><args>{"command":"node -v"}</args></tool_call></agent_response>`;
      }
      return `<agent_response><final_response>Rejected acknowledged.</final_response></agent_response>`;
    };

    try {
      const r1 = await runner.run(sess, 'Check node version again');
      assert.strictEqual(r1.interrupted, true);
      assert.strictEqual(toolExecutionJournal.getByCallId(callId)?.status, 'awaiting_approval');

      await runner.run(sess, '/reject not needed');
      const rejRec = toolExecutionJournal.getByCallId(callId);
      assert.ok(rejRec);
      assert.strictEqual(rejRec!.status, 'rejected');
      assert.strictEqual(rejRec!.interruptId, r1.interruptId);
      console.log('  ✅ 4. HITL rejection lifecycle linkage verified');
    } finally {
      approvalGrantManager.setMode('auto', sess, true);
      approvalGrantManager.clearGrants(sess);
      harness.execute = originalExecute;
    }
  }

  // 5. Hardline block records status='blocked' under canonical toolCallId
  {
    const blockId = `req-hardline-${Date.now()}`;
    const res = await responseDispatcher.handleToolCall(
      {
        tool_call: {
          request_id: blockId,
          skill: 'shell',
          skillName: 'executeCommandAsync',
          args: { command: 'rm -rf /' },
        },
      },
      '',
      {
        session: {
          sessionId: `tei-block-${Date.now()}`,
          profile: { profileId: 'developer' },
          context: { role: 'developer', layer: { user_answer: 'bad' } },
          history: [],
        } as any,
        currentInput: 'bad',
        currentHistory: [],
        stats: { apiCalls: 1, tokens: 10 },
        iteration: 0,
        maxIterations: 5,
        onProgress: null,
        modelOverride: null,
        toolGuardrailTracker: { lastSignature: '', failureStreak: 0 },
      },
      async () => {
        throw new Error('Must never execute hardline blocked command');
      },
      () => false,
      (s) => s
    );
    assert.strictEqual(res.action, 'continue');
    assert.strictEqual((res.nextInput as any).toolResults[0].request_id, blockId);
    const blockedRec = toolExecutionJournal.getByCallId(blockId);
    assert.ok(blockedRec);
    assert.strictEqual(blockedRec!.status, 'blocked');
    console.log('  ✅ 5. Hardline block journal linkage verified');
  }

  console.log('\n🎉 ALL P1 TOOL EXECUTION IDENTITY CHECKS PASSED!\n');
}

runTests().catch((err) => {
  console.error('❌ P1 Tool Execution Identity Suite failed:', err);
  process.exit(1);
});
