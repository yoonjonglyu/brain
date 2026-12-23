// src/core/sandbox/worktree.ts
// Git Worktree Subagent Isolation Engine
// Inspired by Meta Muse Code & Hermes Agent v0.22/v0.23 worktree isolation

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import logger from '../../infra/log/index.js';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 30000;
const WORKTREES_DIRNAME = '.worktrees';
const BRANCH_NAMESPACE = 'brain-subagent';

export interface WorktreeInfo {
  path: string;
  branch: string;
  repoRoot: string;
  baseCommit: string;
  subagentId: string;
}

export interface WorktreeInspection {
  path: string;
  branch: string;
  commits: number;
  dirty: boolean;
  pruned: boolean;
  inspectionFailed?: boolean;
  note?: string;
}

export interface WorktreeFinalizeResult extends WorktreeInspection {
  merged?: boolean;
}

/**
 * Execute git command safely with timeout and error capture
 */
async function runGit(args: string[], cwd: string, timeout: number = GIT_TIMEOUT_MS): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), code: 0 };
  } catch (err: any) {
    return {
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || '').trim(),
      code: err.code || 1,
    };
  }
}

export class WorktreeManager {
  private static instance: WorktreeManager | null = null;

  public static getInstance(): WorktreeManager {
    if (!WorktreeManager.instance) {
      WorktreeManager.instance = new WorktreeManager();
    }
    return WorktreeManager.instance;
  }

  /**
   * Resolves the git repository root for a given path. Returns null if not inside a git repository.
   */
  public async resolveRepoRoot(targetPath?: string): Promise<string | null> {
    const candidate = path.resolve(targetPath || process.cwd());
    if (!fs.existsSync(candidate)) return null;

    const res = await runGit(['rev-parse', '--show-toplevel'], candidate);
    if (res.code !== 0 || !res.stdout) return null;
    return path.resolve(res.stdout);
  }

  /**
   * Ensure .worktrees/ is ignored via repo-local .git/info/exclude so tracked .gitignore stays clean
   */
  public ensureGitignoreEntry(repoRoot: string): void {
    try {
      const excludePath = path.join(repoRoot, '.git', 'info', 'exclude');
      const entry = `${WORKTREES_DIRNAME}/`;
      let content = '';

      if (fs.existsSync(excludePath)) {
        content = fs.readFileSync(excludePath, 'utf8');
      } else {
        const excludeDir = path.dirname(excludePath);
        if (!fs.existsSync(excludeDir)) {
          fs.mkdirSync(excludeDir, { recursive: true });
        }
      }

      const lines = content.split(/\r?\n/).map((l) => l.trim());
      if (!lines.includes(entry) && !lines.includes(WORKTREES_DIRNAME)) {
        const appended = content.endsWith('\n') || content === '' ? `${content}${entry}\n` : `${content}\n${entry}\n`;
        fs.writeFileSync(excludePath, appended, 'utf8');
      }
    } catch (err: any) {
      logger.debug(`[WorktreeManager] Could not update .git/info/exclude: ${err.message}`);
    }
  }

