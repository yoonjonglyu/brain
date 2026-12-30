import assert from 'assert';
import { Registry, EventBus, ServiceContainer } from '../../src/kernel/index.js';

async function runKernelTests() {
  console.log('🧪 Starting Kernel Primitives Unit Tests...\n');

  // 1. Registry
  console.log('▶ 1. Testing Registry');
  const reg = new Registry<{ name: string; aliases?: string[]; value: number }>('test');
  reg.register({ name: 'add', aliases: ['plus', '+'], value: 1 });

  assert.strictEqual(reg.size, 1);
  assert.strictEqual(reg.get('add')?.value, 1);
  assert.strictEqual(reg.get('plus')?.value, 1);
  assert.strictEqual(reg.get('+')?.value, 1);
  assert.strictEqual(reg.get('ADD')?.value, 1, 'Case-insensitive lookup');
  assert.strictEqual(reg.has('minus'), false);

  assert.throws(() => reg.register({ name: 'add', value: 2 }), /already registered/);
  reg.register({ name: 'add', value: 2 }, true);
  assert.strictEqual(reg.get('add')?.value, 2);

  // Overwriting a registration removes its stale aliases. Do not allow a
  // stale alias to resolve or unregister the new owner.
  assert.strictEqual(reg.has('plus'), false);
  assert.strictEqual(reg.has('+'), false);
  assert.strictEqual(reg.unregister('plus'), false);
  assert.strictEqual(reg.has('add'), true);
  reg.register({ name: 'add', aliases: ['sum'], value: 3 }, true);
  assert.strictEqual(reg.get('sum')?.value, 3);
  assert.strictEqual(reg.unregister('sum'), true);
  assert.strictEqual(reg.has('add'), false);
  console.log('   ✅ Registry passed all checks.');

  // 2. EventBus
  console.log('▶ 2. Testing EventBus');
  const bus = new EventBus();
  const received: string[] = [];
  const unsub = bus.on<string>('greeting', (msg) => {
    received.push(msg);
  });

  bus.emit('greeting', 'hello');
  bus.emit('greeting', 'world');
  assert.deepStrictEqual(received, ['hello', 'world']);

  unsub();
  bus.emit('greeting', 'ignored');
  assert.strictEqual(received.length, 2);
  console.log('   ✅ EventBus passed all checks.');

  // 3. ServiceContainer
  console.log('▶ 3. Testing ServiceContainer');
  const container = new ServiceContainer();
  container.registerInstance('config', { env: 'test' });
  container.registerSingleton('counter', () => ({ count: 0 }));
  container.registerTransient('random', () => ({ id: Math.random() }));

  assert.deepStrictEqual(container.get('config'), { env: 'test' });

  const c1 = container.get<any>('counter');
  c1.count += 5;
  const c2 = container.get<any>('counter');
  assert.strictEqual(c2.count, 5, 'Singleton maintains state across calls');

  const r1 = container.get<any>('random');
  const r2 = container.get<any>('random');
  assert.notStrictEqual(r1.id, r2.id, 'Transient creates fresh instances');

  // Verify built-in tokens and structural singletons via Layer-5 Composition Root
  const { TOKENS, defaultContainer } = await import('../../src/composition/container.js');
  const pathGuard = defaultContainer.get<any>(TOKENS.PathGuard);
  assert.ok(pathGuard, 'PathGuard should resolve from container');
  const pgModule = await import('../../src/guards/path-guard.js');
  const PathGuard = pgModule.PathGuard || (pgModule.default as any)?.PathGuard;
  assert.ok(PathGuard, 'PathGuard class should exist');
  assert.strictEqual(pathGuard, PathGuard.getInstance(), 'Container resolves singleton instance');

  const modelManager = defaultContainer.get<any>(TOKENS.ModelManager);
  assert.ok(modelManager, 'ModelManager should resolve from container');
  const mmModule = await import('../../src/models/index.js');
  const ModelManager = mmModule.ModelManager || (mmModule.default as any)?.ModelManager;
  assert.ok(ModelManager, 'ModelManager class should exist');
  assert.strictEqual(modelManager, ModelManager.getInstance(), 'ModelManager is singleton');

  // Verify ALL registered TOKENS resolve without error
  for (const [tokenName, tokenValue] of Object.entries(TOKENS)) {
    const resolved = defaultContainer.get<any>(tokenValue);
    assert.ok(resolved, `Token '${tokenName}' must resolve from defaultContainer`);
  }

  console.log('   ✅ ServiceContainer passed all checks.');

  // 4. Native ESM Export Contract Verification (Zero CJS module.exports masking)
  console.log('▶ 4. Testing Native ESM Named & Star Exports');
  const { DEFAULT_BUDGET_CONFIG } = await import('../../src/core/context/budget.js');
  assert.ok(DEFAULT_BUDGET_CONFIG?.tierSoftBudgets, 'DEFAULT_BUDGET_CONFIG named export must exist');
  const { ROLE_ALIASES, ProfileOrchestrator } = await import('../../src/core/skills/orchestrator.js');
  assert.ok(ROLE_ALIASES && ProfileOrchestrator, 'orchestrator named exports must exist');
  const { ENV_DEFINITIONS } = await import('../../src/infra/config/index.js');
  assert.ok(Array.isArray(ENV_DEFINITIONS) && ENV_DEFINITIONS.length > 0, 'ENV_DEFINITIONS named export must exist');
  const { resolveModelCapabilities } = await import('../../src/models/index.js');
  assert.strictEqual(typeof resolveModelCapabilities, 'function', 'models barrel must expose resolveModelCapabilities');
  const { kernelToolRegistry } = await import('../../src/agent-tools/index.js');
  assert.ok(kernelToolRegistry && kernelToolRegistry.size > 0, 'agent-tools barrel must expose kernelToolRegistry');
  const { parseAgentXml, validate } = await import('../../src/protocol/index.js');
  assert.strictEqual(typeof parseAgentXml, 'function');
  assert.strictEqual(typeof validate, 'function');
  console.log('   ✅ Native ESM named & barrel exports verified cleanly.');

  console.log('\n🎉 ALL KERNEL TESTS PASSED CLEANLY!\n');
  process.exit(0);
}

runKernelTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

