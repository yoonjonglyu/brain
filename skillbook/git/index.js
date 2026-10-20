// skillbook/git/index.js
// Git version control and autonomous checkpointing skill

'use strict';

const { execFile } = require('child_process');
const path = require('path');
const logger = require('../../log');

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

function runGit(args = []) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: WORKSPACE_ROOT, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        success: !err,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim(),
        exitCode: err ? (err.code || 1) : 0,
      });
    });
  });
}

/**
 * 1. git status
 */
async function getStatusAsync() {
  logger.info('[GitSkill] Checking git status...');
  const res = await runGit(['status', '-s']);
  const branchRes = await runGit(['branch', '--show-current']);

  const lines = res.stdout ? res.stdout.split('\n') : [];
  const modified = [];
  const untracked = [];

  for (const line of lines) {
    const status = line.slice(0, 2).trim();
    const filePath = line.slice(3).trim();
    if (status === '??') untracked.push(filePath);
    else if (filePath) modified.push({ status, file: filePath });
  }

  return {
    branch: branchRes.stdout || 'main',
    isClean: lines.length === 0,
    modified,
    untracked,
    raw: res.stdout,
  };
}

/**
 * 2. git commit (with automatic --no-gpg-sign)
 */
async function commitAsync(message, files = ['-A']) {
  logger.info(`[GitSkill] Committing changes with message: "${message}"`);

  // 1. Stage files
  const stageArgs = ['add'];
  if (Array.isArray(files) && files.length > 0 && files[0] !== '-A') {
    stageArgs.push(...files);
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
  const commitRes = await runGit(['commit', '--no-gpg-sign', '-m', message]);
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
    commitHash: hashRes.stdout,
    message: commitRes.stdout,
  };
}

/**
 * 3. git diff
 */
async function getDiffAsync(target = '', staged = false) {
  const args = ['diff'];
  if (staged) args.push('--cached');
  if (target) args.push(target);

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
async function getLogAsync(limit = 5) {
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
async function createBranchAsync(branchName) {
  logger.info(`[GitSkill] Creating new branch: ${branchName}`);
  const res = await runGit(['checkout', '-b', branchName]);
  return {
    success: res.success,
    branch: branchName,
    output: res.stdout || res.stderr,
  };
}

module.exports = {
  getStatusAsync,
  commitAsync,
  getDiffAsync,
  getLogAsync,
  createBranchAsync,
};
