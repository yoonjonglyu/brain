// src/infra/updater.ts
// Brain Self-Update & Safe ~/.brain Config/Profile Sync Engine (Zero External Dependencies)

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import PATHS, { isTestEnvironment } from './paths.js';
import { readJson, writeJsonAtomic, ensureDir, cloneDeep } from './fs-utils.js';
import { PACKAGE_VERSION } from './version.js';
import logger from './log/index.js';

export const UPDATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const GITHUB_REPO = 'yoonjonglyu/brain';
export const NPM_PACKAGE_NAME = 'ryuis-brain';
export const GIT_REPO_URL = 'git+https://github.com/yoonjonglyu/brain.git';

export type InstallMode = 'git' | 'npm-global' | 'git-global' | 'unknown';
export type UpdateSource =
  | 'git-remote'
  | 'npm-registry'
  | 'github-release'
  | 'github-raw'
  | 'cache'
  | 'none';

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  installMode: InstallMode;
  source: UpdateSource;
  checkedAt: string;
  fromCache: boolean;
  releaseUrl?: string;
  releaseNotes?: string;
  gitBranch?: string;
  localCommit?: string;
  remoteCommit?: string;
  behindCount?: number;
  aheadCount?: number;
  dirtyWorkingTree?: boolean;
  error?: string;
}

export interface CheckUpdateOptions {
  force?: boolean;
  ttlMs?: number;
  allowNetworkInTest?: boolean;
}

export interface HomeSyncOptions {
  packageRoot?: string;
  userHome?: string;
  overwriteBuiltins?: boolean;
  createBackup?: boolean;
}

export interface HomeSyncResult {
  userHome: string;
  modelsAdded: string[];
  endpointsAdded: string[];
  presetsUpdated: string[];
  policyFieldsAdded: string[];
  profilesAdded: string[];
  profilesUpdated: string[];
  profilesSkippedCustom: string[];
  backups: string[];
  summary: string;
}

export interface ApplyUpdateOptions {
  stash?: boolean;
  syncHome?: boolean;
  overwriteBuiltins?: boolean;
  restartGateway?: boolean;
  dryRun?: boolean;
}

export type UpdateStepStatus = 'ok' | 'skipped' | 'failed';

export interface UpdateStep {
  step: string;
  status: UpdateStepStatus;
  detail?: string;
}

export interface ApplyUpdateResult {
  success: boolean;
  installMode: InstallMode;
  previousVersion: string;
  newVersion: string;
  dryRun: boolean;
  steps: UpdateStep[];
  homeSync?: HomeSyncResult;
  gatewayRestarted: boolean;
  restartRequired: boolean;
  error?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface JsonFetchResult {
  ok: boolean;
  status: number;
  data: any;
}

export interface UpdaterDeps {
  packageRoot?: string;
  userHome?: string;
  dataDir?: string;
  exec?: (
    cmd: string,
    args: string[],
    opts?: { cwd?: string; timeoutMs?: number }
  ) => Promise<ExecResult>;
  fetchJson?: (url: string, timeoutMs?: number) => Promise<JsonFetchResult>;
  now?: () => number;
  allowNetworkInTest?: boolean;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: Array<string | number>;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = String(raw || '').trim().replace(/^v/i, '').split('+')[0];
  if (!cleaned) return null;
  const dashIdx = cleaned.indexOf('-');
  const core = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
  const preRaw = dashIdx === -1 ? '' : cleaned.slice(dashIdx + 1);
  const parts = core.split('.');
  if (parts.length < 1 || parts.length > 3) return null;
  const nums = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (i < parts.length) {
      if (!/^\d+$/.test(parts[i])) return null;
      nums[i] = parseInt(parts[i], 10);
    }
  }
  const pre: Array<string | number> = preRaw
    ? preRaw.split('.').map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : p))
    : [];
  return { major: nums[0], minor: nums[1], patch: nums[2], pre };
}

