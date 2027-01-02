// tests/core/model-capabilities.test.ts
// Verifies Capability-Driven Compact Model Slimming, GoogleProvider Runtime Fallback & Fixed Cron ArgAliases

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveModelCapabilities } from '../../src/models/capabilities.js';
import { isPermanentModelError } from '../../src/models/providers/base.js';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import GoogleProvider from '../../src/models/providers/google.js';
import OpenAIProvider from '../../src/models/providers/openai.js';
import NvidiaProvider from '../../src/models/providers/nvidia.js';
import AnthropicProvider from '../../src/models/providers/anthropic.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { DEFAULT_SAFETY_FALLBACK_CHAIN } from '../../src/models/defaults.js';
import modelManager from '../../src/models/index.js';
import { CostLedger, estimateCostUsd } from '../../src/core/budget/cost-ledger.js';
import { modelHandler } from '../../src/commands/model.js';
import promptBook from '../../src/prompts/index.js';
import agentTools from '../../src/agent-tools/index.js';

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
  assert.strictEqual(localSmall.timeoutMs, 120000);

  const localSmallHighCtx = resolveModelCapabilities({
    endpoint: 'ollama',
    modelName: 'qwen3.5:4b',
    contextWindow: 262144,
    parameterCountB: 4.2,
    tier: 3,
  });
  assert.strictEqual(localSmallHighCtx.capacityClass, 'compact');
  assert.strictEqual(localSmallHighCtx.compactPromptMode, true);
  assert.strictEqual(localSmallHighCtx.timeoutMs, 120000);

  const localLargeCapable = resolveModelCapabilities({
    endpoint: 'ollama',
    modelName: 'muse-glimmer-1.5:30b',
    contextWindow: 1048576,
    parameterCountB: 29.6,
    tier: 2,
  });
  assert.strictEqual(localLargeCapable.capacityClass, 'standard');
  assert.strictEqual(localLargeCapable.compactPromptMode, false);
  assert.strictEqual(localLargeCapable.timeoutMs, 120000);

  const constrainedTpm = resolveModelCapabilities({
    endpoint: 'openai',
    modelName: 'custom-mini-model',
    tier: 1,
    contextWindow: 128000,
    capabilities: { tpmLimit: 16000 },
  });
  assert.strictEqual(constrainedTpm.capacityClass, 'compact', 'Low TPM limit must classify model as compact regardless of name');
  assert.strictEqual(constrainedTpm.compactPromptMode, true);
  assert.strictEqual(constrainedTpm.timeoutMs, 45000);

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

  const fullPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'list scheduled cron jobs', {
    session: slackSession,
    iteration: 0,
    modelCapabilities: flagship,
  });
  const compactPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'list scheduled cron jobs', {
    session: slackSession,
    iteration: 0,
    modelCapabilities: constrainedTpm,
  });

  assert(
    (compactPrompt.system + compactPrompt.user).length < (fullPrompt.system + fullPrompt.user).length,
    `Compact total prompt (${(compactPrompt.system + compactPrompt.user).length}) must be smaller than flagship (${(fullPrompt.system + fullPrompt.user).length})`
  );
  assert(
    compactPrompt.user.includes('default_deliver="slack:C_COMPACT"'),
    'runtime_environment must reflect dynamic Slack default_deliver'
  );
  console.log(
    `  ✅ 2. Pre-slimmed compact prompt verified (${(fullPrompt.system + fullPrompt.user).length} chars -> ${(compactPrompt.system + compactPrompt.user).length} chars)`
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
  const cronModule = await import('../../src/agent-tools/cron/index.js');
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

  // 5. Global defaults & config-driven TPM / pricing / /model set + info commands
  const withGlobalDefaults = resolveModelCapabilities(
    { endpoint: 'openai', modelName: 'custom-compact', contextWindow: 32768 },
    { compactTimeoutMs: 52000, compactMaxRetries: 3, compactHistoryBudgetFloor: 1111 }
  );
  assert.strictEqual(withGlobalDefaults.timeoutMs, 52000);
  assert.strictEqual(withGlobalDefaults.maxRetries, 3);
  assert.strictEqual(withGlobalDefaults.historyBudgetFloor, 1111);

  const testModelId = 'test-custom-meta';
  modelManager.models.set(testModelId, { generate: async () => 'ok' });
  modelManager.modelSettings[testModelId] = {
    modelName: 'test-custom-model',
    tier: 2,
    contextWindow: 128000,
    pricing: { inputPer1M: 0.01, outputPer1M: 0.02 },
  };
  const expModelId = 'test-expensive-meta';
  modelManager.models.set(expModelId, { generate: async () => 'ok' });
  modelManager.modelSettings[expModelId] = {
    modelName: 'test-expensive-model',
    tier: 1,
    contextWindow: 256000,
    pricing: { inputPer1M: 12, outputPer1M: 36 },
  };
  try {
    // No hardcoded gemma-4 string: unlimited without tpmLimit, enforced once tpmLimit is configured
    assert.strictEqual(modelManager.isTpmQuotaExceeded(testModelId, 50000), false);
    modelManager.updateModelSettings(testModelId, 'capabilities.tpmLimit', 1000);
    modelManager.recordTpmUsage(testModelId, 900);
    assert.strictEqual(modelManager.isTpmQuotaExceeded(testModelId, 200), true);

    // /model set + /model info
    const setRes = await modelHandler.execute(
      ['set', testModelId, 'capabilities.supportsSystemInstruction', 'false'],
      { rawInput: '/model set', session: {}, runner: {} } as any
    );
    assert(setRes && setRes.output.includes('sysInstr=false'), 'Expected /model set output to reflect sysInstr=false');
    const infoRes = await modelHandler.execute(
      ['info', testModelId],
      { rawInput: '/model info', session: {}, runner: {} } as any
    );
    assert(infoRes && infoRes.output.includes('Capabilities:'), 'Expected /model info output to display Capabilities');

    // CostLedger uses live ModelManager metadata pricing & metadata-driven downgrade sorting
    const customCost = estimateCostUsd(testModelId, 1_000_000, 1_000_000);
    assert(Math.abs(customCost - 0.03) < 1e-6, `Expected registry pricing cost ~0.03, got ${customCost}`);

    const tmpDb = path.join(os.tmpdir(), `brain-step2-ledger-${Date.now()}.db`);
    const isolatedLedger = new CostLedger(tmpDb);
    isolatedLedger.setLimit('daily', 0.0001, 'downgrade');
    isolatedLedger.recordUsage({ modelId: expModelId, promptTokens: 1000, completionTokens: 1000 });
    try {
      const guard = isolatedLedger.checkBudgetGuard(expModelId, [expModelId, testModelId]);
      assert.strictEqual(guard.allowed, true);
      assert.strictEqual(guard.downgradeModelId, testModelId, 'Downgrade must select cheaper configured model without model-name regex');
    } finally {
      isolatedLedger.close();
      try { fs.unlinkSync(tmpDb); } catch {}
    }
  } finally {
    modelManager.models.delete(testModelId);
    delete modelManager.modelSettings[testModelId];
    modelManager.models.delete(expModelId);
    delete modelManager.modelSettings[expModelId];
    modelManager.tpmPacer.reset();
  }
  console.log('  ✅ 5. Global defaults, dynamic updateModelSettings, /model set & info, CostLedger metadata pricing verified');

  // 6. Unified Provider Interfaces (OpenAI, Nvidia, Anthropic) & FallbackRouter TPM ceiling
  const oai = new OpenAIProvider({
    apiKey: 'sk-custom',
    baseURL: 'https://example.invalid/v1',
    modelName: 'gpt-test',
    capabilities: { capacityClass: 'compact', timeoutMs: 41000, maxRetries: 0 },
  });
  const nv = new NvidiaProvider({
    apiKey: 'nvapi-custom',
    modelName: 'nv-test',
    capabilities: { timeoutMs: 39000 },
  });
  const anth = new AnthropicProvider({
    apiKey: 'anth-custom',
    modelName: 'claude-test',
    capabilities: { capacityClass: 'standard', timeoutMs: 31000, maxRetries: 1 },
  });
  assert.strictEqual(oai.apiKey, 'sk-custom');
  assert.strictEqual(oai.baseURL, 'https://example.invalid/v1');
  assert.strictEqual(oai.capabilities.timeoutMs, 41000);
  assert.strictEqual(typeof oai.generateStream, 'function');
  assert.strictEqual(nv.apiKey, 'nvapi-custom');
  assert.strictEqual(nv.baseURL, 'https://integrate.api.nvidia.com/v1');
  assert.strictEqual(nv.capabilities.timeoutMs, 39000);
  assert.strictEqual(anth.capabilities.timeoutMs, 31000);

  const router = new FallbackRouter();
  const chain = router.buildCandidateChain({
    requestedId: 'tiny-a',
    configuredFallback: 'tiny-b',
    defaultModelId: 'std-c',
    registeredModelIds: ['tiny-a', 'tiny-b', 'std-c', ...DEFAULT_SAFETY_FALLBACK_CHAIN],
    estimatedTokens: 50000,
    normalizeModelId: (id) => id,
    getTpmLimit: (id) => (id.startsWith('tiny-') ? 16000 : 0),
  });
  assert(!chain.includes('tiny-a') && !chain.includes('tiny-b'), 'FallbackRouter must filter hops exceeding configured TPM ceiling');
  assert(chain.includes('std-c'), 'Unlimited candidate should remain in candidate chain');
  console.log('  ✅ 6. Unified OpenAI/Nvidia/Anthropic interfaces & FallbackRouter TPM ceiling verified');

  // 7. Generic Error-Class Quarantine, Dynamic Same-Vendor/Local Fallback & Transient Error Preservation
  assert.strictEqual(isPermanentModelError(new Error("404 model 'foo:32b' not found")), true);
  assert.strictEqual(isPermanentModelError(new Error('410 status code (no body)')), true);
  assert.strictEqual(isPermanentModelError(new Error('401 API_KEY_INVALID')), true);
  assert.strictEqual(isPermanentModelError(new Error('503 Service UNAVAILABLE')), false);
  assert.strictEqual(isPermanentModelError(new Error('Inference timed out after 75000ms')), false);

  const cbPerm = new CircuitBreaker({ maxFailures: 3, cooldownMs: 60000 });
  cbPerm.recordPermanentFailure('dead-ep-model', '410 gone');
  assert.strictEqual(cbPerm.isOpen('dead-ep-model'), true, 'Permanent error must open circuit on 1st failure');

  const origConfig = {
    epMock: modelManager.endpoints['mockvendor'],
    epLocal: modelManager.endpoints['mocklocal'],
  };
  const mockIds = ['mv-primary', 'mv-alt-cheap', 'mv-broken-410', 'local-installed', 'local-missing'];
  try {
    modelManager.circuitBreaker.reset();
    modelManager.endpoints['mockvendor'] = { type: 'openai', baseURL: 'https://mock.invalid/v1', apiKeyConfig: null };
    modelManager.endpoints['mocklocal'] = { type: 'ollama', baseURL: 'http://127.0.0.1:11434/v1', apiKeyConfig: null };

    modelManager.models.set('mv-primary', {
      generate: async () => {
        throw new Error('503 UNAVAILABLE overloaded');
      },
    });
    modelManager.modelSettings['mv-primary'] = {
      endpoint: 'mockvendor',
      modelName: 'mv-primary',
      tier: 2,
      contextWindow: 128000,
      pricing: { inputPer1M: 0.2, outputPer1M: 0.4 },
    };

    modelManager.models.set('mv-alt-cheap', {
      generate: async () => ({
        text: 'ok-alt',
        modelId: 'mv-alt-cheap',
        metrics: { durationMs: 5, tokens: { prompt: 1, completion: 1, total: 2 } },
      }),
    });
    modelManager.modelSettings['mv-alt-cheap'] = {
      endpoint: 'mockvendor',
      modelName: 'mv-alt-cheap',
      tier: 2,
      contextWindow: 128000,
      pricing: { inputPer1M: 0.05, outputPer1M: 0.1 },
    };

    modelManager.models.set('mv-broken-410', {
      generate: async () => {
        throw new Error('410 status code (no body)');
      },
    });
    modelManager.modelSettings['mv-broken-410'] = {
      endpoint: 'openai',
      modelName: 'mv-broken-410',
      tier: 1,
      contextWindow: 128000,
    };

    modelManager.models.set('local-installed', { generate: async () => 'ok' });
    modelManager.modelSettings['local-installed'] = {
      endpoint: 'ollama',
      isLocal: true,
      modelName: 'mock-local:latest',
      tier: 2,
      contextWindow: 65536,
    };
    modelManager.models.set('local-missing', { generate: async () => 'ok' });
    modelManager.modelSettings['local-missing'] = {
      endpoint: 'ollama',
      isLocal: true,
      modelName: 'missing-local:32b',
      tier: 2,
      contextWindow: 65536,
    };

    modelManager.setVerifiedLocalModels(['mock-local:latest']);
    const priorCrossProvider = process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK;
    try {
      process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = 'false';
      const preview = modelManager.getFallbackChainPreview('mv-primary');
      assert(preview.includes('mv-alt-cheap'), 'Dynamic fallback must discover healthy same-endpoint alternative');
      assert(!preview.includes('local-installed'), 'Cross-endpoint fallback must not occur without opt-in');
      assert(!preview.includes('mv-broken-410'), 'Cloud cross-provider fallback must not occur without opt-in');
      process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = 'true';
      const optedIn = modelManager.getFallbackChainPreview('mv-primary');
      assert(optedIn.includes('local-installed'), 'Opted-in installed local model must remain eligible');
      assert(!optedIn.includes('local-missing'), 'Uninstalled local model must be filtered out dynamically');
    } finally {
      if (priorCrossProvider === undefined) delete process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK;
      else process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = priorCrossProvider;
    }

    // First-hit quarantine on permanent error & cooldown on timeout
    modelManager._recordFailure('mv-broken-410', new Error('410 status code (no body)'));
    assert.strictEqual(modelManager.circuitBreaker.isOpen('mv-broken-410'), true, '410 error must immediately quarantine model');
    modelManager._recordFailure('mv-primary', new Error('Inference timed out after 75000ms'));
    assert.strictEqual(modelManager.circuitBreaker.isOpen('mv-primary'), true, 'Timeout must put model into overload cooldown on 1st hit');
    modelManager.circuitBreaker.reset();

    // Ensure generate preserves first transient error over trailing permanent 404 when all hops fail
    const savedModels = new Map(modelManager.models);
    const savedSafety = [...modelManager.safetyFallbackChain];
    const savedDefaultId = modelManager.defaultModelId;
    let caughtMsg = '';
    try {
      modelManager.models.clear();
      modelManager.safetyFallbackChain = [];
      modelManager.defaultModelId = 'mv-primary';
      modelManager.models.set('mv-primary', {
        generate: async () => {
          throw new Error('503 UNAVAILABLE overloaded');
        },
      });
      modelManager.models.set('mv-alt-cheap', {
        generate: async () => {
          throw new Error("404 model 'missing' not found");
        },
      });
      try {
        await modelManager.generate('hi', { modelOverride: 'mv-primary', system: '' });
      } catch (e: any) {
        caughtMsg = String(e?.message || e);
      }
    } finally {
      modelManager.models = savedModels;
      modelManager.safetyFallbackChain = savedSafety;
      modelManager.defaultModelId = savedDefaultId;
    }
    assert(caughtMsg.includes('503'), `Expected first transient 503 error to be preserved over trailing 404, got: ${caughtMsg}`);
  } finally {
    for (const id of mockIds) {
      modelManager.models.delete(id);
      delete modelManager.modelSettings[id];
    }
    if (origConfig.epMock === undefined) delete modelManager.endpoints['mockvendor'];
    else modelManager.endpoints['mockvendor'] = origConfig.epMock;
    if (origConfig.epLocal === undefined) delete modelManager.endpoints['mocklocal'];
    else modelManager.endpoints['mocklocal'] = origConfig.epLocal;
    modelManager.setVerifiedLocalModels(null);
    modelManager.circuitBreaker.reset();
  }
  console.log('  ✅ 7. Permanent-fault quarantine, dynamic same-vendor/local fallback & transient error preservation verified');

  console.log('\n🎉 [Success] Model capabilities & compact-model architecture suite passed cleanly!');
}

run().catch((err) => {
  console.error('❌ Model capabilities test failed:', err);
  process.exit(1);
});
