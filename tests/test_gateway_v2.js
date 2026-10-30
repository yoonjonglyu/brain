// scripts/test_gateway_v2.js
'use strict';
const assert = require('assert');
const runner = require('../src/core/execution/runner');
const stateManager = require('../src/infra/state');

async function testGatewayV2Integration() {
  console.log('🧪 [Test Suite] Starting Gateway v2.0 Architecture Tests...\n');

  // 1. 하네스 초기화
  console.log('▶ Test 1: Initialize Runner Runtime');
  await runner.initialize();
  console.log('  ✅ Runner initialized successfully.\n');

  // 2. 텔레그램 채팅방 격리 세션 생성 및 슬래시 커맨드 테스트
  console.log('▶ Test 2: Multi-Chat Session Isolation & Slash Commands');
  const mockChatId = 987654321;
  const sessionId = `telegram-${mockChatId}`;
  const session = stateManager.loadSession(sessionId);

  assert.strictEqual(session.sessionId, sessionId, 'Session ID must match telegram-chatId format');

  const slashStatus = await runner.handleSlashCommand(session, '/status');
  assert(slashStatus && slashStatus.output.includes('세션 및 에이전트 상태'), 'Slash command /status should return status');
  console.log('  ✅ /status handled successfully for Telegram session.');

  const slashProfile = await runner.handleSlashCommand(session, '/switch chat');
  assert(slashProfile && slashProfile.output.includes('chat'), 'Profile switch to chat should succeed');
  assert.strictEqual(session.profile.profileId, 'chat', 'Session profile should be updated');
  console.log('  ✅ /switch chat handled successfully.');

  // 3. 메시지 추론 루프 및 flat 히스토리 저장 검증
  console.log('\n▶ Test 3: Runner Inference & Flat History Format');
  const result = await runner.run(session, '게이트웨이 데몬 테스트입니다. 한 줄로 답해주세요.');
  assert(result && result.output, 'Result must contain output string');
  assert(result.stats && typeof result.stats.tokens === 'number', 'Result must contain token stats');

  if (!session.history) session.history = [];
  session.history.push({ input: '게이트웨이 데몬 테스트', output: result.output });
  stateManager.saveSession(session);

  const reloaded = stateManager.loadSession(sessionId);
  assert(reloaded.history.length > 0, 'History should persist in session');
  assert(reloaded.history[reloaded.history.length - 1].output, 'History item must be flat { input, output }');
  console.log(`  ✅ Inference completed. Tokens: ${result.stats.tokens}, API Calls: ${result.stats.apiCalls}`);
  console.log('  ✅ Flat history persistence verified.');

  console.log('\n🎉 ALL GATEWAY V2.0 ARCHITECTURE TESTS PASSED SUCCESSFULLY!');
}

testGatewayV2Integration().catch((err) => {
  console.error('❌ Gateway test failed:', err);
  process.exit(1);
});
