// tests/harness/rsi-promote.test.ts
// Verifies RSI-3: HITL-Gated Promotion, Tier 2 Non-Regression Auto-Promotion,
// GatewayWatchdog Automatic Rollback (Defibrillator), and RsiStateMigrator Online Backup/Rollback.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { execFileSync } from 'child_process';
import { RsiProposalStore } from '../../src/modules/rsi/proposal-store.js';
import { RsiProposalEngine } from '../../src/modules/rsi/propose-engine.js';
import { RsiPromotionEngine } from '../../src/modules/rsi/promoter.js';
import { RsiStateMigrator } from '../../src/modules/rsi/state-migrator.js';
import { TaskStore } from '../../src/modules/tasks/task-store.js';

function gitSync(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

async function run() {
  console.log('🧪 [RSI-3 Promotion, Watchdog & Migrator Suite] Starting verification...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-promote-'));
  const tmpRepo = path.join(tmpRoot, 'repo');
  const tmpData = path.join(tmpRoot, 'data');
  const origDataDir = process.env.BRAIN_DATA_DIR;

  let store: RsiProposalStore | null = null;
  try {
    process.env.BRAIN_DATA_DIR = tmpData;
    fs.mkdirSync(path.join(tmpRepo, 'src', 'modules', 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'tests', 'harness'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'skills'), { recursive: true });
    fs.mkdirSync(tmpData, { recursive: true });

    fs.writeFileSync(
      path.join(tmpRepo, 'package.json'),
      JSON.stringify({ name: 'tmp-brain-rsi3', type: 'module' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRepo, 'src', 'modules', 'tasks', 'demo.js'),
      "export const catchUpPolicy = 'skip';\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRepo, 'tests', 'harness', 'demo.test.js'),
      [
        "import assert from 'assert';",
        "import { catchUpPolicy } from '../../src/modules/tasks/demo.js';",
        "assert.strictEqual(catchUpPolicy, 'run_once');",
        '',
      ].join('\n'),
      'utf8'
    );

    gitSync(['init'], tmpRepo);
    gitSync(['config', 'user.name', 'Test User'], tmpRepo);
    gitSync(['config', 'user.email', 'test@example.com'], tmpRepo);
    gitSync(['add', '-A'], tmpRepo);
    gitSync(['commit', '--no-gpg-sign', '-m', 'baseline commit'], tmpRepo);

    const baselineHead = gitSync(['rev-parse', 'HEAD'], tmpRepo);

    store = new RsiProposalStore();
    const proposer = new RsiProposalEngine(store);
    const promoter = new RsiPromotionEngine(store);

    // 1. Propose Tier 1 fix -> try promoting WITHOUT HITL -> fail, then test Watchdog rollback -> restores baselineHead
    const prop1 = await proposer.proposePatch({
      title: 'Fix catchUpPolicy with bad runtime health',
      diagnosisRef: 'diag-t1-rollback',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'src/modules/tasks/demo.js',
          operation: 'modify',
          oldContent: "catchUpPolicy = 'skip'",
          newContent: "catchUpPolicy = 'run_once'",
        },
        {
          filePath: 'tests/harness/demo.test.js',
          operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.ok(true);",
        },
      ],
      verificationCommands: [{ name: 'demo-test', command: 'node tests/harness/demo.test.js' }],
    });
    assert.strictEqual(prop1.success, true);
    const id1 = prop1.proposal!.id;

    // 1-A. Tier 1 without HITL must be rejected
    const noHitlRes = await promoter.promoteProposal(id1, { approvedByHuman: false, skipRuntimeRestart: true });
    assert.strictEqual(noHitlRes.success, false);
    assert.strictEqual(noHitlRes.code, 'ERR_RSI_HITL_REQUIRED');
    assert.strictEqual(gitSync(['rev-parse', 'HEAD'], tmpRepo), baselineHead);
    console.log('  ✅ 1. Tier 1 HITL approval enforcement verified');

    // 1-B. Defibrillator Watchdog automatic rollback when healthCheck fails
    const rollbackRes = await promoter.promoteProposal(id1, {
      approvedByHuman: true,
      watchdogTimeoutMs: 250,
      watchdogPollMs: 60,
      healthCheck: async () => ({ healthy: false, reason: 'Synthetic IPC connection refused' }),
    });
    assert.strictEqual(rollbackRes.success, false);
    assert.strictEqual(rollbackRes.rolledBack, true);
    assert.strictEqual(rollbackRes.code, 'ERR_RSI_WATCHDOG_ROLLBACK');
    assert.strictEqual(rollbackRes.restoredCommit, baselineHead);
    assert.strictEqual(gitSync(['rev-parse', 'HEAD'], tmpRepo), baselineHead, 'HEAD must be reset to baseline after rollback');
    assert.strictEqual(gitSync(['rev-parse', 'rsi-last-known-good'], tmpRepo), baselineHead);
    assert(
      fs.readFileSync(path.join(tmpRepo, 'src', 'modules', 'tasks', 'demo.js'), 'utf8').includes("'skip'"),
      'demo.js must be restored to pre-promotion state'
    );
    assert.strictEqual(store.getProposal(id1)?.status, 'rolled_back');
    assert.strictEqual(gitSync(['worktree', 'list'], tmpRepo).split(/\r?\n/).length, 1);
    console.log('  ✅ 2. GatewayWatchdog automatic rollback (Defibrillator) verified');

    // 3. Successful Tier 1 HITL promotion with healthy Watchdog
    const prop2 = await proposer.proposePatch({
      title: 'Promote healthy Tier 1 catchUpPolicy fix',
      diagnosisRef: 'diag-t1-success',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'src/modules/tasks/demo.js',
          operation: 'modify',
          oldContent: "catchUpPolicy = 'skip'",
          newContent: "catchUpPolicy = 'run_once'",
        },
        {
          filePath: 'tests/harness/demo.test.js',
          operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.strictEqual(typeof catchUpPolicy, 'string');",
        },
      ],
      verificationCommands: [{ name: 'demo-test', command: 'node tests/harness/demo.test.js' }],
    });
    assert.strictEqual(prop2.success, true);

    let pollCount = 0;
    const promoteOk = await promoter.promoteProposal(prop2.proposal!.id, {
      approvedByHuman: true,
      watchdogTimeoutMs: 1000,
      watchdogPollMs: 40,
      healthCheck: async () => {
        pollCount++;
        return pollCount >= 2 ? { healthy: true } : { healthy: false, reason: 'Booting...' };
      },
    });
    assert.strictEqual(promoteOk.success, true, `Expected promotion success, got: ${promoteOk.message}`);
    assert.strictEqual(promoteOk.autoPromoted, false);
    assert.strictEqual(promoteOk.watchdogPassed, true);
    assert.notStrictEqual(gitSync(['rev-parse', 'HEAD'], tmpRepo), baselineHead);
    assert(
      fs.readFileSync(path.join(tmpRepo, 'src', 'modules', 'tasks', 'demo.js'), 'utf8').includes("'run_once'"),
      'demo.js on main must reflect promoted fix'
    );
    assert.strictEqual(store.getProposal(prop2.proposal!.id)?.status, 'promoted');
    assert.strictEqual(gitSync(['worktree', 'list'], tmpRepo).split(/\r?\n/).length, 1);
    console.log('  ✅ 3. Tier 1 HITL promotion + multi-poll Watchdog recovery verified');

    // 4. Tier 2 Non-Regression Auto-Promotion (no human approval flag needed)
    const propTier2 = await proposer.proposePatch({
      title: 'Add autonomous cron skill guide',
      diagnosisRef: 'diag-t2-skill',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'skills/auto-helper/SKILL.md',
          operation: 'create',
          newContent: '# Auto Helper Skill\n\nNon-regression verified skill.\n',
        },
      ],
      verificationCommands: [{ name: 'demo-test', command: 'node tests/harness/demo.test.js' }],
    });
    assert.strictEqual(propTier2.success, true);
    assert.strictEqual(propTier2.proposal!.effectiveTier, 2);

    const tier2Promote = await promoter.promoteProposal(propTier2.proposal!.id, {
      approvedByHuman: false,
      skipRuntimeRestart: true,
    });
    assert.strictEqual(tier2Promote.success, true, `Expected Tier 2 auto-promotion success, got: ${tier2Promote.message}`);
    assert.strictEqual(tier2Promote.autoPromoted, true);
    assert.strictEqual(fs.existsSync(path.join(tmpRepo, 'skills', 'auto-helper', 'SKILL.md')), true);
    assert.strictEqual(store.getProposal(propTier2.proposal!.id)?.status, 'promoted');
    console.log('  ✅ 4. Tier 2 non-regression autonomous promotion verified');

    // 5. RsiStateMigrator: SQL safety guard, dry-run WAL snapshot, auto-restore on verify failure, live commit
    const tasksDir = path.join(tmpData, 'tasks');
    const backupDir = path.join(tmpRoot, 'backups');
    const taskStore = new TaskStore(tasksDir);
    const now = new Date().toISOString();
    taskStore.saveTask({
      id: 'mig-cron-1',
      title: 'ziwei_morning_fortune',
      prompt: 'Fortune',
      profileId: 'developer',
      priority: 'normal',
      status: 'pending',
      scheduledAt: now,
      cron: '0 8 * * *',
      catchUpPolicy: 'skip',
      error: 'Interrupted due to crash',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      result: null,
      logs: [],
      metadata: {},
    });
    taskStore.close();

    const migrator = new RsiStateMigrator();

    // 5-A. Unsafe SQL and escaping DB paths blocked
    const unsafeSql = await migrator.migrateState({
      dbName: 'tasks',
      statements: ['DROP TABLE tasks'],
      dryRun: true,
      allowedRoot: tmpData,
    });
    assert.strictEqual(unsafeSql.success, false);
    assert.strictEqual(unsafeSql.code, 'ERR_RSI_UNSAFE_SQL');

    const unguardedDel = await migrator.migrateState({
      dbName: 'tasks',
      statements: ['DELETE FROM tasks'],
      dryRun: true,
      allowedRoot: tmpData,
    });
    assert.strictEqual(unguardedDel.success, false);
    assert.strictEqual(unguardedDel.code, 'ERR_RSI_UNSAFE_SQL');

    const escapeDb = await migrator.migrateState({
      dbName: '../escape.db',
      statements: ['UPDATE tasks SET error = NULL'],
      dryRun: true,
      allowedRoot: tmpData,
    });
    assert.strictEqual(escapeDb.success, false);
    assert.strictEqual(escapeDb.code, 'ERR_RSI_INVALID_DB_PATH');

    // 5-B. Dry-run simulates affectedRows without mutating DB
    const dryRes = await migrator.migrateState({
      dbName: 'tasks',
      statements: ["UPDATE tasks SET catch_up_policy = 'run_once', error = NULL WHERE id = 'mig-cron-1'"],
      dryRun: true,
      verifyQuery: "SELECT COUNT(*) as cnt FROM tasks WHERE catch_up_policy = 'run_once'",
      allowedRoot: tmpData,
    });
    assert.strictEqual(dryRes.success, true);
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.affectedRows, 1);

    const dbPath = path.join(tasksDir, 'tasks.db');
    let checkDb = new Database(dbPath, { readonly: true });
    let row = checkDb.prepare('SELECT catch_up_policy, error FROM tasks WHERE id = ?').get('mig-cron-1') as any;
    checkDb.close();
    assert.strictEqual(row.catch_up_policy, 'skip', 'Dry-run must not mutate target DB');

    // 5-C. Failed verifyQuery must restore backup automatically
    const failVerifyRes = await migrator.migrateState({
      dbName: 'tasks',
      statements: ["UPDATE tasks SET catch_up_policy = 'run_once' WHERE id = 'mig-cron-1'"],
      dryRun: false,
      verifyQuery: "SELECT COUNT(*) as cnt FROM tasks WHERE catch_up_policy = 'impossible_value'",
      allowedRoot: tmpData,
      backupDir,
    });
    assert.strictEqual(failVerifyRes.success, false);
    assert.strictEqual(failVerifyRes.rolledBack, true);
    assert.strictEqual(failVerifyRes.code, 'ERR_RSI_MIGRATION_ROLLED_BACK');
    assert(failVerifyRes.backupPath && fs.existsSync(failVerifyRes.backupPath));

    checkDb = new Database(dbPath, { readonly: true });
    row = checkDb.prepare('SELECT catch_up_policy, error FROM tasks WHERE id = ?').get('mig-cron-1') as any;
    checkDb.close();
    assert.strictEqual(row.catch_up_policy, 'skip', 'Rollback must restore original DB state');

    // 5-D. Valid live migration succeeds
    const liveOk = await migrator.migrateState({
      dbName: 'tasks',
      statements: ["UPDATE tasks SET catch_up_policy = 'run_once', error = NULL WHERE id = 'mig-cron-1'"],
      dryRun: false,
      verifyQuery: "SELECT COUNT(*) as cnt FROM tasks WHERE catch_up_policy = 'run_once' AND error IS NULL",
      allowedRoot: tmpData,
      backupDir,
    });
    assert.strictEqual(liveOk.success, true);
    assert.strictEqual(liveOk.affectedRows, 1);
    assert.strictEqual(liveOk.verifyPassed, true);

    checkDb = new Database(dbPath, { readonly: true });
    row = checkDb.prepare('SELECT catch_up_policy, error FROM tasks WHERE id = ?').get('mig-cron-1') as any;
    checkDb.close();
    assert.strictEqual(row.catch_up_policy, 'run_once');
    assert.strictEqual(row.error, null);
    console.log('  ✅ 5. RsiStateMigrator safety guards, dry-run, auto-restore & live migration verified');

    console.log('\n🎉 [Success] All RSI-3 promotion, Watchdog rollback & state migrator tests passed cleanly!');
  } finally {
    if (store) store.close();
    if (origDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = origDataDir;
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {}
  }
}

run().catch((err) => {
  console.error('❌ RSI-3 promote test failed:', err);
  process.exit(1);
});
