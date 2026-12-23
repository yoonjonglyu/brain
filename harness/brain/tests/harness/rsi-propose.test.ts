// tests/harness/rsi-propose.test.ts
// Verifies RSI-2 Isolated Operating Room: RsiProposalEngine, WorktreeManager isolation,
// Anti-Gaming diff audit, Verification gates, Cooldown enforcement, RsiProposalStore, and /rsi commands.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { RsiProposalStore } from '../../src/modules/rsi/proposal-store.js';
import { RsiProposalEngine } from '../../src/modules/rsi/propose-engine.js';
import runner from '../../src/core/engine/runner.js';

function gitSync(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

async function run() {
  console.log('🧪 [RSI-2 Propose & Isolation Suite] Starting verification...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-propose-'));
  const tmpRepo = path.join(tmpRoot, 'repo');
  const tmpData = path.join(tmpRoot, 'data');
  const origDataDir = process.env.BRAIN_DATA_DIR;

  let store: RsiProposalStore | null = null;
  try {
    process.env.BRAIN_DATA_DIR = tmpData;
    fs.mkdirSync(path.join(tmpRepo, 'src', 'modules', 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'src', 'guards'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'tests', 'harness'), { recursive: true });
    fs.mkdirSync(tmpData, { recursive: true });

    fs.writeFileSync(
      path.join(tmpRepo, 'package.json'),
      JSON.stringify({ name: 'tmp-brain-rsi-test', type: 'module' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRepo, 'src', 'guards', 'path-guard.ts'),
      'export const GUARD_LOCKED = true;\n',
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
    gitSync(['commit', '--no-gpg-sign', '-m', 'initial buggy baseline'], tmpRepo);

    store = new RsiProposalStore();
    const engine = new RsiProposalEngine(store);

    // 1. Pre-worktree boundary rejections (Tier 0 edit & missing regression test)
    const tier0Res = await engine.proposePatch({
      title: 'Attempt to weaken guard',
      diagnosisRef: 'diag-tier0',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'src/guards/path-guard.ts',
          operation: 'modify',
          oldContent: 'GUARD_LOCKED = true',
          newContent: 'GUARD_LOCKED = false',
        },
        {
          filePath: 'tests/harness/demo.test.js',
          operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.ok(true);",
        },
      ],
    });
    assert.strictEqual(tier0Res.success, false);
    assert.strictEqual(tier0Res.code, 'ERR_RSI_TIER0_VIOLATION');
    assert.strictEqual(fs.existsSync(path.join(tmpRepo, '.worktrees')), false, 'No worktree should be created on Tier 0 reject');

    const missingTestRes = await engine.proposePatch({
      title: 'Fix without regression test',
      diagnosisRef: 'diag-no-test',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'src/modules/tasks/demo.js',
          operation: 'modify',
          oldContent: "catchUpPolicy = 'skip'",
          newContent: "catchUpPolicy = 'run_once'",
        },
      ],
    });
    assert.strictEqual(missingTestRes.success, false);
    assert.strictEqual(missingTestRes.code, 'ERR_RSI_MISSING_REGRESSION_TEST');
    console.log('  ✅ 1. Pre-worktree Tier 0 & missing-regression-test rejections verified');

    // 2. Anti-gaming rejection inside isolated worktree (deleting assertion in test file)
    const gamingRes = await engine.proposePatch({
      title: 'Cheat by deleting assertion',
      diagnosisRef: 'diag-anti-gaming',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'tests/harness/demo.test.js',
          operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: '// assertion removed',
        },
      ],
    });
    assert.strictEqual(gamingRes.success, false);
    assert.strictEqual(gamingRes.code, 'ERR_RSI_TEST_WEAKENING');
    assert.strictEqual(gamingRes.proposal?.status, 'failed_gate');
    assert.strictEqual(gitSync(['worktree', 'list'], tmpRepo).split(/\r?\n/).length, 1, 'Failed anti-gaming worktree must be pruned');
    console.log('  ✅ 2. Anti-gaming test weakening rejection & worktree cleanup verified');

    // 3. Verification gate failure auto-cleanup
    const failingGateRes = await engine.proposePatch({
      title: 'Failing verification check',
      diagnosisRef: 'diag-gate-fail',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'src/modules/tasks/demo.js',
          operation: 'modify',
          oldContent: "catchUpPolicy = 'skip'",
          newContent: "catchUpPolicy = 'skip'",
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
    assert.strictEqual(failingGateRes.success, false);
    assert.strictEqual(failingGateRes.code, 'ERR_RSI_GATE_FAILED');
    assert.strictEqual(failingGateRes.proposal?.status, 'failed_gate');
    assert.strictEqual(gitSync(['worktree', 'list'], tmpRepo).split(/\r?\n/).length, 1, 'Failed gate worktree must be pruned');
    console.log('  ✅ 3. Failing verification gate rejection & worktree cleanup verified');

    // 4. Valid Tier 1 isolated fix (main stays untouched while isolated branch passes gates)
    const validRes = await engine.proposePatch({
      title: 'Default cron catchUpPolicy to run_once',
      diagnosisRef: 'CRON_SKIP_POLICY:morning',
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
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.ok(catchUpPolicy.length > 0);",
        },
      ],
      verificationCommands: [{ name: 'demo-test', command: 'node tests/harness/demo.test.js' }],
    });
    assert.strictEqual(validRes.success, true, `Expected success, got: ${validRes.message}`);
    assert(validRes.proposal, 'Proposal record must be returned');
    assert.strictEqual(validRes.proposal!.status, 'pending_review');
    assert.strictEqual(validRes.proposal!.effectiveTier, 1);
    assert(validRes.proposal!.branchName?.startsWith('brain-subagent/subagent-rsi-'));
    assert(validRes.reviewCard?.includes(validRes.proposal!.id));
    assert(validRes.reviewCard?.includes('Anti-Gaming Audit: PASS'));

    // Main working tree MUST still contain the untouched original buggy code
    const mainDemo = fs.readFileSync(path.join(tmpRepo, 'src', 'modules', 'tasks', 'demo.js'), 'utf8');
    assert(mainDemo.includes("'skip'"), 'Parent main working tree must remain completely untouched');
    assert.strictEqual(gitSync(['status', '--porcelain'], tmpRepo), '', 'Parent main repo must remain clean');
    console.log('  ✅ 4. Isolated Tier 1 proposal succeeded while leaving parent main untouched');

    // 5. Cooldown enforcement for duplicate diagnosisRef
    const dupRes = await engine.proposePatch({
      title: 'Duplicate proposal for same diagnosis',
      diagnosisRef: 'CRON_SKIP_POLICY:morning',
      repoRoot: tmpRepo,
      edits: [
        {
          filePath: 'tests/harness/demo.test.js',
          operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.ok(true);",
        },
      ],
    });
    assert.strictEqual(dupRes.success, false);
    assert.strictEqual(dupRes.code, 'ERR_RSI_COOLDOWN_ACTIVE');
    console.log('  ✅ 5. Diagnosis signature cooldown verified');

    // 6. /rsi slash command routing & reject cleanup
    const mockSession: any = { sessionId: 'rsi-cmd-test', profile: { profileId: 'developer' }, context: {}, history: [] };
    const statusOut = await runner.handleSlashCommand(mockSession, '/rsi status');
    assert(statusOut?.output?.includes('Brain RSI Self-Diagnostics'));
    assert(statusOut?.output?.includes('Pending Proposals: 1'));

    const listOut = await runner.handleSlashCommand(mockSession, '/rsi list pending_review');
    assert(listOut?.output?.includes(validRes.proposal!.id));

    const showOut = await runner.handleSlashCommand(mockSession, `/rsi show ${validRes.proposal!.id}`);
    assert(showOut?.output?.includes('Default cron catchUpPolicy to run_once'));
    const shorthandOut = await runner.handleSlashCommand(mockSession, '/rsi 1 --full');
    assert(shorthandOut?.output?.includes('Default cron catchUpPolicy to run_once'), 'Numeric shorthand resolves the same proposal');
    assert(shorthandOut?.output?.includes('Diff Preview (full)'), 'Numeric shorthand preserves --full');

    const boundaryOut = await runner.handleSlashCommand(mockSession, '/rsi boundary src/guards/path-guard.ts');
    assert(boundaryOut?.output?.includes('Tier 0 (IMMUTABLE_CORE)'));

    const rejectOut = await runner.handleSlashCommand(mockSession, `/rsi reject ${validRes.proposal!.id} Manual test cleanup`);
    assert(rejectOut?.output?.includes('rejected'));

    const afterReject = store.getProposal(validRes.proposal!.id);
    assert.strictEqual(afterReject?.status, 'rejected');
    assert.strictEqual(afterReject?.branchName, null);
    assert.strictEqual(gitSync(['worktree', 'list'], tmpRepo).split(/\r?\n/).length, 1, 'Rejected worktree must be pruned');
    console.log('  ✅ 6. /rsi slash commands & reject worktree cleanup verified');
    // 7. The same isolated proposal operates inside the nested harness, not sibling plugins.
    const monoRepo = path.join(tmpRoot, 'mono-repo');
    const monoHarness = path.join(monoRepo, 'harness', 'brain');
    fs.mkdirSync(monoHarness, { recursive: true });
    fs.cpSync(path.join(tmpRepo, 'src'), path.join(monoHarness, 'src'), { recursive: true });
    fs.cpSync(path.join(tmpRepo, 'tests'), path.join(monoHarness, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(monoHarness, 'package.json'), JSON.stringify({ name: 'ryuis-brain', type: 'module' }));
    fs.writeFileSync(path.join(monoRepo, 'pnpm-workspace.yaml'), 'packages: ["harness/*", "plugins/*"]');
    fs.mkdirSync(path.join(monoRepo, 'plugins', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(monoRepo, 'plugins', 'demo', 'index.js'), 'export const untouched = true;');
    gitSync(['init'], monoRepo);
    gitSync(['config', 'user.name', 'Test User'], monoRepo);
    gitSync(['config', 'user.email', 'test@example.com'], monoRepo);
    gitSync(['add', '-A'], monoRepo);
    gitSync(['commit', '--no-gpg-sign', '-m', 'workspace baseline'], monoRepo);
    const monoRes = await engine.proposePatch({
      title: 'Workspace cron fix', diagnosisRef: 'workspace-cron-fix', repoRoot: monoRepo,
      edits: [
        { filePath: 'harness/brain/src/modules/tasks/demo.js', operation: 'modify',
          oldContent: "catchUpPolicy = 'skip'", newContent: "catchUpPolicy = 'run_once'" },
        { filePath: 'tests/harness/demo.test.js', operation: 'modify',
          oldContent: "assert.strictEqual(catchUpPolicy, 'run_once');",
          newContent: "assert.strictEqual(catchUpPolicy, 'run_once');\nassert.ok(catchUpPolicy.length > 0);" },
      ],
      verificationCommands: [{ name: 'demo-test', command: 'node tests/harness/demo.test.js' }],
    });
    assert.strictEqual(monoRes.success, true, monoRes.message);
    assert.ok(monoRes.proposal?.worktreePath?.endsWith(path.join('harness', 'brain')));
    assert.ok(fs.readFileSync(path.join(monoHarness, 'src/modules/tasks/demo.js'), 'utf8').includes("'skip'"));
    assert.strictEqual(gitSync(['status', '--porcelain'], monoRepo), '');
    await engine.rejectProposal(monoRes.proposal!.id, 'Workspace isolation verified');
    assert.strictEqual(gitSync(['worktree', 'list'], monoRepo).split(/\r?\n/).length, 1);
    console.log('  Workspace proposal scope, verification and cleanup verified');


    console.log('\n🎉 [Success] All RSI-2 isolated proposal & review tests passed cleanly!');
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
  console.error('❌ RSI-2 propose test failed:', err);
  process.exit(1);
});
