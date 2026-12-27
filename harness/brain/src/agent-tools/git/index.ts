// skillbook/git/index.ts
// Git version control and autonomous checkpointing skill

import { execFile } from 'child_process';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import envSanitizer from '../../core/sandbox/env-sanitizer.js';

function runGit(args: string[] = []): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    const cwd = pathGuard.getWorkspaceRoot();
    execFile('git', args, { cwd, env: envSanitizer.sanitize(), windowsHide: true }, (err: any, stdout, stderr) => {
      resolve({
        success: !err,
        stdout: (stdout || '').trimEnd(),
        stderr: (stderr || '').trimEnd(),
        exitCode: err ? (err.code || 1) : 0,
      });
    });
  });
}

/**
 * 1. git status
 */
export async function getStatusAsync(): Promise<any> {
  logger.info('[GitSkill] Checking git status...');
  const res = await runGit(['status', '-s']);
  const branchRes = await runGit(['branch', '--show-current']);

  const lines = res.stdout ? res.stdout.split('\n') : [];
  const modified: Array<{ status: string; file: string }> = [];
  const untracked: string[] = [];

  for (const line of lines) {
    const status = line.slice(0, 2).trim();
    const filePath = line.slice(3).trim();
    if (status === '??') untracked.push(filePath);
    else if (filePath) modified.push({ status, file: filePath });
  }

  return {
    branch: branchRes.stdout.trim() || 'main',
    isClean: lines.length === 0,
    modified,
    untracked,
    raw: res.stdout,
  };
}

/**
 * 2. git commit (with automatic --no-gpg-sign)
 */
export async function commitAsync(message: string, files: string[] = ['-A']): Promise<any> {
  const cleanMessage = String(message ?? '').trim();
  if (!cleanMessage) {
    return {
      success: false,
      error: 'Commit message is required.',
    };
  }
  logger.info(`[GitSkill] Committing changes with message: "${cleanMessage}"`);

  const normalizedFiles = Array.isArray(files)
    ? files.map((f) => String(f ?? '').trim()).filter(Boolean)
    : typeof files === 'string'
      ? (files as string).split(',').map((f) => f.trim()).filter(Boolean)
      : ['-A'];

  // 1. Stage files
  const stageArgs = ['add'];
  if (normalizedFiles.length > 0 && normalizedFiles[0] !== '-A') {
    stageArgs.push('--', ...normalizedFiles);
  } else {
    stageArgs.push('-A');
  }

  const addRes = await runGit(stageArgs);
  if (!addRes.success) {
    return {
      success: false,
      error: `git add failed: ${addRes.stderr}`,
    };
  }

  // 2. Commit with --no-gpg-sign to avoid Windows pin prompt blocking
  const commitRes = await runGit(['commit', '--no-gpg-sign', '-m', cleanMessage]);
  if (!commitRes.success) {
    if (commitRes.stdout.includes('nothing to commit') || commitRes.stderr.includes('nothing to commit')) {
      return {
        success: true,
        nothingToCommit: true,
        message: 'Nothing to commit, working tree clean.',
      };
    }
    return {
      success: false,
      error: `git commit failed: ${commitRes.stderr || commitRes.stdout}`,
    };
  }

  // Get commit hash
  const hashRes = await runGit(['rev-parse', '--short', 'HEAD']);
  return {
    success: true,
    commitHash: hashRes.stdout.trim(),
    message: commitRes.stdout.trim(),
  };
}

/**
 * 3. git diff
 */
export async function getDiffAsync(target: string = '', staged: boolean = false): Promise<any> {
  const args = ['diff'];
  if (staged) args.push('--cached');
  if (target) args.push('--', target);

  const res = await runGit(args);
  return {
    success: res.success,
    staged,
    target: target || 'all',
    diff: res.stdout || 'No differences found.',
  };
}

/**
 * 4. git log
 */
export async function getLogAsync(limit: number = 5): Promise<any> {
  const res = await runGit(['log', `-n`, String(limit), '--oneline']);
  const commits = res.stdout ? res.stdout.split('\n').map((line) => {
    const spaceIdx = line.indexOf(' ');
    return {
      hash: line.slice(0, spaceIdx),
      title: line.slice(spaceIdx + 1),
    };
  }) : [];

  return {
    success: res.success,
    count: commits.length,
    commits,
    raw: res.stdout,
  };
}

/**
 * 5. git branch
 */
export async function createBranchAsync(branchName: string): Promise<any> {
  const cleanBranch = String(branchName ?? '').trim();
  if (
    !cleanBranch ||
    cleanBranch.startsWith('-') ||
    cleanBranch.endsWith('.') ||
    cleanBranch.endsWith('.lock') ||
    /[\s~^:?*[\]\\\0]|\.\.|@\{/.test(cleanBranch)
  ) {
    return {
      success: false,
      branch: cleanBranch,
      error: `Invalid git branch name '${branchName}'.`,
    };
  }
  logger.info(`[GitSkill] Creating new branch: ${cleanBranch}`);
  const res = await runGit(['checkout', '-b', cleanBranch]);
  return {
    success: res.success,
    branch: cleanBranch,
    output: res.stdout || res.stderr,
  };
}

const gitSkill = {
  getStatusAsync,
  commitAsync,
  getDiffAsync,
  getLogAsync,
  createBranchAsync,
};

export default gitSkill;
