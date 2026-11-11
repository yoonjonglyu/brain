import assert from 'assert';
import { SystemKnowledgeBase, defaultSystemKnowledge } from '../../src/core/knowledge/system-knowledge';
import { readSystemGuideAsync } from '../../src/agent-tools/system';
import { recallAsync } from '../../src/agent-tools/memory';
import { AgentLoop } from '../../src/core/engine/agent-loop';
import harness, { HarnessGuardrailError } from '../../src/harness';
import type { Session, ExecutionStats } from '../../src/types/session';

async function runSystemKnowledgeTests() {
  console.log('🧪 Starting System Knowledge & Loop Breaker Test Suite...\n');

  // 1. SystemKnowledgeBase direct operations
  console.log('▶ 1. Testing SystemKnowledgeBase listTopics and readTopic');
  const topics = defaultSystemKnowledge.listTopics();
  assert.ok(Array.isArray(topics) && topics.length >= 4, 'Should load at least 4 system knowledge topics');
  const topicIds = topics.map((t) => t.id);
  assert.ok(topicIds.includes('cron_and_delivery'), 'Should include cron_and_delivery');
  assert.ok(topicIds.includes('security_and_secrets'), 'Should include security_and_secrets');
  assert.ok(topicIds.includes('sandbox_and_execution'), 'Should include sandbox_and_execution');
  assert.ok(topicIds.includes('models_and_routing'), 'Should include models_and_routing');
  console.log(`   ✅ Successfully discovered ${topics.length} system knowledge guides: ${topicIds.join(', ')}`);

  console.log('▶ 2. Testing readTopic content retrieval');
  const cronGuide = defaultSystemKnowledge.readTopic('cron_and_delivery');
  assert.strictEqual(cronGuide.success, true);
  assert.ok(cronGuide.content?.includes('TELEGRAM_BOT_TOKEN') || cronGuide.content?.includes('텔레그램'), 'Cron guide should mention Telegram Bot Token handling');
  assert.ok(cronGuide.content?.includes('deliver'), 'Cron guide should explain deliver parameter');

  const invalidGuide = defaultSystemKnowledge.readTopic('unsupported_topic_xyz');
  assert.strictEqual(invalidGuide.success, false);
  assert.ok(Array.isArray(invalidGuide.availableTopics));
  console.log('   ✅ readTopic retrieves full markdown content and handles missing topics gracefully.');

  // 2. Search capabilities
  console.log('▶ 3. Testing natural language search across knowledge base');
  const searchResults = defaultSystemKnowledge.search('telegram cron deliver token', 3);
  assert.ok(searchResults.length > 0, 'Search should find relevant topics');
  assert.strictEqual(searchResults[0].id, 'cron_and_delivery');
  assert.ok(searchResults[0].snippet.length > 0, 'Should include relevant text snippet');
  console.log(`   ✅ Search ranked '${searchResults[0].id}' as top match with score ${searchResults[0].relevance}`);

  // 3. System skill integration
  console.log('▶ 4. Testing system.readSystemGuideAsync agent tool');
  const sysToolList = await readSystemGuideAsync();
  assert.strictEqual(sysToolList.success, true);
  assert.ok(Array.isArray(sysToolList.topics));

  const sysToolDetail = await readSystemGuideAsync('security_and_secrets');
  assert.strictEqual(sysToolDetail.success, true);
  assert.ok(sysToolDetail.content.includes('.env'));
  console.log('   ✅ system.readSystemGuideAsync tool functions properly.');

  // 4. Memory recall integration
  console.log('▶ 5. Testing memory.recallAsync with scope=system');
  const memResult = await recallAsync('sandbox execution policy', 'system');
  assert.strictEqual(memResult.success, true);
  assert.ok(Array.isArray(memResult.systemKnowledgeMatches));
  assert.ok(memResult.systemKnowledgeMatches.some((m: any) => m.id === 'sandbox_and_execution'));
  console.log('   ✅ memory.recallAsync successfully pulls system architecture guides on-demand.');

  // 5. AgentLoop Loop Breaker for repeated guardrail breaches
  console.log('▶ 6. Testing AgentLoop Loop Breaker on consecutive guardrail violations');
  const agentLoop = new AgentLoop();
  const mockSession: Session = {
    sessionId: 'test-loopbreaker-sess',
    profile: {
      profileId: 'developer',
      name: 'Developer',
    },
    context: {
      role: 'developer',
      runtime: {
        maxIterations: 10,
      },
    },
  } as any;

  const mockStats: ExecutionStats = {
    apiCalls: 0,
    tokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    startTime: Date.now(),
  };

  // Mock harness.execute to simulate consecutive guardrail violations
  const originalExecute = harness.execute;
  let breachAttempts = 0;
  harness.execute = (async () => {
    breachAttempts++;
    throw new HarnessGuardrailError(
      "Access to sensitive file '.env' is forbidden by security guardrails.",
      '<system_feedback><status>rejected</status></system_feedback>'
    );
  }) as any;

  try {
    const loopResult = await agentLoop.runStep(
      mockSession,
      'read .env file please',
      [],
      mockStats,
      0,
      null,
      null,
      {
        executeTool: async () => ({ toolResult: { success: true } }),
        isReadOnlyShellCommand: () => true,
        formatOutput: (s) => s,
        truncateForHistory: (s) => s,
      }
    );

    assert.strictEqual(loopResult.isLoopBreaker, true, 'Result should have isLoopBreaker set to true');
    assert.ok(loopResult.output.includes('보안 가드레일 루프 중단'), 'Output should contain user-facing Korean warning');
    assert.strictEqual(breachAttempts, 2, 'Should abort on 2nd consecutive guardrail breach instead of looping 10 times');
    console.log(`   ✅ Loop Breaker successfully stopped runaway loop after ${breachAttempts} iterations.`);
  } finally {
    harness.execute = originalExecute;
  }

  console.log('\n🎉 [Success] All System Knowledge and Loop Breaker tests passed 100%!');
}

runSystemKnowledgeTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});
