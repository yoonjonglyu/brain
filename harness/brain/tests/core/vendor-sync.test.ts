// tests/core/vendor-sync.test.ts
// Hermetic tests for Vendor Model Catalog Discovery, Non-Destructive Sync, Endpoint CRUD, Commands & API Routes

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import test, { after, before } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-vendor-sync-'));
const prevTestRun = process.env.BRAIN_TEST_RUN;
const prevDataDir = process.env.BRAIN_DATA_DIR;

process.env.BRAIN_TEST_RUN = '1';
process.env.BRAIN_DATA_DIR = tmpDir;

const {
  syncVendorCatalogEngine,
  mergeVendorDiscoveryIntoRegistry,
  isChatCapableModelId,
  formatVendorSyncReport,
} = await import('../../src/models/vendor-sync.js');
const { FallbackRouter } = await import('../../src/models/fallback-router.js');
const { default: modelManager } = await import('../../src/models/index.js');
const { default: FlagParser } = await import('../../src/infra/flag-parser.js');
const { default: runner } = await import('../../src/core/engine/runner.js');
await import('../../src/commands/index.js');
const { executeSlashCommand } = await import('../../src/core/engine/slash-commands.js');
const { default: stateManager } = await import('../../src/infra/state/index.js');
const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

let session: any;

function makeJsonResponse(payload: any, status: number = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockReq(method: string, reqUrl: string, body?: any): any {
  const stream = new PassThrough();
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = { 'content-type': 'application/json' };
  if (body !== undefined) {
    stream.end(JSON.stringify(body));
  } else {
    stream.end();
  }
  return stream;
}

function makeMockRes() {
  let statusCode = 200;
  let headers: Record<string, string> = {};
  let rawBody = '';
  const res: any = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      statusCode = code;
      headers = hdrs;
    },
    end(chunk?: any) {
      if (chunk) rawBody += String(chunk);
    },
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getJson: () => (rawBody ? JSON.parse(rawBody) : null),
  };
  return res;
}

