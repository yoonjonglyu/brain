// tests/test_profile_memory.js
// Profile Episodic & Work Context Memory System Verification Test

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ProfileMemoryManager } = require('../src/core/memory/profile-memory');
const profileMemory = require('../src/core/memory/profile-memory').default || require('../src/core/memory/profile-memory');
const memoryTool = require('../src/agent-tools/memory').default || require('../src/agent-tools/memory');
const promptBook = require('../src/prompts');

async function testProfileMemoryManager() {
  console.log('\n--- 1. Testing ProfileMemoryManager CRUD & Persistence ---');
  const tempDir = path.join(__dirname, '..', '.brain', 'scratch', `test_profile_mem_${Date.now()}`);
  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  const manager = new ProfileMemoryManager(tempDir);

  // 1-1. Load & Focus Update
  manager.updateFocus('test-dev', 'Refactoring paths.ts and session cleanup', 'Waiting on CI test run');
  const loaded = manager.load('test-dev');
  assert.strictEqual(loaded.profileId, 'test-dev');
  assert.strictEqual(loaded.currentFocus, 'Refactoring paths.ts and session cleanup');
  assert.strictEqual(loaded.recentBlocker, 'Waiting on CI test run');
  console.log('  ✔ Profile focus and blocker recorded successfully');

  // 1-2. Record Episodes
  manager.recordEpisode('test-dev', 'Fixed EPERM file locking issue on Windows', { outcome: 'success' });
  manager.recordEpisode('test-dev', 'Reverted tasks from .brain to data', { outcome: 'success' });
  const withEpisodes = manager.load('test-dev');
  assert.strictEqual(withEpisodes.episodes.length, 2);
  assert.strictEqual(withEpisodes.lastCompletedTask, 'Reverted tasks from .brain to data');
  console.log('  ✔ Episodes recorded and sequenced properly');

  // 1-3. Character Relational Update
  manager.updateRelational('test-bori', {
    affinityDelta: 5,
    mood: 'playful',
    memory: '사용자가 칭찬해줘서 신남',
    fact: { key: 'favoriteDrink', value: 'ice-americano' },
  });
  const boriMem = manager.load('test-bori');
  assert.strictEqual(boriMem.relational.affinity, 5);
  assert.strictEqual(boriMem.relational.mood, 'playful');
  assert.strictEqual(boriMem.relational.sharedMemories[0], '사용자가 칭찬해줘서 신남');
  assert.strictEqual(boriMem.userFacts.favoriteDrink, 'ice-americano');
  console.log('  ✔ Character relational affinity and memories tracked cleanly');

  // Clean temp dir
  manager.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testMicroHeaderCapping() {
  console.log('\n--- 2. Testing Micro-Header Capping (Token Budget Protection) ---');
  const tempDir = path.join(__dirname, '..', '.brain', 'scratch', 'test_micro_header');
  const manager = new ProfileMemoryManager(tempDir);

  manager.updateFocus('dev-capping', 'High-priority security audit on auth token handler', 'None');
  manager.recordEpisode('dev-capping', 'Patched null pointer in session deserializer');

  const xml = manager.buildMicroHeaderXml('dev-capping');
  assert(xml.includes('<profile_context id="dev-capping">'), 'XML must contain <profile_context>');
  assert(xml.includes('<current_focus>'), 'XML must contain current focus');
  assert(xml.length <= 450, `Micro header XML length must be <= 450 chars (got ${xml.length})`);
  console.log(`  ✔ Micro-header XML strictly capped to ${xml.length} characters (~100 tokens)`);

  manager.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testAutoCompaction() {
  console.log('\n--- 3. Testing Auto-Compaction & Sliding Window ---');
  const tempDir = path.join(__dirname, '..', '.brain', 'scratch', 'test_compaction');
  const manager = new ProfileMemoryManager(tempDir);

  // 25개 에피소드 연속 기록
  for (let i = 1; i <= 25; i++) {
    manager.recordEpisode('compact-test', `Task iteration ${i}: Fixed bug #${i}`);
  }

  const compacted = manager.load('compact-test');
  assert(compacted.episodes.length <= 20, `Episodes should be kept <= 20 (got ${compacted.episodes.length})`);
  assert(Array.isArray(compacted.archivedRollups) && compacted.archivedRollups.length > 0, 'Should have archived rollups');
  assert(compacted.archivedRollups[0].includes('Rollup'), 'Rollup summary should exist');
  console.log(`  ✔ Auto-compacted 25 episodes down to ${compacted.episodes.length} with archived rollup summary`);

  manager.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function testMemoryToolIntegration() {
  console.log('\n--- 4. Testing Memory Agent Tool (rememberAsync, recallAsync, updateFocusAsync) ---');
  const tempDir = path.join(__dirname, '..', '.brain', 'scratch', 'test_tool_integration');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
  const origStorageDir = profileMemory.storageDir;
  profileMemory.storageDir = tempDir;
  profileMemory.cache.clear();

  try {
    // 4-1. Profile remember & recall
    const remRes = await memoryTool.rememberAsync('Completed database indexing optimization', 'profile', 'developer');
    assert.strictEqual(remRes.success, true);
    assert.strictEqual(remRes.scope, 'profile');

    // 4-2. On-demand recall
    const recallRes = await memoryTool.recallAsync('indexing', 'profile', 'developer');
    assert.strictEqual(recallRes.success, true);
    assert.ok(recallRes.profileMemories.matchedEpisodes.length >= 1);
    console.log('  ✔ Agent memory tool rememberAsync and on-demand recallAsync verified');

    // 4-3. Update focus
    const focusRes = await memoryTool.updateFocusAsync('developer', 'Migrating to unified profile episodic memory');
    assert.strictEqual(focusRes.success, true);
    console.log('  ✔ Agent memory tool updateFocusAsync verified');

    // 4-4. Character updateRelational
    const relRes = await memoryTool.updateRelationalAsync('character-bori', {
      affinityDelta: 2,
      mood: 'excited',
      memory: '함께 테스트 완벽 통과 축하함',
    });
    assert.strictEqual(relRes.success, true);
    assert.strictEqual(relRes.relational.mood, 'excited');
    console.log('  ✔ Agent memory tool updateRelationalAsync verified');
  } finally {
    profileMemory.close();
    profileMemory.storageDir = origStorageDir;
    profileMemory.cache.clear();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function testPromptDeltaIntegration() {
  console.log('\n--- 5. Testing PromptBook Micro-Header Delta Integration ---');
  const tempDir = path.join(__dirname, '..', '.brain', 'scratch', 'test_delta_integration');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
  const origStorageDir = profileMemory.storageDir;
  profileMemory.storageDir = tempDir;
  profileMemory.cache.clear();

  try {
    // CI 및 클린 체크아웃 환경에서도 독립적으로 동작하도록 테스트용 포커스 설정
    profileMemory.updateFocus('developer', 'Active engineering sprint');

    // 5-1. iteration 0 (초기 턴: Micro-Header 주입)
    const promptIter0 = promptBook.compose('developer', 'code-edit', ['agent'], '코드 수정해줘', {
      iteration: 0,
      session: { profile: { profileId: 'developer' }, context: { skills: ['file'] } },
    });
    assert(promptIter0.system.includes('<profile_context id="developer">'), 'Iteration 0 must include micro-header in system prompt');
    console.log('  ✔ Iteration 0 includes micro-header in system prompt');

    // 5-2. iteration 1 (후속 턴: Delta 생략으로 토큰 누수 0)
    const promptIter1 = promptBook.compose('developer', 'code-edit', ['agent'], '코드 수정해줘', {
      iteration: 1,
      session: { profile: { profileId: 'developer' }, context: { skills: ['file'] } },
    });
    assert(!promptIter1.system.includes('<profile_context id="developer">'), 'Iteration > 0 must omit micro-header to conserve tokens');
    console.log('  ✔ Iteration > 0 cleanly omits micro-header (Delta-Only Token Optimization)');
  } finally {
    profileMemory.close();
    profileMemory.storageDir = origStorageDir;
    profileMemory.cache.clear();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  try {
    console.log('========================================================');
    console.log('🧠 Profile Episodic & Work Context Memory Verification');
    console.log('========================================================');

    await testProfileMemoryManager();
    await testMicroHeaderCapping();
    await testAutoCompaction();
    await testMemoryToolIntegration();
    await testPromptDeltaIntegration();

    console.log('\n========================================================');
    console.log('🎉 ALL PROFILE MEMORY TESTS PASSED CLEANLY (5/5)!');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Profile Memory Test Failed:', err);
    process.exit(1);
  }
}

main();
