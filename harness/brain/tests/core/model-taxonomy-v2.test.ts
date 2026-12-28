// tests/core/model-taxonomy-v2.test.ts
import assert from 'assert';
import { test } from 'node:test';
import {
  classifyModel,
  isChatModel,
  isModelCompatibleWithFeature,
  parseRemoteOpenCatalogJson,
} from '../../src/models/taxonomy.js';
import {
  MODELS_REGISTRY_MIGRATIONS,
  MODELS_REGISTRY_SCHEMA_VERSION,
  runSchemaMigrations,
} from '../../src/infra/config/migrations.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';

test('classifyModel follows 4-tier precedence: user override > vendor API > remote catalog > seed > heuristic', () => {
  const remoteIndex = parseRemoteOpenCatalogJson({
    openai: {
      models: {
        'custom-remote-tts': {
          modalities: { input: ['text'], output: ['audio'] },
        },
      },
    },
  });

  // Tier 0: user override wins over everything
  const userRes = classifyModel({
    endpointId: 'openai',
    modelName: 'text-embedding-3-large',
    existingSettings: { kind: 'chat', userOverrides: ['kind'] },
    remoteCatalog: remoteIndex,
  });
  assert.strictEqual(userRes.kind, 'chat');
  assert.strictEqual(userRes.source, 'user');

  // Tier 1: vendor API metadata (Google embedContent -> embedding, bidiGenerateContent -> realtime)
  const googleEmbed = classifyModel({
    endpointId: 'google',
    modelName: 'gemini-embedding-001',
    adapterCapabilities: { googleMethods: ['embedContent'] },
  });
  assert.strictEqual(googleEmbed.kind, 'embedding');
  assert.strictEqual(googleEmbed.source, 'vendor-api');

  const googleLive = classifyModel({
    endpointId: 'google',
    modelName: 'gemini-2.5-flash-native-audio-preview',
    adapterCapabilities: { googleMethods: ['bidiGenerateContent'] },
  });
  assert.strictEqual(googleLive.kind, 'realtime');
  assert.strictEqual(googleLive.source, 'vendor-api');

  // Tier 2: remote open catalog (models.dev format)
  const remoteTts = classifyModel({
    endpointId: 'openai',
    modelName: 'custom-remote-tts',
    remoteCatalog: remoteIndex,
  });
  assert.strictEqual(remoteTts.kind, 'tts');
  assert.strictEqual(remoteTts.source, 'remote-catalog');

  // Tier 3: built-in seed catalog
  const seedStt = classifyModel({
    endpointId: 'openai',
    modelName: 'whisper-1',
  });
  assert.strictEqual(seedStt.kind, 'stt');
  assert.strictEqual(seedStt.source, 'seed-catalog');

  // Tier 4: deterministic heuristic
  const heuristicRerank = classifyModel({
    endpointId: 'nvidia',
    modelName: 'nvidia/nv-rerankqa-mistral-4b-v3',
  });
  assert.strictEqual(heuristicRerank.kind, 'rerank');
  assert.strictEqual(heuristicRerank.source, 'heuristic');
});

test('isChatModel and isModelCompatibleWithFeature enforce strict slot boundaries', () => {
  const embedEntry = { kind: 'embedding', modalities: { input: ['text'], output: ['embedding'] } };
  const ttsEntry = { kind: 'tts', modalities: { input: ['text'], output: ['audio'] } };
  const chatAudioEntry = { kind: 'chat', modalities: { input: ['text', 'audio'], output: ['text'] } };

  assert.strictEqual(isChatModel(embedEntry), false);
  assert.strictEqual(isChatModel(ttsEntry), false);
  assert.strictEqual(isChatModel(chatAudioEntry), true);

  assert.strictEqual(isModelCompatibleWithFeature(embedEntry, 'embedding'), true);
  assert.strictEqual(isModelCompatibleWithFeature(embedEntry, 'tts'), false);
  assert.strictEqual(isModelCompatibleWithFeature(ttsEntry, 'tts'), true);
  assert.strictEqual(isModelCompatibleWithFeature(chatAudioEntry, 'stt'), true);
});

