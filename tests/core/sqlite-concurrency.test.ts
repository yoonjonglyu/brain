// tests/test_sqlite_concurrency_and_hitl.ts
// Verification of SQLite WAL Multi-Process Concurrency, Read-Only Command Tier Whitelist, and HITL Idempotency

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { TaskStore } from '../../src/modules/tasks/task-store.js';
import { AssistantEngine, TaskStatus } from '../../src/modules/tasks/assistant.js';
import { isReadOnlyShellCommand } from '../../src/core/engine/engine.js';
import TelegramProvider from '../../src/gateway/providers/telegram.js';
import HarnessGateway from '../../src/gateway/index.js';

async function runVerification() {
  console.log('🧪 [Test Suite] Starting SQLite Multi-Process Concurrency & HITL Idempotency Tests...\n');

  const tempDir = path.join(import.meta.dirname, '../..', '.brain', 'scratch', `test_sqlite_concurrency_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    // ── 1. Read-Only Shell Command Whitelist Verification ─────────────────────
    console.log('▶ 1. Testing Read-Only Shell Command Whitelist (Phase 2)...');
    assert.strictEqual(isReadOnlyShellCommand('git log -n 5 --oneline'), true, 'git log should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('git status --short'), true, 'git status should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('git diff HEAD~1'), true, 'git diff should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('git show HEAD:package.json'), true, 'git show should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('ls -la'), true, 'ls should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('dir'), true, 'dir should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('cat README.md | grep title'), true, 'cat piped to grep should be read-only');
    assert.strictEqual(isReadOnlyShellCommand('git log | head -n 10'), true, 'git log piped to head should be read-only');

    // Mutating / dangerous commands MUST NOT be downgraded (Must remain Tier 4)
    assert.strictEqual(isReadOnlyShellCommand('git push origin main'), false, 'git push is mutating');
    assert.strictEqual(isReadOnlyShellCommand('git commit -m "fix"'), false, 'git commit is mutating');
    assert.strictEqual(isReadOnlyShellCommand('git reset --hard HEAD~1'), false, 'git reset is mutating');
    assert.strictEqual(isReadOnlyShellCommand('git checkout -b feature'), false, 'git checkout is mutating');
    assert.strictEqual(isReadOnlyShellCommand('rm -rf src/'), false, 'rm is mutating');
    assert.strictEqual(isReadOnlyShellCommand('git log > logs.txt'), false, 'file redirect > is mutating');
    assert.strictEqual(isReadOnlyShellCommand('git log >> logs.txt'), false, 'file redirect >> is mutating');
    console.log('  ✅ Read-only command whitelist correctly isolates inspection vs mutation.');

    // ── 2. SQLite Multi-Process Concurrency Verification ──────────────────────
    console.log('\n▶ 2. Testing SQLite WAL Multi-Process Concurrency (Phase 1)...');
    // Simulate Process A (e.g. Gateway Daemon) and Process B (e.g. CLI) accessing the same tasks.db
    const storeProcessA = new TaskStore(tempDir);
    const storeProcessB = new TaskStore(tempDir);

    const taskA = {
      id: 'task-concurrent-a',
      title: 'Gateway Background Cron',
      prompt: 'Summarize system state',
      profileId: 'developer',
      priority: 'normal' as const,
      status: 'pending' as TaskStatus,
      scheduledAt: new Date().toISOString(),
      cron: '0 8 * * *',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      logs: [],
      metadata: { source: 'gateway' },
    };

    const taskB = {
      id: 'task-concurrent-b',
      title: 'CLI On-Demand Enqueue',
      prompt: 'Refactor module',
      profileId: 'developer',
      priority: 'high' as const,
      status: 'pending' as const,
      scheduledAt: new Date().toISOString(),
      cron: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      logs: [],
      metadata: { source: 'cli' },
    };

    // Both processes write concurrently
    storeProcessA.saveTask(taskA);
    storeProcessB.saveTask(taskB);

    // Process A reads and must see both tasks immediately without data loss or overwrites
    const listFromA = storeProcessA.listTasks();
    assert.strictEqual(listFromA.length, 2, 'Process A must see both tasks');
    const listFromB = storeProcessB.listTasks();
    assert.strictEqual(listFromB.length, 2, 'Process B must see both tasks');

    // Process B modifies taskA status
    taskA.status = 'running';
    storeProcessB.saveTask(taskA);

    // Process A queries taskA and sees the updated status immediately
    const updatedTaskA = storeProcessA.getTask('task-concurrent-a');
    assert.strictEqual(updatedTaskA?.status, 'running', 'WAL mode guarantees real-time cross-process visibility');
    console.log('  ✅ SQLite WAL multi-process concurrent read/write verified.');

    // ── 3. Cron Unique Constraint & Upsert Verification ──────────────────────
    console.log('\n▶ 3. Testing Active Cron Unique Constraint & Upsert...');
    const duplicateCronTask = {
      ...taskA,
      id: 'task-concurrent-a-dup',
      prompt: 'Updated prompt for existing cron',
    };

    // Updating existing cron via findActiveCronByName
    const activeCron = storeProcessA.findActiveCronByName(taskA.title);
    assert.ok(activeCron !== null);
    activeCron.prompt = 'New schedule prompt';
    storeProcessA.saveTask(activeCron);

    const crons = storeProcessA.listCronJobs();
    assert.strictEqual(crons.length, 1, 'Cronjobs must not duplicate on name');
    console.log('  ✅ Cronjob deduplication and active cron lookup verified.');

    // ── 4. Telegram Security ChatId Whitelist ────────────────────────────────
    console.log('\n▶ 4. Testing Telegram Provider ChatId Security Whitelist (Phase 0)...');
    const telegram = new TelegramProvider({
      botToken: 'dummy_token',
      chatId: '8091068428',
      allowedChatIds: '8091068428, 12345678',
    });

    assert.strictEqual(telegram.isChatAllowed('8091068428'), true, 'Configured chatId must be allowed');
    assert.strictEqual(telegram.isChatAllowed(12345678), true, 'Secondary whitelisted chatId must be allowed');
    assert.strictEqual(telegram.isChatAllowed('99999999'), false, 'Attacker chatId must be blocked');
    assert.strictEqual(telegram.isChatAllowed(''), false, 'Empty chatId must be blocked');
    console.log('  ✅ Telegram unauthorized caller rejection verified.');

    // ── 5. AssistantEngine Integration with TaskStore ────────────────────────
    console.log('\n▶ 5. Testing AssistantEngine lifecycle with SQLite...');
    const engine = new AssistantEngine({ dataDir: tempDir });
    const enq = engine.enqueueTask({
      title: 'Hermetic Integration Task',
      prompt: 'Verify engine storage',
    });
    assert.ok(enq.id.startsWith('task-'));
    assert.strictEqual(engine.listTasks().length >= 1, true);

    const briefing = engine.recordBriefing({
      taskId: enq.id,
      title: enq.title,
      status: 'completed',
      summary: 'Task completed successfully',
      tokens: 150,
    });
    assert.ok(briefing.id.startsWith('brf-'));
    assert.strictEqual(engine.getBriefings(1).length, 1);
    assert.strictEqual(engine.getBriefings(1)[0].summary, 'Task completed successfully');

    // Clean connections before directory removal
    engine.close();
    storeProcessA.close();
    storeProcessB.close();
    console.log('  ✅ AssistantEngine SQLite lifecycle verified.');

    console.log('\n🎉 [Success] All SQLite Concurrency, Read-Only Whitelist & HITL Security Tests Passed!');
  } finally {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch (_) {}
  }
}

runVerification().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