  /**
   * Create an isolated git worktree for a delegated subagent
   */
  public async createSubagentWorktree(
    parentCwd?: string,
    subagentId?: string
  ): Promise<WorktreeInfo | null> {
    const repoRoot = await this.resolveRepoRoot(parentCwd);
    if (!repoRoot) {
      logger.info('[WorktreeManager] Workspace is not a git repository; skipping worktree isolation (running in parent cwd).');
      return null;
    }

    const shortId = (subagentId || crypto.randomUUID().slice(0, 8)).replace(/[^a-zA-Z0-9_-]/g, '-');
    const wtName = `subagent-${shortId}`;
    const branch = `${BRANCH_NAMESPACE}/${wtName}`;
    const wtPath = path.join(repoRoot, WORKTREES_DIRNAME, wtName);

    try {
      const parentDir = path.dirname(wtPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
    } catch (err: any) {
      logger.warn(`[WorktreeManager] Failed to create worktree directory parent: ${err.message}`);
      return null;
    }

    this.ensureGitignoreEntry(repoRoot);

    const baseRes = await runGit(['rev-parse', 'HEAD'], repoRoot);
    if (baseRes.code !== 0 || !baseRes.stdout) {
      logger.warn('[WorktreeManager] Repository HEAD is unborn or inaccessible; skipping worktree creation.');
      return null;
    }
    const baseCommit = baseRes.stdout;

    // Create the worktree branched from current HEAD
    const addRes = await runGit(['worktree', 'add', wtPath, '-b', branch, 'HEAD'], repoRoot);
    if (addRes.code !== 0) {
      logger.warn(`[WorktreeManager] git worktree add failed: ${addRes.stderr}`);
      return null;
    }

    logger.info(`[WorktreeManager] Created isolated worktree: ${wtPath} (branch: ${branch})`);
    return {
      path: wtPath,
      branch,
      repoRoot,
      baseCommit,
      subagentId: shortId,
    };
  }

  /**
   * Inspect a subagent worktree for changes and commits
   */
  public async inspectSubagentWorktree(info: WorktreeInfo): Promise<WorktreeInspection> {
    const payload: WorktreeInspection = {
      path: info.path,
      branch: info.branch,
      commits: 0,
      dirty: false,
      pruned: false,
    };

    if (!info.path || !fs.existsSync(info.path)) {
      payload.pruned = true;
      return payload;
    }

    if (!info.baseCommit) {
      payload.inspectionFailed = true;
      payload.note = 'No baseCommit recorded; commit count unmeasurable.';
      return payload;
    }

    // 1. Check commit count ahead of base commit
    const countRes = await runGit(['rev-list', '--count', `${info.baseCommit}..HEAD`], info.path);
    if (countRes.code === 0) {
      payload.commits = parseInt(countRes.stdout, 10) || 0;
    } else {
      payload.inspectionFailed = true;
      payload.note = `rev-list failed: ${countRes.stderr.slice(0, 100)}`;
    }

    // 2. Check uncommitted dirty files
    const statusRes = await runGit(['status', '--porcelain'], info.path);
    if (statusRes.code === 0) {
      payload.dirty = Boolean(statusRes.stdout);
    } else {
      payload.inspectionFailed = true;
      payload.note = (payload.note ? `${payload.note}; ` : '') + `status failed: ${statusRes.stderr.slice(0, 100)}`;
    }

    return payload;
  }

  /**
   * Finalize and clean up a subagent worktree.
   * If the child made 0 commits and left a clean tree, the worktree and branch are automatically pruned.
   * If changes or commits exist, the worktree is preserved for parent review or merge.
   */
  public async finalizeSubagentWorktree(
    info: WorktreeInfo,
    options: { prune?: boolean } = {}
  ): Promise<WorktreeFinalizeResult> {
    const shouldPrune = options.prune !== false;
    const inspection = await this.inspectSubagentWorktree(info);

    if (inspection.inspectionFailed) {
      // Fail-safe: inspection failed, preserve tree for manual review
      logger.warn(`[WorktreeManager] Inspection failed for worktree [${info.path}]; keeping for review.`);
      return { ...inspection, pruned: false };
    }

    if (shouldPrune && inspection.commits === 0 && !inspection.dirty) {
      try {
        let removeRes = await runGit(['worktree', 'remove', '--force', info.path], info.repoRoot);
        if (removeRes.code !== 0) {
          // On Windows, transient file handles can briefly lock worktree files; retry with progressive backoff
          for (let r = 0; r < 3; r++) {
            await new Promise((resolve) => setTimeout(resolve, 300 * (r + 1)));
            removeRes = await runGit(['worktree', 'remove', '--force', info.path], info.repoRoot);
            if (removeRes.code === 0) break;
          }
        }
        if (removeRes.code === 0) {
          await runGit(['branch', '-D', info.branch], info.repoRoot);
          inspection.pruned = true;
          logger.info(`[WorktreeManager] Clean subagent worktree [${info.path}] successfully pruned.`);
        } else {
          // Fallback on Windows when git process lock occurs: forcefully unlink directory and prune
          for (let attempt = 0; attempt < 5; attempt++) {
            try {
              if (fs.existsSync(info.path)) {
                fs.rmSync(info.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
              }
            } catch (_) {
              await new Promise((resolve) => setTimeout(resolve, 200));
            }
            if (!fs.existsSync(info.path)) break;
          }

          await runGit(['worktree', 'prune'], info.repoRoot);
          await runGit(['branch', '-D', info.branch], info.repoRoot);
          if (!fs.existsSync(info.path)) {
            inspection.pruned = true;
            logger.info(`[WorktreeManager] Fallback pruned subagent worktree [${info.path}].`);
          } else {
            logger.warn(`[WorktreeManager] worktree remove returned code ${removeRes.code}: ${removeRes.stderr}`);
          }
        }
      } catch (err: any) {
        logger.warn(`[WorktreeManager] Failed to prune worktree: ${err.message}`);
      }
    }

    return inspection;
  }

  /**
   * Merge subagent branch into current workspace branch
   */
  public async mergeSubagentWorktree(
    parentCwd: string,
    branchName: string,
    commitMessage?: string
  ): Promise<{ success: boolean; message: string }> {
    const repoRoot = await this.resolveRepoRoot(parentCwd);
    if (!repoRoot) {
      return { success: false, message: 'Parent workspace is not a git repository.' };
    }

    const msg = commitMessage || `Merge subagent branch '${branchName}'`;
    const mergeRes = await runGit(['merge', '--no-ff', '--no-gpg-sign', '-m', msg, branchName], repoRoot);

    if (mergeRes.code === 0) {
      return { success: true, message: `Successfully merged branch ${branchName}.` };
    }

    return {
      success: false,
      message: `Merge failed: ${mergeRes.stderr || mergeRes.stdout}`,
    };
  }

  /**
   * List all active subagent worktrees
   */
  public async listSubagentWorktrees(parentCwd?: string): Promise<Array<{ path: string; head: string; branch: string }>> {
    const repoRoot = await this.resolveRepoRoot(parentCwd);
    if (!repoRoot) return [];

    const listRes = await runGit(['worktree', 'list', '--porcelain'], repoRoot);
    if (listRes.code !== 0 || !listRes.stdout) return [];

    const worktrees: Array<{ path: string; head: string; branch: string }> = [];
    const entries = listRes.stdout.split(/\r?\n\r?\n/);

    for (const entry of entries) {
      const lines = entry.split(/\r?\n/);
      let wtPath = '';
      let head = '';
      let branch = '';

      for (const line of lines) {
        if (line.startsWith('worktree ')) wtPath = line.substring(9).trim();
        if (line.startsWith('HEAD ')) head = line.substring(5).trim();
        if (line.startsWith('branch ')) branch = line.substring(7).trim().replace(/^refs\/heads\//, '');
      }

      if (wtPath && wtPath.includes(WORKTREES_DIRNAME)) {
        worktrees.push({ path: wtPath, head, branch });
      }
    }

    return worktrees;
  }

  /**
   * Retrieve git diff summary & patch for an isolated worktree branch or path relative to current HEAD
   */
  public async getWorktreeDiff(
    targetBranchOrPath: string,
    parentCwd?: string
  ): Promise<{ success: boolean; branch?: string; path?: string; stat: string; patch: string; message?: string }> {
    const repoRoot = await this.resolveRepoRoot(parentCwd);
    if (!repoRoot) {
      return { success: false, stat: '', patch: '', message: 'Parent workspace is not a git repository.' };
    }

    const active = await this.listSubagentWorktrees(repoRoot);
    const match = active.find(
      (w) => w.branch === targetBranchOrPath || path.resolve(w.path) === path.resolve(targetBranchOrPath)
    );
    const targetRef = match?.branch || targetBranchOrPath;

    const statRes = await runGit(['diff', '--stat', `HEAD...${targetRef}`], repoRoot);
    const patchRes = await runGit(['diff', `HEAD...${targetRef}`], repoRoot);
    if (statRes.code !== 0 && patchRes.code !== 0) {
      return {
        success: false,
        stat: '',
        patch: '',
        message: statRes.stderr || patchRes.stderr || `Could not diff worktree '${targetBranchOrPath}'.`,
      };
    }

    return {
      success: true,
      branch: match?.branch || targetRef,
      path: match?.path,
      stat: statRes.stdout,
      patch: patchRes.stdout.slice(0, 12000),
    };
  }

  /**
   * Explicitly remove an isolated worktree directory and prune its branch
   */
  public async removeWorktree(
    targetBranchOrPath: string,
    parentCwd?: string
  ): Promise<{ success: boolean; message: string }> {
    const repoRoot = await this.resolveRepoRoot(parentCwd);
    if (!repoRoot) {
      return { success: false, message: 'Parent workspace is not a git repository.' };
    }

    const active = await this.listSubagentWorktrees(repoRoot);
    const match = active.find(
      (w) => w.branch === targetBranchOrPath || path.resolve(w.path) === path.resolve(targetBranchOrPath)
    );
    if (!match) {
      await runGit(['worktree', 'prune'], repoRoot);
      return { success: false, message: `Worktree '${targetBranchOrPath}' not found.` };
    }

    const remRes = await runGit(['worktree', 'remove', '--force', match.path], repoRoot);
    if (remRes.code !== 0 && fs.existsSync(match.path)) {
      try {
        fs.rmSync(match.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      } catch (_) {}
    }
    await runGit(['worktree', 'prune'], repoRoot);
    if (match.branch) {
      await runGit(['branch', '-D', match.branch], repoRoot);
    }
    return {
      success: true,
      message: `Removed isolated worktree '${match.branch || match.path}'.`,
    };
  }

  /**
   * Generates a context injection note instructing the subagent on worktree isolation
   */
  public buildWorktreeContextNote(info: WorktreeInfo): string {
    return (
      `\n\n[WORKTREE ISOLATION] You are operating in an isolated git worktree at:\n` +
      `📁 Path: ${info.path}\n` +
      `🌿 Dedicated Branch: ${info.branch}\n` +
      `All file modifications, testing, and tool executions MUST happen inside this isolated worktree.\n` +
      `Do not modify files in the parent repository. When you commit your changes to your branch, ` +
      `the parent supervisor will inspect, review, and merge them.`
    );
  }
}

const defaultWorktreeManager = WorktreeManager.getInstance();
export { defaultWorktreeManager };
export default defaultWorktreeManager;
