// src/infra/build-stamp.ts
// Lightweight runtime build stamp, live gateway staleness check, and read-only update plan.

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import PATHS from './paths.js';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';
import { PACKAGE_VERSION } from './version.js';
import { detectInstallMode, type InstallMode } from './updater-helpers.js';

export interface BuildStamp {
  version: string;
  commit: string | null;
  installMode: InstallMode;
  distMtimeMs: number | null;
  capturedAt: string;
}

export interface GatewayHealthStamp {
  pid: number | null;
  running: boolean;
  stale: boolean;
  reasons: string[];
  startedAt: string | null;
  updatedAt: string | null;
  runningStamp: Partial<BuildStamp> | null;
  currentStamp: BuildStamp;
  platforms: string[];
}

export interface UpdatePlan {
  installMode: InstallMode;
  currentVersion: string;
  currentCommit: string | null;
  packageRoot: string;
  userHome: string;
  dataRoot: string;
  gateway: GatewayHealthStamp;
  restartCommand: string;
}

function readGitShortCommit(rootDir: string): string | null {
  try {
    if (!fs.existsSync(path.join(rootDir, '.git'))) return null;
    const out = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true,
      encoding: 'utf8',
    });
    const sha = String(out || '').trim();
    return sha || null;
  } catch {
    return null;
  }
}

function readDistEntryMtimeMs(rootDir: string): number | null {
  const candidates = [
    path.join(rootDir, 'dist', 'bundled-apps', 'gateway', 'dist', 'daemon.js'),
    path.resolve(rootDir, '../../apps/gateway/dist/daemon.js'),
    path.join(rootDir, 'dist', 'src', 'runtime.js'),
    path.join(rootDir, 'dist', 'src', 'main.js'),
  ];
  let latest: number | null = null;
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const mtime = Math.floor(fs.statSync(file).mtimeMs);
        if (latest === null || mtime > latest) latest = mtime;
      }
    } catch {}
  }
  return latest;
}

let cachedStamp: BuildStamp | null = null;

export function getBuildStamp(options: { refresh?: boolean; rootDir?: string } = {}): BuildStamp {
  const layout = resolveBrainWorkspaceLayout(options.rootDir || PATHS.packageRoot);
  const rootDir = layout.packageRoot;
  if (!options.refresh && !options.rootDir && cachedStamp) {
    return cachedStamp;
  }
  const stamp: BuildStamp = {
    version: PACKAGE_VERSION,
    commit: readGitShortCommit(layout.repoRoot),
    installMode: detectInstallMode(rootDir),
    distMtimeMs: readDistEntryMtimeMs(rootDir),
    capturedAt: new Date().toISOString(),
  };
  if (!options.rootDir) {
    cachedStamp = stamp;
  }
  return stamp;
}

/**
 * Check PID liveness strictly by numeric PID signal (never argv substring matching).
 */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means the process exists under another privilege level.
    return err?.code === 'EPERM';
  }
}

export function compareBuildStamps(
  runningStamp: Partial<BuildStamp> | null,
  currentStamp: BuildStamp
): { stale: boolean; reasons: string[] } {
  if (!runningStamp) {
    return {
      stale: true,
      reasons: ['Running gateway has no buildStamp (pre-upgrade build)'],
    };
  }
  const reasons: string[] = [];
  if (runningStamp.version && runningStamp.version !== currentStamp.version) {
    reasons.push(`version mismatch (running v${runningStamp.version} vs disk v${currentStamp.version})`);
  }
  if (runningStamp.commit && currentStamp.commit && runningStamp.commit !== currentStamp.commit) {
    reasons.push(`commit mismatch (running ${runningStamp.commit} vs disk ${currentStamp.commit})`);
  }
  if (
    typeof runningStamp.distMtimeMs === 'number' &&
    typeof currentStamp.distMtimeMs === 'number' &&
    currentStamp.distMtimeMs > runningStamp.distMtimeMs + 1000
  ) {
    reasons.push('compiled dist/ on disk is newer than the running gateway');
  }
  return { stale: reasons.length > 0, reasons };
}

