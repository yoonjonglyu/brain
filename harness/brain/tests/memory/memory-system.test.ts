// tests/memory/memory-system.test.ts
// Persistent Long-Term Memory (LTM), Semantic Filtering & Slash Commands Verification

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { LongTermMemory } from '../../src/core/memory/long-term-memory.js';
import longTermMemory from '../../src/core/memory/long-term-memory.js';
import { renderLtmXml } from '../../src/protocol/renderers.js';
import promptBook from '../../src/prompts/index.js';
import runner from '../../src/core/engine/runner.js';
import engine from '../../src/core/engine/engine.js';
import { TtlLruCache } from '../../src/infra/cache/index.js';
import contextManager from '../../src/core/context/context.js';
import factLedger from '../../src/core/context/fact-ledger.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function testLongTermMemory() {
  console.log('\n--- 1. Testing Persistent Long-Term Memory (core/long-term-memory.ts) ---');
  
  // 1-1. Load & XML build
  const mem = longTermMemory.loadMemory();
  assert(mem.length > 0, 'Initial memory should not be empty');
  const xml = renderLtmXml(longTermMemory.getSnapshot());
  assert(xml.includes('<long_term_memory>'), 'XML should contain <long_term_memory> tag');
  console.log('  ✔ Persistent memory file loaded & XML built successfully');

  // 1-2. Append entry & Deduplication
  const testRule = `TestRule: Always run regression tests before deployment`;
  longTermMemory.appendEntry('User Preferences & Guidelines', testRule);
  const updatedMem = longTermMemory.loadMemory();
  assert(updatedMem.includes(testRule), 'New rule should be present in memory file');

  // Duplicate entry attempt -> verify update without increasing count
  longTermMemory.appendEntry('User Preferences & Guidelines', testRule);
  const sections = longTermMemory.getSections();
  const ruleCount = (sections['User Preferences & Guidelines'] || []).filter(item => item === testRule).length;
  assert.strictEqual(ruleCount, 1, 'Duplicate entry should be prevented');
  console.log('  ✔ Appended new memory entry and verified deduplication');

  // 1-3. Relevance-based XML Context Building & Multi-Token Search
  const gitXml = renderLtmXml(longTermMemory.getSnapshot('git commit signing rules'));
  assert(gitXml.includes('--no-gpg-sign'), 'Git query should prioritize git commit guidelines');
  const multiTokenHits = longTermMemory.search('regression tests TestRule');
  assert(multiTokenHits.some((h) => h.includes('TestRule')), 'Multi-token non-contiguous search must match LTM entries');
  console.log('  ✔ Relevance-based context prioritization & multi-token search verified');

  // 1-4. Forget / Remove
  const forgetRes = longTermMemory.forget('TestRule');
  assert(forgetRes.removed >= 1, 'Should remove test rule');
  assert(!longTermMemory.loadMemory().includes(testRule), 'Memory file should no longer contain test rule');
  console.log('  ✔ Entry removal via forget() verified cleanly');

  // 1-5. Isolated Custom Instance Test (Atomic write + non-bullet markdown note preservation)
  const tempTestPath = path.join(PROJECT_ROOT, '.brain', 'scratch', 'temp_memory_test.md');
  const isolated = new LongTermMemory(tempTestPath);
  isolated.saveMemory('# Brain Long-Term Project Memory\n\n## Custom Notes\nThis prose note must survive bullet appends.\n- Existing bullet\n');
  isolated.appendEntry('Custom Notes', 'Isolated Item 1');
  const afterAppend = isolated.loadMemory();
  assert(afterAppend.includes('Isolated Item 1'), 'Appended bullet must be present');
  assert(afterAppend.includes('This prose note must survive bullet appends.'), 'Custom prose note must be preserved on atomic rewrite');
  if (fs.existsSync(tempTestPath)) fs.unlinkSync(tempTestPath);
  console.log('  ✔ Isolated LongTermMemory atomic write & note preservation verified cleanly');
}

