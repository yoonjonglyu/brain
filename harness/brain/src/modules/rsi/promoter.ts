// src/modules/rsi/promoter.ts
// RSI-3 HITL-Gated Promotion, Tier 2 Non-Regression Auto-Promotion,
// Last-Known-Good Snapshot, and GatewayWatchdog Automatic Rollback (Defibrillator).

import fs from 'fs';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import { resolveBrainWorkspaceLayout } from '../../infra/workspace-layout.js';
import logger from '../../infra/log/index.js';
import selfBoundaryGuard from '../../guards/rsi-boundary.js';
import defaultWorktreeManager from '../../core/sandbox/worktree.js';
import domainLibrary from '../../core/memory/domain-library.js';
import { dispatchDelivery } from '../tasks/delivery.js';
import { RsiProposalStore, type RsiProposalRecord } from './proposal-store.js';
import { resolvePackageBin, unlinkNodeModulesJunction } from './propose-engine.js';
import rsiOverlayManager from './overlay-manager.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export interface WatchdogHealthResult {
  healthy: boolean;
  reason?: string;
}

export interface PromoteProposalOptions {
  approvedByHuman?: boolean;
  skipRuntimeRestart?: boolean;
  useOverlayForTier2?: boolean;
  overlayTargetHome?: string;
  buildCommand?: string;
  restartCommand?: string;
  healthCheck?: () => Promise<WatchdogHealthResult>;
  watchdogTimeoutMs?: number;
  watchdogPollMs?: number;
}

export interface PromoteProposalResult {
  success: boolean;
  code?: string;
  message: string;
  autoPromoted?: boolean;
  promotedCommit?: string;
  previousCommit?: string;
  restoredCommit?: string;
  watchdogPassed?: boolean;
  rolledBack?: boolean;
  overlayPaths?: string[];
  patchFile?: string;
  proposal?: RsiProposalRecord;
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

async function runShellStep(
  command: string,
  cwd: string,
  timeoutMs: number = 180000
): Promise<{ ok: boolean; output: string }> {
  const cmdCheck = selfBoundaryGuard.validateRsiCommand(command);
  if (!cmdCheck.allowed) {
    return {
      ok: false,
      output: `Blocked by RSI command guard (${cmdCheck.code}): ${cmdCheck.reason}`,
    };
  }
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, output: `${stdout || ''}\n${stderr || ''}`.trim() };
  } catch (err: any) {
    return {
      ok: false,
      output: `${err.stdout || ''}\n${err.stderr || err.message || ''}`.trim(),
    };
  }
}

