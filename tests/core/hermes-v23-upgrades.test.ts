// tests/test_hermes_v23_upgrades.ts
// Comprehensive Integration Verification Suite for Top 3 Hermes Agent v0.22/v0.23 Features:
// 1. Shadow Git Checkpoint Manager & /rewind Command
// 2. Interactive Clarification Tool (clarify)
// 3. Git Worktree Subagent Isolation Engine

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFileSync } from 'child_process';
import { CheckpointManager } from '../../src/core/checkpoints/checkpoint-manager.js';
import { rewindHandler } from '../../src/commands/session.js';
import * as clarifyTool from '../../src/agent-tools/clarify/index.js';
import { defaultWorktreeManager, WorktreeManager } from '../../src/core/sandbox/worktree.js';
import skillRegistry from '../../src/agent-tools/index.js';
import stateManager from '../../src/infra/state/index.js';
import type { Session } from 'types';

console.log('🧪 [Test Suite] Starting Hermes v0.22/v0.23 Architectural Upgrades Verification...\n');

async function testPriority1CheckpointsAndRewind() {
  console.log('▶ [Priority 1] Testing Transparent Shadow Git Checkpoint Manager & /rewind...');

  // Create isolated temp workspace with git repo
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cp-test-'));
  const tempShadowStore = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cp-store-'));
  
  try {
    // 1. Initialize git in tempDir
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'BrainTest'], { cwd: tempDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@brain.local'], { cwd: tempDir, stdio: 'ignore' });

    const sampleFile = path.join(tempDir, 'sample.txt');
    fs.writeFileSync(sampleFile, 'Initial State V1\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: tempDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'Initial commit'], { cwd: tempDir, stdio: 'ignore' });

    // 2. CheckpointManager instantiation with custom base dir
    const cpManager = new CheckpointManager(tempShadowStore);
    assert.ok(fs.existsSync(cpManager.storeDir), 'Store dir must be created');
    assert.ok(fs.existsSync(cpManager.metaDir), 'Meta dir must be created');

    // 3. Create Checkpoint for Turn 1
    const cp1 = await cpManager.createCheckpoint(tempDir, 'sess-1', 1, 'Initial checkpoint');
    assert.ok(cp1, 'Checkpoint 1 must be created');
    assert.strictEqual(cp1?.turnIndex, 1);
    assert.ok(cp1?.commitHash, 'Commit hash must exist');

    // 4. Modify workspace file (Simulate agent mutation in Turn 2)
    fs.writeFileSync(sampleFile, 'Mutated State in Turn 2\n', 'utf8');

    // Create Checkpoint for Turn 2
    const cp2 = await cpManager.createCheckpoint(tempDir, 'sess-1', 2, 'Before Turn 2 mutation');
    assert.ok(cp2, 'Checkpoint 2 must be created');

    // Further mutate file in Turn 3
    fs.writeFileSync(sampleFile, 'Unwanted Broken Code in Turn 3\n', 'utf8');

    // 5. Query checkpoints
    const list = cpManager.listCheckpoints(tempDir);
    assert.strictEqual(list.length, 2, 'Should have 2 checkpoints');
    assert.strictEqual(list[0].turnIndex, 2);
    assert.strictEqual(list[1].turnIndex, 1);

    const latest = cpManager.getCheckpoint(tempDir, 'latest');
    assert.strictEqual(latest?.turnIndex, 2, 'getCheckpoint("latest") should return turn 2');

    // 6. Rollback to Turn 1
    const rollbackRes = await cpManager.rollback(tempDir, 1);
    assert.strictEqual(rollbackRes.success, true, 'Rollback to Turn 1 must succeed');
    const restoredContent = fs.readFileSync(sampleFile, 'utf8');
    assert.strictEqual(restoredContent.replace(/\r\n/g, '\n'), 'Initial State V1\n', 'File content must be restored to Turn 1 state');

    // 7. Verify /rewind Slash Command Handler
    const dummySession: Session = stateManager.initSession('test-rewind-sess', 'developer');
    dummySession.history = [
      { turn: 1, input: 'task 1', output: 'done 1' },
      { turn: 2, input: 'task 2', output: 'done 2' },
      { turn: 3, input: 'task 3', output: 'done 3' },
    ];

    // Test /rewind list
    const listCmdRes = await rewindHandler.execute(['list'], {
      runner: null,
      session: dummySession,
      rawInput: '/rewind list',
    });
    assert.ok(listCmdRes?.output?.includes('Checkpoint Snapshots') || listCmdRes?.output?.includes('checkpoint snapshots'), '/rewind list must display header');

    console.log('   ✅ Priority 1 Checkpoint Manager & Rollback verified successfully.');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
      fs.rmSync(tempShadowStore, { recursive: true, force: true });
    } catch {}
  }
}

