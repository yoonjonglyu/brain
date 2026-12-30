import '../../src/composition/bootstrap.js';
import assert from 'assert';
import { parseAgentXml } from '../../src/protocol/parser.js';
import { validate } from '../../src/protocol/validator.js';
import { buildToolFeedbackXml, serializeTurnInputToXml } from '../../src/protocol/builder.js';
import config from '../../src/infra/config/index.js';
import { inspectDirectoryOverview } from '../../src/agent-tools/file/index.js';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';
import proprioceptionMonitor from '../../src/infra/telemetry/index.js';

async function runTests() {
  console.log('🧪 Starting Parallel Tool Calling & Inspect Directory Tests...\n');

  // Test 1: XML Parser with multiple <tool_call> tags
  console.log('▶ Test 1: Parse multiple <tool_call> tags in a single agent_response');
  const xmlSample = `
<agent_response>
  <thinking>Reading two files in parallel</thinking>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "package.json"}</args>
  </tool_call>
  <tool_call>
    <skill>file</skill>
    <skillName>readFileAsync</skillName>
    <args>{"filePath": "tsconfig.json"}</args>
  </tool_call>
</agent_response>
`;
  const parsed = parseAgentXml(xmlSample);
  assert(parsed.tool_calls && parsed.tool_calls.length === 2, 'Should have 2 tool calls');
  assert.strictEqual(parsed.tool_calls[0].args.filePath, 'package.json');
  assert.strictEqual(parsed.tool_calls[1].args.filePath, 'tsconfig.json');
  assert.strictEqual(parsed.tool_call?.args.filePath, 'package.json', 'Should keep first tool call in tool_call for backward compat');
  const validated = validate(xmlSample);
  assert.strictEqual(validated.success, true);
  assert.strictEqual(validated.data?.tool_calls?.length, 2, 'Zod validate() must preserve tool_calls array for parallel execution');
  console.log('  ✅ Parsed & Zod-validated 2 tool calls correctly.\n');

  // Test 2: Build Tool Feedback with array of tool results
  console.log('▶ Test 2: Build batch tool feedback XML');
  const results = [
    {
      request_id: 'req-1',
      skill: 'file',
      skillName: 'readFileAsync',
      success: true,
      output: '{"name": "brain"}',
      summary: 'Read package.json',
      tokens_used: 10,
    },
    {
      request_id: 'req-2',
      skill: 'file',
      skillName: 'readFileAsync',
      success: true,
      output: '{"compilerOptions": {}}',
      summary: 'Read tsconfig.json',
      tokens_used: 10,
    },
  ];
  const feedbackXml = buildToolFeedbackXml(results);
  assert(feedbackXml.startsWith('<tool_feedback>'), 'Feedback wrapper must use unidirectional <tool_feedback>');
  assert(feedbackXml.includes('id="req-1"'), 'Should include req-1');
  assert(feedbackXml.includes('id="req-2"'), 'Should include req-2');
  const countOfToolResult = (feedbackXml.match(/<tool_result\b/g) || []).length;
  assert.strictEqual(countOfToolResult, 2, 'Should contain two <tool_result> blocks');
  console.log('  ✅ Batch tool feedback XML built correctly with 2 <tool_result> blocks.\n');

  // Test dispatcher ordering with a controlled asynchronous executor (no filesystem mutation).
  const fixtureContext = () => ({
    session: { sessionId: 'parallel-order-test', context: { layer: {} }, history: [] },
    currentInput: 'test', currentHistory: [], stats: { apiCalls: 0, tokens: 0 },
    iteration: 0, maxIterations: 5, onProgress: null, modelOverride: null,
    toolGuardrailTracker: { failureStreak: 0, toolNameFailureStreak: 0, identicalSuccessStreak: 0, pollingCount: 0 },
  });
  const writeThenRead = [
    { request_id: 'write', skill: 'file', skillName: 'writeFileAsync', args: { filePath: 'fixture.txt', data: 'new' } },
    { request_id: 'read', skill: 'file', skillName: 'readFileAsync', args: { filePath: 'fixture.txt' } },
  ];
  const order: string[] = [];
  let value = 'old';
  let observed = '';
  await responseDispatcher.handleToolCall({ tool_calls: writeThenRead }, '', fixtureContext() as any, async (tc) => {
    order.push(tc.request_id + ':start');
    if (tc.request_id === 'write') {
      await new Promise((resolve) => setTimeout(resolve, 15));
      value = 'new';
    } else observed = value;
    order.push(tc.request_id + ':end');
    return { toolResult: { request_id: tc.request_id, skill: tc.skill, skillName: tc.skillName, success: true, output: value } };
  }, () => false, (s) => s);
  assert.deepStrictEqual(order, ['write:start', 'write:end', 'read:start', 'read:end']);
  assert.strictEqual(observed, 'new', 'Read dependent on a prior write must observe the new value');

  let activeReads = 0;
  let peakReads = 0;
  const origSample = proprioceptionMonitor.sample.bind(proprioceptionMonitor);
  proprioceptionMonitor.sample = (opts?: any) => ({
    ...origSample(opts),
    pressureLevel: 'nominal',
    recommendedParallelism: 4,
    preferCompactContext: false,
  });
  try {
    await responseDispatcher.handleToolCall({ tool_calls: [
      { request_id: 'r1', skill: 'file', skillName: 'readFileAsync', args: { filePath: 'a.txt' } },
      { request_id: 'r2', skill: 'file', skillName: 'readFileAsync', args: { filePath: 'b.txt' } },
    ] }, '', fixtureContext() as any, async (tc) => {
      activeReads++; peakReads = Math.max(peakReads, activeReads);
      await new Promise((resolve) => setTimeout(resolve, 15));
      activeReads--;
      return { toolResult: { request_id: tc.request_id, skill: tc.skill, skillName: tc.skillName, success: true, output: 'fixture' } };
    }, () => false, (s) => s);
  } finally {
    proprioceptionMonitor.sample = origSample;
  }
  assert.strictEqual(peakReads, 2, 'Independent read-only calls must retain parallelism');

  // A batch above the configured limit must execute zero calls and serialize
  // as real harness feedback, not an unknown turn-object rendered as [object Object].
  const oldGet=config.get.bind(config);
  config.get=(key:string, fallback?:any)=>key==='harness.maxParallelTools'?1:oldGet(key,fallback);
  try {
    let executed=0;
    const rejection=await responseDispatcher.handleToolCall({tool_calls:[
      {skill:'file',skillName:'readFileAsync',args:{filePath:'a.txt'}},
      {skill:'file',skillName:'readFileAsync',args:{filePath:'b.txt'}}
    ]},'',fixtureContext() as any,async()=>{executed++;throw Error('must never run');},()=>false,s=>s);
    assert.equal(executed,0); assert.equal(rejection.action,'continue');assert.equal(rejection.fatigueSignals?.failed,true);
    const serialized=serializeTurnInputToXml(rejection.nextInput);
    assert.ok(serialized.isHarnessPayload&&serialized.xml.includes('exceeding the maximum allowed batch size'));
  } finally {config.get=oldGet;}

  // Test 3: inspectDirectoryOverview tool execution
  console.log('▶ Test 3: inspectDirectoryOverview execution');
  const overview = await inspectDirectoryOverview('.', 3, 10);
  assert(overview.entries.length > 0, 'Entries should not be empty');
  assert(overview.previews.length > 0, 'Previews should contain key files (like package.json, tsconfig.json, etc.)');
  console.log(`  ✅ Directory overview returned ${overview.entries.length} entries and ${overview.previews.length} file previews.`);
  console.log(`     First preview: ${overview.previews[0].filePath}`);

  console.log('🎉 ALL TESTS PASSED SUCCESSFULLY!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
