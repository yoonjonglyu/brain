import assert from 'assert';
import { parseAgentXml } from '../../src/protocol/parser.js';
import { validate } from '../../src/protocol/validator.js';
import { buildToolFeedbackXml } from '../../src/protocol/builder.js';
import { inspectDirectoryOverview } from '../../src/agent-tools/file/index.js';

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
  assert(feedbackXml.includes('<request_id>req-1</request_id>'), 'Should include req-1');
  assert(feedbackXml.includes('<request_id>req-2</request_id>'), 'Should include req-2');
  const countOfToolResult = (feedbackXml.match(/<tool_result>/g) || []).length;
  assert.strictEqual(countOfToolResult, 2, 'Should contain two <tool_result> blocks');
  console.log('  ✅ Batch tool feedback XML built correctly with 2 <tool_result> blocks.\n');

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
