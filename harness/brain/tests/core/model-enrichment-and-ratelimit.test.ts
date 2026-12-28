// tests/core/model-enrichment-and-ratelimit.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import {
  applyEnrichmentPatch,
  assessModelMetadataCompleteness,
  enrichModelMetadataFromWeb,
  extractSpecsFromDocText,
  fetchHuggingFaceModelMetadata,
  loadMultiOpenCatalogs,
  parseLiteLlmCatalogJson,
  parseOpenRouterPublicCatalog,
} from '../../src/models/metadata-enricher.js';
import {
  computeAimdTpmOn429,
  computeAimdTpmOnSuccess,
  parseRateLimitDurationToMs,
  parseRateLimitHeaders,
} from '../../src/models/rate-limit-observer.js';
import { TpmPacer } from '../../src/models/tpm-pacer.js';

test('multi-catalog parsers handle OpenRouter public JSON, LiteLLM JSON, and disk caching', async () => {
  const orIndex = parseOpenRouterPublicCatalog({
    data: [
      {
        id: 'google/gemini-2.5-pro',
        context_length: 1048576,
        top_provider: { max_completion_tokens: 65536 },
        pricing: { prompt: '0.00000125', completion: '0.00001' },
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        supported_parameters: ['tools', 'reasoning'],
      },
    ],
  });
  const orEntry = orIndex.get('google/gemini-2.5-pro');
  assert.ok(orEntry);
  assert.strictEqual(orEntry.contextWindow, 1048576);
  assert.strictEqual(orEntry.pricing?.inputPer1M, 1.25);
  assert.strictEqual(orEntry.supportsReasoning, true);

  const liteIndex = parseLiteLlmCatalogJson({
    'openai/tts-1-hd': {
      mode: 'audio_speech',
      input_cost_per_token: 0.00003,
      output_cost_per_token: 0,
    },
    'claude-sonnet-4': {
      mode: 'chat',
      max_input_tokens: 200000,
      max_output_tokens: 16384,
      input_cost_per_token: 0.000003,
      output_cost_per_token: 0.000015,
      supports_vision: true,
      supports_function_calling: true,
    },
  });
  assert.strictEqual(liteIndex.get('openai/tts-1-hd')?.kind, 'tts');
  assert.strictEqual(liteIndex.get('claude-sonnet-4')?.contextWindow, 200000);
  assert.strictEqual(liteIndex.get('claude-sonnet-4')?.pricing?.outputPer1M, 15);

  const tmpCache = path.join(os.tmpdir(), `brain-catalog-cache-${Date.now()}.json`);
  let fetchCalls = 0;
  const mockFetch = (async (url: string | URL) => {
    fetchCalls++;
    const u = String(url);
    if (u.includes('openrouter.ai')) {
      return {
        ok: true,
        json: async () => ({
          data: [{ id: 'acme/test-chat', context_length: 131072, pricing: { prompt: '0.000001', completion: '0.000002' } }],
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  }) as unknown as typeof fetch;

  try {
    const first = await loadMultiOpenCatalogs({ fetchFn: mockFetch, cacheFilePath: tmpCache });
    assert.strictEqual(first.get('acme/test-chat')?.contextWindow, 131072);
    const callsAfterFirst = fetchCalls;

    // Second call hits persistent disk cache without additional network fetches
    const second = await loadMultiOpenCatalogs({ fetchFn: mockFetch, cacheFilePath: tmpCache });
    assert.strictEqual(second.get('acme/test-chat')?.contextWindow, 131072);
    assert.strictEqual(fetchCalls, callsAfterFirst);
  } finally {
    try { fs.unlinkSync(tmpCache); } catch {}
  }
});

test('HuggingFace lookup, official-doc web enricher, and userOverrides protection work', async () => {
  const hf = await fetchHuggingFaceModelMetadata('BAAI/bge-m3', {
    fetchFn: (async () => ({
      ok: true,
      json: async () => ({ pipeline_tag: 'feature-extraction', config: { max_position_embeddings: 8192 } }),
    })) as unknown as typeof fetch,
  });
  assert.strictEqual(hf?.kind, 'embedding');
  assert.strictEqual(hf?.contextWindow, 8192);

  const parsed = extractSpecsFromDocText(
    'The model offers a 1M token context window, max output tokens 65,536, priced at $1.25 / 1M input tokens and $10.00 / 1M output tokens.'
  );
  assert.strictEqual(parsed.contextWindow, 1000000);
  assert.strictEqual(parsed.maxOutputTokens, 65536);
  assert.deepStrictEqual(parsed.pricing, { inputPer1M: 1.25, outputPer1M: 10 });

  const webPatch = await enrichModelMetadataFromWeb('gemini-next-preview', 'google', {
    searchWeb: async () => ({
      results: [
        { url: 'https://random-blog.example.com/post', snippet: 'context window 32k' },
        { url: 'https://ai.google.dev/gemini-api/docs/models', snippet: 'official docs' },
      ],
    }),
    fetchUrl: async (u) => ({
      content: u.includes('ai.google.dev')
        ? 'Input token limit: 2,000,000 tokens. Max output tokens: 65,536. $2.00 per 1M input tokens, $12.00 per 1M output tokens.'
        : 'blog noise',
    }),
  });
  assert.strictEqual(webPatch?.source, 'web-official');
  assert.strictEqual(webPatch?.contextWindow, 2000000);
  assert.strictEqual(webPatch?.pricing?.outputPer1M, 12);

  // applyEnrichmentPatch must preserve userOverrides
  const existing = {
    endpoint: 'google',
    modelName: 'gemini-next-preview',
    contextWindow: 500000,
    userOverrides: ['contextWindow'],
  };
  assert.strictEqual(assessModelMetadataCompleteness(existing).complete, false);
  const { next, updatedFields } = applyEnrichmentPatch(existing, webPatch!);
  assert.strictEqual(next.contextWindow, 500000);
  assert.strictEqual(next.maxOutputTokens, 65536);
  assert.ok(!updatedFields.includes('contextWindow'));
  assert.ok(updatedFields.includes('pricing'));
});

test('parseRateLimitHeaders handles OpenAI/Groq and Anthropic headers, and AIMD estimates 429 ceilings safely', () => {
  const now = 1_700_000_000_000;
  assert.strictEqual(parseRateLimitDurationToMs('1m30s', now), 90_000);
  assert.strictEqual(parseRateLimitDurationToMs('250ms', now), 250);

  const oai = parseRateLimitHeaders(
    {
      'x-ratelimit-limit-tokens': '120000',
      'x-ratelimit-remaining-tokens': '95000',
      'x-ratelimit-reset-tokens': '12s',
      'x-ratelimit-limit-requests': '500',
      'x-ratelimit-remaining-requests': '498',
    },
    now
  );
  assert.strictEqual(oai?.tpmLimit, 120000);
  assert.strictEqual(oai?.rpmLimit, 500);
  assert.strictEqual(oai?.remainingTokens, 95000);
  assert.strictEqual(oai?.resetTokensAt, now + 12_000);
  assert.strictEqual(oai?.source, 'header');

  const ant = parseRateLimitHeaders(
    {
      'anthropic-ratelimit-tokens-limit': '80000',
      'anthropic-ratelimit-requests-limit': '100',
    },
    now
  );
  assert.strictEqual(ant?.tpmLimit, 80000);
  assert.strictEqual(ant?.rpmLimit, 100);

  // AIMD learns from 429 consumed tokens when headers are absent (e.g. Google Gemini)
  const aimd = computeAimdTpmOn429(40_000, null, now);
  assert.strictEqual(aimd?.tpmLimit, 34_000);
  assert.strictEqual(aimd?.source, 'aimd');

  // AIMD must NOT overwrite authoritative header limits
  const preserved = computeAimdTpmOn429(10_000, oai, now);
  assert.strictEqual(preserved?.tpmLimit, 120000);
  assert.strictEqual(preserved?.source, 'header');

  // AIMD relaxes +5% after 2 minutes of clean completions
  const relaxed = computeAimdTpmOnSuccess(aimd, now + 125_000);
  assert.strictEqual(relaxed?.tpmLimit, Math.ceil(34_000 * 1.05));

  // TpmPacer tracks both TPM and RPM
  const pacer = new TpmPacer();
  pacer.recordUsage('groq-llama', 5000);
  pacer.recordUsage('groq-llama', 6000);
  assert.strictEqual(pacer.getConsumedTpm('groq-llama'), 11000);
  assert.strictEqual(pacer.getRecentRequestCount('groq-llama'), 2);
  assert.strictEqual(pacer.isQuotaExceeded('groq-llama', 1000, 100_000, 2), true);
});

test('FallbackRouter skips primary model when RPM limit is exceeded and routes to healthy fallback', async () => {
  const { FallbackRouter } = await import('../../src/models/fallback-router.js');
  const pacer = new TpmPacer();
  pacer.recordUsage('groq/llama-3.3-70b-versatile', 500);
  pacer.recordUsage('groq/llama-3.3-70b-versatile', 500);

  const router = new FallbackRouter({ tpmPacer: pacer, persistHalfOpenProbes: false });
  const chain = router.buildCandidateChain({
    requestedId: 'groq/llama-3.3-70b-versatile',
    configuredFallback: 'deepseek/deepseek-chat',
    defaultModelId: 'deepseek/deepseek-chat',
    registeredModelIds: ['groq/llama-3.3-70b-versatile', 'deepseek/deepseek-chat'],
    estimatedTokens: 500,
    normalizeModelId: (id) => id,
    getTpmLimit: () => 100_000,
    getRpmLimit: (id) => (id === 'groq/llama-3.3-70b-versatile' ? 2 : 60),
    commitProbe: false,
  });

  assert.deepStrictEqual(chain, ['deepseek/deepseek-chat']);
});

test('Dynamic key registry and resolveConfiguredProviderName cover all newly added built-in providers', async () => {
  const { default: config } = await import('../../src/infra/config/index.js');
  const { resolveConfiguredProviderName } = await import('../../src/models/model-registry-helpers.js');

  const aiEntries = config.getKeyRegistryEntries('ai');
  const aiIds = aiEntries.map((e) => e.id);
  for (const expected of ['gemini', 'openrouter', 'openai', 'nvidia', 'anthropic', 'groq', 'deepseek', 'xai', 'mistral', 'together', 'fireworks', 'cerebras', 'perplexity']) {
    assert.ok(aiIds.includes(expected), `Expected '${expected}' in dynamic AI key registry`);
  }

  const detected = resolveConfiguredProviderName(
    {
      google: { type: 'google', apiKeyConfig: 'keys.gemini' },
      groq: { type: 'openai', apiKeyConfig: 'keys.groq' },
    },
    (k) => (k === 'keys.groq' ? 'gsk_test_key' : undefined),
    {}
  );
  assert.strictEqual(detected, 'groq');
});