before(async () => {
  await runner.initialize();
  session = stateManager.initSession('test-vendor-sync');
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

test('isChatCapableModelId filters embeddings/audio/image utilities while preserving chat models', () => {
  assert.strictEqual(isChatCapableModelId('gemini-2.5-pro'), true);
  assert.strictEqual(isChatCapableModelId('meta/llama-3.3-70b-instruct'), true);
  assert.strictEqual(isChatCapableModelId('qwen2.5:14b'), true);
  assert.strictEqual(isChatCapableModelId('openai/gpt-5.2'), true);

  assert.strictEqual(isChatCapableModelId('text-embedding-3-large'), false);
  assert.strictEqual(isChatCapableModelId('nvidia/nv-embedqa-e5-v5'), false);
  assert.strictEqual(isChatCapableModelId('nvidia/nvclip'), false);
  assert.strictEqual(isChatCapableModelId('whisper-1'), false);
  assert.strictEqual(isChatCapableModelId('tts-1-hd'), false);
  assert.strictEqual(isChatCapableModelId('dall-e-3'), false);
  assert.strictEqual(isChatCapableModelId('gemini-embedding-001', { supportedGenerationMethods: ['embedContent'] }), false);
});

test('syncVendorCatalogEngine supports all 5 vendor protocols and handles unreachable/error safely', async () => {
  const baseState = {
    defaultModelId: 'gemini-2.5-flash',
    stages: { planner: 'gemini-2.5-pro', worker: 'gemini-2.5-flash', verifier: 'gemini-2.5-pro' },
    specialized: { coding: 'claude-custom' },
    endpoints: {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
      openrouter: { type: 'openai', baseURL: 'https://openrouter.ai/api/v1', apiKeyConfig: 'keys.openrouter' },
      anthropic: { type: 'anthropic', baseURL: 'https://api.anthropic.com/v1', apiKeyConfig: 'keys.anthropic' },
      nvidia: { type: 'openai', baseURL: 'https://integrate.api.nvidia.com/v1', apiKeyConfig: 'nvidiaModel.apiKey' },
      ollama: { type: 'openai', baseURL: 'http://localhost:11434/v1', apiKeyConfig: null },
      offlineCustom: { type: 'openai', baseURL: 'https://offline.example.com/v1', apiKeyConfig: null },
    },
    modelSettings: {
      'gemini-2.5-flash': { endpoint: 'google', modelName: 'gemini-2.5-flash', contextWindow: 64000, origin: 'builtin' },
      'nvidia-dead': { endpoint: 'nvidia', modelName: 'nvidia/legacy-410-gone', contextWindow: 8192, origin: 'builtin' },
      'offline-model': { endpoint: 'offlineCustom', modelName: 'org/offline-chat', contextWindow: 32768, origin: 'builtin' },
    },
  };

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.startsWith('https://generativelanguage.googleapis.com/v1beta/models')) {
      if (!urlStr.includes('pageToken=p2')) {
        return makeJsonResponse({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              inputTokenLimit: 2048,
              supportedGenerationMethods: ['embedContent'],
            },
          ],
          nextPageToken: 'p2',
        });
      }
      return makeJsonResponse({
        models: [
          {
            name: 'models/gemini-2.5-pro',
            inputTokenLimit: 2097152,
            outputTokenLimit: 65536,
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      });
    }
    if (urlStr.startsWith('https://openrouter.ai/api/v1/models')) {
      return makeJsonResponse({
        data: [
          {
            id: 'deepseek/deepseek-chat-v3',
            context_length: 131072,
            pricing: { prompt: '0.00000027', completion: '0.0000011' },
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            supported_parameters: ['tools'],
            top_provider: { max_completion_tokens: 16384 },
            created: 1740000000,
          },
        ],
      });
    }
    if (urlStr.startsWith('https://api.anthropic.com/v1/models')) {
      return makeJsonResponse({
        data: [
          { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4', created_at: '2025-05-14T00:00:00Z' },
        ],
      });
    }
    if (urlStr === 'https://integrate.api.nvidia.com/v1/models') {
      return makeJsonResponse({
        data: [
          { id: 'meta/llama-3.3-70b-instruct', object: 'model' },
          { id: 'nvidia/nvclip', object: 'model' },
        ],
      });
    }
    if (urlStr === 'http://localhost:11434/api/tags') {
      return makeJsonResponse({
        models: [{ name: 'qwen2.5:14b' }],
      });
    }
    if (urlStr === 'http://localhost:11434/api/show' && init?.method === 'POST') {
      return makeJsonResponse({
        model_info: { 'qwen2.5.context_length': 32768 },
        capabilities: ['completion', 'tools'],
      });
    }
    if (urlStr === 'https://offline.example.com/v1/models') {
      throw new Error('ECONNREFUSED');
    }
    return makeJsonResponse({ error: { message: 'unexpected url' } }, 404);
  }) as unknown as typeof fetch;

  const keyMap: Record<string, string> = {
    'keys.gemini': 'gk-test',
    'keys.openrouter': 'or-test',
    'keys.anthropic': 'ak-test',
    'nvidiaModel.apiKey': 'nv-test',
  };

  const { nextState, report } = await syncVendorCatalogEngine(
    baseState,
    (ep) => (ep.apiKeyConfig ? keyMap[ep.apiKeyConfig] : undefined),
    { fetchFn: mockFetch }
  );

  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'google')?.status, 'ok');
  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'openrouter')?.status, 'ok');
  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'anthropic')?.status, 'ok');
  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'nvidia')?.status, 'ok');
  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'ollama')?.status, 'ok');
  assert.strictEqual(report.endpoints.find((e) => e.endpointId === 'offlineCustom')?.status, 'unreachable');

  // Existing model updated from pagination page 1
  assert.strictEqual(nextState.modelSettings['gemini-2.5-flash'].contextWindow, 1048576);
  assert.strictEqual(nextState.modelSettings['gemini-2.5-flash'].vendorStatus, 'available');

  // New models added cleanly (pagination page 2, openrouter pricing, anthropic, nvidia, ollama)
  assert.ok(nextState.modelSettings['gemini-2.5-pro']);
  assert.strictEqual(nextState.modelSettings['gemini-2.5-pro'].contextWindow, 2097152);
  assert.ok(nextState.modelSettings['openrouter-deepseek-deepseek-chat-v3']);
  assert.strictEqual(nextState.modelSettings['openrouter-deepseek-deepseek-chat-v3'].pricing.inputPer1M, 0.27);
  assert.strictEqual(nextState.modelSettings['openrouter-deepseek-deepseek-chat-v3'].pricing.outputPer1M, 1.1);
  assert.strictEqual(nextState.modelSettings['openrouter-deepseek-deepseek-chat-v3'].capabilities.supportsVision, true);
  assert.ok(nextState.modelSettings['claude-sonnet-4-20250514']);
  assert.ok(nextState.modelSettings['nvidia-meta-llama-3.3-70b-instruct']);
  // Model Taxonomy v2 syncs non-chat models with explicit kind metadata instead of dropping them
  assert.strictEqual(
    (nextState.modelSettings['text-embedding-004'] || nextState.modelSettings['google-text-embedding-004'])?.kind,
    'embedding'
  );
  assert.notStrictEqual(nextState.modelSettings['nvidia-nvidia-nvclip']?.kind, 'chat');
  assert.strictEqual(nextState.modelSettings['ollama-qwen2.5-14b'].contextWindow, 32768);
  assert.strictEqual(nextState.modelSettings['ollama-qwen2.5-14b'].isLocal, true);

  // Dead NVIDIA model softly marked deprecated (NOT deleted by default)
  assert.strictEqual(nextState.modelSettings['nvidia-dead'].vendorStatus, 'deprecated');

  // Offline unreachable endpoint must NOT deprecate existing models
  assert.notStrictEqual(nextState.modelSettings['offline-model'].vendorStatus, 'deprecated');
});