test('FallbackRouter excludes non-chat models when isChatModel predicate is provided', () => {
  const router = new FallbackRouter();
  const chain = router.buildCandidateChain({
    requestedId: 'chat-primary',
    configuredFallback: 'embed-model',
    defaultModelId: 'chat-default',
    registeredModelIds: ['chat-primary', 'embed-model', 'tts-model', 'chat-default'],
    estimatedTokens: 100,
    normalizeModelId: (id) => id,
    safetyHops: ['tts-model', 'chat-default'],
    extraFallbackHops: ['embed-model'],
    getTpmLimit: () => 0,
    isChatModel: (id) => id.startsWith('chat-'),
    commitProbe: false,
  });

  assert.deepStrictEqual(chain, ['chat-primary', 'chat-default']);
});

test('models.json schema migration v1 -> v2 stamps kind/runtime/modalities and features map', () => {
  const v1Doc = {
    schemaVersion: 1,
    default: 'gemini-2.5-flash',
    stages: { planner: 'gemini-2.5-flash', worker: 'gemini-2.5-flash', verifier: 'gemini-2.5-flash' },
    specialized: { image: 'gemini-2.5-flash', coding: 'gemini-2.5-flash', reasoning: 'gemini-2.5-flash', fast: 'gemini-2.5-flash', blender: 'gemini-2.5-flash' },
    endpoints: {
      google: { type: 'google' },
      openai: { type: 'openai', baseURL: 'https://api.openai.com/v1' },
    },
    models: {
      'gemini-2.5-flash': { endpoint: 'google', modelName: 'gemini-2.5-flash' },
      'whisper-1': { endpoint: 'openai', modelName: 'whisper-1' },
      'text-embedding-3-small': { endpoint: 'openai', modelName: 'text-embedding-3-small' },
    },
  };

  const migrated = runSchemaMigrations(v1Doc, MODELS_REGISTRY_MIGRATIONS, MODELS_REGISTRY_SCHEMA_VERSION);
  assert.strictEqual(migrated.toVersion, 2);
  assert.strictEqual(migrated.doc.models['gemini-2.5-flash'].kind, 'chat');
  assert.strictEqual(migrated.doc.models['whisper-1'].kind, 'stt');
  assert.strictEqual(migrated.doc.models['text-embedding-3-small'].kind, 'embedding');
  assert.strictEqual(migrated.doc.features.stt, 'auto');
  assert.strictEqual(migrated.doc.features.tts, 'auto');
  assert.strictEqual(migrated.doc.features.embedding, 'auto');
  assert.strictEqual(migrated.doc.features.decision, 'auto');
  assert.strictEqual(migrated.doc.features.worldModel, 'auto');
});

test('decision and world-model kinds are classified, isolated from chat, and compatible with feature slots', () => {
  const jev = classifyModel({ endpointId: 'jev', modelName: 'jev' });
  assert.strictEqual(jev.kind, 'decision');
  assert.strictEqual(isChatModel(jev), false);
  assert.strictEqual(isModelCompatibleWithFeature(jev, 'decision'), true);

  const googleDecision = classifyModel({ endpointId: 'google', modelName: 'google/division-v1' });
  assert.strictEqual(googleDecision.kind, 'decision');
  assert.strictEqual(isModelCompatibleWithFeature(googleDecision, 'decision'), true);

  const openRouterDecision = classifyModel({
    endpointId: 'openrouter',
    modelName: 'vendor/custom-router',
    adapterCapabilities: { inputModalities: ['text'], outputModalities: ['decisions'] },
  });
  assert.strictEqual(openRouterDecision.kind, 'decision');
  assert.strictEqual(openRouterDecision.source, 'vendor-api');

  const genie = classifyModel({ endpointId: 'google', modelName: 'genie-3' });
  assert.strictEqual(genie.kind, 'world-model');
  assert.strictEqual(isChatModel(genie), false);
  assert.strictEqual(isModelCompatibleWithFeature(genie, 'worldModel'), true);

  const cosmos = classifyModel({ endpointId: 'nvidia', modelName: 'nvidia/cosmos-predict-1' });
  assert.strictEqual(cosmos.kind, 'world-model');
  assert.strictEqual(isModelCompatibleWithFeature(cosmos, 'worldModel'), true);

  // Small-LLM chat models remain compatible with the decision slot for SmallLlmDecisionAdapter
  const smallChat = { kind: 'chat', modalities: { input: ['text'], output: ['text'] } };
  assert.strictEqual(isModelCompatibleWithFeature(smallChat, 'decision'), true);
});
