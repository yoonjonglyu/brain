// tests/harness/rsi-update-reconcile.test.ts
// Verifies RSI-4 Update Compatibility & Overlay Isolation:
// 1. Install-mode guard (npm-global blocks Tier 1 src/, allows Tier 2 overlay)
// 2. Tier 2 overlay placement into ~/.brain/ with overwrite backup & clean git tree
// 3. Clean Tier 1 patch replay onto diverged upstream
// 4. Upstream auto-graduation (superseded) when regression test passes on upstream
// 5. Conflict detection (needs_readapt) preserving user local HEAD without silent loss

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import selfBoundaryGuard from '../../src/guards/rsi-boundary.js';
import { RsiProposalStore } from '../../src/modules/rsi/proposal-store.js';
import { RsiProposalEngine } from '../../src/modules/rsi/propose-engine.js';
import { RsiPromotionEngine } from '../../src/modules/rsi/promoter.js';
import { RsiUpdateReconciler } from '../../src/modules/rsi/update-reconciler.js';

function gitSync(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function createMockRepo(repoDir: string) {
  fs.mkdirSync(path.join(repoDir, 'src', 'modules', 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'tests', 'harness'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'skills'), { recursive: true });

  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify({ name: 'tmp-brain-rsi4', type: 'module' }, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoDir, 'src', 'modules', 'tasks', 'demo.js'),
    "// header v1\nexport const catchUpPolicy = 'skip';\n",
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoDir, 'src', 'modules', 'tasks', 'feature.js'),
    "export const featureVersion = 'v1';\n",
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoDir, 'tests', 'harness', 'demo.test.js'),
    [
      "import assert from 'assert';",
      "import { catchUpPolicy } from '../../src/modules/tasks/demo.js';",
      "assert.strictEqual(catchUpPolicy, 'run_once');",
      '',
    ].join('\n'),
    'utf8'
  );

  gitSync(['init'], repoDir);
  gitSync(['config', 'user.name', 'Test User'], repoDir);
  gitSync(['config', 'user.email', 'test@example.com'], repoDir);
  gitSync(['add', '-A'], repoDir);
  gitSync(['commit', '--no-gpg-sign', '-m', 'base commit'], repoDir);
  return gitSync(['rev-parse', 'HEAD'], repoDir);
}