/**
 * Compare two SemVer strings (e.g. "2.0.4" vs "v2.1.0-beta.1").
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    const sa = String(a || '').trim().replace(/^v/i, '');
    const sb = String(b || '').trim().replace(/^v/i, '');
    if (sa === sb) return 0;
    return sa < sb ? -1 : 1;
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') {
      return x < y ? -1 : 1;
    }
    if (typeof x === 'number') return -1; // numeric identifiers sort before strings
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function readPackageVersion(packageRoot: string = PATHS.packageRoot): string {
  try {
    const pkgPath = path.join(path.resolve(packageRoot), 'package.json');
    const pkg = readJson<any>(pkgPath);
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch (_) {}
  return PACKAGE_VERSION;
}

export function detectInstallMode(packageRoot: string = PATHS.packageRoot): InstallMode {
  const root = path.resolve(packageRoot);
  if (fs.existsSync(path.join(root, '.git'))) {
    return 'git';
  }

  const pkg = readJson<any>(path.join(root, 'package.json')) || {};
  const sourceMeta = `${pkg._resolved || ''} ${pkg._from || ''}`.toLowerCase();
  if (sourceMeta.includes('github.com') || sourceMeta.includes('git+')) {
    return 'git-global';
  }

  const segments = root.split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase());
  if (segments.includes('node_modules')) {
    return 'npm-global';
  }

  return 'unknown';
}

/**
 * Non-destructively merge package models.json additions into existing user models.json.
 */
export function mergeModelsJson(
  pkgData: Record<string, any>,
  userData: Record<string, any>
): {
  merged: Record<string, any>;
  modelsAdded: string[];
  endpointsAdded: string[];
  presetsUpdated: string[];
  changed: boolean;
} {
  const merged = cloneDeep(userData || {});
  const modelsAdded: string[] = [];
  const endpointsAdded: string[] = [];
  const presetsUpdated: string[] = [];
  let changed = false;

  for (const scalarKey of ['default', 'defaults', 'stages', 'specialized', 'safetyFallbackChain']) {
    if (merged[scalarKey] === undefined && pkgData?.[scalarKey] !== undefined) {
      merged[scalarKey] = cloneDeep(pkgData[scalarKey]);
      changed = true;
    }
  }

  if (!merged.endpoints || typeof merged.endpoints !== 'object') {
    merged.endpoints = {};
  }
  for (const [epKey, epVal] of Object.entries(pkgData?.endpoints || {})) {
    if (!(epKey in merged.endpoints)) {
      merged.endpoints[epKey] = cloneDeep(epVal);
      endpointsAdded.push(epKey);
      changed = true;
    }
  }

  if (!merged.models || typeof merged.models !== 'object') {
    merged.models = {};
  }
  for (const [modelKey, modelVal] of Object.entries(pkgData?.models || {})) {
    if (!(modelKey in merged.models)) {
      merged.models[modelKey] = cloneDeep(modelVal);
      modelsAdded.push(modelKey);
      changed = true;
    }
  }

  for (const listKey of ['presets', 'pipelinePresets'] as const) {
    if (Array.isArray(pkgData?.[listKey])) {
      if (!Array.isArray(merged[listKey])) {
        merged[listKey] = [];
        changed = true;
      }
      const existingIds = new Set(
        merged[listKey].map((item: any) => item?.id).filter((id: any) => typeof id === 'string')
      );
      for (const pkgItem of pkgData[listKey]) {
        if (pkgItem?.id && !existingIds.has(pkgItem.id)) {
          merged[listKey].push(cloneDeep(pkgItem));
          existingIds.add(pkgItem.id);
          presetsUpdated.push(`${listKey}:${pkgItem.id}`);
          changed = true;
        }
      }
    }
  }

  return { merged, modelsAdded, endpointsAdded, presetsUpdated, changed };
}

/**
 * Non-destructively merge package harness-policy.json security defaults into user policy.
 */
