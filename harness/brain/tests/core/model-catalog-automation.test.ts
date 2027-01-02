// tests/core/model-catalog-automation.test.ts
// Verifies provider-agnostic generation scoring, tier inference, catalog sorting,
// taxonomy exclusions, sync merge freshness/classification upgrade, preview-aware routing,
// dynamic endpoint defaults, and tier-2 standard capacity classification.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { modelHandler } from '../../src/commands/model.js';
import { withLocale } from '../../src/infra/i18n/index.js';
import {
  compareCatalogModels,
  compareSyncCandidateFreshness,
  extractModelGenerationScore,
  inferModelTier,
  isPreviewOrExperimentalModel,
} from '../../src/models/model-scoring.js';
import { classifyModel } from '../../src/models/taxonomy.js';
import { resolveModelCapabilities } from '../../src/models/capabilities.js';
import { mergeVendorDiscoveryIntoRegistry } from '../../src/models/vendor-sync-merge.js';
import {
  buildDynamicRoutingProfiles,
  buildEndpointDynamicDefaults,
} from '../../src/models/routing-profiles.js';
import { healUnavailableRoutingSlots } from '../../src/models/routing-controls.js';

test('extractModelGenerationScore & isPreviewOrExperimentalModel work across vendors', () => {
  assert.ok(extractModelGenerationScore('gemini-4-neon') > extractModelGenerationScore('gemini-3.8-flash'));
  assert.ok(extractModelGenerationScore('gemini-3.8-flash') > extractModelGenerationScore('gemini-3.7-flash'));
  assert.ok(extractModelGenerationScore('gemini-3.7-flash') > extractModelGenerationScore('gemini-3.1-pro-preview'));
  assert.ok(extractModelGenerationScore('gemini-3.1-pro-preview') > extractModelGenerationScore('gemini-2.5-pro'));
  assert.ok(extractModelGenerationScore('gemini-pro-latest') > extractModelGenerationScore('gemini-2.5-pro'));
  assert.ok(extractModelGenerationScore('gemini-4-neon') > extractModelGenerationScore('gemini-pro-latest'));
  assert.ok(extractModelGenerationScore('qwen/qwen3.8-flash') < 4 && extractModelGenerationScore('qwen/qwen3.8-flash') > 3.05);
  assert.ok(extractModelGenerationScore('gpt-5.4') > extractModelGenerationScore('gpt-5-mini'));
  assert.ok(extractModelGenerationScore('gpt-5-mini') > extractModelGenerationScore('gpt-4.1'));
  assert.ok(extractModelGenerationScore('claude-sonnet-4-6') > extractModelGenerationScore('claude-opus-4-5'));
  assert.ok(extractModelGenerationScore('deepseek-v4.1') > extractModelGenerationScore('deepseek-v3'));
  assert.ok(extractModelGenerationScore('llama-3.3-70b') >= 3.03 && extractModelGenerationScore('llama-3.3-70b') < 4);

  assert.strictEqual(isPreviewOrExperimentalModel('gemini-3.1-pro-preview'), true);
  assert.strictEqual(isPreviewOrExperimentalModel('gemini-3.1-pro-preview-customtools'), true);
  assert.strictEqual(isPreviewOrExperimentalModel('gpt-5-exp'), true);
  assert.strictEqual(isPreviewOrExperimentalModel('gemini-4-neon'), false);
  assert.strictEqual(isPreviewOrExperimentalModel('gemini-3.8-flash'), false);
  assert.strictEqual(isPreviewOrExperimentalModel('claude-sonnet-4-6'), false);
});

