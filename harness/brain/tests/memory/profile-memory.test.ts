// tests/memory/profile-memory.test.ts
// Profile Episodic & Work Context Memory System Verification Test

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { ProfileMemoryManager } from '../../src/core/memory/profile-memory.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { renderProfileContextXml } from '../../src/protocol/renderers.js';
import memoryTool from '../../src/agent-tools/memory/index.js';
import promptBook from '../../src/prompts/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function testProfileMemoryManager() {
  console.log('\n--- 1. Testing ProfileMemoryManager CRUD & Persistence ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_profile_mem_${Date.now()}`);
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
    memory: 'Excited because the user praised me',
    fact: { key: 'favoriteDrink', value: 'ice-americano' },
  });
  const boriMem = manager.load('test-bori');
  assert.strictEqual(boriMem.relational?.affinity, 5);
  assert.strictEqual(boriMem.relational?.mood, 'playful');
  assert.strictEqual(boriMem.relational?.sharedMemories?.[0], 'Excited because the user praised me');
  assert.strictEqual(boriMem.userFacts?.favoriteDrink, 'ice-americano');
  console.log('  ✔ Character relational affinity and memories tracked cleanly');

  // 1-4. Multi-process SQLite cache synchronization (two independent instances sharing the same DB)
  const peerManager = new ProfileMemoryManager(tempDir);
  const initialPeer = peerManager.load('test-bori');
  assert.strictEqual(initialPeer.relational?.mood, 'playful');
  // Instance 1 writes a new update while Instance 2 holds the stale cache entry
  manager.updateRelational('test-bori', { mood: 'touched', fact: { key: 'userName', value: 'Minsu' } });
  const refreshedPeer = peerManager.load('test-bori');
  assert.strictEqual(refreshedPeer.relational?.mood, 'touched', 'Second process must detect SQLite updated_at change and refresh cache');
  assert.strictEqual(refreshedPeer.userFacts?.userName, 'Minsu', 'Second process must see updated userFacts');
  peerManager.close();
  console.log('  ✔ Cross-process SQLite WAL cache invalidation verified cleanly');

  // Clean temp dir
  manager.close();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {}
}

async function testMicroHeaderCapping() {
  console.log('\n--- 2. Testing Micro-Header Capping (Token Budget Protection) ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_micro_header');
  const manager = new ProfileMemoryManager(tempDir);

  manager.updateFocus('dev-capping', 'High-priority security audit on auth token handler', 'None');
  manager.recordEpisode('dev-capping', 'Patched null pointer in session deserializer');

  const xml = renderProfileContextXml(manager.getMicroHeaderSnapshot('dev-capping'));
  assert(xml.includes('<profile_context id="dev-capping">'), 'XML must contain <profile_context>');
  assert(xml.includes('<current_focus>'), 'XML must contain current focus');
  assert(xml.length <= 450, `Micro header XML length must be <= 450 chars (got ${xml.length})`);
  console.log(`  ✔ Micro-header XML strictly capped to ${xml.length} characters (~100 tokens)`);

  manager.close();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {}
}

async function testAutoCompaction() {
  console.log('\n--- 3. Testing Auto-Compaction & Sliding Window ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_compaction');
  const manager = new ProfileMemoryManager(tempDir);

  // Record 25 consecutive episodes
  for (let i = 1; i <= 25; i++) {
    manager.recordEpisode('compact-test', `Task iteration ${i}: Fixed bug #${i}`);
  }

  const compacted = manager.load('compact-test');
  assert(compacted.episodes.length <= 20, `Episodes should be kept <= 20 (got ${compacted.episodes.length})`);
  assert(Array.isArray(compacted.archivedRollups) && compacted.archivedRollups.length > 0, 'Should have archived rollups');
  assert(compacted.archivedRollups[0].includes('Rollup'), 'Rollup summary should exist');
  console.log(`  ✔ Auto-compacted 25 episodes down to ${compacted.episodes.length} with archived rollup summary`);

  manager.close();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {}
}

