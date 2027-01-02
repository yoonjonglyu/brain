// tests/core/reasoning-effort.test.ts
// Hermetic tests for cross-provider unified Thinking/Reasoning Effort mapping & 400 retry fallback.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnthropicThinkingParams,
  buildGoogleThinkingConfig,
  buildOpenAiReasoningParams,
  isThinkingParamRejectedError,
  normalizeReasoningEffort,
  resolveEffectiveReasoningEffort,
} from '../../src/models/reasoning-effort.js';
import GoogleProvider from '../../src/models/providers/google.js';
import OpenAIProvider from '../../src/models/providers/openai.js';
import AnthropicProvider from '../../src/models/providers/anthropic.js';

test('normalizeReasoningEffort & resolveEffectiveReasoningEffort respect priority and role hints', () => {
  assert.strictEqual(normalizeReasoningEffort('min'), 'minimal');
  assert.strictEqual(normalizeReasoningEffort('off'), 'minimal');
  assert.strictEqual(normalizeReasoningEffort('xhigh'), 'high');
  assert.strictEqual(normalizeReasoningEffort('invalid'), null);

  assert.strictEqual(resolveEffectiveReasoningEffort({ explicit: 'low', modelSetting: 'high', roleHint: 'planner' }), 'low');
  assert.strictEqual(resolveEffectiveReasoningEffort({ modelSetting: 'medium', globalDefault: 'low' }), 'medium');
  assert.strictEqual(resolveEffectiveReasoningEffort({ globalDefault: 'auto', roleHint: 'fast' }), 'minimal');
  assert.strictEqual(resolveEffectiveReasoningEffort({ globalDefault: 'auto', roleHint: 'doll' }), 'low');
  assert.strictEqual(resolveEffectiveReasoningEffort({ globalDefault: 'auto', roleHint: 'worker' }), 'medium');
  assert.strictEqual(resolveEffectiveReasoningEffort({ globalDefault: 'auto', roleHint: 'planner' }), 'high');
  assert.strictEqual(resolveEffectiveReasoningEffort({ globalDefault: 'auto' }), null);
});

test('provider mappers translate effort safely per vendor and ignore non-reasoning models', () => {
  assert.deepStrictEqual(buildGoogleThinkingConfig('gemini-4-helium', 'low'), { thinkingLevel: 'LOW' });
  assert.deepStrictEqual(buildGoogleThinkingConfig('gemini-3.8-flash', 'minimal'), { thinkingLevel: 'MINIMAL' });
  assert.deepStrictEqual(buildGoogleThinkingConfig('gemini-2.5-pro', 'medium'), { thinkingBudget: 4096 });
  assert.strictEqual(buildGoogleThinkingConfig('gemma-4-31b-it', 'high'), undefined);
  assert.strictEqual(buildGoogleThinkingConfig('gemini-2.5-flash-tts', 'low'), undefined);

  assert.deepStrictEqual(buildOpenAiReasoningParams({ modelName: 'gpt-5-mini', effort: 'low' }), { reasoning_effort: 'low' });
  assert.deepStrictEqual(
    buildOpenAiReasoningParams({ modelName: 'google/gemini-4-helium', baseURL: 'https://openrouter.ai/api/v1', effort: 'minimal' }),
    { reasoning: { effort: 'low' } }
  );
  assert.deepStrictEqual(
    buildOpenAiReasoningParams({ modelName: 'llama-3.1-8b', baseURL: 'https://custom.local/v1', effort: 'high' }),
    {}
  );

  // Ollama OpenAI-compatible mapping: minimal -> 'none', high -> 'high', non-reasoning -> {}
  assert.deepStrictEqual(
    buildOpenAiReasoningParams({
      modelName: 'lfm3:1.7b',
      baseURL: 'http://127.0.0.1:11434/v1',
      effort: 'minimal',
      supportsReasoning: true,
    }),
    { reasoning_effort: 'none' }
  );
  assert.deepStrictEqual(
    buildOpenAiReasoningParams({
      modelName: 'muse-glimmer-1.5:30b',
      isOllama: true,
      effort: 'high',
      supportsReasoning: true,
    }),
    { reasoning_effort: 'high' }
  );
  assert.deepStrictEqual(
    buildOpenAiReasoningParams({
      modelName: 'llama3.2:3b',
      baseURL: 'http://127.0.0.1:11434/v1',
      effort: 'minimal',
      supportsReasoning: false,
    }),
    {}
  );

  assert.deepStrictEqual(buildAnthropicThinkingParams({ modelName: 'claude-sonnet-4-6', effort: 'minimal', maxTokens: 1024 }), {});
  const ant = buildAnthropicThinkingParams({ modelName: 'claude-sonnet-4-6', effort: 'medium', maxTokens: 1024 });
  assert.deepStrictEqual(ant.thinking, { type: 'enabled', budget_tokens: 4096 });
  assert.ok((ant.maxTokens || 0) > 4096);
  assert.strictEqual(ant.forceTemperatureOne, true);
  assert.deepStrictEqual(buildAnthropicThinkingParams({ modelName: 'claude-3-haiku-20240307', effort: 'high', maxTokens: 1024 }), {});

  assert.strictEqual(isThinkingParamRejectedError({ status: 400, message: 'Unknown field thinkingConfig' }), true);
  assert.strictEqual(isThinkingParamRejectedError({ status: 400, message: 'Unsupported parameter: reasoning_effort' }), true);
  assert.strictEqual(isThinkingParamRejectedError({ status: 429, message: 'thinking budget exceeded quota' }), false);
});

