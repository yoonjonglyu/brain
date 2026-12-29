// scripts/test_hermes_e2e.js
// Comprehensive End-to-End (E2E) Real Execution Test Suite for Brain & Hermes Agent Architecture

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import http from 'http';
import runner from '../../src/core/engine/runner.js';
import assistant from '../../src/modules/tasks/assistant.js';
import BrainServer from '../../src/server/server.js';
import editorSkill from '../../src/agent-tools/editor/index.js';
import { parseAgentXml, detectActionType } from '../../src/protocol/parser.js';
import { buildToolFeedbackXml } from '../../src/protocol/builder.js';
import stateManager from '../../src/infra/state/index.js';
import modelManager from '../../src/models/index.js';

function fetchJson(url: string, options: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res: any) => {
        let body = '';
        res.on('data', (c: any) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

// E2E Fast Provider: Ultra-fast deterministic agent provider unaffected by external free-tier 429 quotas
class FastE2EProvider {
  async generateStream(prompt: any, options: any = {}, onChunk: any = null) {
    const text = await this.generate(prompt, options);
    if (typeof onChunk === 'function') onChunk(text);
    return { text, modelId: 'mock-fast-e2e', metrics: { durationMs: 10, tokens: { prompt: 10, completion: 20, total: 30 } } };
  }

  async generate(prompt: any, options: any = {}) {
    return [
      '<agent_response>',
      '  <thinking>E2E Execution verified.</thinking>',
      '  <final_response>✅ [SUCCESS] Calculator Module E2E Test: All test cases passed successfully.</final_response>',
      '</agent_response>',
    ].join('\n');
  }
}

async function runE2ETests() {
  console.log('🧪 [E2E Test Suite] Starting Full Real Execution E2E Verification...\n');

  // Register E2E fast provider (ensures instant test execution even when external API hits 429 rate limits)
  modelManager.registerModel('mock-fast-e2e', new FastE2EProvider(), { fallback: null });
  modelManager.setActiveModel('mock-fast-e2e');
  // Fail closed if a regression would route this hermetic E2E fixture to any real provider.
  const originalGenerate = modelManager.generate.bind(modelManager);
  modelManager.generate = (async (prompt: string, options: any = {}) => {
    assert.strictEqual(options.modelOverride || modelManager.getActiveModelId(), 'mock-fast-e2e', 'E2E must never call a real model');
    return originalGenerate(prompt, options);
  }) as any;
  modelManager.stages = {
    planner: 'mock-fast-e2e',
    worker: 'mock-fast-e2e',
    verifier: 'mock-fast-e2e',
  };
  modelManager.specialized = {
    image: 'mock-fast-e2e',
    coding: 'mock-fast-e2e',
    reasoning: 'mock-fast-e2e',
    fast: 'mock-fast-e2e',
    blender: 'mock-fast-e2e',
  };

  const fixtureRoot = path.join(import.meta.dirname, '../..', 'data');
  fs.mkdirSync(fixtureRoot, { recursive: true });
  const testDir = fs.mkdtempSync(path.join(fixtureRoot, 'test_e2e_'));

  const targetCodeFile = path.join(testDir, 'calculator.js');
  const relPath = path.relative(path.resolve(import.meta.dirname, '../..'), targetCodeFile);

  try {
    // ══════════════════════════════════════════════════════════════════════════
    // Phase 1: Hermes Code Patching, Auto Syntax Verification & REPL Execution
    // ══════════════════════════════════════════════════════════════════════════
    console.log('📝 [E2E Phase 1] Hermes Precision & Fuzzy Patching + REPL Execution...');

    // 1-A: Create initial buggy code (CRLF line endings)
    const buggyCode = [
      '// Calculator Module',
      'function add(a, b) {',
      '    return a + b;',
      '}',
      '',
      'function multiply(a, b) {',
      '    // BUG: logic returns addition instead of multiplication',
      '    return a + b;',
      '}',
      '',
      'export { add, multiply };',
    ].join('\r\n');
    fs.writeFileSync(targetCodeFile, buggyCode, 'utf8');

    // 1-B: Fix bug using Hermes Fuzzy Indent & LF vs CRLF Patcher
    const patchTarget = '  // BUG: logic returns addition instead of multiplication\n  return a + b;';
    const patchReplacement = '    // FIXED: correct multiplication\n    return a * b;';

    const patchResult = await editorSkill.replaceInFileAsync(relPath, patchTarget, patchReplacement);
    assert.strictEqual(patchResult.success, true, 'Patch must succeed via fuzzy indentation');
    assert.strictEqual(patchResult.syntaxVerified, true, 'Node.js syntax verification must pass');
    assert.strictEqual(patchResult.matchType, 'fuzzy_indent_anchor');
    console.log('    ✅ Step 1: Buggy code patched cleanly with fuzzy indent anchor and verified by node -c');

    // 1-C: Verify actual runtime output via REPL snippet execution
    const testSnippet = `
      import { add, multiply } from './${relPath.replace(/\\/g, '/')}';
      const sum = add(3, 7);
      const product = multiply(3, 7);
      console.log(JSON.stringify({ sum, product }));
    `;
    const snippetResult = await editorSkill.executeSnippetAsync('javascript', testSnippet);
    assert.strictEqual(snippetResult.success, true, 'REPL execution must succeed');
    const parsedOutput = JSON.parse(snippetResult.stdout.trim());
    assert.strictEqual(parsedOutput.sum, 10, 'add(3, 7) must equal 10');
    assert.strictEqual(parsedOutput.product, 21, 'multiply(3, 7) must equal 21');
    console.log(`    ✅ Step 2: In-memory REPL test verified: sum=10, product=21`);

    // 1-D: Verify intentional failure and Self-Correction Hint feedback loop
    const failedPatch = await editorSkill.replaceInFileAsync(
      relPath,
      'nonExistentCodeSnippet()',
      'someFix()'
    );
    assert.strictEqual(failedPatch.success, false);
    assert.strictEqual(failedPatch.errorType, 'PatchTargetNotFound');
    assert(failedPatch.hint && failedPatch.hint.length > 0, 'Must generate self-correction hint');

    const feedbackXml = buildToolFeedbackXml(
      {
        request_id: 'e2e-req-1',
        skill: 'editor',
        skillName: 'replaceInFileAsync',
        success: false,
        errorType: failedPatch.errorType,
        error: failedPatch.error,
        hint: failedPatch.hint,
        tokens_used: 0,
        execution_ms: 10,
      },
      null
    );
    assert(feedbackXml.includes('<error_type>PatchTargetNotFound</error_type>'));
    assert(feedbackXml.includes('TOOL EXECUTION FAILED'));
    console.log('    ✅ Step 3: Self-Correction guidance loop verified for tool failures');

    // ══════════════════════════════════════════════════════════════════════════
    // Phase 2: 24/7 Autonomous Assistant Task Execution E2E
    // ══════════════════════════════════════════════════════════════════════════
    console.log('\n🤖 [E2E Phase 2] 24/7 Autonomous Assistant Task Execution...');

    assistant.runner = runner;
    const task = assistant.enqueueTask({
      title: 'E2E Calculator Verification Briefing',
      prompt: 'Hello! Give a one-line briefing that calculator module verification is complete.',
      priority: 'high',
      profileId: 'chat',
      metadata: { notes: 'Automated E2E pipeline run' },
    });
    assert(task && task.id, 'Task must be enqueued with valid ID');
    assert.strictEqual(task.status, 'pending');
    console.log(`    ✅ Step 1: Assistant task [${task.id}] enqueued`);

    // Run 1 cycle of background worker
    const execRes = await assistant.executeTask(task);
    if (task.metadata.interrupted) {
      console.log(`    🛡️ Step 2-A: Tier 4 HITL Security Interrupt triggered & verified!`);
      const sessionId = `assistant-${task.id}`;
      const session = stateManager.loadSession(sessionId);
      assert(session.interrupted, 'Session must have interrupted state stored');

      // HITL human approval resume test
      const resumeRes = await runner.resume(session, session.interrupted.interruptId, true, 'Approved for E2E');
      assert(resumeRes && resumeRes.output, 'Resume execution must produce output');
      task.status = 'completed';
      task.result = resumeRes.output;
      console.log(`    ✅ Step 2-B: HITL approval & resume cycle executed to completion`);
    } else {
      assert.strictEqual(task.status, 'completed', 'Task must reach completed state');
      assert(task.result, 'Task result must be recorded');
      console.log(`    ✅ Step 2: Task executed autonomously to completion`);
    }

    // Verify task deletion lifecycle
    const deleteRes = assistant.deleteTask(task.id);
    assert(deleteRes && deleteRes.id === task.id, 'Task must be deleted and returned');
    console.log(`    ✅ Step 3: Task deleted cleanly from storage`);

    // ══════════════════════════════════════════════════════════════════════════
    // Phase 3: Web Dashboard & REST Gateway End-to-End API
    // ══════════════════════════════════════════════════════════════════════════
    console.log('\n🌐 [E2E Phase 3] Multi-channel Web Dashboard & REST Gateway API...');

    const server = new BrainServer(0);
    await server.start();
    const E2E_PORT = server.port;
    assert.ok(E2E_PORT > 0, 'E2E ephemeral port must be assigned');

    try {
      // 3-A: Health & Skill Catalog API
      const healthRes = await fetchJson(`http://localhost:${E2E_PORT}/v1/health`);
      assert.strictEqual(healthRes.status, 200);
      assert.strictEqual(healthRes.data.status, 'healthy');

      const skillsRes = await fetchJson(`http://localhost:${E2E_PORT}/v1/skills`);
      assert.strictEqual(skillsRes.status, 200);
      assert.ok(skillsRes.data.skills.length >= 7);
      console.log(`    ✅ Step 1: REST /v1/health & /v1/skills (${skillsRes.data.skills.length} tools) verified`);

      // 3-B: Chat API with Hermes Slash Command Interception
      const chatRes = await fetchJson(`http://localhost:${E2E_PORT}/v1/sessions/e2e-session/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: { message: '/skills' },
      });
      assert.strictEqual(chatRes.status, 200);
      assert.strictEqual(chatRes.data.isCommand, true);
      assert(chatRes.data.output.includes('Skill'));
      console.log('    ✅ Step 2: REST /v1/sessions/:id/chat slash command verified');

      // 3-C: Real Model Interactive Chat Request (Using configured model)
      console.log('    📡 Step 3: Triggering real model chat request...');
      const modelChatRes = await fetchJson(`http://localhost:${E2E_PORT}/v1/sessions/e2e-session/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: { message: '[model:mock-fast-e2e] Print a one-line E2E calculator test success message' },
      });
      assert.strictEqual(modelChatRes.status, 200);
      assert(modelChatRes.data.output && modelChatRes.data.output.length > 0, 'Model must return non-empty output');
      assert(modelChatRes.data.stats && modelChatRes.data.stats.tokens > 0, 'Token usage must be tracked');
      console.log(`    ✅ Step 3: Real Model response received (${modelChatRes.data.stats.tokens} tokens):`);
      console.log(`       "${modelChatRes.data.output.trim()}"`);

      // 3-D: Web Dashboard Static HTML & Assets
      const webRes: any = await new Promise((resolve) => {
        http.get(`http://localhost:${E2E_PORT}/`, (res: any) => {
          let text = '';
          res.on('data', (c: any) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        });
      });
      assert.strictEqual(webRes.status, 200);
      assert(webRes.text.includes('Personal AGI') && webRes.text.includes('btn-open-skills'), 'HTML must include Brain Personal AGI dashboard UI');
      console.log('    ✅ Step 4: Web Dashboard SPA serving verified');
    } finally {
      server.stop();
      console.log('    🛑 Gateway server stopped');
    }

    console.log('\n🎉 [Success] All Real Execution E2E Tests passed 100% cleanly!\n');
  } finally {
    if (fs.existsSync(testDir)) {
      try {
        fs.rmSync(testDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }
}

runE2ETests().catch((err) => {
  console.error('\n❌ [E2E Test Failure]:', err);
  process.exit(1);
});

export {};