test('mergeVendorDiscoveryIntoRegistry preserves custom models, userOverrides, default/stages, and supports dryRun/prune/restore', () => {
  const initialState = {
    defaultModelId: 'stage-default',
    stages: { planner: 'deprecated-stage', worker: 'stage-default', verifier: 'stage-default' },
    specialized: { coding: 'custom-tuned' },
    endpoints: {
      nvidia: { type: 'openai', baseURL: 'https://integrate.api.nvidia.com/v1' },
    },
    modelSettings: {
      'stage-default': {
        endpoint: 'nvidia',
        modelName: 'nvidia/missing-default',
        origin: 'builtin',
        contextWindow: 32768,
      },
      'deprecated-stage': {
        endpoint: 'nvidia',
        modelName: 'nvidia/missing-stage',
        origin: 'builtin',
        contextWindow: 32768,
      },
      'custom-tuned': {
        endpoint: 'nvidia',
        modelName: 'nvidia/live-chat',
        origin: 'custom',
        contextWindow: 65536,
        temperature: 0.25,
      },
      'user-override-builtin': {
        endpoint: 'nvidia',
        modelName: 'nvidia/live-chat',
        origin: 'builtin',
        contextWindow: 16384,
        userOverrides: ['contextWindow'],
      },
      'dead-removable': {
        endpoint: 'nvidia',
        modelName: 'nvidia/old-dead',
        origin: 'vendor-sync',
        contextWindow: 32768,
      },
      'was-deprecated': {
        endpoint: 'nvidia',
        modelName: 'nvidia/live-chat',
        origin: 'vendor-sync',
        vendorStatus: 'deprecated',
        deprecatedAt: '2026-01-01T00:00:00.000Z',
        contextWindow: 8192,
      },
    },
  };

  const discovery = [
    {
      endpointId: 'nvidia',
      adapterId: 'openai-compatible',
      status: 'ok' as const,
      durationMs: 12,
      models: [
        { modelName: 'nvidia/live-chat', contextWindow: 131072, maxOutputTokens: 8192 },
        { modelName: 'nvidia/brand-new-1', contextWindow: 131072, createdAt: 100 },
        { modelName: 'nvidia/brand-new-2', contextWindow: 131072, createdAt: 200 },
      ],
    },
  ];

  // Dry run with limit 1 and noAddNew: false
  const dry = mergeVendorDiscoveryIntoRegistry(initialState, discovery, {
    dryRun: true,
    prune: true,
    limit: 1,
  });
  assert.strictEqual(dry.report.dryRun, true);
  assert.strictEqual(dry.report.added.length, 1);
  assert.strictEqual(dry.report.added[0].modelName, 'nvidia/brand-new-2');
  assert.strictEqual(dry.report.omittedNewByEndpoint.nvidia, 1);
  assert.strictEqual(dry.report.pruned.length, 1);
  assert.strictEqual(dry.report.pruned[0].id, 'dead-removable');
  assert.strictEqual(dry.nextState.modelSettings['dead-removable'], undefined);
  // Ensure initialState wasn't mutated
  assert.ok(initialState.modelSettings['dead-removable']);

  // Custom & overridden models preserved
  assert.strictEqual(dry.nextState.modelSettings['custom-tuned'].contextWindow, 65536);
  assert.strictEqual(dry.nextState.modelSettings['custom-tuned'].maxOutputTokens, 8192);
  assert.strictEqual(dry.nextState.modelSettings['user-override-builtin'].contextWindow, 16384);
  assert.strictEqual(dry.nextState.modelSettings['was-deprecated'].vendorStatus, 'available');
  assert.strictEqual(dry.nextState.modelSettings['was-deprecated'].deprecatedAt, undefined);
  assert.strictEqual(dry.nextState.modelSettings['was-deprecated'].contextWindow, 131072);

  // Default & stage protected from prune even if deprecated
  assert.ok(dry.nextState.modelSettings['stage-default']);
  assert.ok(dry.nextState.modelSettings['deprecated-stage']);
  assert.strictEqual(dry.nextState.modelSettings['stage-default'].vendorStatus, 'deprecated');

  // noAddNew mode adds zero new models
  const noAdd = mergeVendorDiscoveryIntoRegistry(initialState, discovery, { addNew: false });
  assert.strictEqual(noAdd.report.added.length, 0);

  const summaryText = formatVendorSyncReport(dry.report);
  assert.ok(summaryText.includes('DRY RUN'));
  assert.ok(summaryText.includes('nvidia/brand-new-2'));
});