async function testPriority2ClarificationTool() {
  console.log('\n▶ [Priority 2] Testing Interactive Clarification Tool (clarify)...');

  // Ensure non-interactive test mode is set
  process.env.BRAIN_NON_INTERACTIVE = 'true';

  // 1. Test normalization: first option without '(Recommended)' is automatically prefixed
  const q1 = {
    question: 'Which backend architecture should we apply?',
    options: ['Modular Monolith', 'Microservices', 'Serverless'],
    is_multi_select: false,
  };

  const res1 = await clarifyTool.askClarificationAsync([q1]);
  assert.strictEqual(res1.success, true);
  assert.strictEqual(res1.totalQuestions, 1);
  assert.strictEqual(res1.answers[0].source, 'auto_default');
  assert.strictEqual(res1.answers[0].selected[0], '(Recommended) Modular Monolith', 'First option should be tagged as (Recommended) and auto-selected');

  // 2. Test single-question helper askQuestionAsync
  const res2 = await clarifyTool.askQuestionAsync(
    'Which cache storage should we use?',
    ['(Recommended) Redis Memory Store', 'In-memory Map', 'SQLite Local Cache']
  );
  assert.strictEqual(res2.success, true);
  assert.strictEqual(res2.answers[0].selected[0], '(Recommended) Redis Memory Store');

  // 3. Test skill registry integration
  const clarifyInRegistry = (skillRegistry as any)['clarify'];
  assert.ok(clarifyInRegistry, 'Clarify tool must be registered in agent skill registry');
  assert.strictEqual(clarifyInRegistry.name, 'clarify');

  // 4. Test execution through SkillRegistry
  const regExecRes = await skillRegistry.run('clarify', 'askClarificationAsync', {
    questions: [
      {
        question: 'Test question?',
        options: ['Default Option A', 'Option B'],
      },
    ],
  });
  assert.strictEqual(regExecRes.success, true);
  assert.strictEqual(regExecRes.answers[0].selected[0], '(Recommended) Default Option A');

  console.log('   ✅ Priority 2 Clarification Tool verified successfully.');
}

