// tests/core/phase1-demand.test.ts
// Phase 1 Verification: CostLedger + /budget + AnthropicProvider + Ollama Auto-Detect + Checkpoint Diff

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CostLedger, estimateCostUsd } from '../../src/core/budget/cost-ledger.js';
import { CheckpointManager } from '../../src/core/checkpoints/checkpoint-manager.js';
import { createModelProvider } from '../../src/models/provider-registry.js';
import modelManager from '../../src/models/index.js';
import runner from '../../src/core/engine/runner.js';

async function run() {
  console.log('🧪 [Phase 1 Test Suite] CostLedger, AnthropicProvider, Ollama Detect & Checkpoint Diff');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-phase1-'));
  const originalFetch = globalThis.fetch;

  try {
    // 1. CostLedger & Budget Guardrails
    const ledgerDb = path.join(tmpRoot, 'budget.db');
    const ledger = new CostLedger(ledgerDb);
    const estZero = estimateCostUsd('ollama/qwen2.5', 50000, 10000);
    assert.strictEqual(estZero, 0, 'Local Ollama model cost must be 0');

    const recorded = ledger.recordUsage({
      modelId: 'claude-3-7-sonnet-latest',
      sessionId: 'sess-1',
      promptTokens: 1_000_000,
      completionTokens: 100_000,
      cachedTokens: 500_000,
    });
    assert(recorded > 2 && recorded < 4, `Expected ~$3.15 recorded cost, got ${recorded}`);

    ledger.setLimit('daily', 1.0, 'pause');
    const pauseGuard = ledger.checkBudgetGuard('claude-3-7-sonnet-latest', ['claude-3-7-sonnet-latest', 'ollama/llama3']);
    assert.strictEqual(pauseGuard.allowed, false);
    assert.strictEqual(pauseGuard.action, 'pause');

    ledger.setAction('downgrade');
    const downgradeGuard = ledger.checkBudgetGuard('claude-3-7-sonnet-latest', ['claude-3-7-sonnet-latest', 'ollama/llama3']);
    assert.strictEqual(downgradeGuard.allowed, true);
    assert.strictEqual(downgradeGuard.downgradeModelId, 'ollama/llama3');

    const summary = ledger.getSummary();
    assert(summary.todayUsd >= recorded);
    assert.strictEqual(summary.byModel[0].modelId, 'claude-3-7-sonnet-latest');
    ledger.close();
    console.log('  ✅ 1. CostLedger SQLite WAL & budget guardrails (warn/downgrade/pause) verified');

    // 2. /budget slash command
    const session = await runner.initialize();
    const budgetStatus = await runner.handleSlashCommand(session, '/budget status');
    assert(budgetStatus && budgetStatus.output.includes('Cost Ledger'));
    const budgetLimitRes = await runner.handleSlashCommand(session, '/budget limit daily 5.5');
    assert(budgetLimitRes && budgetLimitRes.output.includes('$5.50'));
    await runner.handleSlashCommand(session, '/budget limit daily off');
    console.log('  ✅ 2. /budget slash command verified');

    // 3. AnthropicProvider (native fetch + prompt caching + SSE stream)
    let capturedBody: any = null;
    globalThis.fetch = (async (url: string, init?: any) => {
      if (url.endsWith('/v1/messages')) {
        capturedBody = JSON.parse(init.body);
        if (capturedBody.stream) {
          const sse = [
            'data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":40}}}',
            '',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}',
            '',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude!"}}',
            '',
            'data: {"type":"message_delta","usage":{"output_tokens":12}}',
            '',
            'data: [DONE]',
            '',
          ].join('\n');
          const encoder = new TextEncoder();
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(sse));
              controller.close();
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            content: [{ type: 'text', text: 'Anthropic OK' }],
            usage: { input_tokens: 200, output_tokens: 50, cache_read_input_tokens: 150 },
          }),
        } as any;
      }
      if (url.endsWith('/api/tags')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:3b' }] }),
        } as any;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as any;

    const anthropic = createModelProvider('claude', {
      apiKey: 'sk-ant-test',
      modelName: 'claude-3-7-sonnet-latest',
    });
    assert(anthropic, 'Anthropic provider must resolve via claude alias');
    const longSys = 'System instruction '.repeat(80);
    const genRes = await anthropic.generate('Hi', { system: longSys });
    assert.strictEqual(genRes.text, 'Anthropic OK');
    assert.strictEqual(capturedBody.system[0].cache_control.type, 'ephemeral');
    assert.strictEqual(genRes.metrics.tokens.cached, 150);

    let streamed = '';
    const streamRes = await anthropic.generateStream('Stream hi', {}, (chunk: string) => {
      streamed += chunk;
    });
    assert.strictEqual(streamed, 'Hello Claude!');
    assert.strictEqual(streamRes.text, 'Hello Claude!');
    assert.strictEqual(streamRes.metrics.tokens.completion, 12);
    console.log('  ✅ 3. AnthropicProvider (prompt caching + SSE streaming) verified');

    // 3b. Google & OpenAI-compatible cached token telemetry
    const google = createModelProvider('google', {
      apiKey: 'test-gem-key',
      modelName: 'gemini-3.5-flash-lite',
    }) as any;
    assert(google, 'Google provider must resolve');
    google.ai = {
      models: {
        generateContent: async () => ({
          text: 'Gemini OK',
          usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 40, totalTokenCount: 540, cachedContentTokenCount: 320 },
        }),
        generateContentStream: async function* () {
          yield {
            text: 'Gem',
            usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 10, totalTokenCount: 510, cachedContentTokenCount: 300 },
          };
          yield {
            text: '!',
            usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 20, totalTokenCount: 520, cachedContentTokenCount: 300 },
          };
        },
      },
    };
    const gemRes = await google.generate('Hi Gemini', { system: 'Sys' });
    assert.strictEqual(gemRes.metrics.tokens.cached, 320, 'GoogleProvider.generate must map cachedContentTokenCount');
    const gemStreamRes = await google.generateStream('Hi Gemini stream', { system: 'Sys' });
    assert.strictEqual(gemStreamRes.metrics.tokens.cached, 300, 'GoogleProvider.generateStream must map cachedContentTokenCount');

    const openai = createModelProvider('openai', {
      apiKey: 'sk-test-oai',
      modelName: 'gpt-4o-mini',
    }) as any;
    assert(openai, 'OpenAI provider must resolve');
    openai.ai = {
      chat: {
        completions: {
          create: async () => ({
            choices: [{ message: { content: 'OpenAI OK' }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 400,
              completion_tokens: 25,
              total_tokens: 425,
              prompt_tokens_details: { cached_tokens: 256 },
            },
          }),
        },
      },
    };
    const oaiRes = await openai.generate('Hi OpenAI', { system: 'Sys' });
    assert.strictEqual(oaiRes.metrics.tokens.cached, 256, 'OpenAICompatibleProvider.generate must map prompt_tokens_details.cached_tokens');
    console.log('  ✅ 3b. Google & OpenAI cached token telemetry verified');

    // 4. Local Ollama Auto-Detection
    const ollamaModels = await modelManager.discoverLocalOllamaModels('http://127.0.0.1:11434');
    assert.deepStrictEqual(ollamaModels, ['qwen2.5-coder:7b', 'llama3.2:3b']);
    console.log('  ✅ 4. Local Ollama auto-detection verified');

    // 5. CheckpointManager.diffCheckpoint() & rollback
    const wsDir = path.join(tmpRoot, 'ws');
    const cpDir = path.join(tmpRoot, 'checkpoints');
    fs.mkdirSync(wsDir, { recursive: true });
    const targetFile = path.join(wsDir, 'app.ts');
    fs.writeFileSync(targetFile, 'export const v = 1;\n', 'utf8');

    const cpMgr = new CheckpointManager(cpDir);
    const cp = await cpMgr.createCheckpoint(wsDir, 'sess-diff', 1, 'initial-snapshot');
    assert(cp, 'Checkpoint should be created');

    fs.writeFileSync(targetFile, 'export const v = 2;\nexport const extra = true;\n', 'utf8');
    const diffRes = await cpMgr.diffCheckpoint(wsDir, 1);
    assert.strictEqual(diffRes.success, true);
    assert(diffRes.filesChanged.includes('app.ts'));
    assert(diffRes.diff.includes('+export const v = 2;'));

    const rb = await cpMgr.rollback(wsDir, 1);
    assert.strictEqual(rb.success, true);
    assert.strictEqual(fs.readFileSync(targetFile, 'utf8').replace(/\r\n/g, '\n'), 'export const v = 1;\n');
    console.log('  ✅ 5. CheckpointManager.diffCheckpoint() & rollback verified');

    console.log('\n🎉 [Success] Phase 1 verification passed cleanly!');
  } finally {
    globalThis.fetch = originalFetch;
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

run().catch((err) => {
  console.error('❌ Phase 1 test failed:', err);
  process.exit(1);
});
