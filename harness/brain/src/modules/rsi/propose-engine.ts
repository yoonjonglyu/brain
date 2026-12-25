// src/modules/rsi/propose-engine.ts
// RSI-2 Isolated Operating Room: Worktree Creation, Guarded Edit Application,
// Anti-Gaming Diff Audit, Verification Gates, Cooldowns, and Review Card Generation.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import PATHS from '../../infra/paths.js';
import { resolveBrainWorkspaceLayout } from '../../infra/workspace-layout.js';
import logger from '../../infra/log/index.js';
import selfBoundaryGuard, {
  type BoundaryViolation,
  type RsiPatchEdit,
} from '../../guards/rsi-boundary.js';
import defaultWorktreeManager, { type WorktreeInfo } from '../../core/sandbox/worktree.js';
import {
  RsiProposalStore,
  type RsiDiagnosisRecord,
  type RsiDiagnosisStatus,
  type RsiGateCheckResult,
  type RsiGateReport,
  type RsiProposalRecord,
  type RsiProposalStatus,
} from './proposal-store.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export type RsiGateMode = 'fast' | 'standard';

export interface VerificationCommandSpec {
  name: string;
  command: string;
  timeoutMs?: number;
}

export interface ProposePatchInput {
  title: string;
  diagnosisRef: string;
  edits: RsiPatchEdit[];
  gateMode?: RsiGateMode;
  repoRoot?: string;
  verificationCommands?: VerificationCommandSpec[];
  bypassCooldown?: boolean;
}

