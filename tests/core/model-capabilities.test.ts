// tests/core/model-capabilities.test.ts
// Verifies Capability-Driven Compact Model Slimming, GoogleProvider Runtime Fallback & Fixed Cron ArgAliases

import assert from 'assert';
import { resolveModelCapabilities } from '../../src/models/capabilities';
import GoogleProvider from '../../src/models/providers/google';
import promptBook from '../../src/prompts';
import agentTools from '../../src/agent-tools';

async function run() {
  console.log('🧪 [Model Capabilities Test Suite] Testing Capability-Driven Architecture...');

  // 1. Model-name agnostic capability resolution
  const localSmall = resolveModelCapabilities({
    endpoint: 'ollama',
    modelName: 'qwen2.5:7b',
    contextWindow: 32768,
    tier: 2,
  });
  assert.strictEqual(localSmall.capacityClass, 'compact');
  assert.strictEqual(localSmall.compactPromptMode, true);
  assert.strictEqual(localSmall.timeoutMs, 45000);

  const constrainedTpm = resolveModelCapabilities({
    endpoint: 'openai',
    modelName: 'custom-mini-model',
    tier: 1,
    contextWindow: 128000,
    capabilities: { tpmLimit: 16000 },
  });
  assert.strictEqual(constrainedTpm.capacityClass, 'compact', 'Low TPM limit must classify model as compact regardless of name');
  assert.strictEqual(constrainedTpm.compactPromptMode, true);

  const flagship = resolveModelCapabilities({
    endpoint: 'anthropic',
    modelName: 'claude-sonnet-4',
    tier: 1,
    contextWindow: 200000,
  });
  assert.strictEqual(flagship.capacityClass, 'flagship');
  assert.strictEqual(flagship.compactPromptMode, false);
  console.log('  ✅ 1. Name-agnostic ModelCapabilities classification (compact vs flagship) verified');

  // 2. Compact Prompt Pre-Slimming & Multi-Gateway Runtime Env
  const slackSession: any = {
    sessionId: 'slack-C_COMPACT',
    context: {
      role: 'developer',
      template: 'code-edit',
      gateway: { platform: 'slack', targetId: 'C_COMPACT' },
      tools: ['file', 'editor', 'shell', 'git', 'cron', 'task'],
      skills: ['file', 'editor', 'shell', 'git', 'cron', 'task'],
    },
  };

  const fullPrompt = promptBook.compose('developer', 'code-edit', ['agent'], '크론 목록 조회해줘', {
    session: slackSession,
    iteration: 0,
    modelCapabilities: flagship,
  });
  const compactPrompt = promptBook.compose('developer', 'code-edit', ['agent'], '크론 목록 조회해줘', {
    session: slackSession,
    iteration: 0,
    modelCapabilities: constrainedTpm,
  });

  assert(
    compactPrompt.system.length < fullPrompt.system.length,
    `Compact system prompt (${compactPrompt.system.length}) must be smaller than flagship (${fullPrompt.system.length})`
  );
  assert(
    compactPrompt.system.includes('default_deliver="slack:C_COMPACT"'),
    'runtime_environment must reflect dynamic Slack default_deliver'
  );
  console.log(
    `  ✅ 2. Pre-slimmed compact prompt verified (${fullPrompt.system.length} chars -> ${compactPrompt.system.length} chars)`
  );

  // 3. GoogleProvider runtime systemInstruction fallback (no hardcoded gemma string)
  const gp = new GoogleProvider({
    modelName: 'some-open-model-xyz',
    tier: 2,
    capabilities: { capacityClass: 'compact', maxRetries: 1, timeoutMs: 45000 },
  });
  assert.strictEqual(gp.capabilities.timeoutMs, 45000);
  let callCount = 0;
  gp.ai = {
    models: {
      generateContent: async (req: any) => {
        callCount++;
        if (callCount === 1) {
          assert(req.config.systemInstruction, 'First call should try systemInstruction when enabled');
          throw new Error('400 INVALID_ARGUMENT: Developer instruction is not enabled for this model');
        }
        assert.strictEqual(req.config.systemInstruction, undefined, 'Fallback retry must inline system into prompt');
        assert(String(req.contents[0]).includes('SYS_GUIDE'), 'Merged contents must retain system guide');
        return { text: 'OK_AFTER_FALLBACK', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } };
      },
    },
  };
  const gpRes = await gp.generate('USER_Q', { system: 'SYS_GUIDE' });
  assert.strictEqual(gpRes.text, 'OK_AFTER_FALLBACK');
  assert.strictEqual(callCount, 2);
  console.log('  ✅ 3. GoogleProvider dynamic systemInstruction fallback & realistic timeout verified');

  // 4. Fixed cron argAliases (jobId / id / cronId -> idOrName, cronExpression -> schedule)
  const cronModule = require('../../src/agent-tools/cron');
  const origTrigger = cronModule.triggerCronJobAsync;
  let receivedIdOrName: any = null;
  (agentTools as any).cron.execute.triggerCronJobAsync = async (idOrName: string) => {
    receivedIdOrName = idOrName;
    return { success: true, idOrName };
  };
  try {
    await agentTools.run('cron', 'triggerCronJobAsync', { jobId: 'cron-alias-123' });
    assert.strictEqual(receivedIdOrName, 'cron-alias-123', 'jobId alias must resolve to idOrName');
    await agentTools.run('cron', 'triggerCronJobAsync', { cronId: 'cron-alias-456' });
    assert.strictEqual(receivedIdOrName, 'cron-alias-456', 'cronId alias must resolve to idOrName');
  } finally {
    (agentTools as any).cron.execute.triggerCronJobAsync = origTrigger;
  }
  console.log('  ✅ 4. Forward cron argAliases (jobId/cronId -> idOrName) verified');

  console.log('\n🎉 [Success] Model capabilities & compact-model architecture suite passed cleanly!');
}

run().catch((err) => {
  console.error('❌ Model capabilities test failed:', err);
  process.exit(1);
});
