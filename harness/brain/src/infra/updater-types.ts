// src/infra/updater-types.ts
// Shared types, constants, and internal context interfaces for BrainUpdater

import type { RuntimeDependencyReport } from './runtime-deps.js';
import type { InstallMode } from './updater-helpers.js';

export interface UpdaterRuntimeHooks {
  reloadRuntime?: () => Promise<void> | void;
  reconcileRsiAfterPull?: (params: {
    pkgRoot: string;
    repoRoot: string;
    branch: string;
    runGit: (args: string[], opts: { cwd: string; timeoutMs: number }) => Promise<{ exitCode: number }>;
  }) => Promise<{ attempted: boolean; success: boolean; detail?: string }>;
}

export const UPDATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const GITHUB_REPO = 'yoonjonglyu/brain';
export const NPM_PACKAGE_NAME = 'ryuis-brain';
export const GIT_REPO_URL = 'git+https://github.com/yoonjonglyu/brain.git';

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
  settingsPreserved: boolean;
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
  dependencyReport?: RuntimeDependencyReport;
  gatewayRestarted: boolean;
  restartRequired: boolean;
  error?: string;
}

export interface CleanUpdateOptions {
  /** Must be explicitly true to execute destructive code wipe/reinstall (unless dryRun is true). */
  confirm?: boolean;
  /** Required in git mode when uncommitted local changes exist in the repo. */
  force?: boolean;
  /** Optional branch override for git / git-global modes. */
  branch?: string;
  /** Optional npm version/tag for npm-global mode (defaults to 'latest'). */
  version?: string;
  syncHome?: boolean;
  overwriteBuiltins?: boolean;
  restartGateway?: boolean;
  dryRun?: boolean;
}

export interface CleanUpdateResult extends ApplyUpdateResult {
  clean: true;
  confirmationRequired?: boolean;
  dirtyWorkingTree?: boolean;
  targetCodePath: string;
  preservedPaths: {
    userHome: string;
    dataDir: string;
  };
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
  gitSourceRoot?: string;
  exec?: (
    cmd: string,
    args: string[],
    opts?: { cwd?: string; timeoutMs?: number }
  ) => Promise<ExecResult>;
  fetchJson?: (url: string, timeoutMs?: number) => Promise<JsonFetchResult>;
  now?: () => number;
  allowNetworkInTest?: boolean;
}

export interface UpdaterCheckContext {
  resolvePackageRoot(): string;
  getCurrentVersion(): string;
  isUpdateCheckDisabled(allowNetworkInTest?: boolean): boolean;
  readCachedCheck(ttlMs?: number): UpdateCheckResult | null;
  writeCache(result: UpdateCheckResult): void;
  nowMs(): number;
  runCmd(cmd: string, args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<ExecResult>;
  getJson(url: string, timeoutMs?: number): Promise<JsonFetchResult>;
}

export interface UpdaterApplyContext {
  deps: UpdaterDeps;
  getApplying(): boolean;
  setApplying(value: boolean): void;
  getUpdaterHooks(): UpdaterRuntimeHooks;
  resolvePackageRoot(): string;
  resolveUserHome(override?: string): string;
  resolveDataDir(): string;
  nowMs(): number;
  runCmd(cmd: string, args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<ExecResult>;
  syncUserHomeAssets(opts?: HomeSyncOptions): HomeSyncResult;
  hotReloadRuntime(): Promise<void>;
  writeCache(result: UpdateCheckResult): void;
  isGatewayRunning(): boolean;
}
