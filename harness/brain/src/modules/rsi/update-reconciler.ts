// src/modules/rsi/update-reconciler.ts
// RSI-4 Upstream Update Reconciler
// Safely replays, auto-graduates (superseded), or flags for re-adaptation (needs_readapt)
// promoted Tier 1 RSI patches when pulling upstream updates (preventing ff-only deadlocks & silent patch loss).

import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import PATHS from '../../infra/paths.js';
import { resolveBrainWorkspaceLayout, HARNESS_WORKSPACE_PATH } from '../../infra/workspace-layout.js';
import selfBoundaryGuard from '../../guards/rsi-boundary.js';
import { RsiProposalStore, type RsiProposalRecord } from './proposal-store.js';
import { unlinkNodeModulesJunction } from './propose-engine.js';

const execFileAsync = promisify(execFile);

export interface ReconcileOptions {
  repoRoot?: string;
  upstreamRef?: string;
  dryRun?: boolean;
  advanceOnConflict?: boolean;
  runRegressionTest?: (testRelPath: string, wtPath: string) => Promise<boolean>;
}

export interface ReconcileItemResult {
  proposalId: string;
  title: string;
  action: 'reapplied' | 'superseded' | 'needs_readapt';
  reason: string;
  newCommit?: string;
}

export interface ReconcileResult {
  success: boolean;
  code?: string;
  mode: 'clean_fast_forward' | 'reconciled' | 'dry_run_ready' | 'conflict_aborted';
  message: string;
  previousCommit?: string;
  upstreamCommit?: string;
  reconciledCommit?: string;
  reapplied: ReconcileItemResult[];
  superseded: ReconcileItemResult[];
  needsReadapt: ReconcileItemResult[];
}

async function runGitInDir(
  args: string[],
  cwd: string,
  timeoutMs: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), code: 0 };
  } catch (err: any) {
    return {
      stdout: String(err.stdout || '').trim(),
      stderr: String(err.stderr || err.message || '').trim(),
      code: typeof err.code === 'number' ? err.code : 1,
    };
  }
}

