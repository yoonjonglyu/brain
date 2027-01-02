// src/infra/updater.ts
// Brain Self-Update & Safe ~/.brain Config/Profile Sync Engine (Zero External Dependencies)

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';
import PATHS, { isTestEnvironment } from './paths.js';
import { readJson, writeJsonAtomic } from './fs-utils.js';
import { PACKAGE_VERSION } from './version.js';
import logger from './log/index.js';
import {
  type InstallMode,
  compareSemver,
  readPackageVersion,
  detectInstallMode,
  mergeModelsJson,
  mergePolicyJson,
} from './updater-helpers.js';
import {
  UPDATE_CACHE_TTL_MS,
  type ApplyUpdateOptions,
  type ApplyUpdateResult,
  type CheckUpdateOptions,
  type CleanUpdateOptions,
  type CleanUpdateResult,
  type ExecResult,
  type HomeSyncOptions,
  type HomeSyncResult,
  type JsonFetchResult,
  type UpdateCheckResult,
  type UpdaterApplyContext,
  type UpdaterCheckContext,
  type UpdaterDeps,
  type UpdaterRuntimeHooks,
} from './updater-types.js';
import { syncUserHomeAssetsImpl } from './updater-home-sync.js';
import { checkForUpdateImpl } from './updater-check.js';
import { applyUpdateImpl } from './updater-apply.js';
import {
  cleanUpdateImpl,
  assertUserDataOutsideTarget,
  isPathInside,
} from './updater-clean.js';

export * from './updater-types.js';
export {
  type InstallMode,
  compareSemver,
  readPackageVersion,
  detectInstallMode,
  mergeModelsJson,
  mergePolicyJson,
  isPathInside,
  assertUserDataOutsideTarget,
};

const _updaterHooks: UpdaterRuntimeHooks = {};

export function registerUpdaterHooks(hooks: Partial<UpdaterRuntimeHooks>): void {
  Object.assign(_updaterHooks, hooks);
}

function defaultExec(
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number } = {}
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const isPackageMgr = cmd === 'npm' || cmd === 'pnpm';
    const file = isWin && isPackageMgr ? process.env.ComSpec || 'cmd.exe' : cmd;
    const finalArgs = isWin && isPackageMgr ? ['/d', '/s', '/c', cmd, ...args] : args;

    execFile(
      file,
      finalArgs,
      {
        cwd: opts.cwd,
        timeout: opts.timeoutMs ?? 60_000,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const exitCode =
          error === null
            ? 0
            : typeof (error as any).code === 'number'
            ? (error as any).code
            : 1;
        resolve({
          stdout: String(stdout || ''),
          stderr: String(stderr || (error && error.message) || ''),
          exitCode,
        });
      }
    );
  });
}

