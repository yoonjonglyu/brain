import assert from 'assert';
import runner from '../src/core/execution/runner';
import commandRegistry from '../src/commands';

async function runCommandRegistryTests() {
  console.log('🧪 Starting Command Registry Integration Tests...\n');

  const session = await runner.initialize();

  // 1. /workspace pwd
  console.log('▶ 1. Testing /workspace command');
  const res1 = await runner.handleSlashCommand(session, '/workspace');
  assert.ok(res1 && res1.output?.includes('[Workspace Root]'));

  // 2. /compact
  console.log('▶ 2. Testing /compact command');
  session.history = [
    { turn: 1, input: 'hello', output: 'hi' },
    { turn: 2, input: 'how are you', output: 'good' },
    { turn: 3, input: 'what is your name', output: 'brain' },
  ];
  const res2 = await runner.handleSlashCommand(session, '/compact 1');
  assert.ok(res2 && res2.output?.includes('[컨텍스트 압축 완료]'));
  assert.strictEqual(session.history.length, 1);

  // 3. Custom Command Registration (Plugin simulation)
  console.log('▶ 3. Testing custom command plugin registration');
  commandRegistry.register({
    name: 'custom-ping',
    aliases: ['cping'],
    description: 'Custom ping for plugins',
    category: 'plugin',
    async execute(args) {
      return { output: `PONG: ${args.join(' ')}`, stats: { apiCalls: 0, tokens: 0 } };
    },
  });

  const res3 = await runner.handleSlashCommand(session, '/custom-ping foo bar');
  assert.strictEqual(res3?.output, 'PONG: foo bar');

  const res4 = await runner.handleSlashCommand(session, '/cping alias-test');
  assert.strictEqual(res4?.output, 'PONG: alias-test');

  console.log('   ✅ Custom plugin command executed seamlessly through CommandRegistry.');

  console.log('\n🎉 ALL COMMAND REGISTRY TESTS PASSED CLEANLY!\n');
}

runCommandRegistryTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