async function defaultRunRegressionTest(
  testRelPath: string,
  wtPath: string,
  repoRoot: string
): Promise<boolean> {
  const norm = testRelPath.replace(/\\/g, '/');
  const absTest = path.resolve(wtPath, norm);
  if (!fs.existsSync(absTest)) return false;

  const isTs = /\.ts$/i.test(norm);
  const worktreeLayout = resolveBrainWorkspaceLayout(wtPath);
  const isolatedWorkspace = worktreeLayout.isWorkspace;
  const tsxCli = path.join(isolatedWorkspace ? wtPath : repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  let linkedModules = false;

  const dstModules = path.join(wtPath, 'node_modules');
  const srcModules = path.join(repoRoot, 'node_modules');
  if (isolatedWorkspace && fs.existsSync(srcModules) && !fs.existsSync(dstModules)) {
    try {
      const args = ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'];
      const win = process.platform === 'win32';
      await execFileAsync(win ? process.env.ComSpec || 'cmd.exe' : 'pnpm',
        win ? ['/d', '/s', '/c', 'pnpm', ...args] : args,
        { cwd: worktreeLayout.repoRoot, timeout: 180000, windowsHide: true });
    } catch { return false; }
  } else if (!isolatedWorkspace && fs.existsSync(srcModules)) {
    try {
      fs.lstatSync(dstModules);
    } catch {
      try {
        fs.symlinkSync(srcModules, dstModules, process.platform === 'win32' ? 'junction' : 'dir');
        linkedModules = true;
      } catch {}
    }
  }

  try {
    if (isTs) {
      if (!fs.existsSync(tsxCli)) return false;
      await execFileAsync(process.execPath, [tsxCli, norm], {
        cwd: wtPath,
        timeout: 120000,
        windowsHide: true,
      });
    } else {
      await execFileAsync(process.execPath, [norm], {
        cwd: wtPath,
        timeout: 60000,
        windowsHide: true,
      });
    }
    return true;
  } catch {
    return false;
  } finally {
    if (linkedModules) {
      unlinkNodeModulesJunction(wtPath);
    }
  }
}

export class RsiUpdateReconciler {
  constructor(private store: RsiProposalStore = new RsiProposalStore()) {}

  private async _loadPatchText(proposal: RsiProposalRecord, repoRoot: string): Promise<string | null> {
    if (proposal.patchFile && fs.existsSync(proposal.patchFile)) {
      const raw = fs.readFileSync(proposal.patchFile, 'utf8');
      if (raw.trim()) return raw.replace(/\r\n/g, '\n');
    }
    if (proposal.promotedCommit) {
      const res = await runGitInDir(['show', '--format=', '--patch', proposal.promotedCommit], repoRoot);
      if (res.code === 0 && res.stdout.trim()) {
        return `${res.stdout.replace(/\r\n/g, '\n')}\n`;
      }
    }
    return null;
  }

  private async _verifyRegressionTestsOnCleanTree(
    proposal: RsiProposalRecord,
    wtPath: string,
    repoRoot: string,
    customRunner?: (testRelPath: string, wtPath: string) => Promise<boolean>
  ): Promise<boolean> {
    const tests =
      proposal.regressionTests && proposal.regressionTests.length > 0
        ? proposal.regressionTests
        : (proposal.changedFiles || []).filter((f) => /^tests\//i.test(f));

    if (tests.length === 0) return false;

    const checkedOutFromOld: string[] = [];
    try {
      // If upstream didn't have this regression test file yet, temporarily evaluate the saved test file against upstream src
      for (const rel of tests) {
        const absInWt = path.resolve(wtPath, rel);
        if (!fs.existsSync(absInWt) && proposal.promotedCommit) {
          const co = await runGitInDir(['checkout', proposal.promotedCommit, '--', rel], wtPath);
          if (co.code === 0) checkedOutFromOld.push(rel);
        }
      }

      for (const rel of tests) {
        const passed = customRunner
          ? await customRunner(rel, wtPath)
          : await defaultRunRegressionTest(rel, wtPath, repoRoot);
        if (!passed) return false;
      }
      return true;
    } finally {
      if (checkedOutFromOld.length > 0) {
        await runGitInDir(['reset', '--hard', 'HEAD'], wtPath);
        await runGitInDir(['clean', '-fd'], wtPath);
      }
    }
  }

  public async reconcileWithUpstream(options: ReconcileOptions = {}): Promise<ReconcileResult> {
    const layout = resolveBrainWorkspaceLayout(options.repoRoot || PATHS.packageRoot);
    const repoRoot = layout.packageRoot;
    const upstreamRef = options.upstreamRef || 'origin/main';
    const dryRun = options.dryRun === true;

    const promoted = this.store.listPromotedForRepo(repoRoot);
    const legacyPromoted = layout.isWorkspace ? this.store.listPromotedForRepo(layout.repoRoot) : [];
    if (legacyPromoted.length > 0) {
      const needsReadapt: ReconcileItemResult[] = legacyPromoted.map((p) => ({
        proposalId: p.id, title: p.title, action: 'needs_readapt', reason: 'Pre-workspace RSI patch must be re-adapted to harness/brain.',
      }));
      return { success: false, code: 'ERR_RSI_LAYOUT_CHANGED', mode: 'conflict_aborted',
        message: 'Legacy promoted patches require explicit re-adaptation; repository remains unchanged.', reapplied: [], superseded: [], needsReadapt };
    }
    if (promoted.length === 0) {
      return {
        success: true,
        mode: 'clean_fast_forward',
        message: 'No active promoted Tier 1 RSI proposals found; fast-forward update is clean.',
        reapplied: [],
        superseded: [],
        needsReadapt: [],
      };
    }

    const headRes = await runGitInDir(['rev-parse', 'HEAD'], repoRoot);
    const upstreamRes = await runGitInDir(['rev-parse', upstreamRef], repoRoot);
    if (headRes.code !== 0 || !headRes.stdout) {
      return {
        success: false,
        code: 'ERR_RSI_NO_HEAD',
        mode: 'conflict_aborted',
        message: 'Could not resolve current HEAD commit.',
        reapplied: [],
        superseded: [],
        needsReadapt: [],
      };
    }
    if (upstreamRes.code !== 0 || !upstreamRes.stdout) {
      return {
        success: false,
        code: 'ERR_RSI_UPSTREAM_REF_NOT_FOUND',
        mode: 'conflict_aborted',
        message: `Could not resolve upstream ref '${upstreamRef}': ${upstreamRes.stderr}`,
        previousCommit: headRes.stdout,
        reapplied: [],
        superseded: [],
        needsReadapt: [],
      };
    }

    const prevHead = headRes.stdout;
    const upstreamCommit = upstreamRes.stdout;
    const upstreamLayoutProbe = await runGitInDir(['show', `${upstreamRef}:${HARNESS_WORKSPACE_PATH}/package.json`], layout.repoRoot);
    const upstreamIsWorkspace = upstreamLayoutProbe.code === 0;
    if (upstreamIsWorkspace !== layout.isWorkspace) {
      const needsReadapt: ReconcileItemResult[] = promoted.map((p) => ({
        proposalId: p.id, title: p.title, action: 'needs_readapt', reason: 'Upstream moves the harness package; do not replay old paths.',
      }));
      return { success: false, code: 'ERR_RSI_LAYOUT_CHANGED', mode: 'conflict_aborted',
        message: 'Workspace layout transition requires explicit patch re-adaptation; parent branch preserved.',
        previousCommit: prevHead, upstreamCommit, reapplied: [], superseded: [], needsReadapt };
    }

    if (!dryRun) {
      await runGitInDir(['tag', '-f', 'rsi-last-known-good', prevHead], repoRoot);
    }

    const shortId = crypto.randomUUID().slice(0, 6);
    const wtBranch = `brain-subagent/rsi-reconcile-${shortId}`;
    const wtPath = path.join(layout.repoRoot, '.worktrees', `rsi-reconcile-${shortId}`);
    fs.mkdirSync(path.dirname(wtPath), { recursive: true });

    const wtAddRes = await runGitInDir(['worktree', 'add', wtPath, '-b', wtBranch, upstreamCommit], repoRoot);
    if (wtAddRes.code !== 0) {
      return {
        success: false,
        code: 'ERR_RSI_WORKTREE_UNAVAILABLE',
        mode: 'conflict_aborted',
        message: `Could not create reconciliation worktree: ${wtAddRes.stderr}`,
        previousCommit: prevHead,
        upstreamCommit,
        reapplied: [],
        superseded: [],
        needsReadapt: [],
      };
    }

    const reapplied: ReconcileItemResult[] = [];
    const superseded: ReconcileItemResult[] = [];
    const needsReadapt: ReconcileItemResult[] = [];
    const patchTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-patch-'));
    let reconciledHead = upstreamCommit;

    try {
      for (const p of promoted) {
        const patchText = await this._loadPatchText(p, repoRoot);
        if (!patchText) {
          needsReadapt.push({
            proposalId: p.id,
            title: p.title,
            action: 'needs_readapt',
            reason: 'Original patch artifact and commit diff unavailable.',
          });
          continue;
        }

        if (!selfBoundaryGuard.validateDiffForAntiGaming(patchText, repoRoot).safe) {
          needsReadapt.push({ proposalId: p.id, title: p.title, action: 'needs_readapt',
            reason: 'Stored patch no longer satisfies the current harness boundary.' });
          continue;
        }
        const patchFile = path.join(patchTmpDir, `${p.id}.patch`);
        fs.writeFileSync(patchFile, patchText, 'utf8');

        // 1. Check if upstream already includes this exact patch (--reverse --check succeeds)
        const revCheck = await runGitInDir(['apply', '--reverse', '--check', '--ignore-space-change', patchFile], wtPath);
        if (revCheck.code === 0) {
          superseded.push({
            proposalId: p.id,
            title: p.title,
            action: 'superseded',
            reason: 'Identical change already integrated upstream.',
          });
          continue;
        }

        // 2. Attempt 3-way replay onto upstream tree
        const applyRes = await runGitInDir(['apply', '--3way', '--ignore-space-change', patchFile], wtPath);
        if (applyRes.code === 0) {
          await runGitInDir(['add', '-A'], wtPath);
          const commitRes = await runGitInDir(
            [
              '-c',
              'user.name=Brain RSI',
              '-c',
              'user.email=rsi@brain.local',
              'commit',
              '--no-gpg-sign',
              '--allow-empty',
              '-m',
              `rsi(reapply:${p.id}): ${p.title}`,
            ],
            wtPath
          );
          const newShaRes = await runGitInDir(['rev-parse', 'HEAD'], wtPath);
          if (commitRes.code === 0 && newShaRes.code === 0) {
            reapplied.push({
              proposalId: p.id,
              title: p.title,
              action: 'reapplied',
              reason: 'Cleanly replayed onto updated upstream base.',
              newCommit: newShaRes.stdout,
            });
            continue;
          }
        }

        // 3. Conflict: reset worktree and evaluate regression tests against clean upstream
        await runGitInDir(['reset', '--hard', 'HEAD'], wtPath);
        await runGitInDir(['clean', '-fd'], wtPath);

        const upstreamAlreadyFixed = await this._verifyRegressionTestsOnCleanTree(
          p,
          resolveBrainWorkspaceLayout(wtPath).packageRoot,
          repoRoot,
          options.runRegressionTest
        );
        if (upstreamAlreadyFixed) {
          superseded.push({
            proposalId: p.id,
            title: p.title,
            action: 'superseded',
            reason: 'Upstream modified overlapping files and already passes regression test(s).',
          });
        } else {
          needsReadapt.push({
            proposalId: p.id,
            title: p.title,
            action: 'needs_readapt',
            reason: `Patch conflicts with upstream (${applyRes.stderr.slice(0, 160) || 'conflict'}) and regression tests do not yet pass on upstream.`,
          });
        }
      }

      const finalShaRes = await runGitInDir(['rev-parse', 'HEAD'], wtPath);
      if (finalShaRes.code === 0 && finalShaRes.stdout) {
        reconciledHead = finalShaRes.stdout;
      }
    } finally {
      unlinkNodeModulesJunction(wtPath);
      await runGitInDir(['worktree', 'remove', '--force', wtPath], repoRoot);
      if (fs.existsSync(wtPath)) {
        try {
          fs.rmSync(wtPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch {}
      }
      await runGitInDir(['worktree', 'prune'], repoRoot);
      try {
        fs.rmSync(patchTmpDir, { recursive: true, force: true });
      } catch {}
    }

    const canAdvance = needsReadapt.length === 0 || options.advanceOnConflict === true;
    if (dryRun) {
      await runGitInDir(['branch', '-D', wtBranch], repoRoot);
      return {
        success: canAdvance,
        code: canAdvance ? undefined : 'ERR_RSI_RECONCILE_CONFLICT',
        mode: canAdvance ? 'dry_run_ready' : 'conflict_aborted',
        message: `Dry-run complete: ${reapplied.length} reapplied, ${superseded.length} superseded, ${needsReadapt.length} need(s) re-adaptation.`,
        previousCommit: prevHead,
        upstreamCommit,
        reconciledCommit: canAdvance ? reconciledHead : undefined,
        reapplied,
        superseded,
        needsReadapt,
      };
    }

    if (!canAdvance) {
      await runGitInDir(['branch', '-D', wtBranch], repoRoot);
      for (const item of needsReadapt) {
        this.store.updateStatus(item.proposalId, 'needs_readapt', { rejectReason: item.reason });
      }
      return {
        success: false,
        code: 'ERR_RSI_RECONCILE_CONFLICT',
        mode: 'conflict_aborted',
        message: `Update paused safely at ${prevHead.slice(0, 7)}: ${needsReadapt.length} RSI patch(es) require re-adaptation (${needsReadapt.map((n) => n.proposalId).join(', ')}).`,
        previousCommit: prevHead,
        upstreamCommit,
        reapplied,
        superseded,
        needsReadapt,
      };
    }

    // Advance current branch atomically to reconciledHead, delete temp branch, and update proposal states
    const advanceRes = await runGitInDir(['reset', '--hard', reconciledHead], repoRoot);
    await runGitInDir(['branch', '-D', wtBranch], repoRoot);
    if (advanceRes.code !== 0) {
      return {
        success: false,
        code: 'ERR_RSI_ADVANCE_FAILED',
        mode: 'conflict_aborted',
        message: `Failed to advance branch to '${reconciledHead}': ${advanceRes.stderr}`,
        previousCommit: prevHead,
        upstreamCommit,
        reapplied,
        superseded,
        needsReadapt,
      };
    }

    for (const item of superseded) {
      this.store.updateStatus(item.proposalId, 'superseded', { rejectReason: item.reason });
    }
    for (const item of reapplied) {
      this.store.updateStatus(item.proposalId, 'promoted', {
        promotedCommit: item.newCommit || reconciledHead,
      });
    }
    for (const item of needsReadapt) {
      this.store.updateStatus(item.proposalId, 'needs_readapt', { rejectReason: item.reason });
    }

    return {
      success: true,
      mode: 'reconciled',
      message: `Reconciled onto ${upstreamCommit.slice(0, 7)} -> ${reconciledHead.slice(0, 7)} (${reapplied.length} reapplied, ${superseded.length} graduated).`,
      previousCommit: prevHead,
      upstreamCommit,
      reconciledCommit: reconciledHead,
      reapplied,
      superseded,
      needsReadapt,
    };
  }
}

export const rsiUpdateReconciler = new RsiUpdateReconciler();
export default rsiUpdateReconciler;
