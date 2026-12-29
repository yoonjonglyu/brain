// tests/core/receipts-and-token-meter.test.ts
// RedMonk 2027 Stage 2 Verification: Execution Receipts & Live Token Meter
// Covers: additive SQLite migration, shell exit_code & touched_files extraction,
// receipt aggregation & formatting, /receipt slash commands, and /status Token Meter line.

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import runner from '../../src/core/engine/runner.js';
import toolExecutionJournal, {
  ToolExecutionJournal,
  extractShellExitCode,
  extractTouchedFiles,
} from '../../src/infra/tool-execution-journal.js';
import {
  buildExecutionReceipt,
  formatTokenMeterLine,
  formatReceiptCompactFooter,
  formatReceiptMarkdown,
  type TurnTokenMeter,
} from '../../src/infra/execution-receipt.js';

async function runTests() {
  console.log('🧪 [Stage 2 Receipts & Token Meter Suite] Starting verification...\n');

  // 1. Legacy schema additive migration (exit_code, touched_files, policy_decision, actor_id)
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-receipt-mig-'));
    const dbPath = path.join(tmpDir, 'tool_executions.db');
    try {
      const legacy = new Database(dbPath);
      legacy.exec(`
        CREATE TABLE tool_executions (
          tool_call_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          iteration INTEGER NOT NULL DEFAULT 0,
          skill TEXT NOT NULL,
          skill_name TEXT NOT NULL,
          args_hash TEXT NOT NULL,
          args_preview TEXT DEFAULT '',
          risk_tier INTEGER DEFAULT 1,
          status TEXT NOT NULL,
          attempt INTEGER NOT NULL DEFAULT 1,
          parent_call_id TEXT,
          interrupt_id TEXT,
          approval_scope TEXT,
          error TEXT,
          summary TEXT,
          execution_ms INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO tool_executions (
          tool_call_id, session_id, iteration, skill, skill_name,
          args_hash, args_preview, risk_tier, status, attempt,
          created_at, updated_at
        ) VALUES (
          'legacy-1', 'sess-mig', 0, 'shell', 'executeCommandAsync',
          'abc', '{"command":"echo hi"}', 2, 'succeeded', 1,
          '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
        );
      `);
      legacy.close();

      const journal = new ToolExecutionJournal(dbPath);
      const oldRec = journal.getByCallId('legacy-1');
      assert.ok(oldRec, 'Legacy record must remain readable after migration');
      assert.strictEqual(oldRec!.exitCode, null);
      assert.deepStrictEqual(oldRec!.touchedFiles, []);
      assert.strictEqual(oldRec!.policyDecision, null);
      assert.strictEqual(oldRec!.actorId, null);

      journal.recordAttempt({
        toolCallId: 'new-1',
        sessionId: 'sess-mig',
        iteration: 1,
        skill: 'file',
        skillName: 'writeFileAsync',
        args: { filePath: 'src/demo.ts', content: 'ok' },
        riskTier: 3,
        actorId: 'agent-id-alpha',
      });
      journal.markOutcome('new-1', {
        status: 'succeeded',
        touchedFiles: ['src/demo.ts', 'src/demo.ts'],
        policyDecision: 'hitl_approved',
        executionMs: 12,
      });
      const newRec = journal.getByCallId('new-1');
      assert.ok(newRec);
      assert.strictEqual(newRec!.actorId, 'agent-id-alpha');
      assert.strictEqual(newRec!.policyDecision, 'hitl_approved');
      assert.deepStrictEqual(newRec!.touchedFiles, ['src/demo.ts']);

      journal.close();
      console.log('  ✅ 1. Legacy tool_executions additive migration and new fields round-trip verified');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 2. Shell exit code & touched file extraction helpers
  {
    assert.strictEqual(extractShellExitCode('shell', 'executeCommandAsync', 'ok', true), 0);
    assert.strictEqual(extractShellExitCode('shell', 'executeCommandAsync', 'Error (Exit Code 2): fail', false), 2);
    assert.strictEqual(extractShellExitCode('shell', 'executeCommandAsync', 'Execution Error: boom', false), 1);
    assert.strictEqual(extractShellExitCode('file', 'readFileAsync', 'ok', true), null);

    assert.deepStrictEqual(
      extractTouchedFiles('file', 'writeFileAsync', { filePath: 'a.ts' }, true),
      ['a.ts']
    );
    assert.deepStrictEqual(
      extractTouchedFiles('editor', 'patchFileAsync', { path: 'b.ts', targetPath: 'c.ts' }, true),
      ['b.ts', 'c.ts']
    );
    assert.deepStrictEqual(
      extractTouchedFiles('file', 'readFileAsync', { filePath: 'a.ts' }, true),
      []
    );
    assert.deepStrictEqual(
      extractTouchedFiles('file', 'writeFileAsync', { filePath: 'a.ts' }, false),
      []
    );
    console.log('  ✅ 2. extractShellExitCode & extractTouchedFiles helpers verified');
  }

  // 3. Receipt aggregation & Token Meter formatting
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-receipt-agg-'));
    const journal = new ToolExecutionJournal(path.join(tmpDir, 'tool_executions.db'));
    try {
      const sid = 'sess-receipt-agg';
      journal.recordAttempt({
        toolCallId: 'rc-test-1',
        sessionId: sid,
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'pnpm test' },
        riskTier: 3,
      });
      journal.markOutcome('rc-test-1', { status: 'failed', exitCode: 1, error: 'Assertion failed', executionMs: 50 });

      journal.recordAttempt({
        toolCallId: 'rc-test-2',
        sessionId: sid,
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'pnpm test' },
        riskTier: 3,
      });
      journal.markOutcome('rc-test-2', { status: 'succeeded', exitCode: 0, summary: 'All passed', executionMs: 65 });

      journal.recordAttempt({
        toolCallId: 'rc-file-1',
        sessionId: sid,
        skill: 'file',
        skillName: 'writeFileAsync',
        args: { filePath: 'src/app.ts' },
        riskTier: 3,
      });
      journal.markOutcome('rc-file-1', { status: 'succeeded', touchedFiles: ['src/app.ts'], executionMs: 10 });

      journal.recordAttempt({
        toolCallId: 'rc-block-1',
        sessionId: sid,
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'rm -rf /' },
        riskTier: 4,
        actorId: 'sub-worker-1',
      });
      journal.markOutcome('rc-block-1', {
        status: 'blocked',
        policyDecision: 'hardline_blocked',
        error: 'Hardline block',
      });

      const meter: TurnTokenMeter = {
        modelId: 'gemini-2.5-pro',
        promptTokens: 4000,
        completionTokens: 500,
        cachedTokens: 1000,
        estimatedUsd: 0.0125,
        contextUsedTokens: 4500,
        contextSoftBudget: 10000,
        updatedAt: new Date().toISOString(),
      };
      const receipt = buildExecutionReceipt({ sessionId: sid, journal, tokenMeter: meter });
      assert.strictEqual(receipt.totalCalls, 4);
      assert.strictEqual(receipt.succeededCount, 2);
      assert.strictEqual(receipt.failedCount, 1);
      assert.strictEqual(receipt.blockedCount, 1);
      assert.strictEqual(receipt.retryCount, 1);
      assert.strictEqual(receipt.commandsRun.length, 3);
      assert.strictEqual(receipt.testsRun.length, 2);
      assert.strictEqual(receipt.boundariesTriggered.length, 1);
      assert.strictEqual(receipt.boundariesTriggered[0].policyDecision, 'hardline_blocked');
      assert.strictEqual(receipt.boundariesTriggered[0].actorId, 'sub-worker-1');
      assert.deepStrictEqual(receipt.filesTouched, ['src/app.ts']);

      const meterLine = formatTokenMeterLine(meter);
      assert.ok(meterLine.includes('4,000 in (25% cached)'));
      assert.ok(meterLine.includes('500 out'));
      assert.ok(meterLine.includes('$0.0125'));
      assert.ok(meterLine.includes('ctx 45%'));
      assert.ok(meterLine.includes('[gemini-2.5-pro]'));

      const footer = formatReceiptCompactFooter(receipt);
      assert.ok(footer.includes('tests 1/2'));
      assert.ok(footer.includes('files 1'));
      assert.ok(footer.includes('boundaries 1'));

      const md = formatReceiptMarkdown(receipt);
      assert.ok(md.includes('Execution Receipt'));
      assert.ok(md.includes('Verification / Test Commands'));
      assert.ok(md.includes('Permission & Policy Boundaries'));
      assert.ok(md.includes('hardline_blocked'));
      console.log('  ✅ 3. ExecutionReceipt aggregation, Token Meter, footer & Markdown verified');
    } finally {
      journal.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 4. Slash commands: /receipt, /receipt --json, /receipt call <id>, and /status Token Meter
  {
    const session: any = {
      sessionId: `sess-receipt-cmd-${Date.now()}`,
      context: {
        role: 'developer',
        runtime: {
          lastTurnMeter: {
            modelId: 'test-model',
            promptTokens: 1200,
            completionTokens: 300,
            cachedTokens: 600,
            estimatedUsd: 0.0042,
            contextUsedTokens: 1500,
            contextSoftBudget: 10000,
            updatedAt: new Date().toISOString(),
          },
        },
      },
      history: [],
    };
    const cid1 = `rc-cmd-1-${Date.now()}`;
    const cid2 = `rc-cmd-2-${Date.now()}`;
    toolExecutionJournal.recordAttempt({
      toolCallId: cid1,
      sessionId: session.sessionId,
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: 'node --test foo.test.js' },
      riskTier: 2,
    });
    toolExecutionJournal.markOutcome(cid1, { status: 'failed', exitCode: 1, error: 'boom' });
    toolExecutionJournal.recordAttempt({
      toolCallId: cid2,
      sessionId: session.sessionId,
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: 'node --test foo.test.js' },
      riskTier: 2,
    });
    toolExecutionJournal.markOutcome(cid2, { status: 'succeeded', exitCode: 0, summary: 'pass' });

    const rText = await runner.handleSlashCommand(session, '/receipt');
    assert.ok(rText?.output.includes('Execution Receipt'));
    assert.ok(rText?.output.includes('1,200 in (50% cached)'));
    assert.ok(rText?.output.includes('node --test foo.test.js'));

    const rJson = await runner.handleSlashCommand(session, '/receipt --json');
    assert.ok(rJson);
    const parsed = JSON.parse(rJson!.output);
    assert.strictEqual(parsed.totalCalls, 2);
    assert.strictEqual(parsed.testsRun.length, 2);
    assert.strictEqual(parsed.retryCount, 1);

    const rCall = await runner.handleSlashCommand(session, `/receipt call ${cid2}`);
    assert.ok(rCall?.output.includes('Attempt 1'));
    assert.ok(rCall?.output.includes('Attempt 2'));
    assert.ok(rCall?.output.includes(cid1));
    assert.ok(rCall?.output.includes(cid2));

    const rStatus = await runner.handleSlashCommand(session, '/status');
    assert.ok(rStatus?.output.includes('Token Meter:'));
    assert.ok(rStatus?.output.includes('1,200 in'));
    console.log('  ✅ 4. /receipt, /receipt --json, /receipt call <id> & /status Token Meter verified');
  }

  console.log('\n🎉 ALL Stage 2 Receipts & Token Meter tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