test('inferModelTier infers tier 1/2/3 from pricing, reasoning, and generic cues', () => {
  assert.strictEqual(inferModelTier({ modelName: 'gemini-3.1-pro-preview' }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'anthropic/claude-opus-4-6' }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'unknown-day0-model', pricing: { inputPer1M: 2.5, outputPer1M: 10 } }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-4-neon', pricing: { inputPer1M: 3, outputPer1M: 15 } }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-pro-latest', pricing: { inputPer1M: 2, outputPer1M: 12 } }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'unknown-reasoner', supportsReasoning: true }), 1);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-4-helium', pricing: { inputPer1M: 1.5, outputPer1M: 7.5 } }), 2);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-4-hydrogen', pricing: { inputPer1M: 1.5, outputPer1M: 7.5 } }), 2);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-4-neon' }), 2);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-3.8-flash', pricing: { inputPer1M: 1.5, outputPer1M: 7.5 } }), 2);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-3.1-flash-lite', pricing: { inputPer1M: 0.25, outputPer1M: 1.5 } }), 3);
  assert.strictEqual(inferModelTier({ modelName: 'gemini-3.5-flash-lite', pricing: { inputPer1M: 0.05, outputPer1M: 0.2 } }), 3);
  assert.strictEqual(inferModelTier({ modelName: 'gpt-5-mini' }), 3);
  assert.strictEqual(inferModelTier({ modelName: 'claude-haiku-4-5' }), 3);
});

test('compareCatalogModels sorts kind -> active -> verified -> stable -> newest generation', () => {
  const rows = [
    { id: 'gemini-2.5-pro', kind: 'chat', vendorStatus: 'available', runtimeStatus: 'verified' as const, tier: 1 },
    { id: 'gemini-2.5-tts', kind: 'tts', vendorStatus: 'available', runtimeStatus: 'verified' as const, tier: 2 },
    { id: 'gemini-3.1-pro-preview', kind: 'chat', vendorStatus: 'available', runtimeStatus: 'verified' as const, tier: 1 },
    { id: 'gemini-4-neon', kind: 'chat', vendorStatus: 'available', runtimeStatus: 'unverified' as const, tier: 2 },
    { id: 'gemini-4-argon', kind: 'chat', vendorStatus: 'available', runtimeStatus: 'verified' as const, tier: 1 },
    { id: 'gemini-3.8-flash', kind: 'chat', vendorStatus: 'available', runtimeStatus: 'verified' as const, tier: 2 },
    { id: 'gemini-3.1-pro', kind: 'chat', vendorStatus: 'deprecated', runtimeStatus: 'verified' as const, tier: 1 },
    { id: 'lyria-4', kind: 'other', vendorStatus: 'available', runtimeStatus: 'unverified' as const, tier: 2 },
  ];
  rows.sort(compareCatalogModels);
  assert.deepStrictEqual(
    rows.map((r) => r.id),
    [
      'gemini-4-argon',
      'gemini-3.8-flash',
      'gemini-2.5-pro',
      'gemini-3.1-pro-preview',
      'gemini-4-neon',
      'gemini-3.1-pro',
      'gemini-2.5-tts',
      'lyria-4',
    ]
  );
});

test('taxonomy classifies specialized non-chat Google/hub models as other', () => {
  const cases = [
    'lyria-4',
    'lyria-3.5',
    'deep-research-preview-04-2026',
    'antigravity-preview-latest',
    'gemini-2.5-computer-use-preview-10-2025',
    'gemini-robotics-er-2-preview',
    'gemini-3.1-pro-preview-customtools',
  ];
  for (const name of cases) {
    const cls = classifyModel({
      modelName: name,
      endpointId: 'google',
      adapterCapabilities: { googleMethods: ['generateContent'] },
    });
    assert.strictEqual(cls.kind, 'other', `Expected ${name} to be classified as other, got ${cls.kind}`);
  }
  const chat = classifyModel({
    modelName: 'gemini-4-neon',
    endpointId: 'google',
    adapterCapabilities: { googleMethods: ['generateContent'] },
  });
  assert.strictEqual(chat.kind, 'chat');
  assert.strictEqual(chat.source, 'vendor-api');
  assert.strictEqual(chat.confidence, 'high');
});

