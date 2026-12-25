// tests/core/composition-integration.test.ts
// Verifies Phase 4 integration primitives:
// 1. BrainRuntime ordered initialize(), healthSnapshot(), reverse-order shutdown()
// 2. PromptContributorRegistry ordering, error isolation, and zero globalThis Symbol.for backchannels
// 3. TurnPipeline ordered beforeTurn/afterTurn/onError execution and error isolation

import assert from 'assert';
import { createBrainRuntime } from '../../src/composition/brain-runtime.js';
import {
  registerPromptContributor,
  unregisterPromptContributor,
  listPromptContributors,
  renderPromptContributions,
  clearPromptContributors,
  registerSelfAwarenessProvider,
  getSelfAwarenessAnchor,
  registerDollMountedChecker,
  isDollMounted,
  registerIdentityProvider,
  getIdentityProvider,
} from '../../src/prompts/contributors.js';
import { TurnPipeline } from '../../src/core/engine/turn-pipeline.js';

async function run() {
  console.log('🧩 [Composition Integration] Testing BrainRuntime, PromptContributorRegistry & TurnPipeline...\n');

  // 1. BrainRuntime lifecycle ordering & health snapshot
  const events: string[] = [];
  const runtime = createBrainRuntime({ isolated: true });
  runtime.registerService({
    name: 'alpha',
    initialize: () => { events.push('init:alpha'); },
    dispose: () => { events.push('dispose:alpha'); },
    health: () => ({ status: 'ok', detail: 'ready' }),
  });
  runtime.registerService({
    name: 'beta',
    initialize: async () => { events.push('init:beta'); },
    dispose: async () => { events.push('dispose:beta'); },
    health: () => ({ status: 'degraded', detail: 'warming' }),
  });

  const beforeHealth = runtime.healthSnapshot();
  assert.strictEqual(beforeHealth.initialized, false);
  await runtime.initialize();
  await runtime.initialize(); // idempotent
  assert.strictEqual(runtime.isInitialized(), true);
  assert.deepStrictEqual(events, ['init:alpha', 'init:beta']);

  const duringHealth = runtime.healthSnapshot();
  assert.strictEqual(duringHealth.initialized, true);
  assert.strictEqual(duringHealth.services.length, 2);
  assert.strictEqual(duringHealth.services[0].status, 'ok');
  assert.strictEqual(duringHealth.services[1].status, 'degraded');

  await runtime.shutdown();
  assert.strictEqual(runtime.isInitialized(), false);
  assert.deepStrictEqual(events, ['init:alpha', 'init:beta', 'dispose:beta', 'dispose:alpha']);
  console.log('  ✅ 1. BrainRuntime ordered init/health/reverse-shutdown verified');

  // 2. PromptContributorRegistry ordering, error isolation & zero globalThis backchannels
  clearPromptContributors();
  const baseCtx = {
    roleName: 'developer',
    iteration: 0,
    tier: 1,
    isPersona: false,
    isConversational: false,
    userInput: 'test',
  };

  registerPromptContributor({
    id: 'late',
    target: 'user',
    priority: 200,
    render: () => '  <custom_late />',
  });
  registerPromptContributor({
    id: 'throwing',
    target: 'user',
    priority: 50,
    render: () => { throw new Error('boom'); },
  });
  registerPromptContributor({
    id: 'early',
    target: 'user',
    priority: 10,
    render: () => '  <custom_early />',
  });
  registerPromptContributor({
    id: 'sys-only',
    target: 'system',
    priority: 20,
    render: () => '  <custom_sys />',
  });

  assert.deepStrictEqual(
    listPromptContributors('user').map((c) => c.id),
    ['early', 'throwing', 'late']
  );
  assert.deepStrictEqual(
    renderPromptContributions('user', baseCtx),
    ['  <custom_early />', '  <custom_late />']
  );
  assert.deepStrictEqual(
    renderPromptContributions('system', baseCtx),
    ['  <custom_sys />']
  );
  assert.strictEqual(unregisterPromptContributor('late'), true);
  assert.strictEqual(listPromptContributors('user').length, 2);

  // Module-scoped provider hooks must NOT leak onto globalThis[Symbol.for(...)]
  registerIdentityProvider(() => '<identity />');
  registerSelfAwarenessProvider(() => '<self_awareness />');
  registerDollMountedChecker(() => true);
  assert.strictEqual(typeof getIdentityProvider(), 'function');
  assert.strictEqual(getSelfAwarenessAnchor(), '<self_awareness />');
  assert.strictEqual(isDollMounted(), true);

  const g = globalThis as any;
  assert.strictEqual(g[Symbol.for('brain.prompts.identityProvider')], undefined);
  assert.strictEqual(g[Symbol.for('brain.dolls.manager')], undefined);
  assert.strictEqual(g[Symbol.for('brain.dolls.listenersRegistered')], undefined);

  // Restore clean state
  registerIdentityProvider(null);
  registerSelfAwarenessProvider(null);
  registerDollMountedChecker(null);
  clearPromptContributors();
  console.log('  ✅ 2. PromptContributorRegistry ordering, error isolation & zero globalThis backchannels verified');

  // 3. TurnPipeline ordering & error isolation
  const pipe = new TurnPipeline();
  const trace: string[] = [];
  pipe.registerHook({
    name: 'second',
    order: 20,
    beforeTurn: async () => { trace.push('before:2'); },
    afterTurn: async (_ctx, res) => { trace.push(`after:2:${res.output}`); },
    onError: async (_ctx, err: any) => { trace.push(`err:2:${err.message}`); },
  });
  pipe.registerHook({
    name: 'failing',
    order: 10,
    beforeTurn: async () => { trace.push('before:fail'); throw new Error('hook-boom'); },
    afterTurn: async () => { trace.push('after:fail'); throw new Error('after-boom'); },
    onError: async () => { trace.push('err:fail'); throw new Error('onError-boom'); },
  });
  pipe.registerHook({
    name: 'first',
    order: 5,
    beforeTurn: async () => { trace.push('before:1'); },
    afterTurn: async (_ctx, res) => { trace.push(`after:1:${res.output}`); },
    onError: async (_ctx, err: any) => { trace.push(`err:1:${err.message}`); },
  });

  const ctx = {
    session: { sessionId: 's1', context: {}, history: [] } as any,
    sessionId: 's1',
    userInput: 'hello',
    history: [],
  };
  await pipe.runBeforeTurn(ctx);
  await pipe.runAfterTurn(ctx, { output: 'ok' });
  await pipe.runOnError(ctx, new Error('kaboom'));

  assert.deepStrictEqual(trace, [
    'before:1',
    'before:fail',
    'before:2',
    'after:1:ok',
    'after:fail',
    'after:2:ok',
    'err:1:kaboom',
    'err:fail',
    'err:2:kaboom',
  ]);
  assert.strictEqual(pipe.unregisterHook('failing'), true);
  assert.strictEqual(pipe.listHooks().length, 2);
  console.log('  ✅ 3. TurnPipeline ordering & error isolation verified');

  console.log('\n🎉 All Composition Integration tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
