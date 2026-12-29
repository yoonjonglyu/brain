#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon & Service Runner
 * Runs and controls the gateway in the background as a standalone process or OS service (NSSM / systemd)
 */

import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn, execSync, execFileSync } from 'child_process';
import os from 'os';
import { pathToFileURL } from 'url';
import { buildServicePlan, isCurrentServiceCommand, serviceLauncher } from './gateway-service-config.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..', '..');
const SOURCE_ROOT = fs.existsSync(path.join(WORKSPACE_ROOT, 'pnpm-workspace.yaml')) &&
  path.resolve(WORKSPACE_ROOT, 'harness', 'brain') === PROJECT_ROOT ? WORKSPACE_ROOT : PROJECT_ROOT;
function resolveServiceUserHome() {
  if (process.platform === 'linux' && process.env.SUDO_USER && process.getuid?.() === 0) {
    try {
      return execFileSync('getent', ['passwd', process.env.SUDO_USER], { encoding: 'utf8', timeout: 3000 }).trim().split(':')[5] || os.homedir();
    } catch { throw new Error('Cannot resolve the invoking user home; set BRAIN_HOME explicitly.'); }
  }
  return os.homedir();
}
const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(resolveServiceUserHome(), '.brain');

function readDotEnvKey(key) {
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

function resolveConfiguredDataDir() {
  const candidate = (process.env.BRAIN_DATA_DIR || '').trim() || readDotEnvKey('BRAIN_DATA_DIR');
  return candidate ? path.resolve(candidate) : '';
}

function resolveGatewayDataDir() {
  const customDataDir = resolveConfiguredDataDir();
  if (customDataDir) {
    return path.join(customDataDir, 'gateway');
  }
  return path.join(USER_HOME, 'data', 'gateway');
}

function resolveDefaultWorkspace(create = true) {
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

function getNewestSrcMtimeMs(dir) {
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

function resolveGatewayEntry() {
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

function resolveGatewayWizardEntry() {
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

async function cmdSetup() {
  const wizardPath = resolveGatewayWizardEntry();
  if (wizardPath.endsWith('.ts')) {
    const { register } = await import('tsx/esm/api');
    register();
  }
  const mod = await import(pathToFileURL(wizardPath).href);
  const runWizard = mod.runInteractiveGatewayWizard || mod.default?.runInteractiveGatewayWizard;
  if (typeof runWizard !== 'function') {
    throw new Error(`Gateway wizard entrypoint not found: ${wizardPath}`);
  }
  const platformIdx = extraArgs.findIndex((a) => a === '--platform' || a === '-p');
  const rawPlatform = platformIdx !== -1 ? extraArgs[platformIdx + 1] : extraArgs[0];
  const normalized = String(rawPlatform || '').toLowerCase();
  const initialPlatform =
    normalized === 'telegram' || normalized === 'slack' || normalized === 'discord'
      ? normalized
      : undefined;
  await runWizard({ initialPlatform });
}

const GATEWAY_DATA_DIR = resolveGatewayDataDir();
const PID_FILE = path.join(GATEWAY_DATA_DIR, 'gateway.pid');
const LOG_FILE = path.join(GATEWAY_DATA_DIR, 'gateway.log');
const ERROR_LOG_FILE = path.join(GATEWAY_DATA_DIR, 'gateway-error.log');
const LEGACY_SERVICE_LOG = path.join(os.homedir(), '.brain-harness-gateway', 'logs', 'gateway.log');
const GATEWAY_ENTRY = resolveGatewayEntry();
const SERVICE_RUNNER = serviceLauncher(PROJECT_ROOT, SOURCE_ROOT);
const NSSM_PATH = path.join(PROJECT_ROOT, 'tools', 'nssm.exe');
const SERVICE_NAME = 'brain-harness-gateway';
const INTERACTIVE_TASK_NAME = 'BrainHarnessGatewayInteractive';
const INTERACTIVE_LAUNCHER = path.join(GATEWAY_DATA_DIR, 'launch-interactive.vbs');

const isWindows = process.platform === 'win32';
const IPC_SOCKET_PATH = isWindows
  ? '\\\\.\\pipe\\harness-gateway-sock'
  : path.join(GATEWAY_DATA_DIR, 'gateway.sock');

const timestamp = () => new Date().toISOString();

function cleanupAndExit(code, logStream) {
  if (logStream && !logStream.destroyed) {
    logStream.end();
  }
  process.exit(code);
}

/**
 * Sends a command to the running gateway daemon via IPC socket (for status checks and graceful shutdown)
 */
function sendIpcRequest(action, payload = {}, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const timer = setTimeout(() => {
      try { client.destroy(); } catch {}
      done(null);
    }, timeoutMs);

    const client = net.connect(IPC_SOCKET_PATH, () => {
      client.write(JSON.stringify({ action, payload }) + '\n');
    });

    let buffer = '';
    client.on('data', (data) => {
      buffer += data.toString('utf8');
      if (Buffer.byteLength(buffer) > 1024 * 1024) {
        clearTimeout(timer); client.destroy(); done(null); return;
      }
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      clearTimeout(timer);
      try { done(JSON.parse(buffer.slice(0, newline).trim())); } catch { done(null); }
      client.end();
    });
    client.on('end', () => { clearTimeout(timer); done(null); });

    client.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
  });
}

async function queryGatewayIdentity(timeoutMs = 1000) {
  const ping = await sendIpcRequest('ping', {}, timeoutMs);
  if (ping?.ipcAddress && ping?.pid) return ping;
  // Supports pre-migration daemons, which did not implement ping.
  return ping ? await sendIpcRequest('status', {}, timeoutMs) : null;
}

function runPowershellEncoded(script, opts = {}) {
  const wrapped = `$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`;
  const b64 = Buffer.from(wrapped, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

function getWindowsServiceStatus() {
  if (!isWindows) return { exists: false, running: false, paused: false };
  try {
    const query = execFileSync('sc.exe', ['query', SERVICE_NAME], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      windowsHide: true,
    });
    return {
      exists: true,
      running: /STATE\s*:\s*(?:2|4)\b/.test(query) || query.includes('RUNNING'),
      paused: /STATE\s*:\s*7\b/.test(query) || query.includes('PAUSED'),
    };
  } catch {
    return { exists: false, running: false, paused: false };
  }
}

function getWindowsInteractiveTaskStatus() {
  if (!isWindows) return { exists: false, running: false, state: 'unsupported' };
  try {
    const ps = `$t = Get-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -ErrorAction SilentlyContinue; if ($t) { @{ exists = $true; state = [string]$t.State; running = ([string]$t.State -eq 'Running') } | ConvertTo-Json -Compress } else { '{"exists":false,"running":false,"state":"none"}' }`;
    const out = runPowershellEncoded(ps).trim();
    if (out) return JSON.parse(out);
  } catch {}
  return { exists: false, running: false, state: 'none' };
}

function servicePlan(mode) {
  const plan = buildServicePlan({
    platform: process.platform, mode, packageRoot: PROJECT_ROOT, sourceRoot: SOURCE_ROOT,
    nodePath: process.execPath, home: USER_HOME, dataDir: resolveConfiguredDataDir(),
    workspace: resolveDefaultWorkspace(false), logFile: LOG_FILE, errorLogFile: ERROR_LOG_FILE,
    user: process.env.SUDO_USER || os.userInfo().username,
  });
  if (mode === 'interactive-task') {
    plan.taskName = INTERACTIVE_TASK_NAME;
    plan.launcher = INTERACTIVE_LAUNCHER;
    plan.args.push('--log-file');
  }
  return plan;
}

function getLinuxServiceStatus() {
  try {
    const out = execFileSync('systemctl', ['show', SERVICE_NAME + '.service',
      '--property=LoadState', '--property=ActiveState', '--property=ExecStart'], { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] });
    return { exists: /LoadState=(?!not-found\b)\S+/.test(out), running: /ActiveState=(?:active|activating|reloading)\b/.test(out), command: out };
  } catch { return { exists: false, running: false, command: '' }; }
}

function assertServiceRegistrationCurrent() {
  let command = '';
  if (isWindows) {
    try {
      command = runPowershellEncoded("$p=Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\brain-harness-gateway\\Parameters' -ErrorAction Stop; [string]$p.AppParameters");
    } catch {}
  } else if (process.platform === 'linux') {
    command = getLinuxServiceStatus().command;
  }
  if (!isCurrentServiceCommand(command, SERVICE_RUNNER, import.meta.filename, process.platform)) {
    throw new Error('Gateway service uses a legacy or unverifiable entry point. Re-register it from this checkout: ' +
      (isWindows ? 'brain gateway startup --service' : 'sudo brain gateway startup') + '. Existing data is retained.');
  }
}

function nssm(args) {
  if (!fs.existsSync(NSSM_PATH)) throw new Error('NSSM not found in Brain package. Reinstall the package.');
  return execFileSync(NSSM_PATH, args, { stdio: 'inherit', windowsHide: true });
}

function runSystemctl(args) {
  return execFileSync('systemctl', args, { stdio: 'inherit' });
}

function readGatewayPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch { return null; }
}

function isPidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}
function clearDeadGatewayPid(pid) {
  if (pid && readGatewayPid() === pid && !isPidAlive(pid)) {
    try { fs.unlinkSync(PID_FILE); } catch {}
  }
}
async function requestOwnedStop(pid, status, action = 'stop') {
  if (!pid || !isPidAlive(pid)) throw new Error('Gateway PID is not live.');
  if (status?.pid === pid) {
    const reply = await sendIpcRequest('stop', {}, 1500);
    if (!reply?.success) throw new Error('Gateway did not acknowledge graceful stop.');
    return;
  }
  if (status?.pid) throw new Error('IPC belongs to another gateway; refusing to signal it.');
  // Older daemons do not identify their PID in IPC. Use their data-local control file only
  // when the heartbeat identifies the tracked PID, rather than issuing a global pipe command.
  let heartbeat;
  try { heartbeat = JSON.parse(fs.readFileSync(path.join(GATEWAY_DATA_DIR, 'heartbeat.json'), 'utf8')); } catch {}
  if (heartbeat?.pid !== pid) throw new Error('Cannot identify legacy gateway from its heartbeat; stop it using its original service.');
  fs.writeFileSync(path.join(GATEWAY_DATA_DIR, 'control.json'), JSON.stringify({ action, requestedAt: Date.now() }), 'utf8');
}
function requireNoElevation() {
  if (extraArgs.includes('--no-elevate')) throw new Error('Administrator privileges are required. Run the command in an elevated terminal.');
}

function sanitizeCorruptLogFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.includes(0)) {
      const backupPath = `${filePath}.utf16.bak`;
      try { fs.copyFileSync(filePath, backupPath); } catch {}
      const cleaned = buf.toString('utf8').replace(/\0/g, '').replace(/^\uFEFF/gm, '');
      fs.writeFileSync(filePath, cleaned, 'utf8');
    }
  } catch {}
}

