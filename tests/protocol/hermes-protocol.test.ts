// tests/protocol/hermes-protocol.test.ts
// Comprehensive Hermes Agent Protocol, XML Parsing & Hybrid Tool Call Verification

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { parseAgentXml, detectActionType, parseToolCall } from '../../src/protocol/parser.js';
import { validate } from '../../src/protocol/validator.js';
import { buildToolFeedbackXml } from '../../src/protocol/builder.js';
import editorSkill from '../../src/agent-tools/editor/index.js';
import cacheManager from '../../src/infra/cache/index.js';
import configManager from '../../src/infra/config/index.js';
import skillTool from '../../src/agent-tools/skill/index.js';
import stateManager from '../../src/infra/state/index.js';
import memoryTool from '../../src/agent-tools/memory/index.js';
import contextRouter from '../../src/core/context/context-router.js';
import promptBook from '../../src/prompts/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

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
  assert.strictEqual(parsed2.tool_call?.skill, 'editor');
  assert.strictEqual(parsed2.tool_call?.skillName, 'replaceLinesAsync');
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
  assert.strictEqual(parsed3.tool_call?.skill, 'file');
  assert.strictEqual(parsed3.tool_call?.skillName, 'readFileAsync');
  assert.strictEqual(parsed3.tool_call?.args.filePath, 'README.md', 'Attribute-based tool_call must preserve inner <args> JSON');
  assert.strictEqual(parsed3.tool_call?.args.encoding, 'utf8');
  const valid3 = validate(attrXml);
  assert(valid3.success, 'Attribute-based tool_call with CDATA args must pass Zod validation');
  console.log('    ✅ Attribute-based <tool_call skill="..." skillName="..."> with CDATA <args> verified');

  // Test 1-D: Infra CacheManager clearCache & ConfigManager deepMerge
  const dummySession: any = { sessionId: 'test-cache-clear', context: {} };
  cacheManager.updateCacheFromOutput(dummySession, '<task_goal>Fix bug</task_goal><discovered_assets>a.ts</discovered_assets>');
  assert.strictEqual(cacheManager.initCache(dummySession).taskGoal, 'Fix bug');
  cacheManager.clearCache(dummySession);
  assert.strictEqual(cacheManager.initCache(dummySession).taskGoal, '', 'clearCache must reset both session.context.cache and taskContext');
  assert.strictEqual(cacheManager.initCache(dummySession).discoveredAssets.length, 0);

  configManager.set('default.model', 'gemma-4-31b');
  const allCfg = configManager.getAll(false);
  assert.strictEqual(allCfg.default?.model, 'gemma-4-31b');
  assert(allCfg.default?.role, 'ConfigManager.getAll() must deep-merge runtimeOverrides without wiping default.role');
  console.log('    ✅ Infra CacheManager.clearCache & ConfigManager.getAll deep-merge verified');

  // ── 2. Hermes Fuzzy & Precision Code Editing ───────────────────────────────
  console.log('\n📝 2. Testing Hermes Precision & Fuzzy Search & Replace...');
  const testDir = path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_hermes');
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
    path.relative(PROJECT_ROOT, sampleFile),
    fuzzyTarget,
    fuzzyReplace
  );
  assert(patchRes1.success, 'Fuzzy indent/newline patch must succeed');
  assert.strictEqual(patchRes1.matchType, 'fuzzy_indent_anchor');
  assert.strictEqual(patchRes1.syntaxVerified, true, 'Patched code must pass syntax check');
  console.log('    ✅ Indent-Fuzzy and CRLF/LF normalized patch verified');

  // Test 2-B: Direct Line-Range Patcher (replaceLinesAsync)
  const patchRes2 = await editorSkill.replaceLinesAsync(
    path.relative(PROJECT_ROOT, sampleFile),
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
    path.relative(PROJECT_ROOT, sampleFile),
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
    path.relative(PROJECT_ROOT, sampleFile),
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

  // ── 5. Hermes Autonomous Procedural Skill Creation & Evolution ─────────────
  console.log('\n🧠 5. Testing Hermes Autonomous Skill Creation & Self-Improvement (skill tool)...');
  const createdSkill = await skillTool.createSkillAsync(
    'hermes-auto-test-skill',
    'Test procedural workflow created autonomously by agent',
    '# Workflow Steps\n1. Inspect logs\n2. Run typecheck',
    ['file', 'shell'],
    ['hermes-test', 'workflow'],
    'local'
  );
  assert.strictEqual(createdSkill.success, true, 'createSkillAsync must succeed');
  assert.strictEqual(createdSkill.skillName, 'hermes-auto-test-skill');

  const fetchedSkill = await skillTool.getSkillAsync('hermes-auto-test-skill');
  assert.strictEqual(fetchedSkill.success, true);
  assert.strictEqual(fetchedSkill.skill.version, '1.0.0');
  assert(fetchedSkill.skill.instructions.includes('Inspect logs'));

  const updatedSkill = await skillTool.updateSkillAsync(
    'hermes-auto-test-skill',
    '# Workflow Steps (Refined)\n1. Inspect logs\n2. Run typecheck\n3. Verify tests'
  );
  assert.strictEqual(updatedSkill.success, true);
  assert.strictEqual(updatedSkill.version, '1.0.1', 'updateSkillAsync must auto-bump patch version');

  const removedSkill = await skillTool.removeSkillAsync('hermes-auto-test-skill', 'local');
  assert.strictEqual(removedSkill.success, true);
  console.log('    ✅ Autonomous SKILL.md creation, version-bumped evolution, and removal verified');

  // ── 6. Hermes Cross-Session Conversation Recall & Context Routing ──────────
  console.log('\n🔎 6. Testing Hermes Cross-Session History Search & Dynamic Tool Routing...');
  const histSession: any = stateManager.loadSession('telegram-hermes-recall');
  histSession.history = [
    { turn: 1, input: 'Our deployment server port is 4567', output: 'Confirmed deployment server port 4567.' },
  ];
  stateManager.saveSessionSync(histSession);

  const histSearch = await memoryTool.searchHistoryAsync('4567', 5);
  assert.strictEqual(histSearch.success, true);
  assert(histSearch.total >= 1, 'searchHistoryAsync must find matching turn across sessions');
  assert.strictEqual(histSearch.matches[0].sessionId, 'telegram-hermes-recall');
  stateManager.deleteSession('telegram-hermes-recall');

  const cronRoute = contextRouter.route('schedule a daily 9am server status cronjob', histSession);
  assert(cronRoute.activeSkills.includes('cron'), 'Cron query must dynamically mount cron skill');
  assert(cronRoute.activeSkills.includes('task'), 'Cron query must dynamically mount complementary task skill');

  const skillRoute = contextRouter.route('save the deployment workflow we just ran as a new skill', histSession);
  assert(skillRoute.activeSkills.includes('skill'), 'Skill creation query must dynamically mount skill tool');

  const tgPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'schedule a daily 9am briefing', {
    session: { sessionId: 'telegram-1000000001' },
  });
  assert(tgPrompt.user.includes('channel="telegram"'), 'Telegram session must inject channel="telegram"');
  assert(tgPrompt.user.includes('default_deliver="telegram:1000000001"'), 'Telegram session must inject default_deliver');

  // Test 6-B: Compact mode guardrail must retain <tool_call><skill><skillName><args> schema guidance
  const compactPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'list cron jobs', {
    session: { sessionId: 'cli-compact' },
    compactMode: true,
  });
  assert(compactPrompt.system.includes('<skillName>'), 'Compact guardrails must still teach <skillName> format');

  // Test 6-C: XML tags inside <thinking> and fn/nested-skill variants in <tool_call>
  const noisyThinkingXml = `
<agent_response>
  <thinking>Previous attempt used <fn name="listCronJobsAsync"/> and failed with <skill> error.</thinking>
  <tool_call skill="cron" fn="listCronJobsAsync"><args>{}</args></tool_call>
</agent_response>`;
  const noisyRes = validate(noisyThinkingXml);
  assert.strictEqual(noisyRes.success, true, 'XML tags inside <thinking> and fn attribute must parse cleanly');
  assert.strictEqual(noisyRes.data?.tool_call?.skill, 'cron');
  assert.strictEqual(noisyRes.data?.tool_call?.skillName, 'listCronJobsAsync');

  const triggerRoute = contextRouter.route('테스트해보게 수동실행해봐', histSession);
  assert(triggerRoute.activeSkills.includes('cron'), 'Manual trigger prompt in Korean must mount cron skill');
  console.log('    ✅ Cross-session recall, cron/task/skill JIT routing, Telegram runtime awareness, compact XML schema & tolerant parsing verified');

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