test('capabilities classifies remote tier-2 128k+ as standard and tier-3/local/tight-TPM as compact', () => {
  const std = resolveModelCapabilities({
    endpoint: 'google',
    modelName: 'gemini-3.8-flash',
    tier: 2,
    contextWindow: 1048576,
  });
  assert.strictEqual(std.capacityClass, 'standard');
  assert.strictEqual(std.compactPromptMode, false);

  const lite = resolveModelCapabilities({
    endpoint: 'google',
    modelName: 'gemini-3.5-flash-lite',
    tier: 3,
    contextWindow: 1048576,
  });
  assert.strictEqual(lite.capacityClass, 'compact');
  assert.strictEqual(lite.compactPromptMode, true);
});

test('vendor-sync-merge upgrades classification confidence, sorts fresh models first, and infers tier', () => {
  const state = {
    defaultModelId: 'gemini-2.5-flash',
    stages: {},
    specialized: {},
    endpoints: {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
    },
    modelSettings: {
      'gemini-2.5-flash': {
        endpoint: 'google',
        modelName: 'gemini-2.5-flash',
        kind: 'chat',
        tier: 2,
        classification: { source: 'heuristic', confidence: 'low' },
      },
    },
  };
  const { nextState, report } = mergeVendorDiscoveryIntoRegistry(
    state,
    [
      {
        endpointId: 'google',
        adapterId: 'google',
        status: 'ok',
        durationMs: 10,
        models: [
          { modelName: 'gemini-2.5-flash', googleMethods: ['generateContent'], contextWindow: 1048576 },
          { modelName: 'antigravity-preview-05-2026', googleMethods: ['generateContent'] },
          { modelName: 'gemini-2.5-pro-preview-05-06', googleMethods: ['generateContent'] },
          { modelName: 'gemini-4-neon', googleMethods: ['generateContent'], contextWindow: 1048576 },
          { modelName: 'gemini-3.1-pro-preview', googleMethods: ['generateContent'], contextWindow: 1048576 },
          { modelName: 'gemini-3.5-flash-lite', googleMethods: ['generateContent'], contextWindow: 1048576 },
        ],
      },
    ],
    { limitPerKind: 3, limit: 10 }
  );

  // Classification upgraded from heuristic/low to vendor-api/high even though kind stayed 'chat'
  assert.deepStrictEqual(nextState.modelSettings['gemini-2.5-flash'].classification, {
    source: 'vendor-api',
    confidence: 'high',
  });
  // Freshness ordering puts gemini-4-neon & gemini-3.5-flash-lite ahead of preview models
  assert.ok(nextState.modelSettings['gemini-4-neon'], 'gemini-4-neon must survive limitPerKind');
  assert.ok(nextState.modelSettings['gemini-3.5-flash-lite'], 'gemini-3.5-flash-lite must survive limitPerKind');
  assert.strictEqual(nextState.modelSettings['gemini-3.5-flash-lite'].tier, 3);
  assert.strictEqual(nextState.modelSettings['antigravity-preview-05-2026'], undefined);
  assert.ok(report.added.some((a) => a.id === 'gemini-4-neon'));

  const sortedFresh = [
    { modelName: 'gemini-2.5-pro' },
    { modelName: 'gemini-3.1-pro-preview' },
    { modelName: 'gemini-4-neon' },
  ].sort(compareSyncCandidateFreshness);
  assert.deepStrictEqual(
    sortedFresh.map((m) => m.modelName),
    ['gemini-4-neon', 'gemini-2.5-pro', 'gemini-3.1-pro-preview']
  );
});