function rotateLogIfNeeded(filePath, maxBytes = 10 * 1024 * 1024) {
  if (!fs.existsSync(filePath)) return;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size >= maxBytes) {
      const rotated = `${filePath}.old`;
      if (fs.existsSync(rotated)) {
        try { fs.unlinkSync(rotated); } catch {}
      }
      fs.renameSync(filePath, rotated);
    }
  } catch {}
}

function attachUtf8FileLogging() {
  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  sanitizeCorruptLogFile(LOG_FILE);
  sanitizeCorruptLogFile(ERROR_LOG_FILE);
  rotateLogIfNeeded(LOG_FILE);
  rotateLogIfNeeded(ERROR_LOG_FILE);

  const outFd = fs.openSync(LOG_FILE, 'a');
  const errFd = fs.openSync(ERROR_LOG_FILE, 'a');
  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');

  const wrapStream = (stream, fd, addTimestamp = false) => {
    const origWrite = stream.write.bind(stream);
    stream.write = (chunk, encoding, callback) => {
      try {
        const raw = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
        let out = raw;
        if (addTimestamp && raw.trim() && !/^\[\d{4}-\d{2}-\d{2}T/.test(raw) && !/^\s+at\s/.test(raw)) {
          out = `[${timestamp()}] ${raw}`;
        }
        const buf = Buffer.from(out, typeof encoding === 'string' && !addTimestamp ? encoding : 'utf8');
        fs.writeSync(fd, buf);
      } catch {}
      return origWrite(chunk, encoding, callback);
    };
  };

  wrapStream(process.stdout, outFd, false);
  wrapStream(process.stderr, errFd, true);

  const cleanupLogging = () => {
    try {
      if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(PID_FILE);
      }
    } catch {}
    try { fs.closeSync(outFd); } catch {}
    try { fs.closeSync(errFd); } catch {}
  };
  process.once('exit', cleanupLogging);
  fs.writeSync(
    outFd,
    `\n[${timestamp()}] Starting Brain Harness Gateway (Supervised, PID ${process.pid})...\n`
  );
}