async function testPriority3SubagentWorktreeIsolation() {
  console.log('\n▶ [Priority 3] Testing Git Worktree Subagent Isolation Engine...');

  // Initialize a hermetic dummy git repository inside scratch so tests NEVER touch the host repository
  const scratchRoot = path.join(process.cwd(), '.brain', 'scratch', `test_wt_repo_${Date.now()}`);
  fs.mkdirSync(scratchRoot, { recursive: true });

  execFileSync('git', ['init', '-b', 'main'], { cwd: scratchRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'BrainTest'], { cwd: scratchRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@brain.local'], { cwd: scratchRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: scratchRoot, stdio: 'ignore' });
  fs.writeFileSync(path.join(scratchRoot, 'README.md'), '# Hermetic Worktree Test\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: scratchRoot, stdio: 'ignore' });
  execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'Initial commit'], { cwd: scratchRoot, stdio: 'ignore' });

  const wtManager = WorktreeManager.getInstance();
  const repoRoot = await wtManager.resolveRepoRoot(scratchRoot);
  assert.ok(repoRoot, 'Isolated test repository root must be resolved');

  const testSubagentId = `test-agent-${Date.now()}`;

  try {
    // 1. Create an isolated subagent worktree
    const wtInfo = await wtManager.createSubagentWorktree(repoRoot, testSubagentId);
    assert.ok(wtInfo, 'Subagent worktree must be created successfully');
    assert.ok(fs.existsSync(wtInfo.path), 'Worktree directory must exist on disk');
    assert.ok(wtInfo.branch.includes(testSubagentId), 'Branch name must include subagent ID');
    assert.ok(wtInfo.baseCommit, 'Base commit must be recorded');

    // 2. Test buildWorktreeContextNote
    const note = wtManager.buildWorktreeContextNote(wtInfo);
    assert.ok(note.includes('[WORKTREE ISOLATION]'), 'Context note must include isolation marker');
    assert.ok(note.includes(wtInfo.path), 'Context note must include worktree path');

    // 3. Inspect clean worktree (0 commits, not dirty)
    const inspection1 = await wtManager.inspectSubagentWorktree(wtInfo);
    assert.strictEqual(inspection1.commits, 0, 'Clean worktree should have 0 commits ahead');
    assert.strictEqual(inspection1.dirty, false, 'Clean worktree should not be dirty');

    // 4. Finalize clean worktree with prune=true -> auto-prune!
    const finalizeRes1 = await wtManager.finalizeSubagentWorktree(wtInfo, { prune: true });
    assert.strictEqual(finalizeRes1.pruned, true, 'Clean worktree with 0 commits must be auto-pruned');
    assert.strictEqual(fs.existsSync(wtInfo.path), false, 'Pruned worktree directory must be removed from disk');

    // 5. Test worktree with commits preserved
    const testSubagentId2 = `test-agent-work-${Date.now()}`;
    const wtInfo2 = await wtManager.createSubagentWorktree(repoRoot, testSubagentId2);
    assert.ok(wtInfo2, 'Second worktree created');

    // Write and commit a file inside the subagent worktree
    const testFileInWt = path.join(wtInfo2.path, 'subagent_output.txt');
    fs.writeFileSync(testFileInWt, 'Autonomous subagent commit\n', 'utf8');

    execFileSync('git', ['add', 'subagent_output.txt'], { cwd: wtInfo2.path, stdio: 'ignore' });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'Subagent task completion'], { cwd: wtInfo2.path, stdio: 'ignore' });

    // Inspect: now has 1 commit!
    const inspection2 = await wtManager.inspectSubagentWorktree(wtInfo2);
    assert.strictEqual(inspection2.commits, 1, 'Should detect 1 commit in subagent branch');
    assert.strictEqual(inspection2.dirty, false);

    // Finalize: because commits > 0, it MUST NOT be pruned!
    const finalizeRes2 = await wtManager.finalizeSubagentWorktree(wtInfo2, { prune: true });
    assert.strictEqual(finalizeRes2.pruned, false, 'Worktree with commits must be PRESERVED for parent review');
    assert.strictEqual(fs.existsSync(wtInfo2.path), true, 'Worktree holding work must remain on disk');

    console.log('   ✅ Priority 3 Subagent Worktree Isolation verified successfully.');
  } finally {
    // Hermetically cleanup isolated scratch repository
    try {
      execFileSync('git', ['worktree', 'prune'], { cwd: scratchRoot, stdio: 'ignore' });
    } catch {}
    try {
      fs.rmSync(scratchRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}
  }
}

async function run() {
  const root = path.resolve(import.meta.dirname, '../..');
  try {
    await testPriority1CheckpointsAndRewind();
    await testPriority2ClarificationTool();
    await testPriority3SubagentWorktreeIsolation();
    console.log('\n🎉 [Success] All 3 Hermes v0.22/v0.23 Architectural Features passed 100% cleanly!\n');
  } catch (err: any) {
    console.error('\n❌ [Test Failure]:', err.stack || err.message);
    process.exit(1);
  } finally {
    try {
      const scratchSandbox = path.join(root, '.brain', 'scratch', 'test_sandbox_data');
      if (fs.existsSync(scratchSandbox)) {
        fs.rmSync(scratchSandbox, { recursive: true, force: true });
      }
      const wtDir = path.join(root, '.worktrees');
      if (fs.existsSync(wtDir)) {
        try {
          const entries = fs.readdirSync(wtDir);
          for (const entry of entries) {
            if (entry.startsWith('subagent-test-') || entry.startsWith('test-')) {
              try { fs.rmSync(path.join(wtDir, entry), { recursive: true, force: true }); } catch (_) {}
            }
          }
          if (fs.readdirSync(wtDir).length === 0) {
            try { fs.rmdirSync(wtDir); } catch (_) {}
          }
        } catch (_) {}
      }
    } catch (_) {}
  }
}

run();
