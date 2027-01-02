// tests/core/routing-advisor.test.ts
// Hermetic unit tests for Multi-Vendor + Local AI Routing Advisor (zero network/LLM calls).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdvisorCandidateDossier,
  formatRoutingAdvisorResult,
  pickAdvisorJudgeModel,
  runRoutingAdvisor,
  type RoutingAdvisorContext,
} from '../../src/models/routing-advisor.js';
import { resolveModelCapabilities } from '../../src/models/capabilities.js';
import { buildDynamicRoutingProfiles } from '../../src/models/routing-profiles.js';
import { modelHandler } from '../../src/commands/model.js';
import modelManager from '../../src/models/index.js';

function createFixtureCtx(overrides: Partial<RoutingAdvisorContext> = {}): {
  ctx: RoutingAdvisorContext;
  appliedCalls: Array<{ rec: any; meta: any }>;
} {
  const modelSettings: Record<string, any> = {
    'gemini-4-neon': {
      endpoint: 'google',
      modelName: 'gemini-4-neon',
      tier: 1,
      contextWindow: 1048576,
      pricing: { inputPer1M: 3, outputPer1M: 15 },
      capabilities: { supportsVision: true, supportsTools: true, supportsReasoning: true },
      vendorStatus: 'available',
    },
    'gemini-4-helium': {
      endpoint: 'google',
      modelName: 'gemini-4-helium',
      tier: 2,
      contextWindow: 1048576,
      pricing: { inputPer1M: 1.5, outputPer1M: 7.5 },
      capabilities: { supportsVision: true, supportsTools: true, supportsReasoning: true },
      vendorStatus: 'available',
    },
    'anthropic/claude-opus-5': {
      endpoint: 'anthropic',
      modelName: 'claude-opus-5',
      tier: 1,
      contextWindow: 200000,
      pricing: { inputPer1M: 5, outputPer1M: 25 },
      capabilities: { supportsVision: true, supportsTools: true, supportsReasoning: true },
      vendorStatus: 'available',
    },
    'anthropic/claude-text-only': {
      endpoint: 'anthropic',
      modelName: 'deepseek-coder',
      tier: 2,
      contextWindow: 128000,
      pricing: { inputPer1M: 0.3, outputPer1M: 1.2 },
      capabilities: { supportsVision: false, supportsTools: true },
      vendorStatus: 'available',
    },
    'ollama/qwen3-8b': {
      endpoint: 'ollama',
      modelName: 'qwen3:8b',
      isLocal: true,
      tier: 3,
      contextWindow: 32768,
      capabilities: { supportsVision: false, supportsTools: true },
      vendorStatus: 'available',
    },
    'dead-model': {
      endpoint: 'google',
      modelName: 'dead-model',
      tier: 1,
      vendorStatus: 'deprecated',
    },
  };

  const appliedCalls: Array<{ rec: any; meta: any }> = [];
  const getCapabilities = (id: string) => resolveModelCapabilities(modelSettings[id]);
  const getCombinedCost = (id: string) => {
    const p = modelSettings[id]?.pricing;
    return p ? Number(p.inputPer1M) + Number(p.outputPer1M) : Number.POSITIVE_INFINITY;
  };
  const isEndpointConfigured = (id: string, includeLocal: boolean) => {
    const ep = modelSettings[id]?.endpoint;
    if (ep === 'ollama') return includeLocal;
    return ep === 'google' || ep === 'anthropic';
  };

  const ctx: RoutingAdvisorContext = {
    modelSettings,
    endpoints: {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
      anthropic: { type: 'anthropic', apiKeyConfig: 'keys.anthropic' },
      ollama: { type: 'openai', apiKeyConfig: null },
    },
    defaultModelId: 'gemini-4-helium',
    stages: { planner: 'gemini-4-neon', worker: 'gemini-4-helium', verifier: 'gemini-4-neon' },
    specialized: {
      image: 'gemini-4-neon',
      coding: 'gemini-4-neon',
      reasoning: 'gemini-4-neon',
      fast: 'gemini-4-helium',
      blender: 'gemini-4-helium',
    },
    routing: { strategy: 'balanced', autoSpecialized: true },
    isEndpointConfigured,
    isLocalInstalled: (name) => name === 'qwen3:8b',
    isModelEligible: (id) => id !== 'dead-model',
    isCrossProviderFallbackAllowed: () => false,
    getCapabilities,
    getCombinedCost,
    getHealthRecord: (id) =>
      id === 'gemini-4-helium'
        ? {
            updatedAt: new Date().toISOString(),
            breaker: { state: 'CLOSED', failureCount: 0, overloadStreak: 0, quarantineStreak: 0, cooldownUntil: null, avgLatencyMs: 920 },
            toolCompliance: { okCount: 15, schemaBreachStreak: 0, totalBreaches: 0 },
          }
        : null,
    getRuntimeStatus: () => 'verified',
    getCircuitState: () => 'CLOSED',
    getDynamicRoutingProfiles: () =>
      buildDynamicRoutingProfiles({
        modelSettings,
        endpoints: { google: {}, anthropic: {}, ollama: {} },
        defaultModelId: 'gemini-4-helium',
        isEndpointConfigured,
        isLocalInstalled: (n) => n === 'qwen3:8b',
        getCapabilities,
        getCombinedCost,
        isModelEligible: (id) => id !== 'dead-model',
      }),
    invokeModelForJudge: async () => '{}',
    applyAdvisorSelection: (rec, meta) => {
      appliedCalls.push({ rec, meta });
    },
    ...overrides,
  };

  return { ctx, appliedCalls };
}