function ensureInteractiveLauncherScript() {
  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  const legacyPsLauncher = path.join(GATEWAY_DATA_DIR, 'launch-interactive.ps1');
  if (fs.existsSync(legacyPsLauncher)) {
    try { fs.unlinkSync(legacyPsLauncher); } catch {}
  }
  const vbsEsc = (s) => String(s).replace(/"/g, '""');
  const runGatewayScript = SERVICE_RUNNER;
  const defaultWorkspace = resolveDefaultWorkspace();
  const customDataDir = resolveConfiguredDataDir();
  const vbsLines = [
    'Option Explicit',
    'Dim sh, env, cmd, exitCode',
    'Set sh = CreateObject("WScript.Shell")',
    'Set env = sh.Environment("PROCESS")',
    `env.Item("BRAIN_HOME") = "${vbsEsc(USER_HOME)}"`,
    ...(customDataDir ? [`env.Item("BRAIN_DATA_DIR") = "${vbsEsc(customDataDir)}"`] : []),
    `env.Item("BRAIN_WORKSPACE") = "${vbsEsc(defaultWorkspace)}"`,
    'env.Item("NODE_ENV") = "production"',
    `sh.CurrentDirectory = "${vbsEsc(defaultWorkspace)}"`,
    `cmd = """${vbsEsc(process.execPath)}"" ""${vbsEsc(runGatewayScript)}"" foreground --log-file"`,
    'exitCode = sh.Run(cmd, 0, True)',
    'WScript.Quit exitCode',
    '',
  ];
  const vbsContent = vbsLines.join('\r\n');
  fs.writeFileSync(INTERACTIVE_LAUNCHER, vbsContent, 'utf8');
  return INTERACTIVE_LAUNCHER;
}

async function waitForGatewayIpcReady(timeoutMs = 15000, previousPid = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await queryGatewayIdentity(1000);
    const pid = res?.pid || readGatewayPid();
    if (res?.ipcAddress && pid && pid === readGatewayPid() && (!previousPid || pid !== previousPid)) {
      return res;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

async function startGateway() {
  const platform = os.platform();

  // 1. Check whether an OS service or Windows interactive logon task is already registered
  let hasService = false;
  let interactiveTask = { exists: false, running: false, state: 'none' };
  if (platform === 'linux') {
    hasService = getLinuxServiceStatus().exists;
  } else if (platform === 'win32') {
    interactiveTask = getWindowsInteractiveTaskStatus();
    hasService = getWindowsServiceStatus().exists;
  }
  if (interactiveTask.exists && hasService) {
    throw new Error('Both Interactive Task and NSSM service are registered. Run brain gateway shutdown before selecting one startup mode.');
  }

  // 2a. Prefer Windows Interactive Logon Scheduled Task (Session 1+ desktop access, no Admin needed)
  if (platform === 'win32' && interactiveTask.exists) {
    if (interactiveTask.running) {
      const alive = await queryGatewayIdentity(1000);
      if (alive?.ipcAddress && (alive.pid || readGatewayPid()) === readGatewayPid() && readGatewayPid()) {
        console.log(`🟢 Interactive desktop gateway is already running (${INTERACTIVE_TASK_NAME}).`);
        return;
      }
      try {
        runPowershellEncoded(`Stop-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -ErrorAction SilentlyContinue`);
        await new Promise((r) => setTimeout(r, 500));
      } catch {}
    }

    ensureInteractiveLauncherScript();
    console.log(`[Interactive Task] Starting registered logon task: ${INTERACTIVE_TASK_NAME}`);
    const psStart = `Start-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}'`;
    runPowershellEncoded(psStart, { stdio: 'inherit' });
    const ipc = await waitForGatewayIpcReady(15000);
    if (!ipc) {
      console.error('❌ Interactive task was triggered, but Gateway IPC did not respond within 15s.');
      showRecentLogs();
      process.exit(1);
    }
    const tgInfo = ipc?.botInfo?.username ? ` (@${ipc.botInfo.username})` : '';
    console.log(`🟢 Interactive desktop gateway started successfully${tgInfo}.`);
    return;
  }

  // 2b. If the OS service exists, start the service instead of spawning directly
  if (hasService) {
    assertServiceRegistrationCurrent();
    const running = platform === 'linux' ? getLinuxServiceStatus().running : getWindowsServiceStatus().running;
    if (running && await waitForGatewayIpcReady(2000)) { console.log('Gateway service is already running.'); return; }
    if (!running && await queryGatewayIdentity(1000)) throw new Error('Another gateway is active; stop it before starting the service.');
    if (!isAdmin()) {
      requireNoElevation();
      if (platform === 'win32') {
        console.log('🔄 Administrator privileges are required to start the OS service...');
        elevateWindows(['start']);
        return;
      } else if (platform === 'linux') {
        console.error('❌ Root privileges are required to start the systemd service.');
        console.log(`💡 Please run with: sudo brain-gateway start`);
        process.exit(1);
      }
    }

    console.log(
      `[OS Service] Starting existing registered service: ${SERVICE_NAME}`,
    );
    if (platform === 'linux') {
      runSystemctl(['start', SERVICE_NAME]);
    } else if (platform === 'win32') {
      execFileSync('net.exe', ['start', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
    }
    if (!await waitForGatewayIpcReady(15000)) throw new Error('Service start requested, but gateway IPC did not become ready.');
    console.log('Gateway service started and IPC is ready.');
    return;
  }

  if (await queryGatewayIdentity(1000)) throw new Error('A gateway is already active on the IPC endpoint. Stop it before starting another instance.');
  if (!fs.existsSync(GATEWAY_DATA_DIR)) {
    fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  }

  const existingPid = readGatewayPid();
  if (existingPid && isPidAlive(existingPid)) {
    throw new Error('Tracked gateway PID is already alive: ' + existingPid);
  }
  clearDeadGatewayPid(existingPid);

  const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
  logStream.write(`\n[${timestamp()}] Starting Brain Harness Gateway...\n`);

  try {
    const dotenvMod = await import('dotenv');
    const dotenv = dotenvMod.default || dotenvMod;
    const envCandidates = [
      path.join(USER_HOME, '.env'),
      path.join(process.cwd(), '.env'),
      path.join(PROJECT_ROOT, '.env'),
      path.join(SOURCE_ROOT, '.env'),
    ];
    for (const envPath of envCandidates) {
      if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        break;
      }
    }
  } catch {}

  console.log('Spawning gateway process...');

  const outFd = fs.openSync(LOG_FILE, 'a');
  const spawnOptions = {
    cwd: resolveDefaultWorkspace(),
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
    ...(isWindows ? { windowsHide: true } : {}),
  };

  const spawnArgs = [SERVICE_RUNNER, 'foreground'];
  const child = spawn(process.execPath, spawnArgs, spawnOptions);
  try { fs.closeSync(outFd); } catch {}

  if (!child.pid) {
    console.error('Failed to spawn child process.');
    cleanupAndExit(1, logStream);
  }

  // The actual gateway writes its PID only after successfully reserving the IPC endpoint.
  console.log(`Gateway spawned with PID ${child.pid}`);
  logStream.write(`[${timestamp()}] Gateway spawned with PID ${child.pid}\n`);

  let exited = false;
  child.once('exit', () => { exited = true; });
  child.once('error', () => { exited = true; });
  const deadline = Date.now() + 15000;
  while (!exited && Date.now() < deadline) {
    const ipc = await queryGatewayIdentity(1000);
    if (ipc?.ipcAddress && ipc.pid === child.pid && readGatewayPid() === child.pid) {
      console.log('Gateway startup confirmed via IPC.');
      child.unref(); logStream.end(); return;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  // Do not discard another process's PID or report a false success.
  if (!exited) child.unref();
  logStream.end();
  throw new Error('Gateway did not become ready. Check gateway status and logs before retrying.');
}

/**
 * Restart gateway (handles Windows Interactive Task, NSSM/systemd auto-restart, and standalone daemon)
 */
async function restartGateway() {
  const platform = os.platform();
  if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    if (interactiveTask.exists) {
      if (getWindowsServiceStatus().exists) throw new Error('Both startup modes are registered. Resolve the duplicate registration before restart.');
      console.log(`🔄 Restarting interactive logon task (${INTERACTIVE_TASK_NAME})...`);
      await stopGateway();
      await new Promise((r) => setTimeout(r, 800));
      await startGateway();
      await statusGateway();
      return;
    }
  }

  const svc = platform === 'win32' ? getWindowsServiceStatus() : platform === 'linux' ? getLinuxServiceStatus() : { exists: false, running: false };
  if (svc.exists) assertServiceRegistrationCurrent();
  if (svc.running && !isAdmin()) {
    const previousPid = readGatewayPid();
    if (!previousPid) throw new Error('Cannot verify service restart: no active gateway PID. Restart it as administrator.');
    const current = await queryGatewayIdentity(1200);
    if (current?.pid && current.pid !== previousPid) throw new Error('IPC belongs to a different gateway; refusing reload.');
    console.log('🔄 Sending reload signal to active gateway service (NSSM/systemd auto-restart)...');
    await requestOwnedStop(previousPid, current, 'reload');
    console.log('Waiting for service supervisor to respawn gateway daemon...');
    if (!await waitForGatewayIpcReady(15000, previousPid)) throw new Error('Service supervisor did not confirm a new gateway process.');
    await statusGateway();
    return;
  }

  await stopGateway();
  await startGateway();
}

/**
 * Stop gateway (attempts graceful shutdown via IPC first, then Interactive Task / PID / OS service control)
 */
async function stopGateway() {
  const platform = os.platform();

  // 0. Check Windows Interactive Scheduled Task
  if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    if (interactiveTask.running) {
      console.log(`Stopping interactive logon task (${INTERACTIVE_TASK_NAME})...`);
      const pid = readGatewayPid();
      if (pid) {
        const active = await queryGatewayIdentity(1000);
        if (active?.pid && active.pid !== pid) throw new Error('IPC belongs to another gateway; refusing to stop it.');
        if (isPidAlive(pid)) await requestOwnedStop(pid, active);
      }
      const deadline = Date.now() + 4000;
      while (getWindowsInteractiveTaskStatus().running && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 350));
      }
      if (getWindowsInteractiveTaskStatus().running) {
        runPowershellEncoded("$ErrorActionPreference='Stop'; Stop-ScheduledTask -TaskName '" + INTERACTIVE_TASK_NAME + "'");
      }
      if (getWindowsInteractiveTaskStatus().running || (pid && isPidAlive(pid))) {
        throw new Error('Interactive gateway stop could not be confirmed. Check the scheduled task and gateway PID.');
      }
      clearDeadGatewayPid(pid);
      console.log('Interactive task gateway stopped.');
      return;
    }
  }

  // 1. Check whether an OS service is currently registered and running
  let hasService = false;
  if (platform === 'linux') {
    try {
      const isActive = execSync(`systemctl is-active ${SERVICE_NAME}`, {
        stdio: 'pipe',
      })
        .toString()
        .trim();
      if (isActive === 'active') hasService = true;
    } catch {}
  } else if (platform === 'win32') {
    const svc = getWindowsServiceStatus();
    if (svc.running || svc.paused) hasService = true;
  }

  // 2. If the OS service is running without admin privileges, attempt elevation
  if (hasService && !isAdmin()) {
    requireNoElevation();
    if (platform === 'win32') {
      console.log(
        '🔄 Administrator privileges are required to stop the service. Attempting elevation...',
      );
      elevateWindows(['stop']);
      return;
    } else if (platform === 'linux') {
      console.error('❌ Root privileges are required to stop the systemd service.');
      console.log(
        `💡 Please run with: sudo node ${path.basename(process.argv[1])} stop`,
      );
      process.exit(1);
    }
  }

  // 3. Stop OS service after verifying privileges
  if (hasService) {
    console.log('Stopping active gateway OS service...');
    if (platform === 'linux') {
      runSystemctl(['stop', SERVICE_NAME]);
      console.log('✅ [systemd] Service stopped successfully.');
      return;
    } else if (platform === 'win32') {
      execFileSync('net.exe', ['stop', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
      console.log('✅ [Windows Service] Service stopped successfully.');
      return;
    }
  }

  // Standalone: only signal the process that identifies itself via IPC; never kill a stale/reused PID.
  const pid = readGatewayPid();
  const status = await queryGatewayIdentity(1200);
  if (!status) {
    if (pid && isPidAlive(pid)) throw new Error('Gateway PID is alive but IPC cannot identify it. Inspect the process manually; no signal sent.');
    clearDeadGatewayPid(pid);
    console.log('Gateway not running.');
    return;
  }
  if (!pid || (status.pid && status.pid !== pid)) throw new Error('Gateway IPC does not match the tracked PID. Refusing to stop another process.');
  await requestOwnedStop(pid, status);
  const deadline = Date.now() + 10000;
  while (isPidAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 300));
  if (isPidAlive(pid)) throw new Error('Gateway did not exit after graceful stop. No force kill was attempted.');
  clearDeadGatewayPid(pid);
  console.log('Standalone gateway stopped.');

}

/**
 * Check gateway status (unifies standalone process, OS service, and real-time IPC status)
 */
async function statusGateway() {
  const platform = os.platform();
  let runningMode = null;
  let session0Warning = false;

  // 1. Check OS service / interactive task status
  if (platform === 'linux') {
    try {
      const status = execSync(`systemctl status ${SERVICE_NAME}`, {
        stdio: 'pipe',
      }).toString();
      if (status.includes('Active: active')) {
        runningMode = 'Managed by systemd';
      }
    } catch {}
  } else if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    const svc = getWindowsServiceStatus();
    if (interactiveTask.running) {
      runningMode = `Interactive Logon Task (${INTERACTIVE_TASK_NAME} — GUI Computer Use enabled)`;
    } else if (svc.running) {
      runningMode = `Windows Service (${SERVICE_NAME} — Session 0 Isolated)`;
      session0Warning = true;
    } else if (svc.paused) {
      console.log(`Gateway Status: ⏸️ PAUSED (Windows Service is paused - run 'pnpm run gateway:restart' to resume)`);
      showRecentLogs();
      return;
    }
  }

  // 2. Check standalone background PID status
  if (!runningMode && fs.existsSync(PID_FILE)) {
    try {
      const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
      process.kill(pid, 0);
      runningMode = `Independent Daemon, PID ${pid}`;
    } catch {
      console.log('Gateway Status: STOPPED (stale PID file; not modified)');
      return;
    }
  }

  // 3. Verify real-time IPC response
  const ipcStatus = await sendIpcRequest('status', {}, 3500) || await queryGatewayIdentity(1000);
  if (runningMode && !ipcStatus) {
    console.log('Gateway Status: NOT READY (' + runningMode + '; IPC unavailable)');
    showRecentLogs();
    return;
  }
  if (ipcStatus) {
    console.log(`Gateway Status: 🟢 RUNNING (${runningMode || 'Active via IPC'})`);
    if (session0Warning) {
      console.log(
        '⚠️  Notice: Running under Windows Session 0 (LocalSystem). Desktop capture/input/app launch will be isolated.'
      );
      console.log('   Switch to Interactive Logon mode with: brain gateway shutdown && brain gateway startup');
    }
    if (ipcStatus && typeof ipcStatus === 'object') {
      const tgInfo = ipcStatus.botInfo ? ` (@${ipcStatus.botInfo.username})` : '';
      if (ipcStatus.telegram && ipcStatus.telegram !== 'disabled') {
        console.log(`• Telegram: ${ipcStatus.telegram}${tgInfo}`);
      } else if (!ipcStatus.slack && !ipcStatus.discord) {
        console.log(`• Telegram: ${ipcStatus.telegram || 'unknown'}${tgInfo}`);
      }
      if (ipcStatus.slack && ipcStatus.slack !== 'disabled' && ipcStatus.slack !== 'not_configured') {
        console.log(`• Slack: ${ipcStatus.slack}`);
      }
      if (ipcStatus.discord && ipcStatus.discord !== 'disabled' && ipcStatus.discord !== 'not_configured') {
        console.log(`• Discord: ${ipcStatus.discord}`);
      }
      console.log(`• IPC Endpoint: ${ipcStatus.ipcAddress || IPC_SOCKET_PATH}`);
      if (ipcStatus.gates) {
        console.log(`• Deployment Gates: total ${ipcStatus.gates.total || 0}, pending ${ipcStatus.gates.pending || 0}`);
      }
    }
    showRecentLogs();
  } else {
    console.log('Gateway Status: 🔴 STOPPED');
  }
}

// Common log printer (supports both production data/gateway/gateway.log and legacy service log path)
function showRecentLogs() {
  const candidates = [LOG_FILE, ERROR_LOG_FILE, LEGACY_SERVICE_LOG];
  for (const logPath of candidates) {
    if (fs.existsSync(logPath)) {
      const content = fs.readFileSync(logPath, 'utf-8').replace(/\0/g, '').trim();
      if (!content) continue;
      const logs = content.split('\n').slice(-15).join('\n');
      console.log(`\n--- Recent Logs (${path.relative(PROJECT_ROOT, logPath) || logPath}) ---`);
      console.log(logs);
      return;
    }
  }
}

async function installWindowsInteractiveTask() {
  const svc = getWindowsServiceStatus();
  if (svc.exists) {
    console.error(`⚠️  Legacy Session 0 NSSM service (${SERVICE_NAME}) is still registered.`);
    console.error('   Two gateway instances polling the same Telegram bot will conflict.');
    console.error("   First run 'brain gateway shutdown' to remove the Session 0 service, then re-run 'brain gateway startup'.");
    process.exit(1);
  }

  const launcherPath = ensureInteractiveLauncherScript();
  const defaultWorkspace = resolveDefaultWorkspace();
  const esc = (s) => String(s).replace(/'/g, "''");
  const psInstall = `
$ErrorActionPreference = 'Stop'
$userId = if ($env:USERDOMAIN) { "$($env:USERDOMAIN)\\$($env:USERNAME)" } else { $env:USERNAME }
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '//nologo "${esc(launcherPath)}"' -WorkingDirectory '${esc(defaultWorkspace)}'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
$trigger.Delay = 'PT10S'
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$settings.Priority = 4
$settings.IdleSettings.StopOnIdleEnd = $false
Register-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}'
`;

  try {
    runPowershellEncoded(psInstall, { stdio: 'inherit' });
    const ipc = await waitForGatewayIpcReady(15000);
    if (!ipc) {
      console.error('❌ Interactive logon task was registered, but Gateway IPC did not respond within 15s.');
      showRecentLogs();
      process.exit(1);
    }
    console.log(`✅ Windows Interactive Logon Task configured & started: ${INTERACTIVE_TASK_NAME}`);
    console.log('   Runs windowless in your active user desktop session (Computer Use & GUI apps enabled).');
    if (ipc?.botInfo?.username) {
      console.log(`   Connected Telegram Bot: @${ipc.botInfo.username}`);
    }
  } catch (e) {
    console.error('❌ Failed to install Windows Interactive Logon Task:', e.message);
    process.exit(1);
  }
}

async function cmdStartup(args) {
  const platform = os.platform();
  const forceService = args.includes('--service') || args.includes('--headless');

  if (platform === 'win32' && !forceService) {
    if (getWindowsServiceStatus().exists) throw new Error('NSSM is registered. Run brain gateway shutdown before switching startup modes.');
    const task = getWindowsInteractiveTaskStatus();
    if (task.running) await stopGateway();
    else if (!task.exists && await queryGatewayIdentity(1000)) throw new Error('Stop the standalone gateway before registering startup.');
    await installWindowsInteractiveTask();
    return;
  }

  if (!isAdmin()) {
    requireNoElevation();
    if (platform === 'win32') {
      console.log('🔄 Administrator privileges are required for headless NSSM service installation. Attempting elevation...');
      elevateWindows(['startup', ...args]);
      return;
    } else if (platform === 'linux') {
      console.error('❌ This command requires root privileges.');
      console.log('💡 Please run with sudo before the command:');
      console.log(`   sudo node ${path.basename(process.argv[1])} startup`);
      process.exit(1);
    }
  }

  if (platform === 'win32' && getWindowsInteractiveTaskStatus().exists) throw new Error('Interactive startup is registered. Run brain gateway shutdown before switching to NSSM.');
  const registered = platform === 'linux' ? getLinuxServiceStatus().exists : getWindowsServiceStatus().exists;
  if (!registered && await queryGatewayIdentity(1000)) throw new Error('Stop the standalone gateway before registering startup.');
  if (platform === 'linux') {
    await installSystemdService();
  } else if (platform === 'win32') {
    await installNSSMService();
  } else {
    console.error('Unsupported platform:', platform);
    process.exit(1);
  }
}

/**
 * Service removal command
 * Usage: node scripts/run_gateway.js shutdown
 */
async function cmdShutdown() {
  const platform = os.platform();
  if (platform !== 'win32' && platform !== 'linux') return;
  const task = platform === 'win32' ? getWindowsInteractiveTaskStatus() : { exists: false };
  const svc = platform === 'win32' ? getWindowsServiceStatus() : getLinuxServiceStatus();
  if (svc.exists && !isAdmin()) {
    requireNoElevation();
    if (platform === 'win32') { elevateWindows(['shutdown']); return; }
    throw new Error('Root privileges required: sudo brain gateway shutdown');
  }
  if (task.exists) {
    if (task.running) await stopGateway();
    runPowershellEncoded("$ErrorActionPreference='Stop'; Unregister-ScheduledTask -TaskName '" + INTERACTIVE_TASK_NAME + "' -Confirm:$false");
    if (getWindowsInteractiveTaskStatus().exists) throw new Error('Scheduled task is still registered.');
    console.log('Interactive logon task unregistered.');
  }
  if (!svc.exists) {
    console.log('No registered Brain gateway OS service.');
    return;
  }
  if (platform === 'linux') {
    runSystemctl(['disable', '--now', SERVICE_NAME]);
    const serviceFile = '/etc/systemd/system/' + SERVICE_NAME + '.service';
    fs.rmSync(serviceFile, { force: true });
    runSystemctl(['daemon-reload']);
    if (getLinuxServiceStatus().exists) throw new Error('systemd service remains registered. Inspect its unit location.');
  } else {
    if (svc.running || svc.paused) execFileSync('net.exe', ['stop', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
    execFileSync('sc.exe', ['delete', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
    const deadline = Date.now() + 5000;
    while (getWindowsServiceStatus().exists && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
    if (getWindowsServiceStatus().exists) throw new Error('Service deletion is pending. Close service handles and retry before purging data.');
  }
  console.log('Gateway service unregistered; user data preserved.');
}

async function installSystemdService() {
  const plan = servicePlan('systemd');
  const user = process.env.SUDO_USER || os.userInfo().username;
  if (user === 'root') throw new Error('Register systemd from the non-root Brain account using sudo.');
  const servicePath = '/etc/systemd/system/' + SERVICE_NAME + '.service';
  // Create missing directories as the target account, never recursively chown a user's existing data.
  for (const dir of [GATEWAY_DATA_DIR, plan.workingDirectory]) {
    if (!fs.existsSync(dir)) {
      if (user === os.userInfo().username) fs.mkdirSync(dir, { recursive: true });
      else execFileSync('runuser', ['-u', user, '--', 'mkdir', '-p', dir], { stdio: 'inherit' });
    }
  }
  if (getLinuxServiceStatus().running) runSystemctl(['stop', SERVICE_NAME]);
  fs.writeFileSync(servicePath, plan.unit, { mode: 0o644 });
  runSystemctl(['daemon-reload']);
  runSystemctl(['enable', '--now', SERVICE_NAME]);
  if (!await waitForGatewayIpcReady(15000)) throw new Error('systemd registered the gateway, but IPC is not ready. Inspect journalctl and gateway logs.');
  console.log('systemd gateway registered and ready.');
}

async function installNSSMService() {
  const plan = servicePlan('nssm');
  if (!fs.existsSync(NSSM_PATH)) throw new Error('NSSM not found in package tools/nssm.exe.');
  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  fs.mkdirSync(plan.workingDirectory, { recursive: true });
  const svc = getWindowsServiceStatus();
  if (svc.running || svc.paused) nssm(['stop', SERVICE_NAME]);
  if (!svc.exists) nssm(['install', SERVICE_NAME, plan.application]);
  nssm(['set', SERVICE_NAME, 'Application', plan.application]);
  nssm(['set', SERVICE_NAME, 'AppParameters', plan.appParameters]);
  nssm(['set', SERVICE_NAME, 'AppDirectory', plan.workingDirectory]);
  nssm(['set', SERVICE_NAME, 'AppEnvironmentExtra', ...plan.environmentEntries]);
  nssm(['set', SERVICE_NAME, 'AppStdout', plan.logFile]);
  nssm(['set', SERVICE_NAME, 'AppStderr', plan.errorLogFile]);
  nssm(['set', SERVICE_NAME, 'AppRotateFiles', '1']);
  nssm(['set', SERVICE_NAME, 'AppRotateBytes', '10485760']);
  nssm(['set', SERVICE_NAME, 'Start', 'SERVICE_AUTO_START']);
  nssm(['start', SERVICE_NAME]);
  if (!await waitForGatewayIpcReady(15000)) throw new Error('NSSM registered the gateway, but IPC is not ready. Inspect gateway logs.');
  console.log('NSSM gateway registered and ready.');
}

/**
 * Check whether the current process has administrator privileges
 */
function isAdmin() {
  const platform = os.platform();
  if (platform === 'linux' || platform === 'darwin') {
    return process.getuid && process.getuid() === 0;
  } else if (platform === 'win32') {
    try {
      execSync('net session', { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Re-run self with administrator privileges (Windows auto-elevation prompt)
 */
function elevateWindows(args) {
  const nodePath = process.execPath;
  const scriptPath = import.meta.filename;
  const allArgs = [scriptPath, ...args];
  if (allArgs.some((arg) => /["\r\n\0]/.test(String(arg)))) throw new Error('Invalid elevation argument.');
  const commandLine = allArgs.map((arg) => '"' + String(arg) + '"').join(' ');
  const esc = (value) => String(value).replace(/'/g, "''");
  const psCommand = "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath '" + esc(nodePath) +
    "' -ArgumentList '" + esc(commandLine) + "' -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode";
  try {
    runPowershellEncoded(psCommand, { stdio: 'inherit' });
    process.exit(0);
  } catch {
    console.error('Administrator elevation was denied or the elevated gateway command failed.');
    process.exit(1);
  }
}

// Supports both one-shot CLI 'brain gateway <cmd>' and direct 'node scripts/run_gateway.js <cmd>' invocation
const rawArg2 = (process.argv[2] || '').toLowerCase();
const isCliSubcommand = rawArg2 === 'gateway';
const command = ((isCliSubcommand ? process.argv[3] : process.argv[2]) || 'start').toLowerCase();
const extraArgs = isCliSubcommand ? process.argv.slice(4) : process.argv.slice(3);

async function runForeground() {
  process.env.BRAIN_HOME ||= USER_HOME;
  const dataDir = resolveConfiguredDataDir();
  if (dataDir) process.env.BRAIN_DATA_DIR ||= dataDir;
  process.env.BRAIN_WORKSPACE ||= resolveDefaultWorkspace();
  process.env.NODE_ENV ||= 'production';
  if (extraArgs.includes('--log-file')) attachUtf8FileLogging();
  if (GATEWAY_ENTRY.endsWith('.ts')) {
    const { register } = await import('tsx/esm/api');
    register();
  }
  const mod = await import(pathToFileURL(GATEWAY_ENTRY).href);
  const fn = mod.main || mod.default?.main;
  if (typeof fn !== 'function') throw new Error('Gateway entry point is missing main().');
  await fn();
}

switch (command) {
  case 'plan':
    console.log(JSON.stringify(servicePlan(process.platform === 'win32' ?
      (extraArgs.includes('--service') ? 'nssm' : 'interactive-task') :
      process.platform === 'linux' ? 'systemd' : 'standalone'), null, 2));
    break;
  case 'foreground':
  case 'run':
    await runForeground().catch((err) => { console.error("Gateway foreground error:", err); process.exit(1); });
    break;
  case 'start':
    if (extraArgs.includes('--foreground') || extraArgs.includes('-f')) {
      await runForeground().catch((err) => { console.error("Gateway foreground error:", err); process.exit(1); });
      break;
    }
    startGateway().catch((err) => {
      console.error('Failed to start gateway:', err.message);
      process.exit(1);
    });
    break;
  case 'stop':
    stopGateway().catch((err) => {
      console.error('Failed to stop gateway:', err.message);
      process.exit(1);
    });
    break;
  case 'restart':
  case 'reload':
    restartGateway().catch((err) => {
      console.error('Failed to restart gateway:', err.message);
      process.exit(1);
    });
    break;
  case 'status':
    statusGateway().catch((err) => {
      console.error('Failed to check gateway status:', err.message);
      process.exit(1);
    });
    break;
  case 'startup':
    cmdStartup(extraArgs).catch((err) => { console.error('Gateway startup:', err.message); process.exit(1); });
    break;
  case 'setup':
  case 'wizard':
    cmdSetup().catch((err) => {
      console.error('[Gateway Setup Error]', err?.message || err);
      process.exit(1);
    });
    break;
  case 'shutdown':
    cmdShutdown().catch((err) => { console.error('Gateway shutdown:', err.message); process.exit(1); });
    break;
  default:
    console.log(
      'Usage: brain gateway [setup|plan|start|stop|restart|status|startup|shutdown]',
    );
    process.exit(1);
}
