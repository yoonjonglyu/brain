// src/infra/updater-check.ts
// Git remote, npm registry, and GitHub HTTP update checks for BrainUpdater

import { HARNESS_WORKSPACE_PATH } from './workspace-layout.js';
import { compareSemver, detectInstallMode, type InstallMode } from './updater-helpers.js';
import {
  GITHUB_REPO,
  NPM_PACKAGE_NAME,
  UPDATE_CACHE_TTL_MS,
  type CheckUpdateOptions,
  type UpdateCheckResult,
  type UpdaterCheckContext,
} from './updater-types.js';

export async function checkGithubHttpImpl(
  ctx: UpdaterCheckContext,
  currentVersion: string,
  installMode: InstallMode
): Promise<UpdateCheckResult> {
  const nowIso = new Date(ctx.nowMs()).toISOString();
  const base: UpdateCheckResult = {
    currentVersion,
    latestVersion: null,
    updateAvailable: false,
    installMode,
    source: 'github-release',
    checkedAt: nowIso,
    fromCache: false,
  };

  try {
    const rel = await ctx.getJson(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, 4500);
    if (rel.ok && rel.data?.tag_name) {
      const latestVersion = String(rel.data.tag_name).replace(/^v/i, '').trim();
      return {
        ...base,
        latestVersion,
        updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
        source: 'github-release',
        releaseUrl: rel.data.html_url,
        releaseNotes: typeof rel.data.body === 'string' ? rel.data.body.slice(0, 400) : undefined,
      };
    }
  } catch (_) {}

  try {
    let rawPkg = await ctx.getJson(
      `https://raw.githubusercontent.com/${GITHUB_REPO}/main/${HARNESS_WORKSPACE_PATH}/package.json`,
      4500
    );
    if (!rawPkg.ok || typeof rawPkg.data?.version !== 'string') {
      rawPkg = await ctx.getJson(`https://raw.githubusercontent.com/${GITHUB_REPO}/main/package.json`, 4500);
    }
    if (rawPkg.ok && typeof rawPkg.data?.version === 'string') {
      const latestVersion = rawPkg.data.version.trim();
      return {
        ...base,
        latestVersion,
        updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
        source: 'github-raw',
        releaseUrl: `https://github.com/${GITHUB_REPO}`,
      };
    }
    return {
      ...base,
      source: 'github-raw',
      error: `Remote lookup returned HTTP ${rawPkg.status}`,
    };
  } catch (err: any) {
    return {
      ...base,
      source: 'github-raw',
      error: err?.message || 'Failed to reach GitHub',
    };
  }
}

