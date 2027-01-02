// src/infra/updater-clean.ts
// Data-preserving Clean Update / Clean Code Reinstall engine for BrainUpdater.
// Wipes and freshly re-downloads ONLY harness code (even when already on latest)
// while guaranteeing user home, .env, settings, SQLite DBs, memories, and sessions remain untouched.

import fs from 'fs';
import path from 'path';
import os from 'node:os';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';
import { ensureDir } from './fs-utils.js';
import logger from './log/index.js';
import { inspectRuntimeDependencies, type RuntimeDependencyReport } from './runtime-deps.js';
import { detectInstallMode, readPackageVersion } from './updater-helpers.js';
import {
  GIT_REPO_URL,
  NPM_PACKAGE_NAME,
  type CleanUpdateOptions,
  type CleanUpdateResult,
  type HomeSyncResult,
  type UpdaterApplyContext,
  type UpdateStep,
} from './updater-types.js';

const BRANCH_PATTERN = /^[a-zA-Z0-9._/-]+$/;
const NPM_VERSION_PATTERN = /^[a-zA-Z0-9._+-]+$/;
const LOCK_ERROR_RE = /ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR|EPERM|EBUSY|unlink/i;

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Returns true if `candidate` is equal to `parent` or resides inside `parent`.
 */
export function isPathInside(candidate: string, parent: string): boolean {
  const rel = path.relative(normalizeForCompare(parent), normalizeForCompare(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Fail-closed guard ensuring clean code deletion can never touch user home or data directories
 * (or a filesystem root).
 */
export function assertUserDataOutsideTarget(
  targetCodePath: string,
  userHome: string,
  dataDir: string
): void {
  const targetAbs = path.resolve(targetCodePath);
  const homeAbs = path.resolve(userHome);
  const dataAbs = path.resolve(dataDir);

  if (path.dirname(targetAbs) === targetAbs) {
    throw new Error(
      `Refusing clean update: target code path '${targetAbs}' is a filesystem root.`
    );
  }
  if (isPathInside(homeAbs, targetAbs)) {
    throw new Error(
      `Refusing clean update: user home '${homeAbs}' overlaps target code path '${targetAbs}'. Move BRAIN_HOME outside the code directory first.`
    );
  }
  if (isPathInside(dataAbs, targetAbs)) {
    throw new Error(
      `Refusing clean update: data directory '${dataAbs}' overlaps target code path '${targetAbs}'. Move dataDir outside the code directory first.`
    );
  }
}

function validateBranchName(raw: string): string | null {
  const branch = raw.trim();
  if (!branch || branch.startsWith('-') || branch.includes('..') || !BRANCH_PATTERN.test(branch)) {
    return null;
  }
  return branch;
}

function validateNpmVersion(raw: string | undefined): string | null {
  const version = (raw ?? 'latest').trim();
  if (!version || version.startsWith('-') || !NPM_VERSION_PATTERN.test(version)) {
    return null;
  }
  return version;
}

function lockTip(detail: string): string {
  return LOCK_ERROR_RE.test(detail)
    ? ' (Tip: stop the live gateway first with `brain gateway stop` to release native addon locks on Windows.)'
    : '';
}

export async function cleanUpdateImpl(
  ctx: UpdaterApplyContext,
  opts: CleanUpdateOptions = {}
): Promise<CleanUpdateResult> {
  let pkgRoot = ctx.resolvePackageRoot();
  const layout = resolveBrainWorkspaceLayout(pkgRoot);
  const repoRoot = layout.repoRoot;
  const installMode = detectInstallMode(pkgRoot);
  const previousVersion = readPackageVersion(pkgRoot);
  const dryRun = opts.dryRun === true;
  const userHome = ctx.resolveUserHome();
  const dataDir = ctx.resolveDataDir();
  const preservedPaths = { userHome, dataDir };
  const steps: UpdateStep[] = [];

  const targetCodePath =
    installMode === 'git'
      ? path.resolve(repoRoot)
      : installMode === 'git-global'
      ? path.resolve(
          ctx.deps.gitSourceRoot ||
            process.env.BRAIN_SOURCE_DIR ||
            path.join(os.homedir(), '.brain-source', 'brain')
        )
      : path.resolve(pkgRoot);

  const makeFailure = (
    error: string,
    extra: Partial<Pick<CleanUpdateResult, 'confirmationRequired' | 'dirtyWorkingTree'>> = {}
  ): CleanUpdateResult => ({
    clean: true,
    success: false,
    installMode,
    previousVersion,
    newVersion: previousVersion,
    dryRun,
    steps,
    gatewayRestarted: false,
    restartRequired: false,
    targetCodePath,
    preservedPaths,
    error,
    ...extra,
  });

  // 1. Always enforce data-preservation boundary first (even in dryRun or confirm:true).
  try {
    assertUserDataOutsideTarget(targetCodePath, userHome, dataDir);
  } catch (err: any) {
    steps.push({ step: 'safety-boundary', status: 'failed', detail: err?.message || String(err) });
    return makeFailure(err?.message || String(err));
  }
  steps.push({
    step: 'safety-boundary',
    status: 'ok',
    detail: `User data preserved outside target code path (home=${userHome}, data=${dataDir})`,
  });

  if (ctx.getApplying()) {
    return makeFailure('An update is already in progress.');
  }

  // 2. Inspect mode-specific target & build planned steps before confirmation gate.
  let gitBranch = 'main';
  let gitPm: 'pnpm' | 'npm' = 'npm';
  let dirtyWorkingTree = false;
  let npmVersion = 'latest';

  if (installMode === 'git') {
    const statusRes = await ctx.runCmd('git', ['status', '--porcelain'], {
      cwd: targetCodePath,
      timeoutMs: 5000,
    });
    dirtyWorkingTree = statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0;

    let branchRaw = opts.branch || '';
    if (!branchRaw) {
      const branchRes = await ctx.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: targetCodePath,
        timeoutMs: 4000,
      });
      branchRaw =
        branchRes.exitCode === 0 && branchRes.stdout.trim() && branchRes.stdout.trim() !== 'HEAD'
          ? branchRes.stdout.trim()
          : 'main';
    }
    const validatedBranch = validateBranchName(branchRaw);
    if (!validatedBranch) {
      steps.push({ step: 'validate-branch', status: 'failed', detail: `Invalid branch: ${branchRaw}` });
      return makeFailure(`Invalid git branch name: '${branchRaw}'.`, { dirtyWorkingTree });
    }
    gitBranch = validatedBranch;

    const hasPnpmLock = fs.existsSync(path.join(targetCodePath, 'pnpm-lock.yaml'));
    if (hasPnpmLock) {
      const pnpmCheck = await ctx.runCmd('pnpm', ['--version'], {
        cwd: targetCodePath,
        timeoutMs: 5000,
      });
      if (pnpmCheck.exitCode === 0) gitPm = 'pnpm';
    }

    steps.push({
      step: 'git-status',
      status: dirtyWorkingTree && !opts.force ? 'skipped' : 'ok',
      detail: dirtyWorkingTree
        ? 'Uncommitted local changes detected (will be discarded with --force)'
        : 'Clean working tree',
    });
  } else if (installMode === 'npm-global') {
    const validated = validateNpmVersion(opts.version);
    if (!validated) {
      steps.push({ step: 'validate-version', status: 'failed', detail: `Invalid version: ${opts.version}` });
      return makeFailure(`Invalid npm package version/tag: '${opts.version}'.`);
    }
    npmVersion = validated;
  } else if (installMode === 'git-global') {
    const validatedBranch = validateBranchName(opts.branch || 'main');
    if (!validatedBranch) {
      steps.push({ step: 'validate-branch', status: 'failed', detail: `Invalid branch: ${opts.branch}` });
      return makeFailure(`Invalid git branch name: '${opts.branch}'.`);
    }
    gitBranch = validatedBranch;
  } else {
    return makeFailure(
      `Unable to determine automated clean update method for current installation. Reinstall with npm install -g ${NPM_PACKAGE_NAME} or the Git source installer.`
    );
  }

  const pushPlannedSteps = () => {
    if (installMode === 'git') {
      steps.push(
        { step: 'git-fetch', status: 'skipped', detail: 'Would run: git fetch --all --prune' },
        { step: 'git-verify-remote', status: 'skipped', detail: `Would run: git rev-parse --verify origin/${gitBranch}` },
        { step: 'git-reset', status: 'skipped', detail: `Would run: git reset --hard origin/${gitBranch}` },
        { step: 'git-clean', status: 'skipped', detail: 'Would run: git clean -fdx (deletes untracked & ignored files in code dir)' },
        { step: 'install-deps', status: 'skipped', detail: `Would run: ${gitPm} install` },
        { step: 'build', status: 'skipped', detail: `Would run: ${gitPm} run build` }
      );
    } else if (installMode === 'npm-global') {
      steps.push(
        { step: 'npm-uninstall', status: 'skipped', detail: `Would run: npm uninstall -g ${NPM_PACKAGE_NAME}` },
        { step: 'sweep-package-dir', status: 'skipped', detail: `Would remove leftover ${targetCodePath} (verified outside user data)` },
        { step: 'npm-install', status: 'skipped', detail: `Would run: npm install -g ${NPM_PACKAGE_NAME}@${npmVersion} --force` }
      );
    } else if (installMode === 'git-global') {
      steps.push(
        { step: 'remove-code-dir', status: 'skipped', detail: `Would delete ${targetCodePath} (verified outside user data)` },
        { step: 'git-clone', status: 'skipped', detail: `Would run: git clone --depth 1 -b ${gitBranch} ${GIT_REPO_URL.replace(/^git\+/, '')} ${targetCodePath}` },
        { step: 'install-deps', status: 'skipped', detail: 'Would run: pnpm/npm install' },
        { step: 'build', status: 'skipped', detail: 'Would run: pnpm/npm run build' },
        { step: 'link-harness', status: 'skipped', detail: 'Would run: npm link [--workspace=ryuis-brain]' }
      );
    }
    if (opts.syncHome !== false) {
      steps.push({
        step: 'sync-home',
        status: 'skipped',
        detail: `Would non-destructively merge built-in defaults into ${userHome} (preserving custom settings & data)`,
      });
    }
  };

  // 3. Dry-run preview (never mutates filesystem or git state).
  if (dryRun) {
    pushPlannedSteps();
    return {
      clean: true,
      success: true,
      installMode,
      previousVersion,
      newVersion: previousVersion,
      dryRun: true,
      dirtyWorkingTree,
      steps,
      gatewayRestarted: false,
      restartRequired: false,
      targetCodePath,
      preservedPaths,
    };
  }

  // 4. Explicit confirmation gate (fail closed).
  if (opts.confirm !== true) {
    pushPlannedSteps();
    return makeFailure(
      'Clean update requires explicit confirmation (confirm: true / --confirm). All harness code inside targetCodePath will be deleted and freshly reinstalled; user data and memories remain preserved.',
      { confirmationRequired: true, dirtyWorkingTree }
    );
  }

  if (installMode === 'git' && dirtyWorkingTree && !opts.force) {
    steps.push({
      step: 'git-dirty-guard',
      status: 'failed',
      detail: 'Uncommitted local changes exist in target code repository.',
    });
    return makeFailure(
      'Uncommitted local changes detected. Pass --force (force: true) to discard them during clean update.',
      { dirtyWorkingTree }
    );
  }

  ctx.setApplying(true);
  try {
    if (installMode === 'git') {
      const commands: Array<[string, string, string[], number]> = [
        ['git-fetch', 'git', ['fetch', '--all', '--prune'], 60_000],
        ['git-verify-remote', 'git', ['rev-parse', '--verify', `origin/${gitBranch}`], 10_000],
        ['git-reset', 'git', ['reset', '--hard', `origin/${gitBranch}`], 30_000],
        ['git-clean', 'git', ['clean', '-fdx'], 60_000],
        ['install-deps', gitPm, ['install'], 240_000],
        ['build', gitPm, ['run', 'build'], 240_000],
      ];
      for (const [stepName, cmd, args, timeoutMs] of commands) {
        const res = await ctx.runCmd(cmd, args, { cwd: targetCodePath, timeoutMs });
        if (res.exitCode !== 0) {
          const detail = res.stderr.trim() || res.stdout.trim();
          steps.push({ step: stepName, status: 'failed', detail });
          return makeFailure(`${cmd} ${args.join(' ')} failed: ${detail}${lockTip(detail)}`, {
            dirtyWorkingTree,
          });
        }
        steps.push({ step: stepName, status: 'ok', detail: `${cmd} ${args.join(' ')}` });
      }
      pkgRoot = resolveBrainWorkspaceLayout(targetCodePath).packageRoot;
    } else if (installMode === 'npm-global') {
      const unRes = await ctx.runCmd('npm', ['uninstall', '-g', NPM_PACKAGE_NAME], {
        cwd: os.homedir(),
        timeoutMs: 120_000,
      });
      if (unRes.exitCode !== 0) {
        const detail = unRes.stderr.trim() || unRes.stdout.trim();
        steps.push({ step: 'npm-uninstall', status: 'failed', detail });
        return makeFailure(`npm uninstall -g ${NPM_PACKAGE_NAME} failed: ${detail}${lockTip(detail)}`);
      }
      steps.push({ step: 'npm-uninstall', status: 'ok', detail: NPM_PACKAGE_NAME });

      // Best-effort sweep of leftover package directory strictly when named ryuis-brain and outside user data.
      if (
        fs.existsSync(targetCodePath) &&
        path.basename(targetCodePath).toLowerCase() === NPM_PACKAGE_NAME
      ) {
        assertUserDataOutsideTarget(targetCodePath, userHome, dataDir);
        try {
          fs.rmSync(targetCodePath, { recursive: true, force: true });
          steps.push({ step: 'sweep-package-dir', status: 'ok', detail: `Removed leftover ${targetCodePath}` });
        } catch (rmErr: any) {
          steps.push({
            step: 'sweep-package-dir',
            status: 'skipped',
            detail: `Best-effort sweep skipped: ${rmErr?.message || rmErr}`,
          });
        }
      } else {
        steps.push({ step: 'sweep-package-dir', status: 'skipped', detail: 'No leftover package directory found' });
      }

      const target = `${NPM_PACKAGE_NAME}@${npmVersion}`;
      const inRes = await ctx.runCmd('npm', ['install', '-g', target, '--force'], {
        cwd: os.homedir(),
        timeoutMs: 240_000,
      });
      if (inRes.exitCode !== 0) {
        const detail = inRes.stderr.trim() || inRes.stdout.trim();
        steps.push({ step: 'npm-install', status: 'failed', detail });
        return makeFailure(`npm install -g ${target} --force failed: ${detail}${lockTip(detail)}`);
      }
      steps.push({ step: 'npm-install', status: 'ok', detail: target });
    } else if (installMode === 'git-global') {
      if (fs.existsSync(targetCodePath)) {
        assertUserDataOutsideTarget(targetCodePath, userHome, dataDir);
        fs.rmSync(targetCodePath, { recursive: true, force: true });
        steps.push({ step: 'remove-code-dir', status: 'ok', detail: `Removed ${targetCodePath}` });
      } else {
        steps.push({ step: 'remove-code-dir', status: 'skipped', detail: `Not present: ${targetCodePath}` });
      }

      ensureDir(path.dirname(targetCodePath));
      const cloneUrl = GIT_REPO_URL.replace(/^git\+/, '');
      const cloneRes = await ctx.runCmd(
        'git',
        ['clone', '--depth', '1', '-b', gitBranch, cloneUrl, targetCodePath],
        { cwd: path.dirname(targetCodePath), timeoutMs: 180_000 }
      );
      if (cloneRes.exitCode !== 0) {
        const detail = cloneRes.stderr.trim() || cloneRes.stdout.trim();
        steps.push({ step: 'git-clone', status: 'failed', detail });
        return makeFailure(`git clone failed: ${detail}`);
      }
      steps.push({ step: 'git-clone', status: 'ok', detail: `${cloneUrl}#${gitBranch}` });

      const sourceLayout = resolveBrainWorkspaceLayout(targetCodePath);
      pkgRoot = sourceLayout.packageRoot;
      if (!fs.existsSync(path.join(pkgRoot, 'package.json'))) {
        return makeFailure('Cloned Brain package.json was not found.');
      }

      const pmCheck = await ctx.runCmd('pnpm', ['--version'], { cwd: targetCodePath, timeoutMs: 5000 });
      const pm = pmCheck.exitCode === 0 ? 'pnpm' : 'npm';
      const postClone: Array<[string, string, string[]]> = [
        ['install-deps', pm, ['install']],
        ['build', pm, ['run', 'build']],
        ['link-harness', 'npm', sourceLayout.isWorkspace ? ['link', '--workspace=ryuis-brain'] : ['link']],
      ];
      for (const [stepName, cmd, args] of postClone) {
        const res = await ctx.runCmd(cmd, args, { cwd: targetCodePath, timeoutMs: 240_000 });
        if (res.exitCode !== 0) {
          const detail = res.stderr.trim() || res.stdout.trim();
          steps.push({ step: stepName, status: 'failed', detail });
          return makeFailure(`${cmd} ${args.join(' ')} failed: ${detail}${lockTip(detail)}`);
        }
        steps.push({ step: stepName, status: 'ok', detail: `${cmd} ${args.join(' ')}` });
      }
    }

    let homeSync: HomeSyncResult | undefined;
    if (opts.syncHome !== false) {
      homeSync = ctx.syncUserHomeAssets({
        packageRoot: pkgRoot,
        overwriteBuiltins: opts.overwriteBuiltins,
      });
      steps.push({ step: 'sync-home', status: 'ok', detail: homeSync.summary });
      await ctx.hotReloadRuntime();
    } else {
      steps.push({ step: 'sync-home', status: 'skipped', detail: 'Disabled via --no-sync' });
    }

    const newVersion = readPackageVersion(pkgRoot);
    ctx.writeCache({
      currentVersion: newVersion,
      latestVersion: newVersion,
      updateAvailable: false,
      installMode,
      source: installMode === 'git' ? 'git-remote' : 'npm-registry',
      checkedAt: new Date(ctx.nowMs()).toISOString(),
      fromCache: false,
    });

    let gatewayRestarted = false;
    if (opts.restartGateway) {
      if (ctx.isGatewayRunning()) {
        const gwScript = path.join(pkgRoot, 'scripts', 'run_gateway.js');
        if (fs.existsSync(gwScript)) {
          const gwRes = await ctx.runCmd(process.execPath, [gwScript, 'restart', '--no-elevate'], {
            cwd: pkgRoot,
            timeoutMs: 45_000,
          });
          gatewayRestarted = gwRes.exitCode === 0;
          steps.push({
            step: 'restart-gateway',
            status: gatewayRestarted ? 'ok' : 'failed',
            detail: gatewayRestarted
              ? 'Gateway restarted'
              : gwRes.stderr.trim() || gwRes.stdout.trim() || 'Restart was not confirmed.',
          });
        }
      } else {
        steps.push({
          step: 'restart-gateway',
          status: 'skipped',
          detail: 'Gateway daemon is not currently running',
        });
      }
    }

    let dependencyReport: RuntimeDependencyReport | undefined;
    if (!ctx.deps.exec) {
      try {
        dependencyReport = inspectRuntimeDependencies({
          packageRoot: pkgRoot,
          installMode,
          userHome,
        });
        const missingOptCount = dependencyReport.optional.filter(
          (i) => i.id !== 'local-stt-venv' && i.status !== 'ok'
        ).length;
        steps.push({
          step: 'verify-runtime-deps',
          status: dependencyReport.hasCoreFailures ? 'failed' : 'ok',
          detail: dependencyReport.hasCoreFailures
            ? 'Core runtime requirement mismatch — run brain doctor'
            : missingOptCount > 0
            ? `Core OK (${missingOptCount} optional runtime(s) not installed)`
            : 'Core & optional runtimes OK',
        });
      } catch (depErr: any) {
        logger.debug(`[Updater] Post-clean dependency check skipped: ${depErr?.message || depErr}`);
      }
    }

    return {
      clean: true,
      success: true,
      installMode,
      previousVersion,
      newVersion,
      dryRun: false,
      dirtyWorkingTree,
      steps,
      homeSync,
      dependencyReport,
      gatewayRestarted,
      restartRequired: true,
      targetCodePath,
      preservedPaths,
    };
  } finally {
    ctx.setApplying(false);
  }
}
