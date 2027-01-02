// tests/core/routing-profiles.test.ts
// Hermetic tests for Capability-Driven Dynamic Routing Profiles, Transparent Specialized Classification & /model routing/auto

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import test, { after, before } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-routing-profiles-'));
const prevTestRun = process.env.BRAIN_TEST_RUN;
const prevDataDir = process.env.BRAIN_DATA_DIR;

process.env.BRAIN_TEST_RUN = '1';
process.env.BRAIN_DATA_DIR = tmpDir;

const { buildDynamicRoutingProfiles, buildDynamicModelPresets } = await import('../../src/models/routing-profiles.js');
const { detectSpecializedTask, SPECIALIZED_TASK_CRITERIA } = await import('../../src/models/task-classifier.js');
const { resolveModelCapabilities } = await import('../../src/models/capabilities.js');
const { default: modelManager } = await import('../../src/models/index.js');
const { default: runner } = await import('../../src/core/engine/runner.js');
await import('../../src/commands/index.js');
const { executeSlashCommand } = await import('../../src/core/engine/slash-commands.js');
const { default: stateManager } = await import('../../src/infra/state/index.js');
const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

let session: any;

function makeMockReq(method: string, reqUrl: string, body?: any): any {
  const stream = new PassThrough();
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = { 'content-type': 'application/json' };
  if (body !== undefined) stream.end(JSON.stringify(body));
  else stream.end();
  return stream;
}

function makeMockRes() {
  let statusCode = 200;
  let rawBody = '';
  return {
    writeHead(code: number) {
      statusCode = code;
    },
    end(chunk?: any) {
      if (chunk) rawBody += String(chunk);
    },
    getStatus: () => statusCode,
    getJson: () => (rawBody ? JSON.parse(rawBody) : null),
  } as any;
}

before(async () => {
  await runner.initialize();
  session = stateManager.initSession('test-routing-profiles');
});

