// scripts/test_memory_system.js
// 기억 시스템 4대 개선사항 통합 검증 테스트

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const longTermMemory = require('../src/core/memory/long-term-memory');
const promptBook = require('../src/prompts');
const runner = require('../src/core/execution/runner');
const engine = require('../src/core/execution/engine');
const cacheManager = require('../src/infra/cache');

async function testLongTermMemory() {
  console.log('\n--- 1. Testing Persistent Long-Term Memory (core/long-term-memory.js) ---');
  
  // 1-1. Load & XML build
  const mem = longTermMemory.loadMemory();
  assert(mem.length > 0, 'Initial memory should not be empty');
  const xml = longTermMemory.buildXmlContext();
  assert(xml.includes('<long_term_memory>'), 'XML should contain <long_term_memory> tag');
  console.log('  ✔ Persistent memory file loaded & XML built successfully');

  // 1-2. Append entry
  const testRule = `Rule-${Date.now()}: Always run regression tests before deployment`;
  longTermMemory.appendEntry('User Preferences & Guidelines', testRule);
  const updatedMem = longTermMemory.loadMemory();
  assert(updatedMem.includes(testRule), 'New rule should be present in memory file');
  console.log('  ✔ Appended new memory entry into .brain/memories.md');
}

async function testPromptInjection() {
  console.log('\n--- 2. Testing Long-Term Memory Injection into Prompt Pipeline ---');
  const session = {
    context: {
      role: 'coder',
      template: 'code-edit',
      layer: { user_answer: 'Hello' },
    },
  };
  const prompt = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], '코드 수정해줘', { session });
  assert(prompt.user.includes('<long_term_memory>'), 'User prompt must include <long_term_memory>');
  console.log('  ✔ <long_term_memory> correctly injected into composed user prompt');
}

async function testSlashCommands() {
  console.log('\n--- 3. Testing /memory & /remember Slash Commands ---');
  const session = await runner.initialize();

  // /remember
  const customKnowledge = `Knowledge-${Date.now()}: Test knowledge point`;
  const rememberRes = await runner.handleSlashCommand(session, `/remember ${customKnowledge}`);
  assert(rememberRes.output.includes('장기 기억 저장 완료'), 'Should confirm memory save');

  // /memory
  const memoryRes = await runner.handleSlashCommand(session, '/memory');
  assert(memoryRes.output.includes(customKnowledge), '/memory output must include saved knowledge');
  console.log('  ✔ /remember & /memory slash commands verified successfully');
}

async function testSemanticTruncation() {
  console.log('\n--- 4. Testing Semantic Multi-line Tool Observation Truncation ---');
  const longText = Array.from({ length: 25 }, (_, i) => `Line ${i + 1}: Data record detail ${i}`).join('\n');
  const truncated = engine._truncateForHistory(longText, 300);

  assert(truncated.includes('Line 1: Data record detail 0'), 'Should preserve head lines');
  assert(truncated.includes('Line 25: Data record detail 24'), 'Should preserve tail lines');
  assert(truncated.includes('lines omitted for compact context'), 'Should contain semantic omitted marker');
  console.log('  ✔ Semantic truncation preserved head/tail lines and omitted intermediate details');
}

async function testCacheUnification() {
  console.log('\n--- 5. Testing Cache Unification & Single Source of Truth ---');
  const session = { sessionId: 'test-session', context: {} };
  const ctx = cacheManager.initCache(session);

  assert.strictEqual(session.context.cache, ctx, 'session.context.cache must equal ctx');
  assert.strictEqual(session.context.taskContext, ctx, 'session.context.taskContext must equal ctx');
  console.log('  ✔ session.context.cache & session.context.taskContext unified to single reference');
}

async function main() {
  try {
    console.log('========================================================');
    console.log('🧠 Brain Memory System Verification (Long-term, Semantic, Auto-Compaction)');
    console.log('========================================================');

    await testLongTermMemory();
    await testPromptInjection();
    await testSlashCommands();
    await testSemanticTruncation();
    await testCacheUnification();

    console.log('\n========================================================');
    console.log('🎉 ALL MEMORY SYSTEM TESTS PASSED CLEANLY!');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Memory System Verification Failed:', err);
    process.exit(1);
  }
}

main();