test('routing profiles respect recommended preview policy, generation recency, and dynamic endpoint defaults', () => {
  const settings: Record<string, any> = {
    'gemini-2.5-pro': {
      endpoint: 'google',
      modelName: 'gemini-2.5-pro',
      tier: 1,
      contextWindow: 1048576,
      pricing: { inputPer1M: 1.25, outputPer1M: 5 },
    },
    'gemini-4-argon': {
      endpoint: 'google',
      modelName: 'gemini-4-argon',
      tier: 1,
      contextWindow: 1048576,
      pricing: { inputPer1M: 2.5, outputPer1M: 10 },
    },
    'gemini-5-pro-preview': {
      endpoint: 'google',
      modelName: 'gemini-5-pro-preview',
      tier: 1,
      contextWindow: 1048576,
    },
    'gemini-3.8-flash': {
      endpoint: 'google',
      modelName: 'gemini-3.8-flash',
      tier: 2,
      contextWindow: 1048576,
      pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
    },
    'gemini-4-neon': {
      endpoint: 'google',
      modelName: 'gemini-4-neon',
      tier: 2,
      contextWindow: 1048576,
    },
    'gemini-3.5-flash-lite': {
      endpoint: 'google',
      modelName: 'gemini-3.5-flash-lite',
      tier: 3,
      contextWindow: 1048576,
      pricing: { inputPer1M: 0.05, outputPer1M: 0.2 },
    },
    'custom-new': {
      endpoint: 'my-openai-compat',
      modelName: 'acme-llm-4.2-pro',
      tier: 1,
      contextWindow: 256000,
    },
    'custom-work': {
      endpoint: 'my-openai-compat',
      modelName: 'acme-llm-4.2-chat',
      tier: 2,
      contextWindow: 128000,
    },
  };

  const baseInput = {
    modelSettings: settings,
    endpoints: {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
      'my-openai-compat': { type: 'openai', baseURL: 'https://example.com/v1' },
    },
    defaultModelId: 'gemini-3.8-flash',
    isEndpointConfigured: () => true,
    isLocalInstalled: () => true,
    getCapabilities: (id: string) => resolveModelCapabilities(settings[id]),
    getCombinedCost: (id: string) => {
      const p = settings[id]?.pricing;
      return p ? Number(p.inputPer1M) + Number(p.outputPer1M) : Number.POSITIVE_INFINITY;
    },
    isModelEligible: (id: string) => id !== 'custom-new' && id !== 'custom-work',
  };

  // Auto preview policy: balanced picks stable newer gen (4-argon / 4-neon), flagship allows preview (5-pro-preview)
  const autoProfiles = buildDynamicRoutingProfiles(baseInput);
  const balanced = autoProfiles.find((p) => p.id === 'balanced')!;
  const flagship = autoProfiles.find((p) => p.id === 'flagship')!;
  const economy = autoProfiles.find((p) => p.id === 'economy')!;
  assert.strictEqual(balanced.stages.planner, 'gemini-4-argon');
  assert.strictEqual(balanced.stages.worker, 'gemini-4-neon');
  assert.strictEqual(balanced.specialized.fast, 'gemini-3.5-flash-lite');
  assert.strictEqual(flagship.stages.planner, 'gemini-5-pro-preview');
  assert.strictEqual(economy.stages.worker, 'gemini-3.5-flash-lite');

  // allowPreview: false blocks preview even in flagship
  const noPreviewProfiles = buildDynamicRoutingProfiles({ ...baseInput, allowPreview: false });
  assert.strictEqual(noPreviewProfiles.find((p) => p.id === 'flagship')!.stages.planner, 'gemini-4-argon');

  // allowPreview: true allows preview in balanced
  const allPreviewProfiles = buildDynamicRoutingProfiles({ ...baseInput, allowPreview: true });
  assert.strictEqual(allPreviewProfiles.find((p) => p.id === 'balanced')!.stages.planner, 'gemini-5-pro-preview');

  // Dynamic defaults work for arbitrary custom endpoints even before probing
  const customDefaults = buildEndpointDynamicDefaults('my-openai-compat', baseInput);
  assert.ok(customDefaults);
  assert.strictEqual(customDefaults.planner, 'custom-new');
  assert.strictEqual(customDefaults.worker, 'custom-work');

  // healUnavailableRoutingSlots replaces only broken/deprecated slots
  let def = 'deprecated-old';
  let act = 'deprecated-old';
  let stages = { planner: 'deprecated-old', worker: 'gemini-3.8-flash', verifier: 'gemini-2.5-pro' };
  let spec = { image: 'gemini-2.5-pro', coding: 'deprecated-old', reasoning: 'gemini-2.5-pro', fast: 'gemini-3.5-flash-lite', blender: 'gemini-3.8-flash' };
  const healed = healUnavailableRoutingSlots({
    models: new Map(Object.keys(settings).map((k) => [k, {}])),
    getDefaultModelId: () => def,
    setDefaultModelId: (id) => { def = id; },
    getActiveModelId: () => act,
    setActiveModelId: (id) => { act = id; },
    getStages: () => stages,
    setStages: (s) => { stages = s as any; },
    getSpecialized: () => spec,
    setSpecialized: (s) => { spec = s as any; },
    getRouting: () => ({ strategy: 'balanced' }),
    isModelVendorAvailable: (id) => id !== 'deprecated-old',
    isChatModel: () => true,
    getDynamicRoutingProfiles: () => autoProfiles,
  });
  assert.strictEqual(def, 'gemini-4-neon');
  assert.strictEqual(stages.planner, 'gemini-4-argon');
  assert.strictEqual(stages.worker, 'gemini-3.8-flash'); // healthy slot preserved!
  assert.strictEqual(spec.coding, 'gemini-4-argon');
  assert.strictEqual(healed.length, 3);
});