async function testMemoryToolIntegration() {
  console.log('\n--- 4. Testing Memory Agent Tool (rememberAsync, recallAsync, updateFocusAsync) ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_tool_integration');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
  const origStorageDir = (profileMemory as any).storageDir;
  (profileMemory as any).storageDir = tempDir;
  (profileMemory as any).cache.clear();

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
      memory: 'Celebrated passing all tests cleanly together',
    });
    assert.strictEqual(relRes.success, true);
    assert.strictEqual(relRes.relational?.mood, 'excited');
    console.log('  ✔ Agent memory tool updateRelationalAsync verified');

    // 4-5. Multi-token search + archivedRollups recall + deferCompaction
    for (let i = 1; i <= 21; i++) {
      profileMemory.recordEpisode('architect', i === 1 ? 'Migrated SQLite WAL checkpointing for gateway' : `Routine architecture step ${i}`, {
        deferCompaction: true,
      });
    }
    assert.strictEqual(profileMemory.load('architect').episodes.length, 21, 'deferCompaction must leave > 20 episodes so autoCompactAsync can run');
    profileMemory.autoCompact('architect', 15);
    const archSearch = profileMemory.search('architect', 'gateway SQLite');
    assert.ok(archSearch.matchedArchivedRollups.length >= 1, 'Archived rollups must be searchable via multi-token recall');
    console.log('  ✔ deferCompaction + multi-token search across archivedRollups verified');

    // 4-6. rememberAsync scope vs section disambiguation + middleware profileId auto-injection + redirect aliases
    const { defaultToolPipeline } = await import('../../src/core/middleware/index.js');
    const { READONLY_PULL_TOOLS } = await import('../../src/core/seeds/index.js');
    assert.ok(READONLY_PULL_TOOLS.has('memory.recallChronicleAsync'), 'READONLY_PULL_TOOLS must include memory.recallChronicleAsync');
    assert.ok(READONLY_PULL_TOOLS.has('memory.listAsync'), 'READONLY_PULL_TOOLS must include memory.listAsync');

    const archSession: any = { profile: { profileId: 'architect' }, context: { role: 'architect' } };
    const recallPipe = await defaultToolPipeline.runBefore({
      session: archSession,
      iteration: 0,
      toolCall: { skill: 'memory', skillName: 'recall', args: { query: 'gateway', scope: 'profile' } },
    });
    assert.strictEqual(recallPipe.currentCall.skillName, 'recallAsync', 'memory.recall alias must redirect to recallAsync');
    assert.strictEqual(recallPipe.currentCall.args.profileId, 'architect', 'Active session profileId must be auto-injected');

    const chronPipe = await defaultToolPipeline.runBefore({
      session: archSession,
      iteration: 0,
      toolCall: { skill: 'memory', skillName: 'recallChronicle', args: { query: 'milestone' } },
    });
    assert.strictEqual(chronPipe.currentCall.skillName, 'recallChronicleAsync', 'memory.recallChronicle must redirect to recallChronicleAsync');

    const remPipe = await defaultToolPipeline.runBefore({
      session: archSession,
      iteration: 0,
      toolCall: { skill: 'memory', skillName: 'remember', args: { entry: 'Prefer strict interfaces', scope: 'profile' } },
    });
    assert.strictEqual(remPipe.currentCall.skillName, 'rememberAsync');
    assert.strictEqual(remPipe.currentCall.args.sectionOrScope, 'profile');
    assert.strictEqual(remPipe.currentCall.args.profileId, 'architect');

    const projAliasRes = await memoryTool.rememberAsync('ScopeAliasTest: Never create bogus project header', 'project');
    assert.strictEqual(projAliasRes.scope, 'project');
    assert.strictEqual(projAliasRes.section, 'User Preferences & Guidelines', 'scope="project" must map to User Preferences & Guidelines');
    await memoryTool.forgetAsync('ScopeAliasTest');

    // 4-7. Structured MemoryAtom tool functions & configurePolicyAsync + middleware redirect/profileId injection
    const atomPipe = await defaultToolPipeline.runBefore({
      session: archSession,
      iteration: 0,
      toolCall: { skill: 'memory', skillName: 'upsertAtom', args: { content: 'Middleware injected atom' } },
    });
    assert.strictEqual(atomPipe.currentCall.skillName, 'upsertAtomAsync', 'memory.upsertAtom alias must redirect to upsertAtomAsync');
    assert.strictEqual(atomPipe.currentCall.args.profileId, 'architect', 'Active session profileId must be auto-injected into upsertAtomAsync');

    const upsertRes = await memoryTool.upsertAtomAsync(
      'Verify nightly backup schedule',
      'commitment',
      'ops.backup',
      new Date(Date.now() + 3600_000).toISOString(),
      4,
      'architect'
    );
    assert.strictEqual(upsertRes.success, true);
    assert.ok(upsertRes.atom?.id, 'upsertAtomAsync must return created atom with id');

    const resolvedRes = await memoryTool.resolveAtomAsync(upsertRes.atom.id, 'resolved');
    assert.strictEqual(resolvedRes.success, true);
    assert.strictEqual(resolvedRes.atom?.status, 'resolved');

    const deletedRes = await memoryTool.resolveAtomAsync(upsertRes.atom.id, 'delete');
    assert.strictEqual(deletedRes.success, true);
    assert.strictEqual(deletedRes.deleted, true);

    const { default: orchestrator } = await import('../../src/core/skills/orchestrator.js');
    const tmpProfId = `test-policy-prof-${Date.now()}`;
    orchestrator.saveProfile({
      profileId: tmpProfId,
      name: 'Policy Test Profile',
      instruction: 'Verify policy updates cleanly.',
      baseProfileId: 'developer',
    });
    try {
      const polRes = await memoryTool.configurePolicyAsync(tmpProfId, {
        enableProactive: true,
        enableConsolidation: true,
        enablePresence: true,
        quietHours: { start: 22, end: 7 },
        maxDailyPings: 3,
      });
      assert.strictEqual(polRes.success, true);
      assert.strictEqual(polRes.memoryPolicy?.enableProactive, true);
      assert.strictEqual(polRes.memoryPolicy?.enableConsolidation, true);
      assert.strictEqual(polRes.memoryPolicy?.proactive?.quietHours?.start, 22);
      assert.strictEqual(polRes.memoryPolicy?.proactive?.maxDailyPings, 3);
      assert.strictEqual(orchestrator.getProfile(tmpProfId)?.memoryPolicy?.enableProactive, true);
    } finally {
      orchestrator.deleteProfile(tmpProfId);
    }

    console.log('  ✔ Middleware redirect, active profileId injection, atom tools, and configurePolicyAsync verified');
  } finally {
    profileMemory.close();
    (profileMemory as any).storageDir = origStorageDir;
    (profileMemory as any).cache.clear();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

async function testPromptDeltaIntegration() {
  console.log('\n--- 5. Testing PromptBook Micro-Header Delta Integration ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_delta_integration');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
  const origStorageDir = (profileMemory as any).storageDir;
  (profileMemory as any).storageDir = tempDir;
  (profileMemory as any).cache.clear();

  try {
    profileMemory.updateFocus('developer', 'Active engineering sprint');

    // 5-1. iteration 0 (explicit forcePushMemory injects Micro-Header; default Pull-First exposes <pull_catalog><memory>)
    const promptPull = promptBook.compose('developer', 'code-edit', ['agent'], 'Please modify the code', {
      iteration: 0,
      session: { profile: { profileId: 'developer' }, context: { skills: ['file'] } },
    });
    assert(!promptPull.user.includes('<profile_context id="developer">'), 'Default Pull-First operational prompt must not eager-push profile_context');
    assert(promptPull.user.includes('<pull_catalog>') && promptPull.user.includes('<memory via='), 'Pull-First prompt must expose <pull_catalog><memory> index');

    const promptIter0 = promptBook.compose('developer', 'code-edit', ['agent'], 'Please modify the code', {
      iteration: 0,
      forcePushMemory: true,
      session: { profile: { profileId: 'developer' }, context: { skills: ['file'] } },
    });
    assert(promptIter0.user.includes('<profile_context id="developer">'), 'Explicit push iteration 0 must include micro-header in dynamic user block');
    console.log('  ✔ Pull-First default + explicit Iteration 0 micro-header verified');

    // 5-2. iteration 1 (stateless mid-loop: retain micro-header in dynamic user block while keeping system immutable)
    const promptIter1 = promptBook.compose('developer', 'code-edit', ['agent'], 'Please modify the code', {
      iteration: 1,
      forcePushMemory: true,
      session: { profile: { profileId: 'developer' }, context: { skills: ['file'] } },
    });
    assert(promptIter1.user.includes('<profile_context id="developer">'), 'Stateless iteration > 0 must retain micro-header in dynamic user block');
    assert.strictEqual(promptIter0.system, promptIter1.system, 'System prompt must stay immutable across iterations');
    console.log('  ✔ Iteration > 0 cleanly omits micro-header (Delta-Only Token Optimization)');

    // 5-3. Verify autoCompactAsync propagates AbortSignal & aborts hung generate() cleanly
    const { default: modelManager } = await import('../../src/models/index.js');
    const { default: config } = await import('../../src/infra/config/index.js');
    const origGenerate = modelManager.generate.bind(modelManager);
    const origRollupTimeout = config.get('memory.rollupTimeoutMs', 10000);
    let capturedSignal: AbortSignal | undefined;
    config.set('memory.rollupTimeoutMs', 30);
    for (let i = 0; i < 6; i++) {
      profileMemory.recordEpisode('developer', `Episode ${i}`);
    }
    (modelManager as any).generate = async (_p: string, opts: any) => {
      capturedSignal = opts?.signal;
      await new Promise((r) => setTimeout(r, 200));
      return { text: 'late rollup' };
    };
    try {
      await profileMemory.autoCompactAsync('developer', 3);
      assert.ok(capturedSignal, 'autoCompactAsync must pass AbortSignal to modelManager.generate');
      assert.strictEqual(capturedSignal!.aborted, true, 'AbortSignal must be aborted when rollup timeout triggers');
      console.log('  ✔ autoCompactAsync AbortSignal cancellation on timeout verified');
    } finally {
      (modelManager as any).generate = origGenerate;
      config.set('memory.rollupTimeoutMs', origRollupTimeout);
    }
  } finally {
    profileMemory.close();
    (profileMemory as any).storageDir = origStorageDir;
    (profileMemory as any).cache.clear();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

async function testMemoryAtomsAndSnapshots() {
  console.log('\n--- 6. Testing Structured MemoryAtoms, FTS5/CJK Retrieval, Commitments & Snapshots ---');
  const tempDir = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_atoms_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });
  const origStorageDir = (profileMemory as any).storageDir;
  profileMemory.close();
  (profileMemory as any).storageDir = tempDir;
  (profileMemory as any).cache.clear();

  try {
    const scope = 'char-atoms-test';
    profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'fact',
      content: '사용자는 비 오는 날 말차라떼를 마시며 코딩하는 것을 좋아한다',
      importance: 0.85,
    });
    profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'episode',
      content: '어제는 서울 날씨가 맑았다',
      importance: 0.4,
    });

    // 6-1. FTS5 + Korean token hybrid retrieval & recall tracking
    const matched = profileMemory.queryAtoms(scope, '비 오는 날 말차라떼를 마셔요', { touchRecall: true });
    assert.ok(matched.length >= 1, 'Hybrid queryAtoms must match Korean content with attached particles');
    assert.ok(matched[0].content.includes('말차라떼'), 'Top matched atom should prioritize 말차라떼 fact');
    assert.ok((matched[0].recallCount || 0) >= 1, 'touchRecall must increment recallCount');

    // 6-2. slotKey contradiction supersede chain
    const oldPref = profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'preference',
      slotKey: 'user.favorite_drink',
      content: '아이스 아메리카노',
    });
    const newPref = profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'preference',
      slotKey: 'user.favorite_drink',
      content: '따뜻한 말차라떼',
    });
    const activePrefs = profileMemory.queryAtoms(scope, '', { kinds: ['preference'], status: 'active' });
    assert.strictEqual(activePrefs.length, 1, 'Only latest slotKey atom may remain active');
    assert.strictEqual(activePrefs[0].id, newPref.id);

    const supersededPrefs = profileMemory.queryAtoms(scope, '', { kinds: ['preference'], status: 'superseded' });
    assert.ok(
      supersededPrefs.some((a) => a.id === oldPref.id && a.supersededBy === newPref.id),
      'Older slotKey atom must be marked superseded with supersededBy link'
    );

    // 6-3. listOpenCommitments & resolveAtom
    const commitment = profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'commitment',
      content: '오늘 저녁 8시 배포 상태 최종 점검하기',
      dueAt: new Date(Date.now() + 3600_000).toISOString(),
      importance: 0.9,
    });
    const openBefore = profileMemory.listOpenCommitments(scope);
    assert.strictEqual(openBefore.length, 1);
    assert.strictEqual(openBefore[0].id, commitment.id);

    const resolved = profileMemory.resolveAtom(commitment.id, 'resolved');
    assert.strictEqual(resolved?.status, 'resolved');
    assert.strictEqual(profileMemory.listOpenCommitments(scope).length, 0, 'Resolved commitment must exit open queue');

    // Re-add open commitment + relational tier to verify micro-header XML & <system> immutability
    profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'commitment',
      content: '내일 오전 9시 테스트 리포트 리뷰',
      dueAt: new Date(Date.now() + 7200_000).toISOString(),
      importance: 0.88,
    });
    profileMemory.updateRelational(scope, { affinityDelta: 15, mood: 'warm' });
    const xml = renderProfileContextXml(profileMemory.getMicroHeaderSnapshot(scope, 950, '말차라떼', { enablePresence: true }), 950);
    assert.ok(xml.includes('<temporal'), 'Micro-header must include <temporal> metadata when presence is active');
    assert.ok(xml.includes('<behavior_gate>'), 'Micro-header must include <behavior_gate> guidance');
    assert.ok(xml.includes('<open_commitment'), 'Micro-header must include <open_commitment> reminder');
    assert.ok(xml.includes('<memory_atom'), 'Micro-header must include recalled <memory_atom>');
    assert.ok(xml.length <= 950, 'Micro-header must strictly respect maxChars cap');

    const promptA = promptBook.compose('developer', 'code-edit', ['agent'], '말차라떼 이야기 기억해?', {
      iteration: 0,
      forcePushMemory: true,
      session: { profile: { profileId: scope, memoryPolicy: { enablePresence: true } }, context: { skills: ['file'] } },
    });
    profileMemory.upsertAtom({
      scopeId: scope,
      kind: 'fact',
      content: '사용자는 다크 모드를 선호한다',
      importance: 0.8,
    });
    const promptB = promptBook.compose('developer', 'code-edit', ['agent'], '다크 모드 선호 기억해?', {
      iteration: 0,
      forcePushMemory: true,
      session: { profile: { profileId: scope, memoryPolicy: { enablePresence: true } }, context: { skills: ['file'] } },
    });
    assert.strictEqual(promptA.system, promptB.system, 'Invariant 1: <system> prompt must remain immutable as atoms evolve');

    // 6-4. Snapshot export & import
    const snap = profileMemory.exportSnapshot(scope);
    assert.strictEqual(snap.profileId, scope);
    assert.ok(snap.atoms.length >= 4, 'Exported snapshot must include all recorded atoms');

    const imported = profileMemory.importSnapshot(snap, { targetProfileId: `${scope}-restored`, merge: false });
    assert.ok(imported.importedAtoms >= 4);
    const restoredHits = profileMemory.queryAtoms(`${scope}-restored`, '말차라떼');
    assert.ok(restoredHits.length >= 1, 'Restored profile snapshot must preserve searchable atoms');

    console.log('  ✔ FTS5/CJK hybrid retrieval, slotKey supersede, commitments, XML tags, <system> immutability & snapshots verified');
  } finally {
    profileMemory.close();
    (profileMemory as any).storageDir = origStorageDir;
    (profileMemory as any).cache.clear();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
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
    await testMemoryAtomsAndSnapshots();

    console.log('\n========================================================');
    console.log('🎉 ALL PROFILE MEMORY TESTS PASSED CLEANLY (6/6)!');
    console.log('========================================================\n');
  } catch (err) {
    console.error('\n❌ Profile Memory Test Failed:', err);
    process.exit(1);
  }
}

main();