export function inspectRunningGatewayStamp(options: {
  gatewayDir?: string;
  currentStamp?: BuildStamp;
  pidChecker?: (pid: number) => boolean;
} = {}): GatewayHealthStamp {
  const gatewayDir = options.gatewayDir || PATHS.gateway;
  const currentStamp = options.currentStamp || getBuildStamp({ refresh: true });
  const checkPid = options.pidChecker || isPidAlive;
  const heartbeatPath = path.join(gatewayDir, 'heartbeat.json');
  const pidPath = path.join(gatewayDir, 'gateway.pid');

  let hb: any = null;
  if (fs.existsSync(heartbeatPath)) {
    try {
      hb = JSON.parse(fs.readFileSync(heartbeatPath, 'utf8'));
    } catch {}
  }

  let pid: number | null = typeof hb?.pid === 'number' ? hb.pid : null;
  if (!pid && fs.existsSync(pidPath)) {
    try {
      const parsed = parseInt(fs.readFileSync(pidPath, 'utf8').trim(), 10);
      if (Number.isInteger(parsed) && parsed > 0) pid = parsed;
    } catch {}
  }

  const running = pid !== null && checkPid(pid);
  if (!running) {
    return {
      pid,
      running: false,
      stale: false,
      reasons: [],
      startedAt: hb?.startedAt || null,
      updatedAt: hb?.updatedAt || null,
      runningStamp: hb?.buildStamp || null,
      currentStamp,
      platforms: Array.isArray(hb?.platforms) ? hb.platforms : [],
    };
  }

  const runningStamp: Partial<BuildStamp> | null = hb?.buildStamp || null;
  const cmp = compareBuildStamps(runningStamp, currentStamp);
  return {
    pid,
    running: true,
    stale: cmp.stale,
    reasons: cmp.reasons,
    startedAt: hb?.startedAt || null,
    updatedAt: hb?.updatedAt || null,
    runningStamp,
    currentStamp,
    platforms: Array.isArray(hb?.platforms) ? hb.platforms : [],
  };
}

export function buildUpdatePlan(): UpdatePlan {
  const currentStamp = getBuildStamp({ refresh: true });
  const gateway = inspectRunningGatewayStamp({ currentStamp });
  return {
    installMode: currentStamp.installMode,
    currentVersion: currentStamp.version,
    currentCommit: currentStamp.commit,
    packageRoot: PATHS.packageRoot,
    userHome: PATHS.userHome,
    dataRoot: PATHS.data,
    gateway,
    restartCommand: 'brain gateway restart',
  };
}

export function formatUpdatePlan(plan: UpdatePlan): string {
  const lines: string[] = [];
  lines.push('📋 [Brain Update Plan (Read-Only)]');
  lines.push(
    `• Install Mode    : ${plan.installMode} (v${plan.currentVersion}${plan.currentCommit ? ` @ ${plan.currentCommit}` : ''})`
  );
  lines.push(`• Package Root    : ${plan.packageRoot}`);
  lines.push(`• User Home       : ${plan.userHome}`);
  lines.push(`• Data Root       : ${plan.dataRoot}`);
  lines.push('');
  lines.push('• Running Services:');
  if (!plan.gateway.running) {
    lines.push('  ⚪ Gateway not running (no restart needed after update)');
  } else {
    const runningVer = plan.gateway.runningStamp?.version
      ? `v${plan.gateway.runningStamp.version}${plan.gateway.runningStamp.commit ? ` @ ${plan.gateway.runningStamp.commit}` : ''}`
      : 'legacy (no buildStamp)';
    lines.push(
      `  ${plan.gateway.stale ? '⚠️' : '🟢'} Gateway PID ${plan.gateway.pid} — ${runningVer} [${plan.gateway.platforms.join(', ') || 'ipc-only'}]`
    );
    if (plan.gateway.stale) {
      lines.push(`     Stale reason: ${plan.gateway.reasons.join('; ')}`);
    }
    lines.push(`     Restart command: ${plan.restartCommand}`);
  }
  lines.push('');
  lines.push('• Safety:');
  lines.push('  • ~/.brain/config/settings.json and user-custom profiles are preserved.');
  lines.push('  • Run `/update apply --dry-run` to preview update steps without writing.');
  return lines.join('\n');
}