test('/model list in Korean locale renders categories and model rows (no dropped {1})', async () => {
  const fullRes = await withLocale('ko', () =>
    modelHandler.execute(['list'], { rawInput: '/model list', flags: {}, session: {}, runner: {} } as any)
  );
  assert.ok(fullRes);
  assert.ok(fullRes.output.includes('=== 🤖 AI 모델 목록 (번호로 빠르게 전환) ==='));
  assert.ok(fullRes.output.includes('[1]'));
  assert.ok(fullRes.output.includes('── '));
  assert.ok(!/===\r?\n\s*태그:/.test(fullRes.output), 'Korean /model list body must not be empty before tags');

  const filteredRes = await withLocale('ko', () =>
    modelHandler.execute(['list'], { rawInput: '/model list --kind chat', flags: { kind: 'chat' }, session: {}, runner: {} } as any)
  );
  assert.ok(filteredRes);
  assert.ok(filteredRes.output.includes('(kind=chat)'));
  assert.ok(filteredRes.output.includes('[1]'));
});

test('all cliMessage templates across src/ match English interpolation indices', () => {
  const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (full.endsWith('.ts')) out.push(full);
    }
    return out;
  };

  const mismatches: string[] = [];
  for (const file of walk(srcRoot)) {
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes('cliMessage')) continue;
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (
        ts.isTaggedTemplateExpression(node) &&
        ts.isCallExpression(node.tag) &&
        ts.isIdentifier(node.tag.expression) &&
        node.tag.expression.text === 'cliMessage'
      ) {
        const arg = node.tag.arguments[0];
        const ko = arg && ts.isStringLiteralLike(arg) ? arg.text : null;
        const exprCount = ts.isTemplateExpression(node.template) ? node.template.templateSpans.length : 0;
        if (ko !== null) {
          const used = new Set([...ko.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])));
          const missing: number[] = [];
          for (let i = 0; i < exprCount; i++) if (!used.has(i)) missing.push(i);
          const extra = [...used].filter((i) => i >= exprCount);
          if (missing.length > 0 || extra.length > 0) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            mismatches.push(`${path.relative(srcRoot, file)}:${line + 1} missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepStrictEqual(mismatches, []);
});
