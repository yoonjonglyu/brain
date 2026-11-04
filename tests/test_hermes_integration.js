// scripts/test_hermes_integration.js
// Comprehensive Hermes Agent Architecture Absorption & Verification Test Suite

'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parseAgentXml, detectActionType, parseToolCall } = require('../src/protocol/parser');
const { validate } = require('../src/protocol/validator');
const { buildToolFeedbackXml } = require('../src/protocol/builder');
const editorSkill = require('../src/agent-tools/editor');

async function run() {
  console.log('🧪 [Test Suite] Starting Comprehensive Hermes Agent Architecture Verification...\n');

  // ── 1. Hermes Hybrid Tool Calling & Thought Parsing ────────────────────────
  console.log('📦 1. Testing Hermes Hybrid Tool Call & Thought Parsing...');

  // Test 1-A: Hermes pure JSON <tool_call>
  const hermesJsonXml = `
<agent_response>
  <thought>Hermes reasoning: Need to search for user model.</thought>
  <tool_call>
  {
    "name": "editor.grepSearchAsync",
    "arguments": { "query": "BrainRunner" }
  }
  </tool_call>
</agent_response>
  `;
  const parsed1 = parseAgentXml(hermesJsonXml);
  assert.strictEqual(parsed1.thinking, 'Hermes reasoning: Need to search for user model.');
  assert(parsed1.tool_call, 'Must parse tool_call from JSON');
  assert.strictEqual(parsed1.tool_call.skill, 'editor');
  assert.strictEqual(parsed1.tool_call.skillName, 'grepSearchAsync');
  assert.strictEqual(parsed1.tool_call.args.query, 'BrainRunner');
  const valid1 = validate(hermesJsonXml);
  assert(valid1.success, 'Hermes JSON tool call must pass Zod validation');
  console.log('    ✅ Hermes JSON <tool_call> & <thought> successfully parsed & validated');

  // Test 1-B: Hermes <scratchpad> and Markdown JSON tool call block
  const hermesMarkdownJson = `
<scratchpad>
Step 1: Replace line 10 in config.
</scratchpad>
\`\`\`json
{
  "tool": "editor.replaceLinesAsync",
  "parameters": {
    "filePath": "sample.js",
    "startLine": 1,
    "endLine": 3,
    "replacementContent": "// replaced"
  }
}
\`\`\`
  `;
  const actionType = detectActionType(hermesMarkdownJson);
  assert.strictEqual(actionType, 'tool_call', 'Must detect tool_call from Markdown JSON block');
  const parsed2 = parseAgentXml(hermesMarkdownJson);
  assert.strictEqual(parsed2.thinking, 'Step 1: Replace line 10 in config.');
  assert.strictEqual(parsed2.tool_call.skill, 'editor');
  assert.strictEqual(parsed2.tool_call.skillName, 'replaceLinesAsync');
  console.log('    ✅ Hermes <scratchpad> & Markdown codeblock tool call successfully parsed');

  // Test 1-C: Tag Attributes <tool_call skill="..." skillName="..."> with non-empty <args> & CDATA
  const attrXml = `
<agent_response>
  <tool_call skill="file" skillName="readFileAsync">
    <args><![CDATA[{"filePath":"README.md","encoding":"utf8"}]]></args>
  </tool_call>
</agent_response>
  `;
  const parsed3 = parseAgentXml(attrXml);
  assert.strictEqual(parsed3.tool_call.skill, 'file');
  assert.strictEqual(parsed3.tool_call.skillName, 'readFileAsync');
  assert.strictEqual(parsed3.tool_call.args.filePath, 'README.md', 'Attribute-based tool_call must preserve inner <args> JSON');
  assert.strictEqual(parsed3.tool_call.args.encoding, 'utf8');
  const valid3 = validate(attrXml);
  assert(valid3.success, 'Attribute-based tool_call with CDATA args must pass Zod validation');
  console.log('    ✅ Attribute-based <tool_call skill="..." skillName="..."> with CDATA <args> verified');

  // Test 1-D: Infra CacheManager clearCache & ConfigManager deepMerge
  const cacheManager = require('../src/infra/cache');
  const configManager = require('../src/infra/config');
  const dummySession = { sessionId: 'test-cache-clear', context: {} };
  cacheManager.updateCacheFromOutput(dummySession, '<task_goal>Fix bug</task_goal><discovered_assets>a.ts</discovered_assets>');
  assert.strictEqual(cacheManager.initCache(dummySession).taskGoal, 'Fix bug');
  cacheManager.clearCache(dummySession);
  assert.strictEqual(cacheManager.initCache(dummySession).taskGoal, '', 'clearCache must reset both session.context.cache and taskContext');
  assert.strictEqual(cacheManager.initCache(dummySession).discoveredAssets.length, 0);

  configManager.set('default.model', 'gemma-4-31b');
  const allCfg = configManager.getAll(false);
  assert.strictEqual(allCfg.default.model, 'gemma-4-31b');
  assert(allCfg.default.role, 'ConfigManager.getAll() must deep-merge runtimeOverrides without wiping default.role');
  console.log('    ✅ Infra CacheManager.clearCache & ConfigManager.getAll deep-merge verified');

  // ── 2. Hermes Fuzzy & Precision Code Editing ───────────────────────────────
  console.log('\n📝 2. Testing Hermes Precision & Fuzzy Search & Replace...');
  const testDir = path.join(__dirname, '..', '.brain', 'scratch', 'test_hermes');
  if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
  const sampleFile = path.join(testDir, 'sample_code.js');

  const initialCode = [
    'function calculateSum(a, b) {',
    '    // Add numbers',
    '    const result = a + b;',
    '    return result;',
    '}',
  ].join('\r\n'); // Test with CRLF
  fs.writeFileSync(sampleFile, initialCode, 'utf8');

  // Test 2-A: Indent-Fuzzy Search & Replace (with LF target matching CRLF file)
  const fuzzyTarget = '  // Add numbers\n  const result = a + b;';
  const fuzzyReplace = '    // Multiply numbers (updated)\n    const result = a * b;';
  const patchRes1 = await editorSkill.replaceInFileAsync(
    path.relative(path.resolve(__dirname, '..'), sampleFile),
    fuzzyTarget,
    fuzzyReplace
  );
  assert(patchRes1.success, 'Fuzzy indent/newline patch must succeed');
  assert.strictEqual(patchRes1.matchType, 'fuzzy_indent_anchor');
  assert.strictEqual(patchRes1.syntaxVerified, true, 'Patched code must pass syntax check');
  console.log('    ✅ Indent-Fuzzy and CRLF/LF normalized patch verified');

  // Test 2-B: Direct Line-Range Patcher (replaceLinesAsync)
  const patchRes2 = await editorSkill.replaceLinesAsync(
    path.relative(path.resolve(__dirname, '..'), sampleFile),
    1,
    1,
    'function calculateSumOrProduct(a, b) {'
  );
  assert(patchRes2.success, 'replaceLinesAsync must succeed');
  const readBack = fs.readFileSync(sampleFile, 'utf8');
  assert(readBack.includes('calculateSumOrProduct'), 'File content must be updated');
  console.log('    ✅ Fast Line Patcher (replaceLinesAsync) verified');

  // Test 2-C: Rich Error Diagnostics on Patch Failure (with surrounding hint)
  const failRes = await editorSkill.replaceInFileAsync(
    path.relative(path.resolve(__dirname, '..'), sampleFile),
    'nonExistentFunctionCall();\nconst x = 999;',
    '// replacement'
  );
  assert.strictEqual(failRes.success, false);
  assert.strictEqual(failRes.errorType, 'PatchTargetNotFound');
  assert(failRes.hint && failRes.hint.length > 0, 'Must provide self-correction hint');
  console.log('    ✅ Rich Error Diagnostics & Hint on patch failure verified');

  // ── 3. Hermes Auto Syntax Verification ─────────────────────────────────────
  console.log('\n🔍 3. Testing Hermes Auto Post-Execution Syntax Verification...');
  // Deliberately introduce broken syntax
  const brokenTarget = 'return result;';
  const brokenReplace = 'return result === { invalid syntax (;';
  const syntaxCheckRes = await editorSkill.replaceInFileAsync(
    path.relative(path.resolve(__dirname, '..'), sampleFile),
    brokenTarget,
    brokenReplace
  );
  assert.strictEqual(syntaxCheckRes.syntaxVerified, false, 'Broken syntax must be detected');
  assert(syntaxCheckRes.syntaxError, 'Must contain syntax error message');
  console.log('    ✅ Automatic Syntax Error Detection verified');

  // ── 4. Hermes Rich Error & Self-Correction Feedback Loop ───────────────────
  console.log('\n🔄 4. Testing Hermes Self-Correction Guidance Builder...');
  const feedbackXml = buildToolFeedbackXml(
    {
      request_id: 'req-test-1',
      skill: 'editor',
      skillName: 'replaceInFileAsync',
      success: false,
      errorType: failRes.errorType,
      error: failRes.error,
      hint: failRes.hint,
      tokens_used: 0,
      execution_ms: 15,
    },
    null
  );
  assert(feedbackXml.includes('<error_type>PatchTargetNotFound</error_type>'), 'Must include error_type');
  assert(feedbackXml.includes('TOOL EXECUTION FAILED'), 'Must inject self-correction instruction');
  assert(feedbackXml.includes('self_correction_hint'), 'Must reference self-correction hint');
  console.log('    ✅ Rich Self-Correction Feedback XML generation verified');

  // Clean up
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch (_) {}

  console.log('\n🎉 [Success] All Hermes Agent Architecture absorption tests passed 100% cleanly!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