export async function runWatchdog(
  checkFn: () => Promise<WatchdogHealthResult>,
  timeoutMs: number = 20000,
  pollIntervalMs: number = 500
): Promise<WatchdogHealthResult> {
  const deadline = Date.now() + Math.max(50, timeoutMs);
  let lastReason = 'Health check timed out.';

  while (true) {
    try {
      const res = await checkFn();
      if (res && res.healthy) {
        return { healthy: true };
      }
      if (res?.reason) lastReason = res.reason;
    } catch (err: any) {
      lastReason = err?.message || String(err);
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return { healthy: false, reason: lastReason };
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
  }
}

async function defaultGatewayHealthCheck(repoRoot: string): Promise<WatchdogHealthResult> {
  const res = await runShellStep('node scripts/run_gateway.js status', repoRoot, 15000);
  if (res.ok && res.output.includes('RUNNING')) {
    return { healthy: true };
  }
  return {
    healthy: false,
    reason: res.output.slice(-300) || 'Gateway status did not report RUNNING.',
  };
}

export class RsiPromotionEngine {
  constructor(
    private store: RsiProposalStore = new RsiProposalStore(),
    private worktreeManager = defaultWorktreeManager
  ) {}

  public async promoteProposal(
    proposalId: string,
    options: PromoteProposalOptions = {}
  ): Promise<PromoteProposalResult> {
    const proposal = this.store.getProposal(proposalId);
    if (!proposal) {
      return {
        success: false,
        code: 'ERR_RSI_PROPOSAL_NOT_FOUND',
        message: `RSI proposal '${proposalId}' not found.`,
      };
    }

    if (proposal.status !== 'pending_review') {
      return {
        success: false,
        code: 'ERR_RSI_INVALID_STATUS',
        message: `Proposal '${proposalId}' cannot be promoted from status '${proposal.status}'.`,
        proposal,
      };
    }

    if (!proposal.gateReport?.allPassed || !proposal.gateReport?.antiGamingSafe) {
      return {
        success: false,
        code: 'ERR_RSI_UNVERIFIED_PROPOSAL',
        message: `Proposal '${proposalId}' has not passed anti-gaming and verification gates.`,
        proposal,
      };
    }

    if (!proposal.branchName) {
      return {
        success: false,
        code: 'ERR_RSI_MISSING_BRANCH',
        message: `Proposal '${proposalId}' has no isolated branch available to merge.`,
        proposal,
      };
    }

    const manifest = selfBoundaryGuard.getManifest();
    if (proposal.effectiveTier === 0) {
      return {
        success: false,
        code: 'ERR_RSI_TIER0_VIOLATION',
        message: `Tier 0 immutable changes cannot be promoted automatically.`,
        proposal,
      };
    }

    const tier2AutoAllowed = proposal.effectiveTier === 2 && manifest.tier2.autoPromoteOnNonRegression;
    if (proposal.effectiveTier === 1 && options.approvedByHuman !== true) {
      return {
        success: false,
        code: 'ERR_RSI_HITL_REQUIRED',
        message: `Tier 1 proposal '${proposalId}' requires explicit human HITL approval before promotion.`,
        proposal,
      };
    }
    if (!tier2AutoAllowed && options.approvedByHuman !== true && proposal.effectiveTier === 2) {
      return {
        success: false,
        code: 'ERR_RSI_HITL_REQUIRED',
        message: `Tier 2 auto-promotion is disabled by policy; explicit human approval required.`,
        proposal,
      };
    }

    const autoPromoted = proposal.effectiveTier === 2 && options.approvedByHuman !== true && tier2AutoAllowed;
    const repoRoot = path.resolve(proposal.repoRoot);
    if (resolveBrainWorkspaceLayout(repoRoot).packageRoot !== repoRoot) {
      return { success: false, code: 'ERR_RSI_LAYOUT_CHANGED', message: 'Proposal uses the pre-workspace layout; re-adapt and verify before promotion.', proposal };
    }
    const isPackageRepo = path.resolve(repoRoot) === path.resolve(PATHS.packageRoot);

    // Tier 2 Overlay Path: install verified skills/profiles into ~/.brain/ so upstream git/npm updates never collide
    const shouldUseOverlay =
      proposal.effectiveTier === 2 &&
      Boolean(proposal.worktreePath) &&
      rsiOverlayManager.canPromoteAsOverlay(proposal.changedFiles) &&
      (options.useOverlayForTier2 === true || (options.useOverlayForTier2 !== false && isPackageRepo));

    // S01: Verify worktree cleanliness and changed-file parity against verified proposal before promotion
    const expectedFiles = new Set(
      (proposal.changedFiles || []).map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean)
    );
    if (proposal.worktreePath && fs.existsSync(proposal.worktreePath)) {
      const wtStatus = await runGitInDir(['status', '--porcelain'], proposal.worktreePath);
      if (wtStatus.code !== 0 || wtStatus.stdout.trim().length > 0) {
        return {
          success: false,
          code: 'ERR_RSI_WORKTREE_DRIFT',
          message: `Verified worktree '${proposal.worktreePath}' has uncommitted modifications after gate verification; re-verify before promoting.`,
          proposal,
        };
      }
      if (proposal.baseCommit && proposal.branchName) {
        const namesRes = await runGitInDir(['diff', '--name-only', `${proposal.baseCommit}...${proposal.branchName}`], repoRoot);
        if (namesRes.code === 0) {
          const actualFiles = namesRes.stdout
            .split(/\r?\n/)
            .map((f) => f.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
            .filter(Boolean);
          const unexpected = actualFiles.filter((f) => !expectedFiles.has(f));
          if (unexpected.length > 0) {
            return {
              success: false,
              code: 'ERR_RSI_ARTIFACT_MISMATCH',
              message: `Branch '${proposal.branchName}' contains unverified file(s) not present during gate verification: ${unexpected.join(', ')}.`,
              proposal,
            };
          }
        }
      }
    }

    if (shouldUseOverlay && proposal.worktreePath) {
      const overlayRes = await rsiOverlayManager.applyTier2Overlay({
        worktreePath: proposal.worktreePath,
        changedFiles: proposal.changedFiles,
        userHome: options.overlayTargetHome,
      });
      if (!overlayRes.success) {
        return {
          success: false,
          code: overlayRes.code || 'ERR_RSI_OVERLAY_FAILED',
          message: overlayRes.message,
          proposal,
        };
      }

      unlinkNodeModulesJunction(proposal.worktreePath);
      await this.worktreeManager.removeWorktree(proposal.branchName || proposal.worktreePath, repoRoot);

      const updated = this.store.updateStatus(proposalId, 'promoted', {
        worktreePath: null,
        branchName: null,
      });

      if (!isTestEnvironment()) {
        try {
          domainLibrary.reflect({
            domain: 'rsi',
            taskPrompt: `RSI Tier 2 overlay ${proposalId}: ${proposal.title}`,
            resultOutput: `Installed update-safe Tier 2 overlay (${overlayRes.overlayPaths.join(', ')}).`,
            success: true,
          });
        } catch {}
      }

      return {
        success: true,
        autoPromoted,
        watchdogPassed: true,
        rolledBack: false,
        overlayPaths: overlayRes.overlayPaths,
        message: `Proposal '${proposalId}' promoted to Tier 2 user overlay (${overlayRes.overlayPaths.length} file(s), update-safe).`,
        proposal: updated || proposal,
      };
    }

    // TOCTOU Anti-Gaming Re-Audit directly against current HEAD...branch before merging
    const diffRes = await runGitInDir(['diff', `HEAD...${proposal.branchName}`], repoRoot);
    if (diffRes.code !== 0) {
      return {
        success: false,
        code: 'ERR_RSI_DIFF_FAILED',
        message: `Could not inspect branch '${proposal.branchName}': ${diffRes.stderr}`,
        proposal,
      };
    }
    const antiGaming = selfBoundaryGuard.validateDiffForAntiGaming(diffRes.stdout || '', repoRoot);
    if (!antiGaming.safe) {
      return {
        success: false,
        code: antiGaming.violations[0]?.code || 'ERR_RSI_ANTI_GAMING',
        message: antiGaming.violations.map((v) => v.message).join(' | '),
        proposal,
      };
    }

    // Snapshot last-known-good HEAD commit locally
    const headRes = await runGitInDir(['rev-parse', 'HEAD'], repoRoot);
    if (headRes.code !== 0 || !headRes.stdout) {
      return {
        success: false,
        code: 'ERR_RSI_NO_HEAD',
        message: 'Could not resolve current HEAD commit before promotion.',
        proposal,
      };
    }
    const prevHead = headRes.stdout;
    await runGitInDir(['tag', '-f', 'rsi-last-known-good', prevHead], repoRoot);

    // Local-only merge (never pushes)
    const mergeRes = await runGitInDir(
      ['merge', '--no-ff', '--no-gpg-sign', '-m', `rsi(promote:${proposalId}): ${proposal.title}`, proposal.branchName],
      repoRoot
    );
    if (mergeRes.code !== 0) {
      await runGitInDir(['merge', '--abort'], repoRoot);
      return {
        success: false,
        code: 'ERR_RSI_MERGE_CONFLICT',
        message: `Local merge failed for '${proposal.branchName}': ${mergeRes.stderr || mergeRes.stdout}`,
        previousCommit: prevHead,
        proposal,
      };
    }

    const buildCmd =
      options.buildCommand ??
      (isPackageRepo && proposal.effectiveTier === 1
        ? `node ${resolvePackageBin(repoRoot, 'typescript/bin/tsc')} -p tsconfig.build.json && node scripts/post_build.js`
        : undefined);
    const restartCmd =
      options.restartCommand ??
      (isPackageRepo && proposal.effectiveTier === 1 ? 'node scripts/run_gateway.js restart' : undefined);
    const healthFn =
      options.healthCheck ??
      (isPackageRepo && proposal.effectiveTier === 1 ? () => defaultGatewayHealthCheck(repoRoot) : undefined);

    const rollbackWithDefibrillator = async (
      failureReason: string,
      shouldRebuildAndRestart: boolean
    ): Promise<PromoteProposalResult> => {
      logger.warn(`[RsiPromotionEngine] Triggering automatic rollback to ${prevHead}: ${failureReason}`);
      const rollbackErrors: string[] = [];

      const resetRes = await runGitInDir(['reset', '--hard', prevHead], repoRoot);
      if (resetRes.code !== 0) {
        rollbackErrors.push(`git reset --hard ${prevHead.slice(0, 7)} failed (exit ${resetRes.code}): ${resetRes.stderr || resetRes.stdout}`);
      } else {
        const headCheck = await runGitInDir(['rev-parse', 'HEAD'], repoRoot);
        if (headCheck.code !== 0 || headCheck.stdout.trim() !== prevHead) {
          rollbackErrors.push(`HEAD verification mismatch after reset (expected ${prevHead.slice(0, 7)}, got ${headCheck.stdout.trim().slice(0, 7) || 'unknown'})`);
        }
      }

      if (rollbackErrors.length === 0 && shouldRebuildAndRestart && buildCmd) {
        const rbBuild = await runShellStep(buildCmd, repoRoot);
        if (!rbBuild.ok) {
          rollbackErrors.push(`rollback build failed: ${rbBuild.output || 'non-zero exit'}`);
        }
      }
      if (rollbackErrors.length === 0 && shouldRebuildAndRestart && restartCmd) {
        const rbRestart = await runShellStep(restartCmd, repoRoot);
        if (!rbRestart.ok) {
          rollbackErrors.push(`rollback restart failed: ${rbRestart.output || 'non-zero exit'}`);
        }
      }

      if (rollbackErrors.length > 0) {
        const recoveryReason = `${failureReason} | Rollback failed: ${rollbackErrors.join('; ')}`;
        logger.error(`[RsiPromotionEngine] Rollback verification FAILED for '${proposalId}'; preserving worktree evidence: ${recoveryReason}`);
        const updated = this.store.updateStatus(proposalId, 'recovery_required', {
          rejectReason: recoveryReason,
        });
        return {
          success: false,
          rolledBack: false,
          watchdogPassed: false,
          code: 'ERR_RSI_ROLLBACK_FAILED',
          message: `Promotion failed and automatic rollback did not complete cleanly (${rollbackErrors.join('; ')}). Manual recovery required; worktree evidence preserved.`,
          previousCommit: prevHead,
          proposal: updated || proposal,
        };
      }

      if (proposal.worktreePath) unlinkNodeModulesJunction(proposal.worktreePath);
      await this.worktreeManager.removeWorktree(proposal.branchName || proposal.worktreePath!, repoRoot);

      const updated = this.store.updateStatus(proposalId, 'rolled_back', {
        rejectReason: failureReason,
        worktreePath: null,
        branchName: null,
      });

      if (!isTestEnvironment()) {
        dispatchDelivery(
          'telegram',
          { id: proposalId, title: `RSI Auto-Rollback: ${proposal.title}`, status: 'failed' } as any,
          `⚠️ [RSI Watchdog Auto-Rollback]\nProposal '${proposalId}' failed post-promotion verification and was rolled back to ${prevHead.slice(0, 7)}.\nReason: ${failureReason}`
        ).catch(() => {});
      }

      return {
        success: false,
        rolledBack: true,
        watchdogPassed: false,
        code: 'ERR_RSI_WATCHDOG_ROLLBACK',
        message: `Promotion failed (${failureReason}); automatically rolled back to ${prevHead.slice(0, 7)}.`,
        previousCommit: prevHead,
        restoredCommit: prevHead,
        proposal: updated || proposal,
      };
    };

    let restartedRuntime = false;

    if (!options.skipRuntimeRestart) {
      if (buildCmd) {
        const buildStep = await runShellStep(buildCmd, repoRoot);
        if (!buildStep.ok) {
          return await rollbackWithDefibrillator(`Build failed: ${buildStep.output.slice(-300)}`, false);
        }
      }

      if (restartCmd) {
        const restartStep = await runShellStep(restartCmd, repoRoot, 60000);
        if (!restartStep.ok) {
          return await rollbackWithDefibrillator(`Gateway restart failed: ${restartStep.output.slice(-300)}`, true);
        }
        restartedRuntime = true;
      }

      if (healthFn) {
        const watchdogTimeoutMs =
          options.watchdogTimeoutMs ?? manifest.budgets.watchdogHealthTimeoutSec * 1000;
        const watchdogRes = await runWatchdog(
          healthFn,
          watchdogTimeoutMs,
          options.watchdogPollMs ?? 400
        );
        if (!watchdogRes.healthy) {
          return await rollbackWithDefibrillator(
            `GatewayWatchdog healthcheck failed: ${watchdogRes.reason || 'unhealthy'}`,
            restartedRuntime
          );
        }
      }
    }

    const newHeadRes = await runGitInDir(['rev-parse', 'HEAD'], repoRoot);
    const promotedCommit = newHeadRes.stdout || prevHead;

    // Export standalone unified patch & regression tests for future upstream update reconciliation
    let patchFilePath: string | null = null;
    const regressionTests = (proposal.changedFiles || []).filter((f) => /^tests\//i.test(f));
    try {
      const patchRes = await runGitInDir(['diff', `${prevHead}..${promotedCommit}`], repoRoot);
      if (patchRes.code === 0 && patchRes.stdout.trim()) {
        const patchesDir = path.join(PATHS.data, 'rsi', 'patches');
        fs.mkdirSync(patchesDir, { recursive: true });
        patchFilePath = path.join(patchesDir, `${proposalId}.patch`);
        fs.writeFileSync(patchFilePath, `${patchRes.stdout}\n`, 'utf8');
      }
    } catch (patchErr: any) {
      logger.debug(`[RsiPromotionEngine] Failed to archive patch file: ${patchErr?.message || patchErr}`);
    }

    if (proposal.worktreePath) unlinkNodeModulesJunction(proposal.worktreePath);
    await this.worktreeManager.removeWorktree(proposal.branchName || proposal.worktreePath!, repoRoot);

    const updated = this.store.updateStatus(proposalId, 'promoted', {
      worktreePath: null,
      branchName: null,
      promotedCommit,
      patchFile: patchFilePath,
      regressionTests,
    });

    if (!isTestEnvironment()) {
      try {
        domainLibrary.reflect({
          domain: 'rsi',
          taskPrompt: `RSI promotion ${proposalId}: ${proposal.title} (${proposal.diagnosisRef})`,
          resultOutput: `Promoted Tier ${proposal.effectiveTier} fix (${proposal.changedFiles.join(', ')}) cleanly.`,
          success: true,
        });
      } catch (err: any) {
        logger.debug(`[RsiPromotionEngine] DomainLibrary reflect skipped: ${err?.message || err}`);
      }
    }

    return {
      success: true,
      autoPromoted,
      promotedCommit,
      previousCommit: prevHead,
      watchdogPassed: true,
      rolledBack: false,
      patchFile: patchFilePath || undefined,
      message: `Proposal '${proposalId}' ${autoPromoted ? 'auto-promoted (Tier 2)' : 'promoted (HITL)'} to local commit ${promotedCommit.slice(0, 7)}.`,
      proposal: updated || proposal,
    };
  }
}

export const rsiPromotionEngine = new RsiPromotionEngine();
export default rsiPromotionEngine;