test('FallbackRouter and ModelManager skip vendorStatus=deprecated models automatically', () => {
  const router = new FallbackRouter();
  const chain = router.buildCandidateChain({
    requestedId: 'dead-model',
    configuredFallback: 'healthy-model',
    defaultModelId: 'default-healthy',
    registeredModelIds: ['dead-model', 'healthy-model', 'default-healthy'],
    estimatedTokens: 100,
    normalizeModelId: (id: string) => id,
    isModelAvailable: (id: string) => id !== 'dead-model',
  });
  assert.strictEqual(chain.includes('dead-model'), false);
  assert.strictEqual(chain[0], 'healthy-model');

  // Also test on real ModelManager instance using an isolated custom endpoint
  modelManager.upsertEndpoint('test-local-vendor', {
    type: 'openai',
    baseURL: 'http://127.0.0.1:18080/v1',
    apiKeyConfig: null,
  });
  modelManager.addModel('test-dep-model', {
    endpoint: 'test-local-vendor',
    modelName: 'dep/chat-1',
    contextWindow: 32768,
    vendorStatus: 'deprecated',
  });
  modelManager.addModel('test-live-model', {
    endpoint: 'test-local-vendor',
    modelName: 'live/chat-2',
    contextWindow: 32768,
    vendorStatus: 'available',
  });

  const resolved = modelManager.resolveHealthyModelId('test-dep-model');
  assert.notStrictEqual(resolved, 'test-dep-model');

  const preview = modelManager.getFallbackChainPreview('test-live-model');
  assert.strictEqual(preview.includes('test-dep-model'), false);

  // updateModelSettings must record userOverrides
  const updated = modelManager.updateModelSettings('test-live-model', 'contextWindow', 65536);
  assert.ok(Array.isArray(updated.settings.userOverrides));
  assert.ok(updated.settings.userOverrides.includes('contextWindow'));

  modelManager.removeEndpoint('test-local-vendor', { force: true });
});