export async function checkForUpdateImpl(
  ctx: UpdaterCheckContext,
  opts: CheckUpdateOptions = {}
): Promise<UpdateCheckResult> {
  const ttlMs = opts.ttlMs ?? UPDATE_CACHE_TTL_MS;
  if (!opts.force) {
    const cached = ctx.readCachedCheck(ttlMs);
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const pkgRoot = ctx.resolvePackageRoot();
  const currentVersion = ctx.getCurrentVersion();
  const installMode = detectInstallMode(pkgRoot);
  const nowIso = new Date(ctx.nowMs()).toISOString();

  if (ctx.isUpdateCheckDisabled(opts.allowNetworkInTest)) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      installMode,
      source: 'none',
      checkedAt: nowIso,
      fromCache: false,
    };
  }

  if (installMode === 'git') {
    const branchRes = await ctx.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: pkgRoot,
      timeoutMs: 4000,
    });
    const gitBranch =
      branchRes.exitCode === 0 && branchRes.stdout.trim() && branchRes.stdout.trim() !== 'HEAD'
        ? branchRes.stdout.trim()
        : 'main';

    const localShaRes = await ctx.runCmd('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: pkgRoot,
      timeoutMs: 4000,
    });
    const localCommit = localShaRes.exitCode === 0 ? localShaRes.stdout.trim() : undefined;

    const statusRes = await ctx.runCmd('git', ['status', '--porcelain'], {
      cwd: pkgRoot,
      timeoutMs: 4000,
    });
    const dirtyWorkingTree = statusRes.exitCode === 0 ? statusRes.stdout.trim().length > 0 : false;

    const fetchRes = await ctx.runCmd('git', ['fetch', '--quiet', 'origin'], {
      cwd: pkgRoot,
      timeoutMs: 8000,
    });

    if (fetchRes.exitCode === 0) {
      const candidates = [`origin/${gitBranch}`, 'origin/main', 'origin/master'];
      let remoteRef: string | null = null;
      for (const candidate of candidates) {
        const verifyRes = await ctx.runCmd('git', ['rev-parse', '--verify', candidate], {
          cwd: pkgRoot,
          timeoutMs: 4000,
        });
        if (verifyRes.exitCode === 0) {
          remoteRef = candidate;
          break;
        }
      }

      if (remoteRef) {
        const remoteShaRes = await ctx.runCmd('git', ['rev-parse', '--short', remoteRef], {
          cwd: pkgRoot,
          timeoutMs: 4000,
        });
        const remoteCommit = remoteShaRes.exitCode === 0 ? remoteShaRes.stdout.trim() : undefined;

        const countRes = await ctx.runCmd(
          'git',
          ['rev-list', '--left-right', '--count', `HEAD...${remoteRef}`],
          { cwd: pkgRoot, timeoutMs: 4000 }
        );
        let aheadCount = 0;
        let behindCount = 0;
        if (countRes.exitCode === 0) {
          const parts = countRes.stdout.trim().split(/\s+/);
          aheadCount = parseInt(parts[0] || '0', 10) || 0;
          behindCount = parseInt(parts[1] || '0', 10) || 0;
        }

        let latestVersion: string | null = currentVersion;
        let showPkgRes = await ctx.runCmd('git', ['show', `${remoteRef}:${HARNESS_WORKSPACE_PATH}/package.json`], {
          cwd: pkgRoot,
          timeoutMs: 4000,
        });
        if (showPkgRes.exitCode !== 0 || !showPkgRes.stdout) {
          showPkgRes = await ctx.runCmd('git', ['show', `${remoteRef}:package.json`], { cwd: pkgRoot, timeoutMs: 4000 });
        }
        if (showPkgRes.exitCode === 0 && showPkgRes.stdout) {
          try {
            const remotePkg = JSON.parse(showPkgRes.stdout);
            if (typeof remotePkg?.version === 'string' && remotePkg.version.trim()) {
              latestVersion = remotePkg.version.trim();
            }
          } catch (_) {}
        }

        const updateAvailable =
          behindCount > 0 || Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);

        const res: UpdateCheckResult = {
          currentVersion,
          latestVersion,
          updateAvailable,
          installMode,
          source: 'git-remote',
          checkedAt: nowIso,
          fromCache: false,
          releaseUrl: `https://github.com/${GITHUB_REPO}`,
          gitBranch,
          localCommit,
          remoteCommit,
          aheadCount,
          behindCount,
          dirtyWorkingTree,
        };
        ctx.writeCache(res);
        return res;
      }
    }

    // Fallback when git fetch fails (offline or no remote tracking ref)
    const ghFallback = await checkGithubHttpImpl(ctx, currentVersion, installMode);
    const mergedFallback: UpdateCheckResult = {
      ...ghFallback,
      gitBranch,
      localCommit,
      dirtyWorkingTree,
      error:
        ghFallback.error && fetchRes.stderr
          ? `git fetch: ${fetchRes.stderr.trim()} | ${ghFallback.error}`
          : ghFallback.error,
    };
    ctx.writeCache(mergedFallback);
    return mergedFallback;
  }

  if (installMode === 'npm-global') {
    try {
      const npmRes = await ctx.getJson(`https://registry.npmjs.org/${NPM_PACKAGE_NAME}/latest`, 4500);
      if (npmRes.ok && typeof npmRes.data?.version === 'string') {
        const latestVersion = npmRes.data.version.trim();
        const res: UpdateCheckResult = {
          currentVersion,
          latestVersion,
          updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
          installMode,
          source: 'npm-registry',
          checkedAt: nowIso,
          fromCache: false,
          releaseUrl: `https://www.npmjs.com/package/${NPM_PACKAGE_NAME}`,
        };
        ctx.writeCache(res);
        return res;
      }
    } catch (_) {}
  }

  const ghRes = await checkGithubHttpImpl(ctx, currentVersion, installMode);
  ctx.writeCache(ghRes);
  return ghRes;
}