async function testPromptInjection() {
  console.log('\n--- 2. Testing Long-Term Memory Injection into Prompt Pipeline ---');
  const session: any = {
    context: {
      role: 'coder',
      template: 'code-edit',
      layer: { user_answer: 'Hello' },
    },
  };
  const promptPull = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'Please modify the code', { session });
  assert(!promptPull.user.includes('<long_term_memory>'), 'Default Pull-First operational prompt must not eager-push <long_term_memory>');
  assert(promptPull.user.includes('<pull_catalog>') && promptPull.user.includes('<memory via='), 'Pull-First prompt must advertise memory sections in <pull_catalog><memory>');

  const prompt = promptBook.compose('coder', 'code-edit', ['safety', 'agent'], 'Please modify the code', { session, forcePushMemory: true });
  assert(prompt.user.includes('<long_term_memory>'), 'Explicitly pushed user prompt must include <long_term_memory>');

  const personaPrompt = promptBook.compose('character-elena', '', ['agent'], 'Elena, tell me about the magic scroll', {
    session: { profile: { profileId: 'character-elena' }, context: { role: 'character-elena' } },
  });
  assert(!personaPrompt.user.includes('<long_term_memory>'), 'Pure persona character must NOT receive dev project <long_term_memory>');

  const chatPrompt = promptBook.compose('chat', '', ['agent'], 'Hello advisor', {
    session: { profile: { profileId: 'chat' }, context: { role: 'chat' } },
  });
  assert(chatPrompt.user.includes('<long_term_memory>'), 'Personal chat advisor should still receive user preferences <long_term_memory>');
  console.log('  ✔ Pull-First index, persona LTM isolation, and chat advisor <long_term_memory> verified');
}

async function testSlashCommands() {
  console.log('\n--- 3. Testing /memory, /remember & /forget Slash Commands ---');
  const session = await runner.initialize();

  // /remember
  const customKnowledge = `KnowledgePoint: Test unique knowledge content`;
  const rememberRes = await runner.handleSlashCommand(session, `/remember ${customKnowledge}`);
  assert(rememberRes!.output.includes('[Memory Saved]'), 'Should confirm memory save');

  // /memory
  const memoryRes = await runner.handleSlashCommand(session, '/memory');
  assert(memoryRes!.output.includes(customKnowledge), '/memory output must include saved knowledge');

  // /forget
  const forgetRes = await runner.handleSlashCommand(session, `/forget KnowledgePoint`);
  assert(forgetRes!.output.includes('[Memory Deleted]'), 'Should confirm memory forget');
  assert(!longTermMemory.loadMemory().includes(customKnowledge), 'Knowledge should be erased from file');

  console.log('  ✔ /remember, /memory, & /forget slash commands verified successfully');
}

async function testSemanticTruncation() {
  console.log('\n--- 4. Testing Semantic Multi-line Tool Observation Truncation ---');
  const longText = Array.from({ length: 25 }, (_, i) => `Line ${i + 1}: Data record detail ${i}`).join('\n');
  const truncated = (engine as any)._truncateForHistory(longText, 300);

  assert(truncated.includes('Line 1: Data record detail 0'), 'Should preserve head lines');
  assert(truncated.includes('Line 25: Data record detail 24'), 'Should preserve tail lines');
  assert(truncated.includes('lines omitted for compact context'), 'Should contain semantic omitted marker');
  console.log('  ✔ Semantic truncation preserved head/tail lines and omitted intermediate details');
}

async function testCacheUnification() {
  console.log('\n--- 5. Testing TtlLruCache & ContextManager/FactLedger SSOT ---');
  const session: any = { sessionId: 'test-session', context: { taskContext: { taskGoal: 'legacy' } } };
  contextManager.normalize(session);
  assert.strictEqual(session.context.cache, undefined, 'Legacy session.context.cache must be retired');
  assert.strictEqual(session.context.taskContext, undefined, 'Legacy session.context.taskContext must be retired');
  assert.ok(factLedger.ensureLedger(session), 'FactLedger must be initialized');
  const lru = new TtlLruCache<string>({ maxEntries: 4, defaultTtlMs: 5000 });
  lru.set('a', '1');
  assert.strictEqual(lru.get('a'), '1');
  console.log('  ✔ TtlLruCache & ContextManager/FactLedger SSOT verified');
}

async function main() {
  const originalMemory = longTermMemory.loadMemory();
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
  } catch (err) {
    console.error('\n❌ Memory System Verification Failed:', err);
    process.exit(1);
  } finally {
    // Restore production memory file after test (prevent pollution)
    if (originalMemory) {
      longTermMemory.saveMemory(originalMemory);
    }
  }
}

main();
