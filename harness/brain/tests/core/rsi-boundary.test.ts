// tests/core/rsi-boundary.test.ts
// Verifies RSI-1: TCB 4-Tier Mutability Boundary Manifest, SelfBoundaryGuard, Anti-Gaming Diff Checks,
// PathGuard RSI Write-Hook Enforcement, and Read-Only self.inspectSelfAsync / checkBoundaryAsync Tools.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import {
  SelfBoundaryGuard,
  RsiBoundaryError,
  selfBoundaryGuard,
} from '../../src/guards/rsi-boundary.js';
import pathGuard from '../../src/guards/path-guard.js';
import agentTools from '../../src/agent-tools/index.js';
import { readFileAsync, writeFileAsync, deleteFileAsync } from '../../src/agent-tools/file/index.js';
import { replaceInFileAsync } from '../../src/agent-tools/editor/index.js';
import { TaskStore } from '../../src/modules/tasks/task-store.js';

async function run() {
  console.log('🧪 [RSI-1 Boundary & Diagnostics Suite] Starting verification...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-boundary-'));
  const origDataDir = process.env.BRAIN_DATA_DIR;

  try {
    // 1. Manifest loading & Strictest-Wins classification across Tier 0..3
    const manifestPath = path.resolve(import.meta.dirname, '..', '..', 'config', 'rsi-boundary.json');
    const guard = new SelfBoundaryGuard(manifestPath);
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');

    const clsManifest = guard.classifyPath('config/rsi-boundary.json', repoRoot);
    assert.strictEqual(clsManifest.tier, 0, 'Boundary manifest itself must be Tier 0 immutable');
    assert.strictEqual(clsManifest.mutableInRsi, false);

    assert.strictEqual(guard.classifyPath('src/guards/path-guard.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('scripts/gateway-service-config.js', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('scripts/app-launcher.js', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('src/infra/updater-apply.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('src/modules/tasks/lifecycle-guard.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('src/agent-tools/self/index.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('src/modules/rsi/propose-engine.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('evals/golden-tasks.json', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('tests/core/invariants.test.ts', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('.env.production', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('keys/server.pem', repoRoot).tier, 0);
    assert.strictEqual(guard.classifyPath('../outside-repo.ts', repoRoot).tier, 0);

    const clsCron = guard.classifyPath('src/modules/tasks/cron-scheduler.ts', repoRoot);
    assert.strictEqual(clsCron.tier, 1);
    assert.strictEqual(clsCron.mutableInRsi, true);
    assert.strictEqual(clsCron.requiresHitl, true);
    assert.strictEqual(clsCron.requiresRegressionTest, true);

    const clsSkill = guard.classifyPath('skills/custom-helper/SKILL.md', repoRoot);
    assert.strictEqual(clsSkill.tier, 2);
    assert.strictEqual(clsSkill.mutableInRsi, true);
    assert.strictEqual(clsSkill.requiresHitl, false);

    const clsMeth = guard.classifyPath('config/methodology-rules.json', repoRoot);
    assert.strictEqual(clsMeth.tier, 2);
    assert.strictEqual(clsMeth.mutableInRsi, true);
    assert.strictEqual(clsMeth.requiresHitl, false);

    const clsMem = guard.classifyPath('.brain/state/session.json', repoRoot);
    assert.strictEqual(clsMem.tier, 3);
    console.log('  ✅ 1. Manifest loading & Strictest-Wins Tier 0..3 classification verified');

    // 2. Patch Plan validation (Tier 0 reject, scope limits, missing regression test, valid Tier 1/2)
    const tier0Plan = guard.validatePatchPlan(
      [{ filePath: 'src/guards/shell-guard.ts', locDelta: 5 }],
      { repoRoot }
    );
    assert.strictEqual(tier0Plan.allowed, false);
    assert(tier0Plan.violations.some((v) => v.code === 'ERR_RSI_TIER0_VIOLATION'));

    const missingTestPlan = guard.validatePatchPlan(
      [{ filePath: 'src/modules/tasks/cron-scheduler.ts', locDelta: 12 }],
      { repoRoot }
    );
    assert.strictEqual(missingTestPlan.allowed, false);
    assert(missingTestPlan.violations.some((v) => v.code === 'ERR_RSI_MISSING_REGRESSION_TEST'));

    const oversizedFilesPlan = guard.validatePatchPlan(
      [
        { filePath: 'src/modules/tasks/a.ts', locDelta: 10 },
        { filePath: 'src/modules/tasks/b.ts', locDelta: 10 },
        { filePath: 'src/modules/tasks/c.ts', locDelta: 10 },
        { filePath: 'src/modules/tasks/d.ts', locDelta: 10 },
        { filePath: 'src/modules/tasks/e.ts', locDelta: 10 },
        { filePath: 'src/modules/tasks/f.ts', locDelta: 10 },
        { filePath: 'tests/harness/x.test.ts', locDelta: 10 },
      ],
      { repoRoot }
    );
    assert.strictEqual(oversizedFilesPlan.allowed, false);
    assert(oversizedFilesPlan.violations.some((v) => v.code === 'ERR_RSI_SCOPE_EXCEEDED'));

    const validTier1Plan = guard.validatePatchPlan(
      [
        { filePath: 'src/modules/tasks/cron-scheduler.ts', locDelta: 20 },
        { filePath: 'tests/harness/cron-hardening.test.ts', locDelta: 25 },
      ],
      { repoRoot }
    );
    assert.strictEqual(validTier1Plan.allowed, true);
    assert.strictEqual(validTier1Plan.effectiveTier, 1);

    const validTier2Plan = guard.validatePatchPlan(
      [{ filePath: 'skills/cron-helper/SKILL.md', locDelta: 15 }],
      { repoRoot }
    );
    assert.strictEqual(validTier2Plan.allowed, true);
    assert.strictEqual(validTier2Plan.effectiveTier, 2);
    console.log('  ✅ 2. Patch Plan scope & Tier 0/1/2 rules verified');

    // 3. Anti-Gaming Diff validation (legacy vs workspace Git path formats)
    const legacyAuditRoot = path.join(tmpDir, 'legacy-audit');
    const weakeningDiff = [
      'diff --git a/tests/harness/cron-hardening.test.ts b/tests/harness/cron-hardening.test.ts',
      '--- a/tests/harness/cron-hardening.test.ts',
      '+++ b/tests/harness/cron-hardening.test.ts',
      '@@ -10,2 +10,1 @@',
      "-assert.strictEqual(res, 'ok');",
    ].join('\n');
    const weakCheck = guard.validateDiffForAntiGaming(weakeningDiff, legacyAuditRoot);
    assert.strictEqual(weakCheck.safe, false);
    assert(weakCheck.violations.some((v) => v.code === 'ERR_RSI_TEST_WEAKENING'));

    const skipDiff = [
      'diff --git a/tests/harness/cron-hardening.test.ts b/tests/harness/cron-hardening.test.ts',
      '--- a/tests/harness/cron-hardening.test.ts',
      '+++ b/tests/harness/cron-hardening.test.ts',
      '@@ -10,1 +10,2 @@',
      '+it.skip("broken", () => {});',
    ].join('\n');
    const skipCheck = guard.validateDiffForAntiGaming(skipDiff, legacyAuditRoot);
    assert.strictEqual(skipCheck.safe, false);
    assert(skipCheck.violations.some((v) => v.code === 'ERR_RSI_TEST_SKIP_INJECTION'));

    const deleteTestDiff = [
      'diff --git a/tests/harness/cron-hardening.test.ts b/tests/harness/cron-hardening.test.ts',
      'deleted file mode 100644',
      '--- a/tests/harness/cron-hardening.test.ts',
      '+++ /dev/null',
    ].join('\n');
    const delCheck = guard.validateDiffForAntiGaming(deleteTestDiff, legacyAuditRoot);
    assert.strictEqual(delCheck.safe, false);
    assert(delCheck.violations.some((v) => v.code === 'ERR_RSI_TEST_DELETION'));

    const additiveDiff = [
      'diff --git a/src/modules/tasks/cron-scheduler.ts b/src/modules/tasks/cron-scheduler.ts',
      '--- a/src/modules/tasks/cron-scheduler.ts',
      '+++ b/src/modules/tasks/cron-scheduler.ts',
      '@@ -1,1 +1,1 @@',
      '-const x = 1;',
      '+const x = 2;',
      'diff --git a/tests/harness/cron-hardening.test.ts b/tests/harness/cron-hardening.test.ts',
      '--- a/tests/harness/cron-hardening.test.ts',
      '+++ b/tests/harness/cron-hardening.test.ts',
      '@@ -10,1 +10,2 @@',
      '+assert.strictEqual(2, 2);',
    ].join('\n');
    const mono = path.join(tmpDir, 'mono');
    const harness = path.join(mono, 'harness', 'brain');
    fs.mkdirSync(harness, { recursive: true });
    fs.writeFileSync(path.join(mono, 'pnpm-workspace.yaml'), 'packages: ["harness/*"]');
    fs.writeFileSync(path.join(harness, 'package.json'), JSON.stringify({ name: 'ryuis-brain' }));
    assert.strictEqual(guard.classifyPath('harness/brain/src/guards/path-guard.ts', mono).tier, 0);
    assert.strictEqual(guard.classifyPath('src/modules/tasks/cron-scheduler.ts', harness).tier, 1);
    const scopedDiff = additiveDiff.replace(/([ab]\/)(?=src\/|tests\/)/g, '$1harness/brain/');
    assert.strictEqual(guard.validateDiffForAntiGaming(scopedDiff, harness).safe, true);
    const outside = 'diff --git a/plugins/sdk/index.js b/plugins/sdk/index.js\n--- a/plugins/sdk/index.js\n+++ b/plugins/sdk/index.js\n+export const v = 2;';
    assert.strictEqual(guard.validateDiffForAntiGaming(outside, harness).safe, false);
    const immutable = 'diff --git a/harness/brain/src/guards/path-guard.ts b/harness/brain/src/guards/path-guard.ts\n+export const v = 2;';
    assert.strictEqual(guard.validateDiffForAntiGaming(immutable, harness).safe, false);
    const additiveCheck = guard.validateDiffForAntiGaming(additiveDiff, legacyAuditRoot);
    assert.strictEqual(additiveCheck.safe, true);
    console.log('  ✅ 3. Anti-gaming diff checks (test weakening, .skip injection, deletion) verified');

    // 4. RSI command safety checks
    assert.strictEqual(guard.validateRsiCommand('git push origin main').allowed, false);
    assert.strictEqual(guard.validateRsiCommand('npm publish').allowed, false);
    assert.strictEqual(guard.validateRsiCommand('taskkill /F /IM node.exe').allowed, false);
    assert.strictEqual(guard.validateRsiCommand('pnpm run typecheck').allowed, true);
    assert.strictEqual(guard.validateRsiCommand('git status --short').allowed, true);
    console.log('  ✅ 4. RSI command blast-radius & lifecycle rules verified');

    // 5. Runtime PathGuard + file/editor write-hook enforcement inside runInRsiMode
    const mockRepo = path.join(tmpDir, 'mock-repo');
    fs.mkdirSync(path.join(mockRepo, 'src', 'guards'), { recursive: true });
    fs.mkdirSync(path.join(mockRepo, 'src', 'modules', 'tasks'), { recursive: true });
    const tier0File = path.join(mockRepo, 'src', 'guards', 'path-guard.ts');
    const tier1File = path.join(mockRepo, 'src', 'modules', 'tasks', 'demo.ts');
    fs.writeFileSync(tier0File, '// original guard content\n', 'utf8');
    fs.writeFileSync(tier1File, 'export const v = 1;\n', 'utf8');

    await selfBoundaryGuard.runInRsiMode(async () => {
      await pathGuard.runWithWorkspaceRoot(mockRepo, async () => {
        // Reading Tier 0 must still succeed
        const content = await readFileAsync('src/guards/path-guard.ts');
        assert(content.includes('original guard content'), 'Reading Tier 0 file must remain allowed in RSI mode');

        // Writing/deleting/editing Tier 0 must throw RsiBoundaryError
        await assert.rejects(
          () => writeFileAsync('src/guards/path-guard.ts', '// tampered'),
          (err: any) => err instanceof RsiBoundaryError && err.code === 'ERR_RSI_TIER0_VIOLATION'
        );
        await assert.rejects(
          () => deleteFileAsync('src/guards/path-guard.ts'),
          (err: any) => err instanceof RsiBoundaryError && err.code === 'ERR_RSI_TIER0_VIOLATION'
        );
        await assert.rejects(
          () => replaceInFileAsync('src/guards/path-guard.ts', 'original', 'tampered'),
          (err: any) => err instanceof RsiBoundaryError && err.code === 'ERR_RSI_TIER0_VIOLATION'
        );

        // Editing Tier 1 file inside isolated mock repo must succeed
        const patchRes = await replaceInFileAsync('src/modules/tasks/demo.ts', 'v = 1', 'v = 2');
        assert.strictEqual(patchRes.success, true);
      });
    }, mockRepo);
    console.log('  ✅ 5. Runtime PathGuard + file/editor Tier 0 write blocking in runInRsiMode verified');

    // 6. Read-only self.inspectSelfAsync & checkBoundaryAsync integration
    const mockDataDir = path.join(tmpDir, 'mock-data');
    const tasksDir = path.join(mockDataDir, 'tasks');
    const gatewayDir = path.join(mockDataDir, 'gateway');
    const evalsDir = path.join(mockDataDir, 'evals');
    fs.mkdirSync(tasksDir, { recursive: true });
    fs.mkdirSync(gatewayDir, { recursive: true });
    fs.mkdirSync(evalsDir, { recursive: true });

    const seedStore = new TaskStore(tasksDir);
    const pastIso = new Date(Date.now() - 45 * 60 * 1000).toISOString();
    seedStore.saveTask({
      id: 'cron-missed-1',
      title: 'morning_briefing',
      prompt: 'Morning briefing',
      profileId: 'developer',
      priority: 'normal',
      status: 'pending',
      scheduledAt: pastIso,
      cron: '0 8 * * *',
      deliver: 'telegram',
      catchUpPolicy: 'skip',
      failureStreak: 0,
      createdAt: pastIso,
      updatedAt: pastIso,
      startedAt: null,
      finishedAt: null,
      result: null,
      error: 'Interrupted due to crash',
      logs: [],
      metadata: { timezone: 'Asia/Seoul', catchUpPolicy: 'skip' },
    });
    seedStore.saveBriefing({
      id: 'brf-1',
      taskId: 'cron-missed-1',
      title: 'morning_briefing',
      status: 'pending',
      summary: 'Old briefing stored as pending',
      tokens: 100,
      timestamp: new Date().toISOString(),
    });
    seedStore.close();

    fs.writeFileSync(
      path.join(gatewayDir, 'gateway.log'),
      '[CronScheduler] Missed cron [cron-missed-1] advanced to next cycle per catchUpPolicy=skip\nERROR Telegram fetch failed\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(evalsDir, 'eval_deterministic_test.json'),
      JSON.stringify({ mode: 'deterministic', summary: { passRate: 1, passed: 24, total: 24 }, timestamp: new Date().toISOString() }),
      'utf8'
    );

    const tasksDbPath = path.join(tasksDir, 'tasks.db');
    const beforeStat = fs.statSync(tasksDbPath);

    process.env.BRAIN_DATA_DIR = mockDataDir;
    const report = await agentTools.run('self', 'inspectSelfAsync', { scope: 'all', lookbackHours: 72 });
    const boundaryCheck = await agentTools.run('self', 'checkBoundaryAsync', {
      targetPath: 'src/guards/path-guard.ts',
      command: 'git push origin main',
    });

    const afterStat = fs.statSync(tasksDbPath);
    assert.strictEqual(beforeStat.mtimeMs, afterStat.mtimeMs, 'inspectSelfAsync must leave tasks.db untouched');
    assert.strictEqual(report.readOnly, true);
    assert.strictEqual(report.status, 'degraded');

    const codes = new Set((report.findings || []).map((f: any) => f.code));
    assert(codes.has('CRON_MISSED'), 'Must detect missed cron');
    assert(codes.has('CRON_SKIP_POLICY'), 'Must surface catchUpPolicy=skip finding');
    assert(codes.has('CRON_STALE_ERROR'), 'Must detect stale error on active cron');
    assert(codes.has('BRIEFING_STATUS_ANOMALY'), 'Must detect recurring briefing recorded as pending');
    assert(codes.has('GATEWAY_CRON_SKIPPED'), 'Must detect skipped cron lines in gateway.log');
    assert.strictEqual(report.sections.eval.latest.passed, 24);

    assert.strictEqual(boundaryCheck.classification.tier, 0);
    assert.strictEqual(boundaryCheck.commandCheck.allowed, false);
    assert.strictEqual(boundaryCheck.commandCheck.code, 'ERR_RSI_FORBIDDEN_GIT_PUSH');

    // Double-check DB content wasn't altered
    const verifyDb = new Database(tasksDbPath, { readonly: true });
    const row = verifyDb.prepare('SELECT catch_up_policy, error FROM tasks WHERE id = ?').get('cron-missed-1') as any;
    verifyDb.close();
    assert.strictEqual(row.catch_up_policy, 'skip');
    assert.strictEqual(row.error, 'Interrupted due to crash');

    // Verify percentage-scale eval passRate (e.g. 66.7 from eval_live_*.json) normalizes & flags EVAL_REGRESSION
    fs.writeFileSync(
      path.join(evalsDir, 'eval_deterministic_test.json'),
      JSON.stringify({ mode: 'live', summary: { passRate: 66.7, passed: 4, total: 6 }, timestamp: new Date().toISOString() }),
      'utf8'
    );
    const evalWarnReport = await agentTools.run('self', 'inspectSelfAsync', { scope: 'eval', lookbackHours: 72 });
    const evalFinding = (evalWarnReport.findings || []).find((f: any) => f.code === 'EVAL_REGRESSION');
    assert(evalFinding, 'Percentage passRate 66.7 (<80%) must trigger EVAL_REGRESSION finding');
    assert(evalFinding.summary.includes('66.7%'), `Expected 66.7% in summary, got: ${evalFinding.summary}`);
    console.log('  ✅ 6. Read-only self.inspectSelfAsync & checkBoundaryAsync verified without side effects');

    console.log('\n🎉 [Success] All RSI-1 boundary & diagnostics tests passed cleanly!');
  } finally {
    if (origDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = origDataDir;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('❌ RSI boundary test failed:', err);
  process.exit(1);
});