export function mergePolicyJson(
  pkgData: Record<string, any>,
  userData: Record<string, any>
): {
  merged: Record<string, any>;
  policyFieldsAdded: string[];
  changed: boolean;
} {
  const merged = cloneDeep(userData || {});
  const policyFieldsAdded: string[] = [];
  let changed = false;

  for (const key of Object.keys(pkgData || {})) {
    if (key === 'version') continue;
    if (merged[key] === undefined) {
      merged[key] = cloneDeep(pkgData[key]);
      policyFieldsAdded.push(key);
      changed = true;
    }
  }

  const pkgForbidden: string[] = Array.isArray(pkgData?.global_security?.forbidden_commands)
    ? pkgData.global_security.forbidden_commands
    : [];
  if (pkgForbidden.length > 0) {
    if (!merged.global_security || typeof merged.global_security !== 'object') {
      merged.global_security = {};
      changed = true;
    }
    if (!Array.isArray(merged.global_security.forbidden_commands)) {
      merged.global_security.forbidden_commands = [];
      changed = true;
    }
    const existingSet = new Set<string>(merged.global_security.forbidden_commands);
    for (const cmd of pkgForbidden) {
      if (!existingSet.has(cmd)) {
        merged.global_security.forbidden_commands.push(cmd);
        existingSet.add(cmd);
        policyFieldsAdded.push(`forbidden_commands:${cmd}`);
        changed = true;
      }
    }
  }

  const pkgRoles = pkgData?.role_guardrail_mapping;
  if (pkgRoles && typeof pkgRoles === 'object') {
    if (!merged.role_guardrail_mapping || typeof merged.role_guardrail_mapping !== 'object') {
      merged.role_guardrail_mapping = {};
      changed = true;
    }
    for (const [role, roleCfg] of Object.entries(pkgRoles)) {
      if (!(role in merged.role_guardrail_mapping)) {
        merged.role_guardrail_mapping[role] = cloneDeep(roleCfg);
        policyFieldsAdded.push(`role:${role}`);
        changed = true;
      }
    }
  }

  if (
    typeof pkgData?.version === 'string' &&
    (!merged.version || compareSemver(pkgData.version, String(merged.version)) > 0)
  ) {
    merged.version = pkgData.version;
    changed = true;
  }

  return { merged, policyFieldsAdded, changed };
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
    return path.resolve(this.deps.packageRoot || PATHS.packageRoot);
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

  /**
   * 0ms synchronous startup check reading the cached update status.
   */
  public getStartupNoticeSync(): UpdateCheckResult | null {
    if (this.isUpdateCheckDisabled()) return null;
    const cached = this.readCachedCheck();
    if (!cached || !cached.updateAvailable) return null;
    return { ...cached, fromCache: true };
  }

  /**
   * Fire-and-forget cache refresh if stale or missing.
   */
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

  private async checkGithubHttp(currentVersion: string, installMode: InstallMode): Promise<UpdateCheckResult> {
    const nowIso = new Date(this.nowMs()).toISOString();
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
      const rel = await this.getJson(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, 4500);
      if (rel.ok && rel.data?.tag_name) {
        const latestVersion = String(rel.data.tag_name).replace(/^v/i, '').trim();
        return {
          ...base,
          latestVersion,
          updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
          source: 'github-release',
          releaseUrl: rel.data.html_url,
          releaseNotes:
            typeof rel.data.body === 'string' ? rel.data.body.slice(0, 400) : undefined,
        };
      }
    } catch (_) {}

    try {
      const rawPkg = await this.getJson(
        `https://raw.githubusercontent.com/${GITHUB_REPO}/main/package.json`,
        4500
      );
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

  public async checkForUpdateAsync(opts: CheckUpdateOptions = {}): Promise<UpdateCheckResult> {
    const ttlMs = opts.ttlMs ?? UPDATE_CACHE_TTL_MS;
    if (!opts.force) {
      const cached = this.readCachedCheck(ttlMs);
      if (cached) {
        return { ...cached, fromCache: true };
      }
    }

    const pkgRoot = this.resolvePackageRoot();
    const currentVersion = this.getCurrentVersion();
    const installMode = detectInstallMode(pkgRoot);
    const nowIso = new Date(this.nowMs()).toISOString();

    if (this.isUpdateCheckDisabled(opts.allowNetworkInTest)) {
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
      const branchRes = await this.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: pkgRoot,
        timeoutMs: 4000,
      });
      const gitBranch =
        branchRes.exitCode === 0 && branchRes.stdout.trim() && branchRes.stdout.trim() !== 'HEAD'
          ? branchRes.stdout.trim()
          : 'main';

      const localShaRes = await this.runCmd('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: pkgRoot,
        timeoutMs: 4000,
      });
      const localCommit = localShaRes.exitCode === 0 ? localShaRes.stdout.trim() : undefined;

      const statusRes = await this.runCmd('git', ['status', '--porcelain'], {
        cwd: pkgRoot,
        timeoutMs: 4000,
      });
      const dirtyWorkingTree = statusRes.exitCode === 0 ? statusRes.stdout.trim().length > 0 : false;

      const fetchRes = await this.runCmd('git', ['fetch', '--quiet', 'origin'], {
        cwd: pkgRoot,
        timeoutMs: 8000,
      });

      if (fetchRes.exitCode === 0) {
        const candidates = [`origin/${gitBranch}`, 'origin/main', 'origin/master'];
        let remoteRef: string | null = null;
        for (const candidate of candidates) {
          const verifyRes = await this.runCmd('git', ['rev-parse', '--verify', candidate], {
            cwd: pkgRoot,
            timeoutMs: 4000,
          });
          if (verifyRes.exitCode === 0) {
            remoteRef = candidate;
            break;
          }
        }

        if (remoteRef) {
          const remoteShaRes = await this.runCmd('git', ['rev-parse', '--short', remoteRef], {
            cwd: pkgRoot,
            timeoutMs: 4000,
          });
          const remoteCommit =
            remoteShaRes.exitCode === 0 ? remoteShaRes.stdout.trim() : undefined;

          const countRes = await this.runCmd(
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
          const showPkgRes = await this.runCmd('git', ['show', `${remoteRef}:package.json`], {
            cwd: pkgRoot,
            timeoutMs: 4000,
          });
          if (showPkgRes.exitCode === 0 && showPkgRes.stdout) {
            try {
              const remotePkg = JSON.parse(showPkgRes.stdout);
              if (typeof remotePkg?.version === 'string' && remotePkg.version.trim()) {
                latestVersion = remotePkg.version.trim();
              }
            } catch (_) {}
          }

          const updateAvailable =
            behindCount > 0 ||
            Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);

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
          this.writeCache(res);
          return res;
        }
      }

      // Fallback when git fetch fails (offline or no remote tracking ref)
      const ghFallback = await this.checkGithubHttp(currentVersion, installMode);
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
      this.writeCache(mergedFallback);
      return mergedFallback;
    }

    if (installMode === 'npm-global') {
      try {
        const npmRes = await this.getJson(
          `https://registry.npmjs.org/${NPM_PACKAGE_NAME}/latest`,
          4500
        );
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
          this.writeCache(res);
          return res;
        }
      } catch (_) {}
    }

    const ghRes = await this.checkGithubHttp(currentVersion, installMode);
    this.writeCache(ghRes);
    return ghRes;
  }

  /**
   * Safely synchronize ~/.brain/config and ~/.brain/profiles from the package defaults
   * without overwriting user customizations or .env secrets.
   */
  public syncUserHomeAssets(opts: HomeSyncOptions = {}): HomeSyncResult {
    const pkgRoot = path.resolve(opts.packageRoot || this.resolvePackageRoot());
    const userHome = this.resolveUserHome(opts.userHome);
    const createBackup = opts.createBackup !== false;
    const overwriteBuiltins = opts.overwriteBuiltins === true;

    const userConfigDir = path.join(userHome, 'config');
    const userProfilesDir = path.join(userHome, 'profiles');
    ensureDir(userHome);
    ensureDir(userConfigDir);
    ensureDir(userProfilesDir);

    const modelsAdded: string[] = [];
    const endpointsAdded: string[] = [];
    const presetsUpdated: string[] = [];
    const policyFieldsAdded: string[] = [];
    const profilesAdded: string[] = [];
    const profilesUpdated: string[] = [];
    const profilesSkippedCustom: string[] = [];
    const backups: string[] = [];

    const backupFile = (targetPath: string) => {
      if (!createBackup || !fs.existsSync(targetPath)) return;
      const bakPath = `${targetPath}.bak`;
      fs.copyFileSync(targetPath, bakPath);
      backups.push(bakPath);
    };

    // 1. config/models.json
    const pkgModelsPath = path.join(pkgRoot, 'config', 'models.json');
    const userModelsPath = path.join(userConfigDir, 'models.json');
    if (fs.existsSync(pkgModelsPath)) {
      const pkgModels = readJson<Record<string, any>>(pkgModelsPath);
      if (pkgModels) {
        if (!fs.existsSync(userModelsPath)) {
          fs.copyFileSync(pkgModelsPath, userModelsPath);
          modelsAdded.push(...Object.keys(pkgModels.models || {}));
          endpointsAdded.push(...Object.keys(pkgModels.endpoints || {}));
        } else {
          const userModels = readJson<Record<string, any>>(userModelsPath);
          if (userModels) {
            const mergedRes = mergeModelsJson(pkgModels, userModels);
            if (mergedRes.changed) {
              backupFile(userModelsPath);
              writeJsonAtomic(userModelsPath, mergedRes.merged);
              modelsAdded.push(...mergedRes.modelsAdded);
              endpointsAdded.push(...mergedRes.endpointsAdded);
              presetsUpdated.push(...mergedRes.presetsUpdated);
            }
          }
        }
      }
    }

    // 2. config/harness-policy.json
    const pkgPolicyPath = path.join(pkgRoot, 'config', 'harness-policy.json');
    const userPolicyPath = path.join(userConfigDir, 'harness-policy.json');
    if (fs.existsSync(pkgPolicyPath)) {
      const pkgPolicy = readJson<Record<string, any>>(pkgPolicyPath);
      if (pkgPolicy) {
        if (!fs.existsSync(userPolicyPath)) {
          fs.copyFileSync(pkgPolicyPath, userPolicyPath);
          policyFieldsAdded.push(...Object.keys(pkgPolicy));
        } else {
          const userPolicy = readJson<Record<string, any>>(userPolicyPath);
          if (userPolicy) {
            const mergedRes = mergePolicyJson(pkgPolicy, userPolicy);
            if (mergedRes.changed) {
              backupFile(userPolicyPath);
              writeJsonAtomic(userPolicyPath, mergedRes.merged);
              policyFieldsAdded.push(...mergedRes.policyFieldsAdded);
            }
          }
        }
      }
    }

    // 3. Built-in profiles (preserve isUserCustom: true unless overwriteBuiltins=true)
    const pkgProfilesDir = path.join(pkgRoot, 'config', 'profiles');
    if (fs.existsSync(pkgProfilesDir)) {
      const files = fs.readdirSync(pkgProfilesDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        const pkgFile = path.join(pkgProfilesDir, file);
        const userFile = path.join(userProfilesDir, file);
        const pkgRaw = fs.readFileSync(pkgFile, 'utf8');
        const pkgProfile = readJson<Record<string, any>>(pkgFile);
        if (!pkgProfile) continue;
        const profileId = String(pkgProfile.profileId || file.replace(/\.json$/, ''));

        if (!fs.existsSync(userFile)) {
          fs.writeFileSync(userFile, pkgRaw, 'utf8');
          profilesAdded.push(profileId);
          continue;
        }

        const userProfile = readJson<Record<string, any>>(userFile);
        if (!userProfile) {
          backupFile(userFile);
          fs.writeFileSync(userFile, pkgRaw, 'utf8');
          profilesUpdated.push(profileId);
          continue;
        }

        if (userProfile.isUserCustom === true && !overwriteBuiltins) {
          if (pkgProfile.memoryPolicy && !userProfile.memoryPolicy) {
            backupFile(userFile);
            const updatedCustom = cloneDeep(userProfile);
            updatedCustom.memoryPolicy = cloneDeep(pkgProfile.memoryPolicy);
            writeJsonAtomic(userFile, updatedCustom);
            profilesUpdated.push(profileId);
          } else {
            profilesSkippedCustom.push(profileId);
          }
          continue;
        }

        if (overwriteBuiltins || JSON.stringify(userProfile) !== JSON.stringify(pkgProfile)) {
          backupFile(userFile);
          fs.writeFileSync(userFile, pkgRaw, 'utf8');
          profilesUpdated.push(profileId);
        }
      }
    }

    const parts: string[] = [];
    if (modelsAdded.length > 0) parts.push(`models +${modelsAdded.length}`);
    if (endpointsAdded.length > 0) parts.push(`endpoints +${endpointsAdded.length}`);
    if (presetsUpdated.length > 0) parts.push(`presets +${presetsUpdated.length}`);
    if (policyFieldsAdded.length > 0) parts.push(`policy +${policyFieldsAdded.length}`);
    if (profilesAdded.length > 0) parts.push(`profiles +${profilesAdded.length}`);
    if (profilesUpdated.length > 0) parts.push(`profiles updated ${profilesUpdated.length}`);
    if (profilesSkippedCustom.length > 0) parts.push(`custom preserved ${profilesSkippedCustom.length}`);
    const summary =
      parts.length > 0
        ? `Synced ${userHome}: ${parts.join(', ')} (${backups.length} backup(s))`
        : `Home assets already up to date (${userHome})`;

    return {
      userHome,
      modelsAdded,
      endpointsAdded,
      presetsUpdated,
      policyFieldsAdded,
      profilesAdded,
      profilesUpdated,
      profilesSkippedCustom,
      backups,
      summary,
    };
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
      const [{ default: modelManager }, { default: orchestrator }] = await Promise.all([
        import('../models/index.js'),
        import('../core/skills/orchestrator.js'),
      ]);
      orchestrator.reloadProfiles();
      modelManager.init();
    } catch (err: any) {
      logger.debug(`[Updater] In-process hot-reload skipped: ${err?.message || err}`);
    }
  }

  public async applyUpdateAsync(opts: ApplyUpdateOptions = {}): Promise<ApplyUpdateResult> {
    const pkgRoot = this.resolvePackageRoot();
    const installMode = detectInstallMode(pkgRoot);
    const previousVersion = readPackageVersion(pkgRoot);
    const dryRun = opts.dryRun === true;
    const steps: UpdateStep[] = [];

    if (this._applying) {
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

    this._applying = true;
    let stashed = false;

    try {
      if (installMode === 'git') {
        const statusRes = await this.runCmd('git', ['status', '--porcelain'], {
          cwd: pkgRoot,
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

        const branchRes = await this.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: pkgRoot,
          timeoutMs: 4000,
        });
        const branch =
          branchRes.exitCode === 0 && branchRes.stdout.trim() && branchRes.stdout.trim() !== 'HEAD'
            ? branchRes.stdout.trim()
            : 'main';

        const hasPnpmLock = fs.existsSync(path.join(pkgRoot, 'pnpm-lock.yaml'));
        let pm: 'pnpm' | 'npm' = 'npm';
        if (hasPnpmLock) {
          const pnpmCheck = await this.runCmd('pnpm', ['--version'], {
            cwd: pkgRoot,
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
              detail: `Would merge config/models.json, harness-policy.json & profiles into ${this.resolveUserHome()}`,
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
          const stashMsg = `brain-update-${this.nowMs()}`;
          const stashRes = await this.runCmd('git', ['stash', 'push', '-u', '-m', stashMsg], {
            cwd: pkgRoot,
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

        const pullRes = await this.runCmd('git', ['pull', '--ff-only', 'origin', branch], {
          cwd: pkgRoot,
          timeoutMs: 60_000,
        });
        if (pullRes.exitCode !== 0) {
          const detail = pullRes.stderr.trim() || pullRes.stdout.trim();
          steps.push({ step: 'git-pull', status: 'failed', detail });
          if (stashed) {
            await this.runCmd('git', ['stash', 'pop'], { cwd: pkgRoot, timeoutMs: 10_000 });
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
        steps.push({
          step: 'git-pull',
          status: 'ok',
          detail: pullRes.stdout.trim().split('\n').slice(-1)[0] || `origin/${branch}`,
        });

        const installRes = await this.runCmd(pm, ['install'], {
          cwd: pkgRoot,
          timeoutMs: 180_000,
        });
        if (installRes.exitCode !== 0) {
          const detail = installRes.stderr.trim() || installRes.stdout.trim();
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
            error: `${pm} install failed: ${detail}`,
          };
        }
        steps.push({ step: 'install-deps', status: 'ok', detail: `${pm} install` });

        const buildRes = await this.runCmd(pm, ['run', 'build'], {
          cwd: pkgRoot,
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
          const popRes = await this.runCmd('git', ['stash', 'pop'], {
            cwd: pkgRoot,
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
      } else if (installMode === 'npm-global' || installMode === 'git-global') {
        const target =
          installMode === 'npm-global' ? `${NPM_PACKAGE_NAME}@latest` : GIT_REPO_URL;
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
              detail: `Would merge config & profiles into ${this.resolveUserHome()}`,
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

        const npmRes = await this.runCmd('npm', ['install', '-g', target], {
          cwd: pkgRoot,
          timeoutMs: 240_000,
        });
        if (npmRes.exitCode !== 0) {
          const detail = npmRes.stderr.trim() || npmRes.stdout.trim();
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
            error: `npm install -g ${target} failed: ${detail}`,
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
          error: `Unable to determine automated update method for current installation. Reinstall manually with: npm install -g ${GIT_REPO_URL}`,
        };
      }

      let homeSync: HomeSyncResult | undefined;
      if (opts.syncHome !== false) {
        homeSync = this.syncUserHomeAssets({
          packageRoot: pkgRoot,
          overwriteBuiltins: opts.overwriteBuiltins,
        });
        steps.push({ step: 'sync-home', status: 'ok', detail: homeSync.summary });
        await this.hotReloadRuntime();
      } else {
        steps.push({ step: 'sync-home', status: 'skipped', detail: 'Disabled via --no-sync' });
      }

      const newVersion = readPackageVersion(pkgRoot);
      this.writeCache({
        currentVersion: newVersion,
        latestVersion: newVersion,
        updateAvailable: false,
        installMode,
        source: installMode === 'git' ? 'git-remote' : 'npm-registry',
        checkedAt: new Date(this.nowMs()).toISOString(),
        fromCache: false,
      });

      let gatewayRestarted = false;
      if (opts.restartGateway) {
        if (this.isGatewayRunning()) {
          const gwScript = path.join(pkgRoot, 'scripts', 'run_gateway.js');
          if (fs.existsSync(gwScript)) {
            const gwRes = await this.runCmd(process.execPath, [gwScript, 'restart'], {
              cwd: pkgRoot,
              timeoutMs: 20_000,
            });
            gatewayRestarted = gwRes.exitCode === 0;
            steps.push({
              step: 'restart-gateway',
              status: gatewayRestarted ? 'ok' : 'failed',
              detail: gatewayRestarted ? 'Gateway restarted' : gwRes.stderr.trim(),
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

      return {
        success: true,
        installMode,
        previousVersion,
        newVersion,
        dryRun: false,
        steps,
        homeSync,
        gatewayRestarted,
        restartRequired: true,
      };
    } finally {
      this._applying = false;
    }
  }
}

export const brainUpdater = new BrainUpdater();
export default brainUpdater;
