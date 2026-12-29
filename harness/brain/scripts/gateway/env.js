// scripts/gateway/env.js
// Environment paths, constants, entry resolution & service plan builder for run_gateway.js.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { buildServicePlan, serviceLauncher } from '../gateway-service-config.js';

export const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..', '..');
export const SOURCE_ROOT =
  fs.existsSync(path.join(WORKSPACE_ROOT, 'pnpm-workspace.yaml')) &&
  path.resolve(WORKSPACE_ROOT, 'harness', 'brain') === PROJECT_ROOT
    ? WORKSPACE_ROOT
    : PROJECT_ROOT;

export const RUN_GATEWAY_PATH = path.join(PROJECT_ROOT, 'scripts', 'run_gateway.js');

export function resolveServiceUserHome() {
  if (process.platform === 'linux' && process.env.SUDO_USER && process.getuid?.() === 0) {
    try {
      return (
        execFileSync('getent', ['passwd', process.env.SUDO_USER], {
          encoding: 'utf8',
          timeout: 3000,
        })
          .trim()
          .split(':')[5] || os.homedir()
      );
    } catch {
      throw new Error('Cannot resolve the invoking user home; set BRAIN_HOME explicitly.');
    }
  }
  return os.homedir();
}

export const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(resolveServiceUserHome(), '.brain');

export function readDotEnvKey(key) {
  try {
    const envPath = path.join(USER_HOME, '.env');
    if (fs.existsSync(envPath)) {
      const re = new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`);
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(re);
        if (m && m[1]) {
          return m[1].replace(/^['"]|['"]$/g, '').trim();
        }
      }
    }
  } catch {}
  return '';
}

export function resolveConfiguredDataDir() {
  const candidate = (process.env.BRAIN_DATA_DIR || '').trim() || readDotEnvKey('BRAIN_DATA_DIR');
  return candidate ? path.resolve(candidate) : '';
}

export function resolveGatewayDataDir() {
  const customDataDir = resolveConfiguredDataDir();
  if (customDataDir) {
    return path.join(customDataDir, 'gateway');
  }
  return path.join(USER_HOME, 'data', 'gateway');
}

export function resolveDefaultWorkspace(create = true) {
  let candidate = process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT || '';
  if (!candidate) {
    candidate = readDotEnvKey('BRAIN_WORKSPACE');
  }
  const resolved = candidate ? path.resolve(candidate) : path.join(USER_HOME, 'workspace');
  if (resolved === path.join(USER_HOME, 'workspace') || !fs.existsSync(resolved)) {
    const target = fs.existsSync(resolved) ? resolved : path.join(USER_HOME, 'workspace');
    try {
      if (create && !fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
    } catch {}
    return target;
  }
  return resolved;
}

export function getNewestSrcMtimeMs(dir) {
  let newest = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'web' && path.basename(dir) === 'server') continue;
      const sub = getNewestSrcMtimeMs(full);
      if (sub > newest) newest = sub;
    } else if (entry.name.endsWith('.ts')) {
      try {
        const mtime = fs.statSync(full).mtimeMs;
        if (mtime > newest) newest = mtime;
      } catch {}
    }
  }
  return newest;
}

export function resolveGatewayEntry() {
  const pkgRoot = PROJECT_ROOT;
  const workspaceDist = path.resolve(pkgRoot, '../../apps/gateway/dist/daemon.js');
  const workspaceSrc = path.resolve(pkgRoot, '../../apps/gateway/src/daemon.ts');
  const bundledDist = path.resolve(pkgRoot, 'dist/bundled-apps/gateway/dist/daemon.js');
  const forceProd = process.env.BRAIN_DEV === '0' || process.env.NODE_ENV === 'production';

  if (!forceProd && fs.existsSync(workspaceDist)) {
    const srcDir = path.resolve(pkgRoot, '../../apps/gateway/src');
    try {
      const newestSrc = getNewestSrcMtimeMs(srcDir);
      if (newestSrc > fs.statSync(workspaceDist).mtimeMs && fs.existsSync(workspaceSrc)) {
        return workspaceSrc;
      }
    } catch {}
    return workspaceDist;
  }
  if (!forceProd && fs.existsSync(workspaceSrc)) return workspaceSrc;
  if (fs.existsSync(bundledDist)) return bundledDist;
  if (fs.existsSync(workspaceDist)) return workspaceDist;
  if (fs.existsSync(workspaceSrc)) return workspaceSrc;
  return bundledDist;
}

export function resolveGatewayWizardEntry() {
  const distWizard = path.join(PROJECT_ROOT, 'dist', 'src', 'wizards', 'gateway-wizard.js');
  const tsWizard = path.join(PROJECT_ROOT, 'src', 'wizards', 'gateway-wizard.ts');
  let useTs = false;
  if (fs.existsSync(tsWizard)) {
    if (!fs.existsSync(distWizard)) {
      useTs = true;
    } else {
      try {
        if (fs.statSync(tsWizard).mtimeMs > fs.statSync(distWizard).mtimeMs || process.env.BRAIN_DEV === '1') {
          useTs = true;
        }
      } catch {}
    }
  }
  if (!useTs && fs.existsSync(distWizard)) return distWizard;
  if (fs.existsSync(tsWizard)) return tsWizard;
  return distWizard;
}

export const GATEWAY_DATA_DIR = resolveGatewayDataDir();
export const PID_FILE = path.join(GATEWAY_DATA_DIR, 'gateway.pid');
export const LOG_FILE = path.join(GATEWAY_DATA_DIR, 'gateway.log');
export const ERROR_LOG_FILE = path.join(GATEWAY_DATA_DIR, 'gateway-error.log');
export const LEGACY_SERVICE_LOG = path.join(os.homedir(), '.brain-harness-gateway', 'logs', 'gateway.log');
export const GATEWAY_ENTRY = resolveGatewayEntry();
export const SERVICE_RUNNER = serviceLauncher(PROJECT_ROOT, SOURCE_ROOT);
export const NSSM_PATH = path.join(PROJECT_ROOT, 'tools', 'nssm.exe');
export const SERVICE_NAME = 'brain-harness-gateway';
export const INTERACTIVE_TASK_NAME = 'BrainHarnessGatewayInteractive';
export const INTERACTIVE_LAUNCHER = path.join(GATEWAY_DATA_DIR, 'launch-interactive.vbs');

export const isWindows = process.platform === 'win32';
export const IPC_SOCKET_PATH = isWindows
  ? '\\\\.\\pipe\\harness-gateway-sock'
  : path.join(GATEWAY_DATA_DIR, 'gateway.sock');

export const timestamp = () => new Date().toISOString();

export function servicePlan(mode) {
  const plan = buildServicePlan({
    platform: process.platform,
    mode,
    packageRoot: PROJECT_ROOT,
    sourceRoot: SOURCE_ROOT,
    nodePath: process.execPath,
    home: USER_HOME,
    dataDir: resolveConfiguredDataDir(),
    workspace: resolveDefaultWorkspace(false),
    logFile: LOG_FILE,
    errorLogFile: ERROR_LOG_FILE,
    user: process.env.SUDO_USER || os.userInfo().username,
  });
  if (mode === 'interactive-task') {
    plan.taskName = INTERACTIVE_TASK_NAME;
    plan.launcher = INTERACTIVE_LAUNCHER;
    plan.args.push('--log-file');
  }
  return plan;
}