async function defaultFetchJson(
  targetUrl: string,
  timeoutMs: number = 4500
): Promise<JsonFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': `ryuis-brain/${PACKAGE_VERSION}`,
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export class BrainUpdater {
  private deps: UpdaterDeps;
  private _applying: boolean = false;

  constructor(deps: UpdaterDeps = {}) {
    this.deps = deps;
  }

  private get hasCustomDeps(): boolean {
    return Boolean(this.deps.exec || this.deps.fetchJson || this.deps.packageRoot);
  }

  private resolvePackageRoot(): string {
    return resolveBrainWorkspaceLayout(this.deps.packageRoot || PATHS.packageRoot).packageRoot;
  }

  private resolveUserHome(override?: string): string {
    if (override) return path.resolve(override);
    if (this.deps.userHome) return path.resolve(this.deps.userHome);
    if (isTestEnvironment()) return PATHS.brain;
    return PATHS.userHome;
  }

  private resolveDataDir(): string {
    if (this.deps.dataDir) return path.resolve(this.deps.dataDir);
    if (this.deps.userHome) return path.join(path.resolve(this.deps.userHome), 'data');
    return PATHS.data;
  }

  private getCachePath(): string {
    return path.join(this.resolveDataDir(), 'update-check.json');
  }

  private nowMs(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private async runCmd(
    cmd: string,
    args: string[],
    opts?: { cwd?: string; timeoutMs?: number }
  ): Promise<ExecResult> {
    const fn = this.deps.exec || defaultExec;
    return fn(cmd, args, opts);
  }

  private async getJson(url: string, timeoutMs?: number): Promise<JsonFetchResult> {
    const fn = this.deps.fetchJson || defaultFetchJson;
    return fn(url, timeoutMs);
  }

  public isApplying(): boolean {
    return this._applying;
  }

  public getCurrentVersion(): string {
    return readPackageVersion(this.resolvePackageRoot());
  }

  public detectInstallMode(): InstallMode {
    return detectInstallMode(this.resolvePackageRoot());
  }

  public isUpdateCheckDisabled(allowNetworkInTest?: boolean): boolean {
    const disabledFlag = String(process.env.BRAIN_DISABLE_UPDATE_CHECK || '').toLowerCase();
    if (disabledFlag === '1' || disabledFlag === 'true') return true;
    const allowInTest = allowNetworkInTest ?? this.deps.allowNetworkInTest ?? false;
    if (isTestEnvironment() && !this.hasCustomDeps && !allowInTest) {
      return true;
    }
    return false;
  }

  public readCachedCheck(ttlMs: number = UPDATE_CACHE_TTL_MS): UpdateCheckResult | null {
    const cachePath = this.getCachePath();
    const cached = readJson<UpdateCheckResult>(cachePath);
    if (!cached || typeof cached.checkedAt !== 'string') return null;

    if (cached.currentVersion !== this.getCurrentVersion()) {
      return null;
    }

    const checkedTs = Date.parse(cached.checkedAt);
    if (!Number.isFinite(checkedTs)) return null;
    if (this.nowMs() - checkedTs >= ttlMs) {
      return null;
    }

    return cached;
  }

  public getStartupNoticeSync(): UpdateCheckResult | null {
    if (this.isUpdateCheckDisabled()) return null;
    const cached = this.readCachedCheck();
    if (!cached || !cached.updateAvailable) return null;
    return { ...cached, fromCache: true };
  }

  public triggerBackgroundCheck(): void {
    if (this.isUpdateCheckDisabled()) return;
    if (this.readCachedCheck()) return;
    void this.checkForUpdateAsync().catch((err: any) => {
      logger.debug(`[Updater] Background check failed: ${err?.message || err}`);
    });
  }

  private writeCache(result: UpdateCheckResult): void {
    if (result.error || result.source === 'none') return;
    try {
      writeJsonAtomic(this.getCachePath(), { ...result, fromCache: false });
    } catch (_) {}
  }

  private _checkCtx(): UpdaterCheckContext {
    return {
      resolvePackageRoot: () => this.resolvePackageRoot(),
      getCurrentVersion: () => this.getCurrentVersion(),
      isUpdateCheckDisabled: (a) => this.isUpdateCheckDisabled(a),
      readCachedCheck: (t) => this.readCachedCheck(t),
      writeCache: (r) => this.writeCache(r),
      nowMs: () => this.nowMs(),
      runCmd: (c, a, o) => this.runCmd(c, a, o),
      getJson: (u, t) => this.getJson(u, t),
    };
  }

  public async checkForUpdateAsync(opts: CheckUpdateOptions = {}): Promise<UpdateCheckResult> {
    return checkForUpdateImpl(this._checkCtx(), opts);
  }

  public syncUserHomeAssets(opts: HomeSyncOptions = {}): HomeSyncResult {
    const pkgRoot = path.resolve(opts.packageRoot || this.resolvePackageRoot());
    const userHome = this.resolveUserHome(opts.userHome);
    return syncUserHomeAssetsImpl(pkgRoot, userHome, opts);
  }

  public isGatewayRunning(): boolean {
    try {
      const pidFile = path.join(PATHS.gateway, 'gateway.pid');
      if (!fs.existsSync(pidFile)) return false;
      const pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      if (!Number.isFinite(pid) || pid <= 0) return false;
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private async hotReloadRuntime(): Promise<void> {
    if (this.deps.packageRoot) return; // Avoid mutating global singleton state during isolated unit tests
    try {
      const { default: configManager } = await import('./config/index.js');
      configManager.reloadSettings();
      if (_updaterHooks.reloadRuntime) {
        await _updaterHooks.reloadRuntime();
      }
    } catch (err: any) {
      logger.debug(`[Updater] In-process hot-reload skipped: ${err?.message || err}`);
    }
  }

  private _applyCtx(): UpdaterApplyContext {
    return {
      deps: this.deps,
      getApplying: () => this._applying,
      setApplying: (v) => { this._applying = v; },
      getUpdaterHooks: () => _updaterHooks,
      resolvePackageRoot: () => this.resolvePackageRoot(),
      resolveUserHome: (o) => this.resolveUserHome(o),
      resolveDataDir: () => this.resolveDataDir(),
      nowMs: () => this.nowMs(),
      runCmd: (c, a, o) => this.runCmd(c, a, o),
      syncUserHomeAssets: (o) => this.syncUserHomeAssets(o),
      hotReloadRuntime: () => this.hotReloadRuntime(),
      writeCache: (r) => this.writeCache(r),
      isGatewayRunning: () => this.isGatewayRunning(),
    };
  }

  public async applyUpdateAsync(opts: ApplyUpdateOptions = {}): Promise<ApplyUpdateResult> {
    return applyUpdateImpl(this._applyCtx(), opts);
  }

  public async cleanUpdateAsync(opts: CleanUpdateOptions = {}): Promise<CleanUpdateResult> {
    return cleanUpdateImpl(this._applyCtx(), opts);
  }
}

export const brainUpdater = new BrainUpdater();
export default brainUpdater;