test('buildAdvisorCandidateDossier respects multi/hybrid/single scopes and excludes deprecated models', () => {
  const { ctx } = createFixtureCtx();
  const multi = buildAdvisorCandidateDossier(ctx, { scope: 'multi' });
  assert.ok(multi.some((c) => c.endpoint === 'google'));
  assert.ok(multi.some((c) => c.endpoint === 'anthropic'));
  assert.ok(multi.some((c) => c.endpoint === 'ollama'));
  assert.ok(!multi.some((c) => c.id === 'dead-model'));
  assert.strictEqual(multi.find((c) => c.id === 'gemini-4-helium')?.telemetry.avgLatencyMs, 920);

  const single = buildAdvisorCandidateDossier(ctx, { scope: 'single', endpoint: 'google' });
  assert.ok(single.every((c) => c.endpoint === 'google'));
  assert.strictEqual(single.length, 2);

  const judge = pickAdvisorJudgeModel(multi);
  assert.ok(judge === 'anthropic/claude-opus-5' || judge === 'gemini-4-neon');
  assert.strictEqual(pickAdvisorJudgeModel(multi, 'gemini-4-helium'), 'gemini-4-helium');
});

test('runRoutingAdvisor validates cross-vendor recommendations, stays dry-run by default, and applies cleanly on apply=true', async () => {
  const { ctx, appliedCalls } = createFixtureCtx();
  const mockJson = JSON.stringify({
    defaultModel: 'gemini-4-helium',
    stages: { planner: 'anthropic/claude-opus-5', worker: 'gemini-4-helium', verifier: 'gemini-4-neon' },
    specialized: {
      image: 'gemini-4-neon',
      coding: 'anthropic/claude-opus-5',
      reasoning: 'anthropic/claude-opus-5',
      fast: 'ollama/qwen3-8b',
      blender: 'gemini-4-helium',
    },
    rationale: {
      'stages.planner': 'Opus 5 excels at architectural planning.',
      'stages.worker': 'Helium uses fewer output tokens per task.',
      'specialized.fast': 'Local Qwen handles quick summaries at $0.',
    },
    summary: 'Cross-vendor hybrid assignment balancing quality, token efficiency, and zero-cost local speed.',
  });

  const preview = await runRoutingAdvisor(ctx, {
    scope: 'hybrid',
    goal: 'balanced',
    apply: false,
    invokeJudge: async () => `\`\`\`json\n${mockJson}\n\`\`\``,
  });
  assert.strictEqual(preview.applied, false);
  assert.strictEqual(preview.dryRun, true);
  assert.strictEqual(preview.fallbackUsed, false);
  assert.strictEqual(preview.recommendation.crossProviderRolesUsed, true);
  assert.strictEqual(appliedCalls.length, 0);
  assert.ok(preview.warnings.some((w) => w.includes('allowCrossProviderFallback')));
  assert.ok(preview.diff.some((d) => d.slot === 'stages.planner' && d.changed && d.recommended === 'anthropic/claude-opus-5'));
  assert.match(formatRoutingAdvisorResult(preview), /PREVIEW \/ DRY-RUN/);

  const applied = await runRoutingAdvisor(ctx, {
    scope: 'hybrid',
    goal: 'balanced',
    apply: true,
    invokeJudge: async () => mockJson,
  });
  assert.strictEqual(applied.applied, true);
  assert.strictEqual(appliedCalls.length, 1);
  assert.strictEqual(appliedCalls[0].meta.scope, 'hybrid');
  assert.strictEqual(appliedCalls[0].rec.specialized.fast, 'ollama/qwen3-8b');
});

