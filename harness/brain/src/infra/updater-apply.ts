// src/infra/updater-apply.ts
// Git, git-global migration, and npm-global update application engine for BrainUpdater

import fs from 'fs';
import path from 'path';
import os from 'node:os';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';
import { isTestEnvironment } from './paths.js';
import { ensureDir } from './fs-utils.js';
import logger from './log/index.js';
import { inspectRuntimeDependencies, type RuntimeDependencyReport } from './runtime-deps.js';
import { detectInstallMode, readPackageVersion } from './updater-helpers.js';
import {
  GIT_REPO_URL,
  NPM_PACKAGE_NAME,
  type ApplyUpdateOptions,
  type ApplyUpdateResult,
  type HomeSyncResult,
  type UpdaterApplyContext,
  type UpdateStep,
} from './updater-types.js';

export async function applyUpdateImpl(
  ctx: UpdaterApplyContext,
  opts: ApplyUpdateOptions = {}
): Promise<ApplyUpdateResult> {
  let pkgRoot = ctx.resolvePackageRoot();
  const layout = resolveBrainWorkspaceLayout(pkgRoot);
  const repoRoot = layout.repoRoot;
  const installMode = detectInstallMode(pkgRoot);
  const previousVersion = readPackageVersion(pkgRoot);
  const dryRun = opts.dryRun === true;
  const steps: UpdateStep[] = [];
  const hooks = ctx.getUpdaterHooks();

  if (ctx.getApplying()) {
    return {
      success: false,
      installMode,
      previousVersion,
      newVersion: previousVersion,
      dryRun,
      steps,
      gatewayRestarted: false,
      restartRequired: false,
      error: 'An update is already in progress.',
    };
  }

  ctx.setApplying(true);
  let stashed = false;

  try {
    if (installMode === 'git') {
      const statusRes = await ctx.runCmd('git', ['status', '--porcelain'], {
        cwd: repoRoot,
        timeoutMs: 5000,
      });
      const dirty = statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0;

      if (dirty && !opts.stash && !dryRun) {
        steps.push({
          step: 'git-status',
          status: 'failed',
          detail: 'Working tree has uncommitted changes.',
        });
        return {
          success: false,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
          error: 'Uncommitted local changes detected. Commit/stash them first or pass --stash.',
        };
      }

      const branchRes = await ctx.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: repoRoot,
        timeoutMs: 4000,
      });
      const branch =
        branchRes.exitCode === 0 && branchRes.stdout.trim() && branchRes.stdout.trim() !== 'HEAD'
          ? branchRes.stdout.trim()
          : 'main';

      const hasPnpmLock = fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml'));
      let pm: 'pnpm' | 'npm' = 'npm';
      if (hasPnpmLock) {
        const pnpmCheck = await ctx.runCmd('pnpm', ['--version'], {
          cwd: repoRoot,
          timeoutMs: 5000,
        });
        if (pnpmCheck.exitCode === 0) pm = 'pnpm';
      }

      if (dryRun) {
        steps.push({
          step: 'git-status',
          status: 'skipped',
          detail: dirty ? 'Dirty working tree detected (dry-run)' : 'Clean working tree',
        });
        if (dirty && opts.stash) {
          steps.push({ step: 'git-stash', status: 'skipped', detail: 'Would stash local edits' });
        }
        steps.push({
          step: 'git-pull',
          status: 'skipped',
          detail: `Would run: git pull --ff-only origin ${branch}`,
        });
        steps.push({
          step: 'install-deps',
          status: 'skipped',
          detail: `Would run: ${pm} install`,
        });
        steps.push({
          step: 'build',
          status: 'skipped',
          detail: `Would run: ${pm} run build`,
        });
        if (opts.syncHome !== false) {
          steps.push({
            step: 'sync-home',
            status: 'skipped',
            detail: `Would merge config/models.json, harness-policy.json & profiles into ${ctx.resolveUserHome()}`,
          });
        }
        return {
          success: true,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun: true,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
        };
      }

      if (dirty && opts.stash) {
        const stashMsg = `brain-update-${ctx.nowMs()}`;
        const stashRes = await ctx.runCmd('git', ['stash', 'push', '-u', '-m', stashMsg], {
          cwd: repoRoot,
          timeoutMs: 15_000,
        });
        if (stashRes.exitCode !== 0) {
          steps.push({
            step: 'git-stash',
            status: 'failed',
            detail: stashRes.stderr.trim() || stashRes.stdout.trim(),
          });
          return {
            success: false,
            installMode,
            previousVersion,
            newVersion: previousVersion,
            dryRun,
            steps,
            gatewayRestarted: false,
            restartRequired: false,
            error: `git stash failed: ${stashRes.stderr.trim() || stashRes.stdout.trim()}`,
          };
        }
        stashed = true;
        steps.push({ step: 'git-stash', status: 'ok', detail: stashMsg });
      }

      const pullRes = await ctx.runCmd('git', ['pull', '--ff-only', 'origin', branch], {
        cwd: repoRoot,
        timeoutMs: 60_000,
      });
      if (pullRes.exitCode !== 0) {
        let reconciledOk = false;
        if (!ctx.deps.exec && !isTestEnvironment() && hooks.reconcileRsiAfterPull) {
          try {
            const recOutcome = await hooks.reconcileRsiAfterPull({
              pkgRoot,
              repoRoot,
              branch,
              runGit: (args, runOpts) => ctx.runCmd('git', args, runOpts),
            });
            if (recOutcome.attempted) {
              reconciledOk = recOutcome.success;
              steps.push({
                step: 'rsi-reconcile',
                status: recOutcome.success ? 'ok' : 'failed',
                detail: recOutcome.detail || '',
              });
            }
          } catch (recErr: any) {
            steps.push({
              step: 'rsi-reconcile',
              status: 'failed',
              detail: recErr?.message || String(recErr),
            });
          }
        }

        if (!reconciledOk) {
          const detail = pullRes.stderr.trim() || pullRes.stdout.trim();
          steps.push({ step: 'git-pull', status: 'failed', detail });
          if (stashed) {
            await ctx.runCmd('git', ['stash', 'pop'], { cwd: repoRoot, timeoutMs: 10_000 });
          }
          return {
            success: false,
            installMode,
            previousVersion,
            newVersion: previousVersion,
            dryRun,
            steps,
            gatewayRestarted: false,
            restartRequired: false,
            error: `git pull failed: ${detail}`,
          };
        }
      } else {
        steps.push({
          step: 'git-pull',
          status: 'ok',
          detail: pullRes.stdout.trim().split('\n').slice(-1)[0] || `origin/${branch}`,
        });
      }

      // A fast-forward may move the harness from the legacy root into the workspace.
      pkgRoot = resolveBrainWorkspaceLayout(repoRoot).packageRoot;
      const installRes = await ctx.runCmd(pm, ['install'], {
        cwd: repoRoot,
        timeoutMs: 180_000,
      });
      if (installRes.exitCode !== 0) {
        const detail = installRes.stderr.trim() || installRes.stdout.trim();
        const lockHint = /ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR|EPERM|EBUSY|unlink/i.test(detail)
          ? ' (Tip: stop the live gateway first with `brain gateway stop` to release native addon locks on Windows.)'
          : '';
        steps.push({ step: 'install-deps', status: 'failed', detail });
        return {
          success: false,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
          error: `${pm} install failed: ${detail}${lockHint}`,
        };
      }
      steps.push({ step: 'install-deps', status: 'ok', detail: `${pm} install` });

      const buildRes = await ctx.runCmd(pm, ['run', 'build'], {
        cwd: repoRoot,
        timeoutMs: 180_000,
      });
      if (buildRes.exitCode !== 0) {
        const detail = buildRes.stderr.trim() || buildRes.stdout.trim();
        steps.push({ step: 'build', status: 'failed', detail });
        return {
          success: false,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
          error: `${pm} run build failed: ${detail}`,
        };
      }
      steps.push({ step: 'build', status: 'ok', detail: `${pm} run build` });

      if (stashed) {
        const popRes = await ctx.runCmd('git', ['stash', 'pop'], {
          cwd: repoRoot,
          timeoutMs: 15_000,
        });
        if (popRes.exitCode !== 0) {
          steps.push({
            step: 'git-stash-pop',
            status: 'failed',
            detail: `Conflict while restoring stash; inspect with 'git stash list' (${popRes.stderr.trim()})`,
          });
        } else {
          steps.push({ step: 'git-stash-pop', status: 'ok', detail: 'Restored local stash' });
        }
      }
    } else if (installMode === 'git-global') {
      // npm cannot install a nested workspace package directly from a Git URL.
      // Migrate legacy Git-global installs to a retained source checkout, never overwrite one.
      const sourceRoot = path.resolve(
        ctx.deps.gitSourceRoot || process.env.BRAIN_SOURCE_DIR || path.join(os.homedir(), '.brain-source', 'brain')
      );
      const failure = (error: string): ApplyUpdateResult => ({
        success: false,
        installMode,
        previousVersion,
        newVersion: previousVersion,
        dryRun,
        steps,
        gatewayRestarted: false,
        restartRequired: false,
        error,
      });
      if (dryRun) {
        steps.push({
          step: 'git-source-migration',
          status: 'skipped',
          detail: `Would clone Brain into ${sourceRoot}, build and link only ryuis-brain; existing data stays unchanged.`,
        });
        return {
          success: true,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
        };
      }
      if (fs.existsSync(sourceRoot)) {
        return failure(
          `Git source checkout already exists at ${sourceRoot}. Update it manually with the source installer; it will not be overwritten.`
        );
      }
      ensureDir(path.dirname(sourceRoot));
      const clone = await ctx.runCmd('git', ['clone', GIT_REPO_URL.replace(/^git\+/, ''), sourceRoot], {
        cwd: path.dirname(sourceRoot),
        timeoutMs: 120_000,
      });
      if (clone.exitCode !== 0) return failure(`Git source clone failed: ${clone.stderr || clone.stdout}`);
      const sourceLayout = resolveBrainWorkspaceLayout(sourceRoot);
      pkgRoot = sourceLayout.packageRoot;
      if (!fs.existsSync(path.join(pkgRoot, 'package.json'))) return failure('Cloned Brain package was not found.');
      steps.push({ step: 'git-source-migration', status: 'ok', detail: sourceRoot });
      const pmCheck = await ctx.runCmd('pnpm', ['--version'], { cwd: sourceRoot, timeoutMs: 5000 });
      const pm = pmCheck.exitCode === 0 ? 'pnpm' : 'npm';
      for (const [name, cmd, args, cwd] of [
        ['install-deps', pm, ['install'], sourceRoot],
        ['build', pm, ['run', 'build'], sourceRoot],
        ['link-harness', 'npm', sourceLayout.isWorkspace ? ['link', '--workspace=ryuis-brain'] : ['link'], sourceRoot],
      ] as Array<[string, string, string[], string]>) {
        const result = await ctx.runCmd(cmd, args, { cwd, timeoutMs: 240_000 });
        if (result.exitCode !== 0) {
          steps.push({ step: name, status: 'failed', detail: result.stderr || result.stdout });
          return failure(`${cmd} ${args.join(' ')} failed; source checkout preserved at ${sourceRoot}.`);
        }
        steps.push({ step: name, status: 'ok', detail: `${cmd} ${args.join(' ')}` });
      }
    } else if (installMode === 'npm-global') {
      const target = `${NPM_PACKAGE_NAME}@latest`;
      if (dryRun) {
        steps.push({
          step: 'npm-global-install',
          status: 'skipped',
          detail: `Would run: npm install -g ${target}`,
        });
        if (opts.syncHome !== false) {
          steps.push({
            step: 'sync-home',
            status: 'skipped',
            detail: `Would merge config & profiles into ${ctx.resolveUserHome()}`,
          });
        }
        return {
          success: true,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun: true,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
        };
      }

      const npmRes = await ctx.runCmd('npm', ['install', '-g', target], {
        cwd: pkgRoot,
        timeoutMs: 240_000,
      });
      if (npmRes.exitCode !== 0) {
        const detail = npmRes.stderr.trim() || npmRes.stdout.trim();
        const lockHint = /ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR|EPERM|EBUSY|unlink/i.test(detail)
          ? ' (Tip: stop the live gateway first with `brain gateway stop` to release native addon locks on Windows.)'
          : '';
        steps.push({ step: 'npm-global-install', status: 'failed', detail });
        return {
          success: false,
          installMode,
          previousVersion,
          newVersion: previousVersion,
          dryRun,
          steps,
          gatewayRestarted: false,
          restartRequired: false,
          error: `npm install -g ${target} failed: ${detail}${lockHint}`,
        };
      }
      steps.push({ step: 'npm-global-install', status: 'ok', detail: target });
    } else {
      return {
        success: false,
        installMode,
        previousVersion,
        newVersion: previousVersion,
        dryRun,
        steps,
        gatewayRestarted: false,
        restartRequired: false,
        error: `Unable to determine automated update method for current installation. Reinstall with npm install -g ${NPM_PACKAGE_NAME} or the Git source installer.`,
      };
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
            detail: gatewayRestarted ? 'Gateway restarted' : gwRes.stderr.trim() || gwRes.stdout.trim() || 'Restart was not confirmed.',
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
          userHome: ctx.resolveUserHome(),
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
        logger.debug(`[Updater] Post-update dependency check skipped: ${depErr?.message || depErr}`);
      }
    }

    return {
      success: true,
      installMode,
      previousVersion,
      newVersion,
      dryRun: false,
      steps,
      homeSync,
      dependencyReport,
      gatewayRestarted,
      restartRequired: true,
    };
  } finally {
    ctx.setApplying(false);
  }
}