test('GoogleProvider, OpenAIProvider, and AnthropicProvider disable rejected thinking param and retry cleanly', async () => {
  // 1. GoogleProvider
  const gCalls: any[] = [];
  const g = new GoogleProvider({ modelName: 'gemini-4-helium', apiKey: 'test-key', reasoningEffort: 'low', maxRetries: 2 });
  g.ai = {
    models: {
      generateContent: async (req: any) => {
        gCalls.push(req);
        if (gCalls.length === 1) {
          const e: any = new Error('Invalid argument: thinkingConfig not supported');
          e.status = 400;
          throw e;
        }
        return { text: 'ok-google', usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 } };
      },
    },
  };
  const gRes = await g.generate('hi');
  assert.strictEqual(gRes.text, 'ok-google');
  assert.strictEqual(gCalls.length, 2);
  assert.deepStrictEqual(gCalls[0].config.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.strictEqual(gCalls[1].config.thinkingConfig, undefined);

  // 2. OpenAIProvider
  const oCalls: any[] = [];
  const o = new OpenAIProvider({ modelName: 'gpt-5-mini', apiKey: 'test-key', reasoningEffort: 'low', maxRetries: 2 });
  (o as any).ai = {
    chat: {
      completions: {
        create: async (req: any) => {
          oCalls.push(req);
          if (oCalls.length === 1) {
            const e: any = new Error('Unsupported parameter: reasoning_effort');
            e.status = 400;
            throw e;
          }
          return { choices: [{ message: { content: 'ok-openai' } }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } };
        },
      },
    },
  };
  const oRes = await o.generate('hi');
  assert.strictEqual(oRes.text, 'ok-openai');
  assert.strictEqual(oCalls.length, 2);
  assert.strictEqual(oCalls[0].reasoning_effort, 'low');
  assert.strictEqual(oCalls[1].reasoning_effort, undefined);

  // 3. AnthropicProvider
  const origFetch = globalThis.fetch;
  const aBodies: any[] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    aBodies.push(JSON.parse(init.body));
    if (aBodies.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'thinking parameter not supported' } }), { status: 400 });
    }
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok-claude' }], usage: { input_tokens: 5, output_tokens: 2 } }), { status: 200 });
  }) as any;
  try {
    const a = new AnthropicProvider({ modelName: 'claude-sonnet-4-6', apiKey: 'test-key', reasoningEffort: 'low', maxRetries: 2 });
    const aRes = await a.generate('hi');
    assert.strictEqual(aRes.text, 'ok-claude');
    assert.strictEqual(aBodies.length, 2);
    assert.deepStrictEqual(aBodies[0].thinking, { type: 'enabled', budget_tokens: 1024 });
    assert.strictEqual(aBodies[1].thinking, undefined);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Ollama OpenAI-compatible provider defaults compact thinking models to none and honors auto/explicit overrides', async () => {
  const makeMockOllama = (cfg: Record<string, any>) => {
    const calls: any[] = [];
    const p = new OpenAIProvider({
      endpoint: 'ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
      apiKey: 'EMPTY',
      maxRetries: 0,
      ...cfg,
    });
    (p as any).ai = {
      chat: {
        completions: {
          create: async (req: any) => {
            calls.push(req);
            return {
              choices: [{ message: { content: 'ok-ollama' } }],
              usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
            };
          },
        },
      },
    };
    return { p, calls };
  };

  // 1. Compact local thinking model with no explicit effort defaults to 'none'
  const compactDefault = makeMockOllama({
    modelName: 'lfm3:1.7b',
    isLocal: true,
    parameterCountB: 1.7,
    contextWindow: 262144,
    tier: 3,
    capabilities: { supportsReasoning: true },
  });
  await compactDefault.p.generate('hi');
  assert.strictEqual(compactDefault.calls[0].reasoning_effort, 'none');

  // 2. Explicit effort overrides the compact local default
  const compactExplicit = makeMockOllama({
    modelName: 'qwen3.5:4b',
    isLocal: true,
    parameterCountB: 4.2,
    contextWindow: 262144,
    tier: 3,
    reasoningEffort: 'medium',
    capabilities: { supportsReasoning: true },
  });
  await compactExplicit.p.generate('solve');
  assert.strictEqual(compactExplicit.calls[0].reasoning_effort, 'medium');

  // 3. Large capable local model with auto follows roleHint (planner -> high, fast -> none)
  const largeAuto = makeMockOllama({
    modelName: 'muse-glimmer-1.5:30b',
    isLocal: true,
    parameterCountB: 29.6,
    contextWindow: 1048576,
    tier: 1,
    reasoningEffort: 'auto',
    capabilities: { supportsReasoning: true },
  });
  await largeAuto.p.generate('plan', { roleHint: 'planner' } as any);
  await largeAuto.p.generate('route', { roleHint: 'fast' } as any);
  assert.strictEqual(largeAuto.calls[0].reasoning_effort, 'high');
  assert.strictEqual(largeAuto.calls[1].reasoning_effort, 'none');
});
