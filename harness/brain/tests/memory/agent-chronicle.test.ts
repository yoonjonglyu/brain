// tests/memory/agent-chronicle.test.ts
// Verification suite for Agent Chronicle (Factual event & milestone history)

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { agentChronicle, AgentChronicleManager } from '../../src/modules/chronicle/agent-chronicle.js';
import memoryTool from '../../src/agent-tools/memory/index.js';
import runner from '../../src/core/engine/runner.js';

async function runTests() {
  console.log('========================================================');
  console.log('📖 Agent Chronicle (Milestone & Journey History) Verification');
  console.log('========================================================\n');

  const tempFile = path.join(os.tmpdir(), `test-chronicle-${Date.now()}.json`);
  const chronicleManager = new AgentChronicleManager(tempFile);
  const origPath = (agentChronicle as any).filePath;
  (agentChronicle as any).filePath = tempFile;

  try {
    // --- 1. Testing Recording Events & Milestones ---
    console.log('--- 1. Testing Event & Milestone Recording ---');
    const ep1 = chronicleManager.recordEntry({
      event: 'Resolved a large-scale distributed transaction bug in 5 hours',
      outcome: 'Patched timeout handler and idempotency key verification logic',
      roleUsed: 'architect',
      significance: 'milestone',
      tags: ['debug', 'concurrency', 'trust'],
    });

    assert.strictEqual(ep1.significance, 'milestone');
    assert.strictEqual(ep1.roleUsed, 'architect');
    assert.ok(ep1.id.startsWith('ego-'));

    const ep2 = chronicleManager.recordEntry({
      event: 'Discussed code conventions with the user',
      outcome: 'Finalized linter rules based on Airbnb style guide',
      roleUsed: 'developer',
      significance: 'general',
      tags: ['craftsmanship', 'refactor'],
    });

    const chronicle = chronicleManager.getChronicle();
    assert.strictEqual(chronicle.episodes.length, 2);
    assert.strictEqual(chronicle.episodes[0].event, 'Resolved a large-scale distributed transaction bug in 5 hours');
    assert.strictEqual(chronicle.episodes[1].event, 'Discussed code conventions with the user');

    console.log('  ✔ Factual episodes recorded cleanly across roles');
    console.log(`     • Total episodes: ${chronicle.episodes.length}`);

    // --- 2. Testing Zero-Prompt Self-Awareness Anchor ---
    console.log('\n--- 2. Testing Zero-Prompt Self-Awareness Anchor ---');
    const anchor = chronicleManager.getSelfAwarenessAnchor();
    console.log(`     • Anchor: ${anchor}`);
    console.log(`     • Length: ${anchor.length} characters (~${Math.ceil(anchor.length / 4)} tokens)`);

    assert.ok(anchor.includes('<agent_chronicle'));
    assert.ok(anchor.includes('entries="2"'));
    assert.ok(anchor.includes('memory.recallChronicleAsync'), 'Anchor must reference exact tool name memory.recallChronicleAsync');
    assert.ok(anchor.length < 200, 'Anchor must be ultra-lightweight (< 200 chars / ~50 tokens)');
    console.log('  ✔ Zero-prompt anchor strictly capped and descriptive');

    // --- 3. Testing Semantic & Significance Recall ---
    console.log('\n--- 3. Testing Semantic & Significance Recall ---');
    const milestones = chronicleManager.recallChronicle('', { significance: 'milestone' });
    assert.strictEqual(milestones.length, 1);
    assert.strictEqual(milestones[0].event, 'Resolved a large-scale distributed transaction bug in 5 hours');

    const queryResults = chronicleManager.recallChronicle('conventions linter');
    assert.ok(queryResults.length >= 1);
    assert.ok(queryResults[0]!.outcome!.includes('Finalized linter rules'));

    const unmatchedResults = chronicleManager.recallChronicle('nonexistent_quantum_banana_999');
    assert.strictEqual(unmatchedResults.length, 0, 'Unmatched query must return 0 chronicle entries instead of unrelated items');
    console.log('  ✔ Semantic query search, zero-match filtering, and significance filtering verified');

    // --- 4. Testing Memory Agent Tool Integration ---
    console.log('\n--- 4. Testing Memory Agent Tool Integration ---');

    const toolRecordRes = await memoryTool.recordChronicleAsync(
      'Completed first successful deployment together with the user',
      'Built Docker container and succeeded Kubernetes deployment',
      {
        roleUsed: 'developer',
        significance: 'milestone',
      }
    );

    assert.strictEqual(toolRecordRes.success, true);

    const toolRecallRes = await memoryTool.recallChronicleAsync('Kubernetes deployment');
    assert.strictEqual(toolRecallRes.success, true);
    assert.ok(toolRecallRes.episodes.length > 0);
    assert.ok(toolRecallRes.episodes[0].outcome.includes('Kubernetes deployment'));
    console.log('  ✔ Agent tool recordChronicleAsync and recallChronicleAsync verified');

    // --- 5. Testing Runner /chronicle Slash Command ---
    console.log('\n--- 5. Testing Runner /chronicle Slash Command ---');
    const mockSession: any = {
      profile: { profileId: 'developer' },
      history: [],
      context: {},
    };

    const addCmdRes = await runner.handleSlashCommand(
      mockSession,
      '/chronicle add Refactoring complete | Successfully optimized into a compact, solid architecture'
    );
    assert.ok(addCmdRes!.output.includes('[Agent Chronicle Recorded]'));

    const listCmdRes = await runner.handleSlashCommand(mockSession, '/chronicle');
    assert.ok(listCmdRes!.output.includes('Agent Chronicle'));
    assert.ok(listCmdRes!.output.includes('Total Episodes'));
    console.log('  ✔ Runner /chronicle add and list commands verified');

    // --- 6. Verify autoReflect strips unclosed CDATA and XML wrappers ---
    const reflected = chronicleManager.autoReflect({
      taskPrompt: 'Inspect <tag>search pipeline</tag>',
      output: '<![CDATA[\nClean explanation without raw CDATA leakage',
      roleUsed: 'developer',
      toolCalls: [],
      success: true,
    });
    assert.ok(reflected);
    assert.ok(!reflected!.outcome!.includes('<![CDATA['), 'autoReflect outcome must not retain raw <![CDATA[ markers');
    assert.ok(!reflected!.outcome!.includes(']]>'), 'autoReflect outcome must not retain raw ]]> markers');
    assert.ok(reflected!.outcome!.includes('Clean explanation'));
    console.log('  ✔ autoReflect strips unclosed CDATA & XML tags cleanly');

  } finally {
    chronicleManager.close();
    agentChronicle.close();
    (agentChronicle as any).filePath = origPath;
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
      const dbFile = tempFile.replace(/\.json$/, '.db');
      if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
      const walFile = `${dbFile}-wal`;
      if (fs.existsSync(walFile)) fs.unlinkSync(walFile);
      const shmFile = `${dbFile}-shm`;
      if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
    } catch (_) {}
  }

  console.log('\n========================================================');
  console.log('🎉 ALL AGENT CHRONICLE TESTS PASSED CLEANLY (5/5)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