async function proposeAndPromoteDemoFix(
  repoDir: string,
  dataDir: string,
  diagRef: string
) {
  process.env.BRAIN_DATA_DIR = dataDir;
  const store = new RsiProposalStore();
  const proposer = new RsiProposalEngine(store);
  const promoter = new RsiPromotionEngine(store);

  const prop = await proposer.proposePatch({
    title: `Fix catchUpPolicy (${diagRef})`,
    diagnosisRef: diagRef,
    repoRoot: repoDir,
    edits: [
      {
        filePath: 'src/modules/tasks/demo.js',
        operation: 'modify',
        oldContent: "export const catchUpPolicy = 'skip';",
        newContent: "export const catchUpPolicy = 'run_once';",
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
  assert.strictEqual(prop.success, true, prop.message);

  const prom = await promoter.promoteProposal(prop.proposal!.id, {
    approvedByHuman: true,
    skipRuntimeRestart: true,
  });
  assert.strictEqual(prom.success, true, prom.message);
  assert(prom.patchFile && fs.existsSync(prom.patchFile), 'Promoted Tier 1 fix must archive a .patch file');

  return { store, proposalId: prop.proposal!.id, prom };
}

async function run() {
  console.log('🧪 [RSI-4 Update Reconciliation & Overlay Suite] Starting verification...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-reconcile-'));
  const origDataDir = process.env.BRAIN_DATA_DIR;

  const openStores: RsiProposalStore[] = [];
  try {
    // 1. Install-mode guard: npm-global blocks Tier 1 src/, allows Tier 2 overlay
    const npmTier1 = selfBoundaryGuard.validatePatchPlan(
      [
        { filePath: 'src/modules/tasks/demo.js', locDelta: 5 },
        { filePath: 'tests/harness/demo.test.js', locDelta: 5 },
      ],
      { repoRoot: tmpRoot, installMode: 'npm-global' }
    );
    assert.strictEqual(npmTier1.allowed, false);
    assert(npmTier1.violations.some((v) => v.code === 'ERR_RSI_INSTALL_MODE_UNSUPPORTED'));

    const npmTier2 = selfBoundaryGuard.validatePatchPlan(
      [{ filePath: 'skills/user-custom/SKILL.md', locDelta: 10 }],
      { repoRoot: tmpRoot, installMode: 'npm-global' }
    );
    assert.strictEqual(npmTier2.allowed, true);
    console.log('  ✅ 1. Install-mode guard (npm-global Tier 1 blocked, Tier 2 allowed) verified');

    // 2. Tier 2 overlay promotion into userHome/skills/ with backup & untouched git tree
    const repoOverlay = path.join(tmpRoot, 'repo-overlay');
    const dataOverlay = path.join(tmpRoot, 'data-overlay');
    const mockHome = path.join(tmpRoot, 'home-overlay');
    const baseOverlayHead = createMockRepo(repoOverlay);

    // Seed pre-existing user skill overlay to verify backup-before-overwrite
    const existingSkillPath = path.join(mockHome, 'skills', 'custom-overlay', 'SKILL.md');
    fs.mkdirSync(path.dirname(existingSkillPath), { recursive: true });
    fs.writeFileSync(existingSkillPath, '# Custom Overlay v1\n', 'utf8');

    process.env.BRAIN_DATA_DIR = dataOverlay;
    const storeOverlay = new RsiProposalStore();
    openStores.push(storeOverlay);
    const proposerOverlay = new RsiProposalEngine(storeOverlay);
    const promoterOverlay = new RsiPromotionEngine(storeOverlay);

    const tier2Prop = await proposerOverlay.proposePatch({
      title: 'Update custom overlay skill v2',
      diagnosisRef: 'diag-overlay-v2',
      repoRoot: repoOverlay,
      edits: [
        {
          filePath: 'skills/custom-overlay/SKILL.md',
          operation: 'create',
          newContent: '# Custom Overlay v2\n\nPreserved across updates.\n',
        },
      ],
      verificationCommands: [{ name: 'noop-ok', command: "node -e \"console.log('ok')\"" }],
    });
    assert.strictEqual(tier2Prop.success, true, tier2Prop.message);

    const overlayPromote = await promoterOverlay.promoteProposal(tier2Prop.proposal!.id, {
      approvedByHuman: false,
      useOverlayForTier2: true,
      overlayTargetHome: mockHome,
      skipRuntimeRestart: true,
    });
    assert.strictEqual(overlayPromote.success, true, overlayPromote.message);
    assert.strictEqual(overlayPromote.autoPromoted, true);
    assert(overlayPromote.overlayPaths?.some((p) => path.resolve(p) === path.resolve(existingSkillPath)));
    assert(fs.readFileSync(existingSkillPath, 'utf8').includes('Custom Overlay v2'));
    // Git repo stays 100% untouched at base commit
    assert.strictEqual(gitSync(['rev-parse', 'HEAD'], repoOverlay), baseOverlayHead);
    assert.strictEqual(gitSync(['status', '--porcelain'], repoOverlay), '');
    assert.strictEqual(fs.existsSync(path.join(repoOverlay, 'skills', 'custom-overlay', 'SKILL.md')), false);
    console.log('  ✅ 2. Tier 2 overlay promotion with clean git repo verified');

    // 3. Clean replay of Tier 1 fix onto non-conflicting upstream feature branch
    const repoReapply = path.join(tmpRoot, 'repo-reapply');
    const dataReapply = path.join(tmpRoot, 'data-reapply');
    const baseReapply = createMockRepo(repoReapply);

    // Create upstream branch touching only feature.js
    gitSync(['checkout', '-b', 'upstream-feature', baseReapply], repoReapply);
    fs.writeFileSync(
      path.join(repoReapply, 'src', 'modules', 'tasks', 'feature.js'),
      "export const featureVersion = 'v2-upstream';\n",
      'utf8'
    );
    gitSync(['add', '-A'], repoReapply);
    gitSync(['commit', '--no-gpg-sign', '-m', 'upstream feature v2'], repoReapply);
    gitSync(['checkout', '-'], repoReapply);

    const reapplyCtx = await proposeAndPromoteDemoFix(repoReapply, dataReapply, 'diag-reapply');
    openStores.push(reapplyCtx.store);
    const reconcilerReapply = new RsiUpdateReconciler(reapplyCtx.store);

    const resReapply = await reconcilerReapply.reconcileWithUpstream({
      repoRoot: repoReapply,
      upstreamRef: 'upstream-feature',
      dryRun: false,
    });
    assert.strictEqual(resReapply.success, true, resReapply.message);
    assert.strictEqual(resReapply.mode, 'reconciled');
    assert.strictEqual(resReapply.reapplied.length, 1);
    assert.strictEqual(resReapply.superseded.length, 0);
    assert.strictEqual(resReapply.needsReadapt.length, 0);
    assert(
      fs.readFileSync(path.join(repoReapply, 'src', 'modules', 'tasks', 'feature.js'), 'utf8').includes('v2-upstream'),
      'Upstream feature must be present after reconciliation'
    );
    assert(
      fs.readFileSync(path.join(repoReapply, 'src', 'modules', 'tasks', 'demo.js'), 'utf8').includes("'run_once'"),
      'User RSI fix must survive upstream update'
    );
    console.log('  ✅ 3. Clean Tier 1 replay onto diverged upstream verified');

    // 4. Auto-graduation (superseded) when upstream fixes the same bug differently (regression test passes)
    const repoSup = path.join(tmpRoot, 'repo-superseded');
    const dataSup = path.join(tmpRoot, 'data-superseded');
    const baseSup = createMockRepo(repoSup);

    gitSync(['checkout', '-b', 'upstream-fixed', baseSup], repoSup);
    fs.writeFileSync(
      path.join(repoSup, 'src', 'modules', 'tasks', 'demo.js'),
      "// canonical upstream refactor v3\nexport const catchUpPolicy = 'run_once'; // official\n",
      'utf8'
    );
    gitSync(['add', '-A'], repoSup);
    gitSync(['commit', '--no-gpg-sign', '-m', 'upstream official run_once refactor'], repoSup);
    gitSync(['checkout', '-'], repoSup);

    const supCtx = await proposeAndPromoteDemoFix(repoSup, dataSup, 'diag-superseded');
    openStores.push(supCtx.store);
    const reconcilerSup = new RsiUpdateReconciler(supCtx.store);

    const resSup = await reconcilerSup.reconcileWithUpstream({
      repoRoot: repoSup,
      upstreamRef: 'upstream-fixed',
      dryRun: false,
    });
    assert.strictEqual(resSup.success, true, resSup.message);
    assert.strictEqual(resSup.mode, 'reconciled');
    assert.strictEqual(resSup.superseded.length, 1, 'Overlapping upstream fix passing regression test must graduate proposal');
    assert.strictEqual(supCtx.store.getProposal(supCtx.proposalId)?.status, 'superseded');
    assert(
      fs.readFileSync(path.join(repoSup, 'src', 'modules', 'tasks', 'demo.js'), 'utf8').includes('canonical upstream refactor v3')
    );
    console.log('  ✅ 4. Upstream auto-graduation (superseded) via regression verification verified');

    // 5. Incompatible upstream conflict -> needs_readapt, preserves user local HEAD
    const repoConflict = path.join(tmpRoot, 'repo-conflict');
    const dataConflict = path.join(tmpRoot, 'data-conflict');
    const baseConflict = createMockRepo(repoConflict);

    gitSync(['checkout', '-b', 'upstream-breaking', baseConflict], repoConflict);
    fs.writeFileSync(
      path.join(repoConflict, 'src', 'modules', 'tasks', 'demo.js'),
      "// breaking refactor\nexport const catchUpPolicy = 'manual_only';\n",
      'utf8'
    );
    gitSync(['add', '-A'], repoConflict);
    gitSync(['commit', '--no-gpg-sign', '-m', 'upstream incompatible refactor'], repoConflict);
    gitSync(['checkout', '-'], repoConflict);

    const conflictCtx = await proposeAndPromoteDemoFix(repoConflict, dataConflict, 'diag-conflict');
    openStores.push(conflictCtx.store);
    const preUpdateHead = gitSync(['rev-parse', 'HEAD'], repoConflict);
    const reconcilerConflict = new RsiUpdateReconciler(conflictCtx.store);

    const resConflict = await reconcilerConflict.reconcileWithUpstream({
      repoRoot: repoConflict,
      upstreamRef: 'upstream-breaking',
      dryRun: false,
    });
    assert.strictEqual(resConflict.success, false);
    assert.strictEqual(resConflict.mode, 'conflict_aborted');
    assert.strictEqual(resConflict.code, 'ERR_RSI_RECONCILE_CONFLICT');
    assert.strictEqual(resConflict.needsReadapt.length, 1);
    assert.strictEqual(conflictCtx.store.getProposal(conflictCtx.proposalId)?.status, 'needs_readapt');
    // Crucial: local HEAD must remain at preUpdateHead so user fix is never silently overwritten
    assert.strictEqual(gitSync(['rev-parse', 'HEAD'], repoConflict), preUpdateHead);
    assert(fs.readFileSync(path.join(repoConflict, 'src', 'modules', 'tasks', 'demo.js'), 'utf8').includes("'run_once'"));
    console.log('  ✅ 5. Conflicting upstream pauses safely at needs_readapt without losing local fix');

    console.log('\n🎉 [Success] All RSI-4 update compatibility & overlay tests passed cleanly!');
  } finally {
    for (const s of openStores) {
      try {
        s.close();
      } catch {}
    }
    if (origDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = origDataDir;
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {}
  }
}

run().catch((err) => {
  console.error('❌ RSI-4 update-reconcile test failed:', err);
  process.exit(1);
});
