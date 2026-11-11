import assert from 'assert';
import { Registry, EventBus, ServiceContainer } from '../../src/kernel';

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

  assert.strictEqual(reg.unregister('plus'), true);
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

  // Verify built-in tokens and structural singletons
  const { TOKENS, defaultContainer } = await import('../../src/kernel/container');
  const pathGuard = defaultContainer.get<any>(TOKENS.PathGuard);
  assert.ok(pathGuard, 'PathGuard should resolve from container');
  const pgModule = await import('../../src/guards/path-guard');
  const PathGuard = pgModule.PathGuard || (pgModule.default as any)?.PathGuard;
  assert.ok(PathGuard, 'PathGuard class should exist');
  assert.strictEqual(pathGuard, PathGuard.getInstance(), 'Container resolves singleton instance');

  const modelManager = defaultContainer.get<any>(TOKENS.ModelManager);
  assert.ok(modelManager, 'ModelManager should resolve from container');
  const mmModule = await import('../../src/models');
  const ModelManager = mmModule.ModelManager || (mmModule.default as any)?.ModelManager;
  assert.ok(ModelManager, 'ModelManager class should exist');
  assert.strictEqual(modelManager, ModelManager.getInstance(), 'ModelManager is singleton');

  console.log('   ✅ ServiceContainer passed all checks.');

  console.log('\n🎉 ALL KERNEL TESTS PASSED CLEANLY!\n');
  process.exit(0);
}

runKernelTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