test('runRoutingAdvisor blocks hallucinated IDs, non-vision image models, and handles web + judge errors gracefully', async () => {
  const { ctx } = createFixtureCtx();
  let capturedPrompt = '';

  const guarded = await runRoutingAdvisor(ctx, {
    scope: 'multi',
    goal: 'coding',
    useWeb: true,
    searchWeb: async () => ({
      results: [{ title: 'Helium Docs', url: 'https://ai.google.dev/pricing', snippet: 'Helium uses 40% fewer output tokens.' }],
    }),
    invokeJudge: async (_judge, prompt) => {
      capturedPrompt = prompt;
      return JSON.stringify({
        defaultModel: 'fake-hallucinated-model',
        stages: { planner: 'gemini-4-neon', worker: 'gemini-4-helium', verifier: 'gemini-4-neon' },
        specialized: {
          image: 'anthropic/claude-text-only',
          coding: 'anthropic/claude-opus-5',
          reasoning: 'gemini-4-neon',
          fast: 'ollama/qwen3-8b',
          blender: 'gemini-4-helium',
        },
        summary: 'Test guardrails.',
      });
    },
  });

  assert.strictEqual(guarded.usedWebEvidence, true);
  assert.strictEqual(guarded.webEvidenceCount, 3); // queried up to 3 top candidates across endpoints
  assert.ok(capturedPrompt.includes('40% fewer output tokens'));
  assert.notStrictEqual(guarded.recommendation.defaultModel, 'fake-hallucinated-model');
  assert.notStrictEqual(guarded.recommendation.specialized.image, 'anthropic/claude-text-only');
  assert.ok(guarded.warnings.some((w) => w.includes('fake-hallucinated-model')));
  assert.ok(guarded.warnings.some((w) => w.includes('non-vision')));

  const degraded = await runRoutingAdvisor(ctx, {
    scope: 'multi',
    goal: 'economy',
    invokeJudge: async () => {
      throw new Error('HTTP 503 overloaded');
    },
  });
  assert.strictEqual(degraded.fallbackUsed, true);
  assert.ok(degraded.warnings.some((w) => w.includes('503 overloaded')));
  assert.ok(degraded.recommendation.defaultModel);
});

test('/model advise and /model auto --ai route through adviseRoutingAsync cleanly', async () => {
  const orig = modelManager.adviseRoutingAsync.bind(modelManager);
  let lastOpts: any = null;
  (modelManager as any).adviseRoutingAsync = async (opts: any) => {
    lastOpts = opts;
    return {
      applied: Boolean(opts.apply),
      dryRun: !opts.apply,
      scope: opts.scope || 'multi',
      goal: opts.goal || 'balanced',
      judgeModel: 'gemini-4-neon',
      usedWebEvidence: Boolean(opts.useWeb),
      webEvidenceCount: 0,
      candidateCount: 3,
      endpointsEvaluated: ['google'],
      recommendation: {
        defaultModel: 'gemini-4-helium',
        stages: { planner: 'gemini-4-neon', worker: 'gemini-4-helium', verifier: 'gemini-4-neon' },
        specialized: { image: 'gemini-4-neon', coding: 'gemini-4-neon', reasoning: 'gemini-4-neon', fast: 'gemini-3.1-flash-lite', blender: 'gemini-4-helium' },
        rationale: {},
        summary: 'Stub advisor result.',
        crossProviderRolesUsed: false,
      },
      diff: [{ slot: 'default', current: 'gemini-3.8-flash', recommended: 'gemini-4-helium', changed: true, reason: 'efficiency' }],
      warnings: [],
      fallbackUsed: false,
    };
  };
  try {
    const dummyCtx: any = { session: { context: {} }, runner: null, rawInput: '/model advise' };
    const r1 = await modelHandler.execute(['advise'], { ...dummyCtx, flags: { scope: 'hybrid', goal: 'coding', web: true } });
    assert.strictEqual(lastOpts.scope, 'hybrid');
    assert.strictEqual(lastOpts.goal, 'coding');
    assert.strictEqual(lastOpts.useWeb, true);
    assert.strictEqual(lastOpts.apply, false);
    assert.ok(r1);
    assert.match(r1.output, /AI Routing Advisor/);

    await modelHandler.execute(['auto', 'economy'], { ...dummyCtx, flags: { ai: true, apply: true } });
    assert.strictEqual(lastOpts.goal, 'economy');
    assert.strictEqual(lastOpts.apply, true);
    assert.strictEqual(dummyCtx.session.context.model, 'gemini-4-helium');
  } finally {
    (modelManager as any).adviseRoutingAsync = orig;
  }
});