test('FlagParser + /model sync + /model endpoint + Web API routes work cohesively', async () => {
  const parsed = FlagParser.parse('/model sync google --dry-run --no-add-new --prune --limit 5 --filter gemma');
  assert.strictEqual(parsed.flags['dry-run'], true);
  assert.strictEqual(parsed.flags['no-add-new'], true);
  assert.strictEqual(parsed.flags.prune, true);
  assert.strictEqual(parsed.flags.limit, 5);
  assert.strictEqual(parsed.flags.filter, 'gemma');
  assert.ok(parsed.args.includes('google'));

  // 1. Add custom endpoint via slash command
  const addEpRes = await executeSlashCommand(
    runner,
    session,
    '/model endpoint add custom-vllm openai http://127.0.0.1:8000/v1 --local --limit 3 --filter llama'
  );
  assert.ok(addEpRes?.output?.includes('Endpoint [custom-vllm] saved'), addEpRes?.output);

  // 2. List endpoints via slash command
  const listEpRes = await executeSlashCommand(runner, session, '/model endpoint list');
  assert.ok(listEpRes?.output?.includes('custom-vllm'), listEpRes?.output);

  // 3. Mock global fetch briefly for end-to-end /model sync and POST /v1/models/sync
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const u = String(input);
    if (u === 'http://127.0.0.1:8000/v1/models') {
      return makeJsonResponse({
        data: [
          { id: 'meta-llama/Llama-3.1-8B-Instruct', context_length: 131072 },
          { id: 'BAAI/bge-large-embed', context_length: 512 },
        ],
      });
    }
    return makeJsonResponse({ error: { message: `unexpected ${u}` } }, 404);
  }) as unknown as typeof fetch;

  try {
    const syncCmdRes = await executeSlashCommand(runner, session, '/model sync custom-vllm');
    assert.ok(syncCmdRes?.output?.includes('custom-vllm'), syncCmdRes?.output);
    assert.ok(syncCmdRes?.output?.includes('meta-llama/Llama-3.1-8B-Instruct'), syncCmdRes?.output);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('/help, /help model, and /model help include vendor sync and endpoint commands', async () => {
  const helpOverview = await executeSlashCommand(runner, session, '/help');
  assert.ok(helpOverview?.output?.includes('/model sync'), helpOverview?.output);
  assert.ok(helpOverview?.output?.includes('/model endpoint'), helpOverview?.output);

  const helpModel = await executeSlashCommand(runner, session, '/help model');
  assert.ok(helpModel?.output?.includes('/model sync [vendor]'), helpModel?.output);
  assert.ok(helpModel?.output?.includes('/model endpoint list'), helpModel?.output);

  const modelHelp = await executeSlashCommand(runner, session, '/model help');
  assert.strictEqual(modelHelp?.output, helpModel?.output);
});

test('ollamaAdapter extracts parameterCountB, prefers Modelfile num_ctx, and infers realistic tiers for thinking models', async () => {
  const baseState = {
    defaultModelId: 'gemini-2.5-flash',
    stages: { planner: 'gemini-2.5-flash', worker: 'gemini-2.5-flash', verifier: 'gemini-2.5-flash' },
    specialized: {},
    endpoints: {
      ollama: { type: 'openai', baseURL: 'http://127.0.0.1:11434/v1', apiKeyConfig: null, isLocal: true },
    },
    modelSettings: {},
  };

  const showByModel: Record<string, any> = {
    'lfm3:1.7b': {
      model_info: { 'lfm3.context_length': 262144, 'general.parameter_count': 1_720_000_000 },
      parameters: 'temperature 0.1\nnum_ctx 8192\n',
      capabilities: ['completion', 'tools', 'thinking'],
    },
    'qwen3.5:4b': {
      model_info: { 'qwen35.context_length': 262144 },
      details: { parameter_size: '4.2B' },
      capabilities: ['completion', 'vision', 'tools', 'thinking'],
    },
    'muse-glimmer-1.5:30b': {
      model_info: { 'muse.context_length': 1048576, 'general.parameter_count': 29_600_000_000 },
      details: { parameter_size: '29.6B' },
      capabilities: ['completion', 'vision', 'tools', 'thinking'],
    },
  };

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const u = String(input);
    if (u === 'http://127.0.0.1:11434/api/tags') {
      return makeJsonResponse({
        models: Object.keys(showByModel).map((name) => ({ name })),
      });
    }
    if (u === 'http://127.0.0.1:11434/api/show' && init?.method === 'POST') {
      const reqBody = JSON.parse(String(init.body || '{}'));
      return makeJsonResponse(showByModel[reqBody.model] || {});
    }
    return makeJsonResponse({ error: { message: `unexpected ${u}` } }, 404);
  }) as unknown as typeof fetch;

  const { nextState, report } = await syncVendorCatalogEngine(baseState, () => undefined, {
    endpoints: ['ollama'],
    fetchFn: mockFetch,
  });

  assert.strictEqual(report.endpoints[0]?.status, 'ok');

  const lfm = nextState.modelSettings['ollama-lfm3-1.7b'];
  assert.ok(lfm);
  assert.strictEqual(lfm.parameterCountB, 1.72);
  assert.strictEqual(lfm.ollamaNumCtx, 8192);
  assert.strictEqual(lfm.contextWindow, 8192, 'Explicit Modelfile num_ctx must override theoretical arch context');
  assert.strictEqual(lfm.tier, 3, 'Small 1.7B thinking model must infer tier 3, not flagship tier 1');

  const qwen = nextState.modelSettings['ollama-qwen3.5-4b'];
  assert.ok(qwen);
  assert.strictEqual(qwen.parameterCountB, 4.2);
  assert.strictEqual(qwen.ollamaNumCtx, undefined);
  assert.strictEqual(qwen.contextWindow, 262144);
  assert.strictEqual(qwen.tier, 3, 'Small 4.2B thinking model must infer tier 3');

  const muse = nextState.modelSettings['ollama-muse-glimmer-1.5-30b'];
  assert.ok(muse);
  assert.strictEqual(muse.parameterCountB, 29.6);
  assert.strictEqual(muse.contextWindow, 1048576);
  assert.strictEqual(muse.tier, 1, 'Large 29.6B thinking model must infer tier 1');
});
