import assert from 'assert';
import runner from '../../src/core/engine/runner.js';
import commandRegistry from '../../src/commands/index.js';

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

  // 4. Testing extracted domain commands
  console.log('▶ 4. Testing domain command handlers (/status, /help, /model, /setup)');
  const resHelp = await runner.handleSlashCommand(session, '/help');
  assert.ok(resHelp && resHelp.output?.includes('Brain Agent CLI 명령어 안내'));

  const resStatus = await runner.handleSlashCommand(session, '/status');
  assert.ok(resStatus && resStatus.output?.includes('현재 세션 및 에이전트 상태'));

  const resSetup = await runner.handleSlashCommand(session, '/setup');
  assert.ok(resSetup && resSetup.output?.includes('Brain 간편 설정 마법사'));

  const resModel = await runner.handleSlashCommand(session, '/model');
  assert.ok(resModel && resModel.output?.includes('AI 모델 목록'));

  console.log('   ✅ All domain command handlers routed cleanly through CommandRegistry.');

  console.log('\n🎉 ALL COMMAND REGISTRY TESTS PASSED CLEANLY!\n');
  process.exit(0);
}

runCommandRegistryTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

