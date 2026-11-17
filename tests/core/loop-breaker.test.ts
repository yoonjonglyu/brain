import assert from 'assert';
import skillLoader from '../../src/core/skills/skill-loader.js';
import domainLibrary from '../../src/core/memory/domain-library.js';
import { recallDomainGuidanceAsync, recallAsync } from '../../src/agent-tools/memory/index.js';
import { AgentLoop } from '../../src/core/engine/agent-loop.js';
import harness, { HarnessGuardrailError } from '../../src/harness/index.js';
import outputInterceptor from '../../src/guards/output-interceptor.js';
import { parseAgentXml } from '../../src/protocol/parser.js';
import type { Session, ExecutionStats } from '../../src/types/index.js';

async function runLoopBreakerAndDomainGuidanceTests() {
  console.log('🧪 Starting Loop Breaker & Domain Guidance Integrated Test Suite...\n');

  // 1. Skill System: cronjob-telegram-delivery verification
  console.log('▶ 1. Testing cronjob-telegram-delivery skill guidance');
  skillLoader.reload();
  const cronSkill = skillLoader.skills.get('cronjob-telegram-delivery');
  assert.ok(cronSkill, 'cronjob-telegram-delivery skill should be registered');
  assert.ok(
    cronSkill.instructions.includes('Never attempt to read `.env`') ||
    cronSkill.instructions.includes('.env'),
    'Skill should instruct against reading .env'
  );
  assert.ok(
    cronSkill.instructions.includes('deliver'),
    'Skill should explain deliver parameter usage'
  );
  console.log('   ✅ cronjob-telegram-delivery skill contains explicit secret avoidance and delivery guidelines.');

  // 2. Domain Memory: seed domains and guidance
  console.log('▶ 2. Testing DomainLibrary seed domains (cron & security)');
  domainLibrary.loadAll();
  const cronGuidance = domainLibrary.getDomainGuidance('cron', 5);
  assert.ok(cronGuidance.length > 0, 'DomainLibrary should provide guidance for cron domain');
  assert.ok(
    cronGuidance.some((g) => g.includes('.env') || g.includes('deliver') || g.includes('Telegram')),
    'Cron guidance should advise on automatic telegram delivery without .env inspection'
  );

  const secGuidance = domainLibrary.getDomainGuidance('security', 5);
  assert.ok(secGuidance.length > 0, 'DomainLibrary should provide guidance for security domain');
  assert.ok(
    secGuidance.some((g) => g.includes('path-guard') || g.includes('secret') || g.includes('.env')),
    'Security guidance should warn about path guardrails'
  );
  console.log(`   ✅ DomainLibrary has active guidance for cron (${cronGuidance.length} items) and security (${secGuidance.length} items).`);

  // 3. Domain detection
  console.log('▶ 3. Testing DomainLibrary domain detection');
  assert.strictEqual(domainLibrary.detectDomain('register a cron job for every morning at 8am'), 'cron');
  assert.strictEqual(domainLibrary.detectDomain('recurring morning briefing telegram schedule'), 'cron');
  assert.strictEqual(domainLibrary.detectDomain('check security and path guard token'), 'security');
  console.log('   ✅ detectDomain accurately classifies cron and security intents.');

  // 4. Memory tool integration: recallDomainGuidanceAsync
  console.log('▶ 4. Testing memory.recallDomainGuidanceAsync tool');
  const toolResult = await recallDomainGuidanceAsync('cron');
  assert.strictEqual(toolResult.success, true);
  assert.strictEqual(toolResult.domain, 'cron');
  assert.ok(Array.isArray(toolResult.guidance) && toolResult.guidance.length > 0);

  const recallResult = await recallAsync('cron', 'domain');
  assert.strictEqual(recallResult.success, true);
  assert.ok(recallResult.domainGuidance?.lessons?.length > 0);
  console.log('   ✅ memory tool retrieves domain lessons on-demand cleanly.');

  // 5. AgentLoop Loop Breaker for repeated guardrail breaches
  console.log('▶ 5. Testing AgentLoop Loop Breaker on consecutive guardrail violations');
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
    assert.ok(loopResult.output.includes('Security Guardrail Loop Aborted'), 'Output should contain user-facing security loop warning');
    assert.strictEqual(breachAttempts, 2, 'Should abort on 2nd consecutive guardrail breach instead of looping 10 times');
    console.log(`   ✅ Loop Breaker successfully stopped runaway loop after ${breachAttempts} iterations.`);
  } finally {
    harness.execute = originalExecute;
  }

  // 6. AgentLoop XML format/schema retry limit (default 5 attempts, distinct from 2-strike security)
  console.log('▶ 6. Testing AgentLoop 5-retry limit for consecutive XML format failures');
  let xmlFailAttempts = 0;
  harness.execute = (async () => {
    xmlFailAttempts++;
    throw new HarnessGuardrailError(
      'Schema Violation: Must contain at least one of tool_call, final_response, partial_response, error_response',
      '<system_feedback><status>rejected</status></system_feedback>'
    );
  }) as any;

  try {
    const xmlLoopResult = await agentLoop.runStep(
      mockSession,
      'invalid xml loop check',
      [],
      { apiCalls: 0, tokens: 0, promptTokens: 0, completionTokens: 0 },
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

    assert.strictEqual(xmlLoopResult.isLoopBreaker, true, 'XML failure limit must set isLoopBreaker=true');
    assert.ok(xmlLoopResult.output.includes('XML Format Error Loop Aborted'), 'Output must distinguish XML format stop from security breach');
    assert.strictEqual(xmlFailAttempts, 5, 'Should allow up to 5 consecutive XML format failures before aborting');
    console.log(`   ✅ XML format failure retry cap cleanly stopped at ${xmlFailAttempts} attempts.`);
  } finally {
    harness.execute = originalExecute;
  }

  // 7. OutputInterceptor inspects ALL entries in parallel tool_calls (2nd entry blocked by PathGuard / global security)
  console.log('▶ 7. Testing OutputInterceptor parallel tool_calls security inspection');
  const parallelUnsafeXml = [
    '<agent_response>',
    '  <tool_call><skill>file</skill><skillName>readFileAsync</skillName><args>{"filePath":"package.json"}</args></tool_call>',
    '  <tool_call><skill>file</skill><skillName>readFileAsync</skillName><args>{"filePath":".env"}</args></tool_call>',
    '</agent_response>',
  ].join('\n');
  const interceptParallel = outputInterceptor.intercept(parallelUnsafeXml, 'developer');
  assert.strictEqual(interceptParallel.isValid, false, '2nd parallel tool_call targeting .env must be blocked');
  assert.ok(String(interceptParallel.reason || '').includes('Security Violation'), 'Expected Security Violation reason');

  // 8. Protocol parser handles loose JSON inside string <args> in multi-tool responses
  const looseParallelXml = [
    '<agent_response>',
    '  <tool_call><skill>file</skill><skillName>readFileAsync</skillName><args>{filePath: \'README.md\', startLine: 1,}</args></tool_call>',
    '</agent_response>',
  ].join('\n');
  const parsedLoose = parseAgentXml(looseParallelXml);
  assert.strictEqual(parsedLoose.tool_call?.args?.filePath, 'README.md');
  assert.strictEqual(parsedLoose.tool_call?.args?.startLine, 1);
  console.log('   ✅ OutputInterceptor parallel tool_calls validation & loose JSON string <args> verified.');

  console.log('\n🎉 [Success] All Loop Breaker and Domain Guidance tests passed 100%!');
}

runLoopBreakerAndDomainGuidanceTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});

