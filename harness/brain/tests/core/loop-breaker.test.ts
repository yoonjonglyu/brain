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

    assert.strictEqual(loopResult.stats?.apiCalls, 2, 'Count both rejected responses even without usage metadata');
    assert.strictEqual(loopResult.stats?.tokens, 0, 'Do not reuse the last model usage on rejection');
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

    assert.strictEqual(xmlLoopResult.stats?.apiCalls, 5, 'Include the final rejected response at the retry limit');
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

  // 9. PlanCoordinator linear history growth (no 2^N duplication) & empty-step fallback + buildCorrectionPromptXml
  console.log('▶ 9. Testing PlanCoordinator linear history & correction output feedback');
  const { default: planCoordinator } = await import('../../src/core/engine/plan-coordinator.js');
  const { buildCorrectionPromptXml } = await import('../../src/protocol/builder.js');
  const corrXml = buildCorrectionPromptXml(new Error('Missing final_response'), '<bad_xml>oops</bad_xml>');
  assert.ok(corrXml.includes('<violated_output>') && corrXml.includes('oops'), 'buildCorrectionPromptXml must include brokenOutput snippet');

  const planRes = await planCoordinator.executeStepsAndVerify({
    session: { sessionId: 'plan-linear-test', context: { role: 'developer', layer: {} } } as any,
    userInput: 'Do 3 steps',
    steps: [
      { id: '1', description: 'Step one' },
      { id: '2', description: 'Step two' },
      { id: '3', description: 'Step three' },
    ],
    history: [{ turn: 1, input: 'Start', output: 'Plan ready' }],
    stats: { apiCalls: 0, tokens: 0 },
    runStepFn: async (_s, inp, hist) => ({
      output: 'Done',
      stats: { apiCalls: 1, tokens: 10 },
      history: [...hist, { turn: hist.length + 1, input: inp, output: 'Step completed' }],
    }),
  });
  // Initial history = 1, plus exactly 1 entry per executed step (3) = 4 total (not 2^3 = 8+)
  assert.strictEqual(planRes.history?.length, 4, `PlanCoordinator must keep linear history length 4 (got ${planRes.history?.length})`);

  // 10. ResponseDispatcher tracks consecutive same-tool failures even with tweaked arguments
  const { default: responseDispatcher } = await import('../../src/core/engine/response-dispatcher.js');
  const trackerCtx: any = {
    session: { sessionId: 'streak-test', context: { layer: {} } },
    currentInput: 'run',
    currentHistory: [],
    stats: { apiCalls: 0, tokens: 0 },
    iteration: 0,
    maxIterations: 20,
    onProgress: null,
    modelOverride: null,
    toolGuardrailTracker: { lastSignature: '', failureStreak: 0, lastToolName: '', toolNameFailureStreak: 0 },
  };
  let dispatchOut: any = null;
  for (let i = 0; i < 6; i++) {
    dispatchOut = await responseDispatcher.handleToolCall(
      { tool_call: { skill: 'file', skillName: 'readFileAsync', args: { filePath: `missing_${i}.txt` } } },
      '<agent_response/>',
      trackerCtx,
      async () => ({ toolResult: { skill: 'file', skillName: 'readFileAsync', success: false, error: 'ENOENT' } }),
      () => true,
      (s) => s
    );
    if (dispatchOut.action === 'return') break;
  }
  assert.strictEqual(dispatchOut?.action, 'return', 'Consecutive same-tool failures with tweaked args must trigger loop hard stop');
  console.log('   ✅ PlanCoordinator linear history, correction output snippet & tweaked-arg tool streak stop verified.');

  // 11. Expanded tool output budget, batch duplicate read guardrail & writeFileAsync validation
  console.log('▶ 11. Testing expanded tool output budget, batch read guardrail & writeFileAsync arg validation');
  const { buildToolResultXml, serializeTurnInputToXml } = await import('../../src/protocol/builder.js');
  const midSize = 'A'.repeat(4900);
  const midXml = buildToolResultXml({ skill: 'file', skillName: 'readFileAsync', success: true, output: midSize });
  assert.ok(midXml.includes(midSize) && !midXml.includes('[truncated:'), '4900-char source file output must fit intact under 5000-char default cap');
  const hugeSize = 'HEAD' + 'B'.repeat(9492) + 'TAIL';
  const hugeXml = buildToolResultXml({ skill: 'file', skillName: 'readFileAsync', success: true, output: hugeSize });
  assert.ok(hugeXml.includes('[truncated: 9500 chars total; preserved head & tail') && hugeXml.includes('HEAD') && hugeXml.includes('TAIL'), '9500-char output must trigger semantic head/tail truncation');

  const batchCtx: any = {
    session: { sessionId: 'batch-dup-test', context: { layer: {} } },
    currentInput: 'edit files',
    currentHistory: [],
    stats: { apiCalls: 0, tokens: 0 },
    iteration: 0,
    maxIterations: 20,
    onProgress: null,
    modelOverride: null,
    toolGuardrailTracker: { lastSignature: '', failureStreak: 0, lastToolName: '', toolNameFailureStreak: 0 },
  };
  const batchReads = {
    tool_calls: [
      { request_id: 'r1', skill: 'file', skillName: 'readFileAsync', args: { filePath: 'a.js' } },
      { request_id: 'r2', skill: 'file', skillName: 'readFileAsync', args: { filePath: 'b.js' } },
    ],
  };
  const okExec = async (tc: any) => ({
    toolResult: { request_id: tc.request_id, skill: tc.skill, skillName: tc.skillName, args: tc.args, success: true, output: 'ok', summary: 'ok' },
  });
  const b1 = await responseDispatcher.handleToolCall(batchReads, '', batchCtx, okExec, () => true, (s) => s);
  assert.strictEqual(b1.action, 'continue');
  assert.ok(!serializeTurnInputToXml(b1.nextInput).xml.includes('DUPLICATE CALL DETECTED'), '1st parallel read batch must not warn');

  const b2 = await responseDispatcher.handleToolCall(batchReads, '', batchCtx, okExec, () => true, (s) => s);
  assert.strictEqual(b2.action, 'continue');
  assert.ok(serializeTurnInputToXml(b2.nextInput).xml.includes('DUPLICATE CALL DETECTED'), '2nd parallel read batch must warn via <loop_warning>');

  // A mutating writeFileAsync must reset the read counters so post-edit re-read works cleanly
  const writeCall = { tool_call: { request_id: 'w1', skill: 'file', skillName: 'writeFileAsync', args: { filePath: 'a.js', data: 'updated' } } };
  const bw = await responseDispatcher.handleToolCall(writeCall, '', batchCtx, okExec, () => true, (s) => s);
  assert.strictEqual(bw.action, 'continue');
  const bAfterWrite = await responseDispatcher.handleToolCall(batchReads, '', batchCtx, okExec, () => true, (s) => s);
  assert.strictEqual(bAfterWrite.action, 'continue');
  assert.ok(!serializeTurnInputToXml(bAfterWrite.nextInput).xml.includes('DUPLICATE CALL DETECTED'), 'Read after mutation must reset duplicate read counter');

  // 3rd un-mutated repeat must stop the loop as a Read Loop Breaker (never false-success)
  await responseDispatcher.handleToolCall(batchReads, '', batchCtx, okExec, () => true, (s) => s);
  const b3 = await responseDispatcher.handleToolCall(batchReads, '', batchCtx, okExec, () => true, (s) => s);
  assert.strictEqual(b3.action, 'return', '3rd repeated read batch without mutation must halt loop');
  assert.strictEqual(b3.result?.isLoopBreaker, true, 'Read-only loop halt must mark isLoopBreaker=true');
  assert.ok(b3.result?.error instanceof Error, 'Read-only loop halt must attach an Error');
  assert.ok(b3.result?.output?.includes('Read Loop Aborted'), 'Read-only loop halt must clearly state Read Loop Aborted');

  const { default: brainEngine } = await import('../../src/core/engine/engine.js');
  const sample50Lines = Array.from({ length: 50 }, (_, idx) => `line_${idx + 1}: const value = ${idx};`).join('\n');
  const histKept = (brainEngine as any)._truncateForHistory(sample50Lines);
  assert.ok(!histKept.includes('lines omitted for compact context'), 'Default _truncateForHistory must preserve 50-line (~2.5KB) source files intact');

  const { normalizeMiddleware } = await import('../../src/core/middleware/normalize-middleware.js');
  const normRes = await normalizeMiddleware.beforeExecute!({
    session: {} as any,
    iteration: 0,
    toolCall: { skill: 'file', skillName: 'writeFileAsync', args: { filePath: 'empty.txt', fileContent: '' } },
  });
  assert.strictEqual(normRes?.status, 'continue');
  assert.strictEqual(normRes?.modifiedCall?.args?.data, '', 'normalizeMiddleware must map empty fileContent to data=""');

  const { writeFileAsync } = await import('../../src/agent-tools/file/index.js');
  let writeErr = '';
  try {
    await (writeFileAsync as any)('x.txt', undefined);
  } catch (e: any) {
    writeErr = e?.message || '';
  }
  assert.ok(writeErr.includes("Missing required string argument 'data'"), `Expected clear writeFileAsync data error, got: ${writeErr}`);
  console.log('   ✅ Expanded tool output budget, batch read guardrail, mutation reset & writeFileAsync validation verified.');

  console.log('\n🎉 [Success] All Loop Breaker and Domain Guidance tests passed 100%!');
}

runLoopBreakerAndDomainGuidanceTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});