export interface ProposePatchResult {
  success: boolean;
  code?: string;
  message: string;
  violations?: BoundaryViolation[];
  proposal?: RsiProposalRecord;
  reviewCard?: string;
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

function createJunctionIfMissing(src: string, dst: string): boolean {
  if (!fs.existsSync(src)) return false;

  try {
    fs.lstatSync(dst);
    return false; // Already exists inside worktree
  } catch {}

  try {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.symlinkSync(src, dst, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (err: any) {
    logger.debug(`[RsiProposalEngine] Failed to link node_modules junction into ${dst}: ${err?.message || err}`);
    return false;
  }
}

export function linkNodeModulesJunction(repoRoot: string, wtPath: string): boolean {
  const rootLinked = createJunctionIfMissing(
    path.join(repoRoot, 'node_modules'),
    path.join(wtPath, 'node_modules')
  );
  const monoLinked = createJunctionIfMissing(
    path.join(repoRoot, 'harness', 'brain', 'node_modules'),
    path.join(wtPath, 'harness', 'brain', 'node_modules')
  );
  return rootLinked || monoLinked;
}

function removeJunctionIfSymlink(dst: string): void {
  try {
    const stat = fs.lstatSync(dst);
    if (!stat.isSymbolicLink()) return;
    try {
      fs.unlinkSync(dst);
    } catch {
      fs.rmdirSync(dst);
    }
  } catch {}
}

export function unlinkNodeModulesJunction(wtPath: string | null | undefined): void {
  if (!wtPath) return;
  removeJunctionIfSymlink(path.join(wtPath, 'node_modules'));
  removeJunctionIfSymlink(path.join(wtPath, 'harness', 'brain', 'node_modules'));
}

export function resolvePackageBin(baseDir: string, relBin: string): string {
  const localCandidate = path.join(baseDir, 'node_modules', relBin);
  if (fs.existsSync(localCandidate)) {
    return path.posix.join('node_modules', relBin.replace(/\\/g, '/'));
  }
  const layout = resolveBrainWorkspaceLayout(baseDir);
  if (layout.isWorkspace && path.resolve(layout.repoRoot) !== path.resolve(baseDir)) {
    const hoistedCandidate = path.join(layout.repoRoot, 'node_modules', relBin);
    if (fs.existsSync(hoistedCandidate)) {
      return path.relative(baseDir, hoistedCandidate).replace(/\\/g, '/');
    }
  }
  return path.posix.join('node_modules', relBin.replace(/\\/g, '/'));
}

export function formatRsiReviewCard(proposal: RsiProposalRecord): string {
  const checks = proposal.gateReport?.checks || [];
  const checkLines = checks.length > 0
    ? checks
        .map((c) => `  ${c.passed ? '✅' : '❌'} ${c.name} (${c.durationMs}ms): ${c.summary}`)
        .join('\n')
    : '  (no checks recorded)';

  const filesText = proposal.changedFiles.length > 0 ? proposal.changedFiles.join(', ') : '(none)';
  const antiGamingTag = proposal.gateReport?.antiGamingSafe ? 'PASS' : 'FAIL';

  return [
    `🧬 [RSI Proposal ${proposal.id}] (${proposal.status})`,
    `• Title: ${proposal.title}`,
    `• Diagnosis Ref: ${proposal.diagnosisRef}`,
    `• Tier: Tier ${proposal.effectiveTier} | Files: ${proposal.changedFiles.length} (${filesText}) | Est. LOC: ${proposal.estimatedLoc}`,
    `• Branch: ${proposal.branchName || 'N/A'}`,
    `• Anti-Gaming Audit: ${antiGamingTag}`,
    `• Verification Gates (${proposal.gateReport?.gateMode || 'fast'}):`,
    checkLines,
    proposal.diffStat ? `• Diff Stat:\n${proposal.diffStat}` : '',
    proposal.status === 'pending_review'
      ? `\n👉 Review: /rsi show ${proposal.id} | Reject: /rsi reject ${proposal.id} "<reason>"`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export class RsiProposalEngine {
  constructor(
    private store: RsiProposalStore = new RsiProposalStore(),
    private worktreeManager = defaultWorktreeManager
  ) {}

  private _buildDefaultVerificationCommands(
    gateMode: RsiGateMode,
    changedFiles: string[],
    baseDir: string = PATHS.packageRoot
  ): VerificationCommandSpec[] {
    const tsxBin = `node ${resolvePackageBin(baseDir, 'tsx/dist/cli.mjs')}`;
    const tscBin = `node ${resolvePackageBin(baseDir, 'typescript/bin/tsc')}`;

    if (gateMode === 'standard') {
      return [
        { name: 'typecheck', command: `${tscBin} --noEmit`, timeoutMs: 120000 },
        { name: 'eval', command: `${tsxBin} scripts/run_golden_eval.ts`, timeoutMs: 120000 },
        { name: 'build', command: `${tscBin} -p tsconfig.build.json && node scripts/post_build.js`, timeoutMs: 120000 },
        { name: 'test:smoke', command: 'node scripts/verify_dist_smoke.js', timeoutMs: 60000 },
        { name: 'test:all', command: `${tsxBin} scripts/run_all_tests.ts`, timeoutMs: 300000 },
      ];
    }

    const cmds: VerificationCommandSpec[] = [
      { name: 'typecheck', command: `${tscBin} --noEmit`, timeoutMs: 120000 },
      { name: 'eval', command: `${tsxBin} scripts/run_golden_eval.ts`, timeoutMs: 120000 },
    ];

    const touchedTests = changedFiles.filter((f) => /^tests\/.*\.(ts|js)$/i.test(f));
    for (const testRel of touchedTests) {
      cmds.push({
        name: `test:${path.posix.basename(testRel)}`,
        command: `${tsxBin} ${testRel}`,
        timeoutMs: 120000,
      });
    }
    return cmds;
  }

  private async _runSingleGateCommand(
    spec: VerificationCommandSpec,
    wtPath: string
  ): Promise<RsiGateCheckResult> {
    const cmdCheck = selfBoundaryGuard.validateRsiCommand(spec.command);
    if (!cmdCheck.allowed) {
      return {
        name: spec.name,
        command: spec.command,
        passed: false,
        exitCode: null,
        durationMs: 0,
        summary: `Blocked by RSI command guard (${cmdCheck.code}): ${cmdCheck.reason}`,
      };
    }

    const started = Date.now();
    try {
      const { stdout, stderr } = await execAsync(spec.command, {
        cwd: wtPath,
        timeout: spec.timeoutMs || 180000,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      });
      const combined = `${stdout || ''}\n${stderr || ''}`.trim();
      return {
        name: spec.name,
        command: spec.command,
        passed: true,
        exitCode: 0,
        durationMs: Date.now() - started,
        summary: 'Passed cleanly',
        outputTail: combined.slice(-500),
      };
    } catch (err: any) {
      const combined = `${err.stdout || ''}\n${err.stderr || err.message || ''}`.trim();
      return {
        name: spec.name,
        command: spec.command,
        passed: false,
        exitCode: typeof err.code === 'number' ? err.code : 1,
        durationMs: Date.now() - started,
        summary: `Failed (exit ${typeof err.code === 'number' ? err.code : 1})`,
        outputTail: combined.slice(-800),
      };
    }
  }

  private async _cleanupWorktree(wtInfo: WorktreeInfo | null): Promise<void> {
    if (!wtInfo) return;
    unlinkNodeModulesJunction(wtInfo.path);
    await this.worktreeManager.removeWorktree(wtInfo.branch || wtInfo.path, wtInfo.repoRoot);
  }

  public async proposePatch(input: ProposePatchInput): Promise<ProposePatchResult> {
    const title = String(input.title || '').trim();
    const diagnosisRef = String(input.diagnosisRef || '').trim() || 'manual-diagnosis';
    const gateMode: RsiGateMode = input.gateMode === 'standard' ? 'standard' : 'fast';
    const sourceLayout = resolveBrainWorkspaceLayout(input.repoRoot || PATHS.packageRoot);
    const repoRoot = sourceLayout.packageRoot;

    if (!title) {
      return { success: false, code: 'ERR_RSI_INVALID_INPUT', message: 'Proposal title is required.' };
    }

    const budgets = selfBoundaryGuard.getManifest().budgets;

    // 1. Cooldown per diagnosis signature
    if (!input.bypassCooldown) {
      const cooldownSince = new Date(
        Date.now() - budgets.cooldownMinutesPerSignature * 60 * 1000
      ).toISOString();
      const recentSame = this.store.findRecentByDiagnosisRef(diagnosisRef, cooldownSince);
      if (recentSame) {
        return {
          success: false,
          code: 'ERR_RSI_COOLDOWN_ACTIVE',
          message: `Cooldown active for diagnosisRef '${diagnosisRef}' (existing proposal: ${recentSame.id}, status: ${recentSame.status}).`,
        };
      }
    }

    // 2. Daily proposal budget check (rolling 24h UTC window)
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const todayCount = this.store.countProposalsSince(dayStart.toISOString());
    if (todayCount >= budgets.maxDailyProposals) {
      return {
        success: false,
        code: 'ERR_RSI_DAILY_LIMIT_EXCEEDED',
        message: `Daily RSI proposal limit reached (${todayCount}/${budgets.maxDailyProposals}).`,
      };
    }

    // 3. Static Boundary & Single-Concern Scope Check BEFORE creating worktrees
    const boundaryRes = selfBoundaryGuard.validatePatchPlan(input.edits || [], { repoRoot });
    if (!boundaryRes.allowed) {
      return {
        success: false,
        code: boundaryRes.violations[0]?.code || 'ERR_RSI_BOUNDARY_REJECTED',
        message: boundaryRes.violations.map((v) => v.message).join(' | '),
        violations: boundaryRes.violations,
      };
    }

    const shortId = crypto.randomUUID().slice(0, 8);
    const proposalId = `rsi-${Date.now()}-${shortId}`;
    const nowIso = new Date().toISOString();

    // 4. Create isolated git worktree
    const wtInfo = await this.worktreeManager.createSubagentWorktree(repoRoot, `rsi-${shortId}`);
    if (!wtInfo) {
      return {
        success: false,
        code: 'ERR_RSI_WORKTREE_UNAVAILABLE',
        message: `Could not create isolated git worktree from '${repoRoot}'. Ensure repository has a valid HEAD commit.`,
      };
    }

    const changedRelFiles = Array.from(new Set(boundaryRes.classifications.map((c) => c.relativePath)));
    const worktreeLayout = resolveBrainWorkspaceLayout(wtInfo.path);
    const wtPackage = worktreeLayout.packageRoot;

    try {
      if (sourceLayout.isWorkspace !== worktreeLayout.isWorkspace) {
        throw new Error('RSI worktree package layout differs from source; refusing edits.');
      }
      // 5. Apply edits strictly inside runInRsiMode against isolated worktree
      selfBoundaryGuard.runInRsiMode(() => {
        for (const [i, edit] of input.edits.entries()) {
          const relative = boundaryRes.classifications[i]?.relativePath || edit.filePath;
          const cls = selfBoundaryGuard.assertPathWritableInRsi(relative, wtPackage);
          const absTarget = path.resolve(wtPackage, cls.relativePath);
          const op = edit.operation || (edit.oldContent ? 'modify' : 'create');

          if (op === 'delete') {
            if (fs.existsSync(absTarget)) {
              fs.unlinkSync(absTarget);
            }
            continue;
          }

          fs.mkdirSync(path.dirname(absTarget), { recursive: true });
          if (op === 'modify' && typeof edit.oldContent === 'string') {
            if (!fs.existsSync(absTarget)) {
              throw new Error(`Target file not found for modify operation: ${cls.relativePath}`);
            }
            const current = fs.readFileSync(absTarget, 'utf8');
            const normCurrent = current.replace(/\r\n/g, '\n');
            const normOld = edit.oldContent.replace(/\r\n/g, '\n');
            if (!normCurrent.includes(normOld)) {
              throw new Error(`oldContent target block not found in '${cls.relativePath}'`);
            }
            const normNew = String(edit.newContent ?? '').replace(/\r\n/g, '\n');
            const replaced = normCurrent.replace(normOld, normNew);
            const finalText = current.includes('\r\n') ? replaced.replace(/\n/g, '\r\n') : replaced;
            fs.writeFileSync(absTarget, finalText, 'utf8');
          } else {
            fs.writeFileSync(absTarget, String(edit.newContent ?? ''), 'utf8');
          }
        }
      }, wtPackage);

      // 6. Stage only the protected package & run repository-relative Anti-Gaming diff audit
      unlinkNodeModulesJunction(wtInfo.path);
      const addRes = await runGitInDir(['add', '-A', '--', '.'], wtPackage);
      if (addRes.code !== 0) {
        throw new Error(`git add failed in worktree: ${addRes.stderr}`);
      }

      const diffStatRes = await runGitInDir(['diff', '--cached', '--stat'], wtInfo.path);
      const diffPatchRes = await runGitInDir(['diff', '--cached'], wtInfo.path);
      const unifiedDiff = diffPatchRes.stdout || '';

      const antiGaming = selfBoundaryGuard.validateDiffForAntiGaming(unifiedDiff, wtPackage);
      if (!antiGaming.safe) {
        const failedRecord: RsiProposalRecord = {
          id: proposalId,
          title,
          diagnosisRef,
          status: 'failed_gate',
          effectiveTier: boundaryRes.effectiveTier,
          repoRoot,
          worktreePath: null,
          branchName: null,
          baseCommit: wtInfo.baseCommit,
          changedFiles: changedRelFiles,
          estimatedLoc: boundaryRes.estimatedLoc,
          diffStat: diffStatRes.stdout,
          diffPreview: unifiedDiff.slice(0, 6000),
          gateReport: {
            gateMode,
            antiGamingSafe: false,
            allPassed: false,
            checks: [
              {
                name: 'anti-gaming',
                command: 'SelfBoundaryGuard.validateDiffForAntiGaming',
                passed: false,
                exitCode: 1,
                durationMs: 0,
                summary: antiGaming.violations.map((v) => v.message).join(' | '),
              },
            ],
            evaluatedAt: new Date().toISOString(),
          },
          reviewCard: '',
          rejectReason: antiGaming.violations.map((v) => v.message).join(' | '),
          createdAt: nowIso,
          updatedAt: new Date().toISOString(),
        };
        failedRecord.reviewCard = formatRsiReviewCard(failedRecord);
        this.store.saveProposal(failedRecord);
        await this._cleanupWorktree(wtInfo);

        return {
          success: false,
          code: antiGaming.violations[0]?.code || 'ERR_RSI_ANTI_GAMING',
          message: antiGaming.violations.map((v) => v.message).join(' | '),
          violations: antiGaming.violations,
          proposal: failedRecord,
          reviewCard: failedRecord.reviewCard,
        };
      }

      // 7. Commit inside isolated worktree branch (never main)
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
          `rsi(${proposalId}): ${title}`,
        ],
        wtInfo.path
      );
      if (commitRes.code !== 0) {
        throw new Error(`git commit failed in worktree: ${commitRes.stderr || commitRes.stdout}`);
      }

      // 8. Run verification gates inside isolated worktree (with temporary node_modules junction if present)
      const specs =
        Array.isArray(input.verificationCommands) && input.verificationCommands.length > 0
          ? input.verificationCommands
          : this._buildDefaultVerificationCommands(gateMode, changedRelFiles, wtPackage);

      const checks: RsiGateCheckResult[] = [];
      // Workspace verification gets independent dependency links; never share a mutable node_modules.
      if (sourceLayout.isWorkspace && fs.existsSync(path.join(repoRoot, 'node_modules'))) {
        try {
          await execAsync('pnpm install --offline --frozen-lockfile --ignore-scripts', {
            cwd: worktreeLayout.repoRoot, timeout: 180000, windowsHide: true,
          });
        } catch (err: any) {
          throw new Error(`Isolated workspace dependency preparation failed; source dependencies were not altered: ${err?.message || err}`);
        }
      } else if (!sourceLayout.isWorkspace) {
        linkNodeModulesJunction(repoRoot, wtPackage);
      }
      try {
        for (const spec of specs) {
          const checkRes = await this._runSingleGateCommand(spec, wtPackage);
          checks.push(checkRes);
          if (!checkRes.passed) break;
        }
      } finally {
        if (!sourceLayout.isWorkspace) unlinkNodeModulesJunction(wtPackage);
      }

      const allPassed = checks.every((c) => c.passed);
      const gateReport: RsiGateReport = {
        gateMode,
        antiGamingSafe: true,
        allPassed,
        checks,
        evaluatedAt: new Date().toISOString(),
      };

      if (!allPassed) {
        const failedCheck = checks.find((c) => !c.passed);
        const failedRecord: RsiProposalRecord = {
          id: proposalId,
          title,
          diagnosisRef,
          status: 'failed_gate',
          effectiveTier: boundaryRes.effectiveTier,
          repoRoot,
          worktreePath: null,
          branchName: null,
          baseCommit: wtInfo.baseCommit,
          changedFiles: changedRelFiles,
          estimatedLoc: boundaryRes.estimatedLoc,
          diffStat: diffStatRes.stdout,
          diffPreview: unifiedDiff.slice(0, 6000),
          gateReport,
          reviewCard: '',
          rejectReason: failedCheck ? `${failedCheck.name}: ${failedCheck.summary}` : 'Verification gate failed',
          createdAt: nowIso,
          updatedAt: new Date().toISOString(),
        };
        failedRecord.reviewCard = formatRsiReviewCard(failedRecord);
        this.store.saveProposal(failedRecord);
        await this._cleanupWorktree(wtInfo);

        return {
          success: false,
          code: 'ERR_RSI_GATE_FAILED',
          message: `Verification gate failed at '${failedCheck?.name}': ${failedCheck?.summary}`,
          proposal: failedRecord,
          reviewCard: failedRecord.reviewCard,
        };
      }

      // 9. Persist isolated branch proposal awaiting human review
      const pendingRecord: RsiProposalRecord = {
        id: proposalId,
        title,
        diagnosisRef,
        status: 'pending_review',
        effectiveTier: boundaryRes.effectiveTier,
        repoRoot,
        worktreePath: wtPackage,
        branchName: wtInfo.branch,
        baseCommit: wtInfo.baseCommit,
        changedFiles: changedRelFiles,
        estimatedLoc: boundaryRes.estimatedLoc,
        diffStat: diffStatRes.stdout,
        diffPreview: unifiedDiff.slice(0, 6000),
        gateReport,
        reviewCard: '',
        rejectReason: null,
        createdAt: nowIso,
        updatedAt: new Date().toISOString(),
      };
      pendingRecord.reviewCard = formatRsiReviewCard(pendingRecord);
      this.store.saveProposal(pendingRecord);

      return {
        success: true,
        message: `RSI proposal ${proposalId} verified cleanly on isolated branch '${wtInfo.branch}' and queued for review.`,
        proposal: pendingRecord,
        reviewCard: pendingRecord.reviewCard,
      };
    } catch (err: any) {
      await this._cleanupWorktree(wtInfo);
      return {
        success: false,
        code: 'ERR_RSI_PROPOSE_EXCEPTION',
        message: err?.message || String(err),
      };
    }
  }

  public getProposal(id: string): RsiProposalRecord | null {
    return this.store.getProposal(id);
  }

  public listProposals(options: { status?: RsiProposalStatus; limit?: number } = {}): RsiProposalRecord[] {
    return this.store.listProposals(options);
  }

  public listDiagnoses(options: { status?: RsiDiagnosisStatus; limit?: number } = {}): RsiDiagnosisRecord[] {
    return this.store.listDiagnoses(options);
  }

  public dismissDiagnosis(id: string): RsiDiagnosisRecord | null {
    return this.store.dismissDiagnosis(id);
  }

  public async rejectProposal(
    id: string,
    reason: string = 'Rejected by reviewer'
  ): Promise<{ success: boolean; message: string; proposal?: RsiProposalRecord }> {
    const proposal = this.store.getProposal(id);
    if (!proposal) {
      return { success: false, message: `Proposal '${id}' not found.` };
    }
    if (proposal.status === 'promoted') {
      return { success: false, message: `Proposal '${id}' is already promoted and cannot be rejected.` };
    }

    if (proposal.worktreePath) {
      unlinkNodeModulesJunction(proposal.worktreePath);
    }
    if (proposal.branchName || proposal.worktreePath) {
      await this.worktreeManager.removeWorktree(
        proposal.branchName || proposal.worktreePath!,
        proposal.repoRoot
      );
    }

    const updated = this.store.updateStatus(id, 'rejected', {
      rejectReason: reason,
      worktreePath: null,
      branchName: null,
    });
    return {
      success: true,
      message: `Proposal '${id}' rejected and isolated worktree cleaned up.`,
      proposal: updated || undefined,
    };
  }
}

export const rsiProposalEngine = new RsiProposalEngine();
export default rsiProposalEngine;