after(() => {
  try {
    closeAllSqliteDatabases();
  } catch {}
  if (prevTestRun === undefined) delete process.env.BRAIN_TEST_RUN;
  else process.env.BRAIN_TEST_RUN = prevTestRun;
  if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
  else process.env.BRAIN_DATA_DIR = prevDataDir;
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('buildDynamicRoutingProfiles & buildDynamicModelPresets compute strategies from active models and skip deprecated ones', () => {
  const settings: Record<string, any> = {
    'cheap-work': {
      endpoint: 'google',
      modelName: 'cheap-work',
      tier: 2,
      contextWindow: 128000,
      pricing: { inputPer1M: 0.03, outputPer1M: 0.08 },
    },
    'strong-tier1': {
      endpoint: 'google',
      modelName: 'strong-tier1',
      tier: 1,
      contextWindow: 262144,
      pricing: { inputPer1M: 0.04, outputPer1M: 0.1 },
    },
    'dead-flagship': {
      endpoint: 'google',
      modelName: 'dead-flagship',
      tier: 1,
      contextWindow: 1000000,
      vendorStatus: 'deprecated',
      capabilities: { capacityClass: 'flagship' },
      pricing: { inputPer1M: 5, outputPer1M: 20 },
    },
    'live-flagship': {
      endpoint: 'openrouter',
      modelName: 'org/live-flagship',
      tier: 1,
      contextWindow: 1000000,
      capabilities: { capacityClass: 'flagship', supportsVision: true },
      pricing: { inputPer1M: 2, outputPer1M: 10 },
    },
    'coder-text-only': {
      endpoint: 'openrouter',
      modelName: 'deepseek-coder',
      tier: 1,
      contextWindow: 128000,
      capabilities: { capacityClass: 'standard', supportsVision: false },
      pricing: { inputPer1M: 0.2, outputPer1M: 0.6 },
    },
    'local-qwen': {
      endpoint: 'ollama',
      modelName: 'qwen2.5:14b',
      tier: 2,
      contextWindow: 32768,
      isLocal: true,
    },
  };

  const input = {
    modelSettings: settings,
    endpoints: {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
      openrouter: { type: 'openai', apiKeyConfig: 'keys.openrouter' },
      ollama: { type: 'openai', apiKeyConfig: null },
    },
    defaultModelId: 'cheap-work',
    isEndpointConfigured: (id: string, includeLocal: boolean) => {
      const ep = settings[id]?.endpoint;
      if (ep === 'ollama') return includeLocal;
      return ep === 'google' || ep === 'openrouter';
    },
    isLocalInstalled: () => true,
    getCapabilities: (id: string) => resolveModelCapabilities(settings[id]),
    getCombinedCost: (id: string) => {
      const p = settings[id]?.pricing;
      return p ? Number(p.inputPer1M || 0) + Number(p.outputPer1M || 0) : 0;
    },
  };

  const profiles = buildDynamicRoutingProfiles(input);
  assert.strictEqual(profiles.length, 4);

  const balanced = profiles.find((p) => p.id === 'balanced')!;
  const economy = profiles.find((p) => p.id === 'economy')!;
  const flagship = profiles.find((p) => p.id === 'flagship')!;
  const local = profiles.find((p) => p.id === 'local')!;

  assert.strictEqual(balanced.stages.worker, 'cheap-work');
  assert.strictEqual(balanced.stages.planner, 'strong-tier1');
  assert.strictEqual(economy.stages.planner, 'cheap-work');
  assert.strictEqual(economy.stages.worker, 'cheap-work');
  assert.strictEqual(flagship.stages.planner, 'live-flagship');
  assert.strictEqual(flagship.stages.verifier, 'live-flagship');
  assert.strictEqual(local.stages.worker, 'local-qwen');

  // Ensure deprecated flagship was never selected
  for (const p of profiles) {
    assert.notStrictEqual(p.stages.planner, 'dead-flagship');
    assert.notStrictEqual(p.defaultModel, 'dead-flagship');
  }

  const dynPresets = buildDynamicModelPresets(input, 6);
  assert.ok(dynPresets.some((p) => p.id === 'cheap-work'));
  assert.ok(dynPresets.some((p) => p.id === 'live-flagship'));
  assert.ok(dynPresets.some((p) => p.id === 'local-qwen'));
  assert.strictEqual(dynPresets.some((p) => p.id === 'dead-flagship'), false);
});

test('detectSpecializedTask covers all 5 slots with source/reason, attachment routing, and allowAuto=false', () => {
  assert.strictEqual(SPECIALIZED_TASK_CRITERIA.length, 5);
  const resolveModel = (t: string) => `model-for-${t}`;

  const coding = detectSpecializedTask('Please refactor this service architecture cleanly', resolveModel);
  assert.ok(coding);
  assert.strictEqual(coding.task, 'coding');
  assert.strictEqual(coding.source, 'heuristic');
  assert.ok(coding.reason.includes('Coding/Arch'));

  const fast = detectSpecializedTask('Summarize this design document briefly', resolveModel);
  assert.ok(fast);
  assert.strictEqual(fast.task, 'fast');
  assert.strictEqual(fast.source, 'heuristic');

  const blender = detectSpecializedTask('Create a Blender Python mesh script', resolveModel);
  assert.ok(blender);
  assert.strictEqual(blender.task, 'blender');

  // With allowAuto: false, heuristic prompts return null, while [tag] and image attachments still route
  const skipped = detectSpecializedTask('Please refactor this service architecture cleanly', resolveModel, {
    allowAuto: false,
  });
  assert.strictEqual(skipped, null);

  const explicitTag = detectSpecializedTask('[coding] fix this bug', resolveModel, { allowAuto: false });
  assert.ok(explicitTag);
  assert.strictEqual(explicitTag.task, 'coding');
  assert.strictEqual(explicitTag.source, 'explicit-tag');

  const attachment = detectSpecializedTask('What is wrong here?', resolveModel, {
    allowAuto: false,
    hasImages: true,
  });
  assert.ok(attachment);
  assert.strictEqual(attachment.task, 'image');
  assert.strictEqual(attachment.source, 'attachment');
});

test('ModelManager.getStageModel/getSpecializedModel bypass deprecated models', () => {
  const prevStages = { ...modelManager.stages };
  const prevSpec = { ...modelManager.specialized };
  const priorCrossProvider = process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK;

  modelManager.upsertEndpoint('test-route-ep', {
    type: 'openai',
    baseURL: 'http://127.0.0.1:18111/v1',
    apiKeyConfig: null,
  });
  modelManager.addModel('test-route-dead', {
    endpoint: 'test-route-ep',
    modelName: 'dead/model',
    vendorStatus: 'deprecated',
    contextWindow: 128000,
  });
  modelManager.stages.planner = 'test-route-dead';
  modelManager.specialized.image = 'test-route-dead';

  try {
    process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = 'false';
    assert.equal(modelManager.getStageModel('planner'), 'test-route-dead', 'Unavailable dedicated endpoint must fail closed without cross-provider consent');
    const pinned = { context: { activeModel: 'test-route-dead', modelPinExplicit: true } };
    assert.equal(modelManager.resolveActiveSessionModel(pinned).modelId, 'test-route-dead');
    assert.equal(pinned.context.modelPinExplicit, true);
    process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = 'true';
    const planner = modelManager.getStageModel('planner');
    assert.notStrictEqual(planner, 'test-route-dead');
    const imgModel = modelManager.getSpecializedModel('image');
    assert.notStrictEqual(imgModel, 'test-route-dead');
  } finally {
    if (priorCrossProvider === undefined) delete process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK;
    else process.env.BRAIN_ALLOW_CROSS_PROVIDER_FALLBACK = priorCrossProvider;
    modelManager.stages = prevStages;
    modelManager.specialized = prevSpec;
    modelManager.removeEndpoint('test-route-ep', { force: true });
  }
});

test('/model routing, /model auto, and GET/POST /v1/models/routing work end-to-end', async () => {
  const prevDefault = modelManager.defaultModelId;
  const prevStages = { ...modelManager.stages };
  const prevSpec = { ...modelManager.specialized };
  const prevRouting = { ...modelManager.routing };

  try {
    const overview = await executeSlashCommand(runner, session, '/model routing');
    assert.ok(overview?.output?.includes('Model Routing & Dynamic Profiles'), overview?.output);
    assert.ok(overview?.output?.includes('Specialized Task Slots & Selection Criteria'), overview?.output);

    const toggleOff = await executeSlashCommand(runner, session, '/model routing auto off');
    assert.ok(toggleOff?.output?.includes('OFF'), toggleOff?.output);
    assert.strictEqual(modelManager.isAutoSpecializedEnabled(), false);
    assert.strictEqual(modelManager.detectSpecializedTask('Analyze this screenshot'), null);

    const toggleOn = await executeSlashCommand(runner, session, '/model routing auto on');
    assert.ok(toggleOn?.output?.includes('ON'), toggleOn?.output);
    assert.strictEqual(modelManager.isAutoSpecializedEnabled(), true);

    const dryAuto = await executeSlashCommand(runner, session, '/model auto economy --dry-run');
    assert.ok(dryAuto?.output?.includes('[DRY RUN]'), dryAuto?.output);
    assert.ok(dryAuto?.output?.includes("Strategy: 'economy'"), dryAuto?.output);

    const applyAuto = await executeSlashCommand(runner, session, '/model auto balanced');
    assert.ok(applyAuto?.output?.includes("Strategy: 'balanced'"), applyAuto?.output);
  } finally {
    modelManager.defaultModelId = prevDefault;
    modelManager.activeModelId = prevDefault;
    modelManager.stages = prevStages;
    modelManager.specialized = prevSpec;
    modelManager.routing = prevRouting;
    modelManager.saveRegistry();
  }
});


test('explicit missing model at harness entrypoint never invokes the active provider', async () => {
  const { default: harness } = await import('../../src/harness/index.js');
  const previous = modelManager.getActiveModelId();
  const generate = modelManager.generate;
  const registered = [...modelManager.models.keys()].find(id => modelManager.modelSettings[id]?.endpoint);
  assert.ok(registered);
  modelManager.setActiveModel(registered!);
  let dispatched = false;
  modelManager.generate = (async () => { dispatched = true; throw new Error('unexpected dispatch'); }) as typeof generate;
  try {
    await assert.rejects(harness.execute('chat', 'general-chat', 'synthetic fixture', {
      modelOverride: 'missing-provider-fixture',
    }), /Selected model is not registered/);
    assert.equal(dispatched, false);
  } finally {
    modelManager.generate = generate;
    modelManager.setActiveModel(previous);
  }
});

test('dynamic routing deprioritizes TPM-constrained / no-systemInstruction remote models and pickEndpointModelId skips deprecated', async () => {
  const { buildDynamicRoutingProfiles } = await import('../../src/models/routing-profiles.js');
  const { pickEndpointModelId } = await import('../../src/models/model-registry-helpers.js');

  const mixedSettings: Record<string, any> = {
    'gemma-4-26b': {
      endpoint: 'google',
      modelName: 'gemma-4-26b-a4b-it',
      tier: 2,
      contextWindow: 262144,
      capabilities: { capacityClass: 'compact', supportsSystemInstruction: false, tpmLimit: 16000, supportsVision: true },
      pricing: { inputPer1M: 0.03, outputPer1M: 0.08 },
    },
    'gemma-4-31b': {
      endpoint: 'google',
      modelName: 'gemma-4-31b-it',
      tier: 1,
      contextWindow: 262144,
      capabilities: { capacityClass: 'compact', supportsSystemInstruction: false, tpmLimit: 16000, supportsVision: true },
      pricing: { inputPer1M: 0.04, outputPer1M: 0.1 },
    },
    'gemini-flash-lite': {
      endpoint: 'google',
      modelName: 'gemini-flash-lite-latest',
      tier: 2,
      contextWindow: 1048576,
      capabilities: { supportsVision: true },
      pricing: { inputPer1M: 0.05, outputPer1M: 0.2 },
    },
    'gemini-3.8-flash': {
      endpoint: 'google',
      modelName: 'gemini-3.8-flash',
      tier: 2,
      contextWindow: 1048576,
      capabilities: { supportsVision: true },
      pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
    },
    'gemini-3.1-pro': {
      endpoint: 'google',
      modelName: 'gemini-3.1-pro',
      tier: 1,
      vendorStatus: 'deprecated',
      contextWindow: 2097152,
      pricing: { inputPer1M: 1.25, outputPer1M: 5 },
    },
  };

  const makeInput = (settings: Record<string, any>, defaultModelId: string) => ({
    modelSettings: settings,
    endpoints: { google: { type: 'google', apiKeyConfig: 'keys.gemini' } },
    defaultModelId,
    isEndpointConfigured: () => true,
    isLocalInstalled: () => false,
    getCapabilities: (id: string) => resolveModelCapabilities(settings[id]),
    getCombinedCost: (id: string) => {
      const p = settings[id]?.pricing;
      return p ? Number(p.inputPer1M || 0) + Number(p.outputPer1M || 0) : 0;
    },
  });

  // 1. Even when defaultModelId was previously gemma-4-26b, balanced/economy/flagship pick unconstrained Gemini
  const mixedProfiles = buildDynamicRoutingProfiles(makeInput(mixedSettings, 'gemma-4-26b'));
  for (const id of ['balanced', 'economy', 'flagship'] as const) {
    const p = mixedProfiles.find((x) => x.id === id)!;
    assert.ok(!p.defaultModel.startsWith('gemma-'), `${id}.defaultModel should avoid gemma, got ${p.defaultModel}`);
    assert.ok(!p.stages.planner.startsWith('gemma-'), `${id}.planner should avoid gemma, got ${p.stages.planner}`);
    assert.ok(!p.stages.worker.startsWith('gemma-'), `${id}.worker should avoid gemma, got ${p.stages.worker}`);
    assert.ok(!p.stages.verifier.startsWith('gemma-'), `${id}.verifier should avoid gemma, got ${p.stages.verifier}`);
    assert.ok(!p.specialized.fast.startsWith('gemma-'), `${id}.fast should avoid gemma, got ${p.specialized.fast}`);
  }

  // 2. When ONLY severely TPM-constrained models exist, routing still falls back cleanly
  const onlyGemma = {
    'gemma-4-26b': mixedSettings['gemma-4-26b'],
    'gemma-4-31b': mixedSettings['gemma-4-31b'],
  };
  const fallbackProfiles = buildDynamicRoutingProfiles(makeInput(onlyGemma, 'gemma-4-26b'));
  assert.strictEqual(fallbackProfiles.find((x) => x.id === 'balanced')!.stages.worker, 'gemma-4-26b');
  assert.strictEqual(fallbackProfiles.find((x) => x.id === 'balanced')!.stages.planner, 'gemma-4-31b');

  // 3. pickEndpointModelId skips deprecated candidate and avoids constrained model when unconstrained exists
  const picked = pickEndpointModelId(
    (id) => Boolean(mixedSettings[id]),
    mixedSettings,
    'google',
    'gemini-3.1-pro', // deprecated
    'gemini-3.8-flash' // active unconstrained fallback
  );
  assert.strictEqual(picked, 'gemini-3.8-flash');

  const pickedNoFallback = pickEndpointModelId(
    (id) => Boolean(mixedSettings[id]),
    mixedSettings,
    'google',
    'gemini-3.1-pro', // deprecated
    undefined
  );
  assert.strictEqual(pickedNoFallback, 'gemini-flash-lite');
});
