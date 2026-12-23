#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon & Service Runner
 * Runs and controls the gateway in the background as a standalone process or OS service (NSSM / systemd)
 */

import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn, execSync } from 'child_process';
import os from 'os';
import { pathToFileURL } from 'url';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..', '..');
const SOURCE_ROOT = fs.existsSync(path.join(WORKSPACE_ROOT, 'pnpm-workspace.yaml')) &&
  path.resolve(WORKSPACE_ROOT, 'harness', 'brain') === PROJECT_ROOT ? WORKSPACE_ROOT : PROJECT_ROOT;
const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(os.homedir(), '.brain');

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

function resolveDefaultWorkspace() {
  let candidate = process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT || '';
  if (!candidate) {
    candidate = readDotEnvKey('BRAIN_WORKSPACE');
  }
  const resolved = candidate ? path.resolve(candidate) : path.join(USER_HOME, 'workspace');
  if (resolved === path.join(USER_HOME, 'workspace') || !fs.existsSync(resolved)) {
    const target = fs.existsSync(resolved) ? resolved : path.join(USER_HOME, 'workspace');
    try {
      if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
    } catch {}
    return target;
  }
  return resolved;
}

function resolveGatewayEntry() {
  const distGateway = path.join(PROJECT_ROOT, 'dist', 'src', 'gateway.js');
  const tsGateway = path.join(PROJECT_ROOT, 'src', 'gateway.ts');
  const jsBridge = path.join(PROJECT_ROOT, 'src', 'gateway.js');

  let useTs = false;
  if (fs.existsSync(tsGateway)) {
    if (!fs.existsSync(distGateway)) {
      useTs = true;
    } else {
      try {
        if (fs.statSync(tsGateway).mtimeMs > fs.statSync(distGateway).mtimeMs || process.env.BRAIN_DEV === '1') {
          useTs = true;
        }
      } catch {}
    }
  }
  if (!useTs && fs.existsSync(distGateway)) return distGateway;
  if (fs.existsSync(jsBridge)) return jsBridge;
  return distGateway;
}

function resolveGatewayWizardEntry() {
  const distWizard = path.join(PROJECT_ROOT, 'dist', 'src', 'cli', 'gateway-wizard.js');
  const tsWizard = path.join(PROJECT_ROOT, 'src', 'cli', 'gateway-wizard.ts');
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
const SERVICE_NAME = 'brain-harness-gateway';
const INTERACTIVE_TASK_NAME = 'BrainHarnessGatewayInteractive';
const INTERACTIVE_LAUNCHER = path.join(GATEWAY_DATA_DIR, 'launch-interactive.vbs');

const isWindows = process.platform === 'win32';
const IPC_SOCKET_PATH = isWindows
  ? '\\\\.\\pipe\\harness-gateway-sock'
  : path.join(GATEWAY_DATA_DIR, 'gateway.sock');

const timestamp = () => new Date().toISOString();

function cleanupAndExit(code, logStream) {
  if (fs.existsSync(PID_FILE)) {
    try {
      fs.unlinkSync(PID_FILE);
    } catch {}
  }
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

    client.on('data', (data) => {
      clearTimeout(timer);
      try {
        done(JSON.parse(data.toString().trim()));
      } catch {
        done({ raw: data.toString().trim() });
      }
      client.end();
    });

    client.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
  });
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
    const query = execSync(`sc query ${SERVICE_NAME}`, {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      windowsHide: true,
    });
    return {
      exists: true,
      running: query.includes('RUNNING'),
      paused: query.includes('PAUSED'),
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
    `\n[${timestamp()}] Starting Brain Harness Gateway (Interactive Supervised, PID ${process.pid})...\n`
  );
}

function ensureInteractiveLauncherScript() {
  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  const legacyPsLauncher = path.join(GATEWAY_DATA_DIR, 'launch-interactive.ps1');
  if (fs.existsSync(legacyPsLauncher)) {
    try { fs.unlinkSync(legacyPsLauncher); } catch {}
  }
  const vbsEsc = (s) => String(s).replace(/"/g, '""');
  const runGatewayScript = import.meta.filename;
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

async function waitForGatewayIpcReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await sendIpcRequest('status', {}, 800);
    if (res && typeof res === 'object') {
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
    try {
      const list = execSync(
        `systemctl list-unit-files ${SERVICE_NAME}.service`,
        { stdio: 'pipe' },
      ).toString();
      if (list.includes(SERVICE_NAME)) hasService = true;
    } catch {}
  } else if (platform === 'win32') {
    interactiveTask = getWindowsInteractiveTaskStatus();
    hasService = getWindowsServiceStatus().exists;
  }

  // 2a. Prefer Windows Interactive Logon Scheduled Task (Session 1+ desktop access, no Admin needed)
  if (platform === 'win32' && interactiveTask.exists) {
    if (interactiveTask.running) {
      const alive = await sendIpcRequest('status', {}, 1000);
      if (alive && typeof alive === 'object') {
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
    if (!isAdmin()) {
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
      execSync(`systemctl start ${SERVICE_NAME}`, { stdio: 'inherit' });
    } else if (platform === 'win32') {
      const nssmPath = path.resolve(PROJECT_ROOT, 'tools', 'nssm.exe');
      if (fs.existsSync(nssmPath)) {
        execSync(`"${nssmPath}" restart ${SERVICE_NAME}`, { stdio: 'inherit' });
      } else {
        execSync(`net start ${SERVICE_NAME}`, { stdio: 'inherit' });
      }
    }
    console.log('🟢 Service started successfully.');
    return;
  }

  if (!fs.existsSync(GATEWAY_DATA_DIR)) {
    fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  }

  if (fs.existsSync(PID_FILE)) {
    try {
      const existingPid = parseInt(
        fs.readFileSync(PID_FILE, 'utf-8').trim(),
        10,
      );
      if (!isNaN(existingPid)) {
        process.kill(existingPid, 0);
        console.error(`Gateway already running with PID ${existingPid}`);
        process.exit(1);
      }
    } catch {
      try {
        fs.unlinkSync(PID_FILE);
      } catch {}
    }
  }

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

  const initialLogSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
  const outFd = fs.openSync(LOG_FILE, 'a');
  const spawnOptions = {
    cwd: resolveDefaultWorkspace(),
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
    ...(isWindows ? { windowsHide: true } : {}),
  };

  const spawnArgs = [GATEWAY_ENTRY];
  const child = spawn(process.execPath, spawnArgs, spawnOptions);
  try { fs.closeSync(outFd); } catch {}

  if (!child.pid) {
    console.error('Failed to spawn child process.');
    cleanupAndExit(1, logStream);
  }

  fs.writeFileSync(PID_FILE, String(child.pid));
  console.log(`Gateway spawned with PID ${child.pid}`);
  logStream.write(`[${timestamp()}] Gateway spawned with PID ${child.pid}\n`);

  if (!isWindows) {
    console.log('Waiting for gateway to be ready...');

    let startupConfirmed = false;
    let pollTimer = null;
    let startupTimeout = null;

    const finishSuccess = () => {
      if (startupConfirmed) return;
      startupConfirmed = true;
      if (pollTimer) clearInterval(pollTimer);
      if (startupTimeout) clearTimeout(startupTimeout);
      console.log('Gateway startup confirmed!');
      child.unref();
      logStream.end();
      process.exit(0);
    };

    const failStartup = (reason) => {
      if (startupConfirmed) return;
      if (pollTimer) clearInterval(pollTimer);
      if (startupTimeout) clearTimeout(startupTimeout);
      console.error(reason);
      cleanupAndExit(1, logStream);
    };

    child.on('error', (err) => {
      failStartup(`Child process error: ${err.message}`);
    });

    child.on('exit', (code) => {
      if (!startupConfirmed) {
        failStartup(`Gateway process exited unexpectedly during startup (code: ${code})`);
      }
    });

    startupTimeout = setTimeout(() => {
      failStartup('Gateway startup timeout - child may have failed silently');
    }, 15000);

    pollTimer = setInterval(() => {
      try {
        if (fs.existsSync(LOG_FILE)) {
          const stat = fs.statSync(LOG_FILE);
          if (stat.size > initialLogSize) {
            const fd = fs.openSync(LOG_FILE, 'r');
            const len = stat.size - initialLogSize;
            const buf = Buffer.alloc(len);
            fs.readSync(fd, buf, 0, len, initialLogSize);
            fs.closeSync(fd);
            const msg = buf.toString('utf8');
            if (
              msg.includes('Telegram callback query handler registered') ||
              msg.includes('IPC server listening') ||
              msg.includes('Ready for traffic')
            ) {
              finishSuccess();
            }
          }
        }
      } catch {}
    }, 150);
  } else {
    child.unref();
    console.log('Windows Background Mode initialized.');
    setTimeout(() => {
      logStream.end();
      process.exit(0);
    }, 1500);
  }
}

/**
 * Restart gateway (handles Windows Interactive Task, NSSM/systemd auto-restart, and standalone daemon)
 */
async function restartGateway() {
  const platform = os.platform();
  if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    if (interactiveTask.exists) {
      console.log(`🔄 Restarting interactive logon task (${INTERACTIVE_TASK_NAME})...`);
      await stopGateway();
      await new Promise((r) => setTimeout(r, 800));
      await startGateway();
      await statusGateway();
      return;
    }
  }

  let hasService = false;
  if (platform === 'win32') {
    hasService = getWindowsServiceStatus().running;
  } else if (platform === 'linux') {
    try {
      const isActive = execSync(`systemctl is-active ${SERVICE_NAME}`, { stdio: 'pipe' }).toString().trim();
      if (isActive === 'active') hasService = true;
    } catch {}
  }

  if (hasService && !isAdmin()) {
    console.log('🔄 Sending reload signal to active gateway service (NSSM/systemd auto-restart)...');
    try {
      const controlFile = path.join(GATEWAY_DATA_DIR, 'control.json');
      fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
      fs.writeFileSync(
        controlFile,
        JSON.stringify({ action: 'reload', requestedAt: Date.now() }),
        'utf8'
      );
    } catch {}
    await sendIpcRequest('stop', {}, 1500);
    console.log('⏳ Waiting for service supervisor to respawn gateway daemon...');
    await new Promise((r) => setTimeout(r, 3500));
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
      let trackedPid = null;
      if (fs.existsSync(PID_FILE)) {
        const parsedPid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
        if (!isNaN(parsedPid)) trackedPid = parsedPid;
      }

      await sendIpcRequest('stop', {}, 1500);
      const stopDeadline = Date.now() + 4000;
      while (Date.now() < stopDeadline) {
        const stillRunningTask = getWindowsInteractiveTaskStatus().running;
        let pidAlive = false;
        if (trackedPid) {
          try { process.kill(trackedPid, 0); pidAlive = true; } catch {}
        }
        if (!stillRunningTask && !pidAlive) break;
        await new Promise((r) => setTimeout(r, 350));
      }

      if (trackedPid) {
        try {
          process.kill(trackedPid, 0);
          try { execSync(`taskkill /F /T /PID ${trackedPid}`, { stdio: 'ignore', windowsHide: true }); } catch {}
        } catch {}
      }

      if (getWindowsInteractiveTaskStatus().running) {
        try {
          runPowershellEncoded(`Stop-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -ErrorAction SilentlyContinue`);
        } catch {}
      }
      if (fs.existsSync(PID_FILE)) {
        try { fs.unlinkSync(PID_FILE); } catch {}
      }
      console.log('✅ [Interactive Task] Gateway stopped cleanly.');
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
      execSync(`systemctl stop ${SERVICE_NAME}`, { stdio: 'inherit' });
      console.log('✅ [systemd] Service stopped successfully.');
      return;
    } else if (platform === 'win32') {
      const nssmPath = path.resolve(PROJECT_ROOT, 'tools', 'nssm.exe');
      if (fs.existsSync(nssmPath)) {
        execSync(`"${nssmPath}" stop ${SERVICE_NAME}`, { stdio: 'inherit' });
      } else {
        execSync(`net stop ${SERVICE_NAME}`, { stdio: 'inherit' });
      }
      console.log('✅ [Windows Service] Service stopped successfully.');
      return;
    }
  }

  // 4. Stop standalone daemon: first send IPC 'stop' command for clean SQLite/Telegram shutdown
  const ipcStopRes = await sendIpcRequest('stop', {}, 1200);
  if (ipcStopRes && ipcStopRes.success) {
    console.log('Sent graceful stop signal via IPC.');
  }

  if (!fs.existsSync(PID_FILE)) {
    if (ipcStopRes && ipcStopRes.success) {
      console.log('✅ Independent gateway process stopped via IPC.');
    } else {
      console.log('Gateway not running (No active OS service or PID file found)');
    }
    return;
  }

  const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
  if (isNaN(pid)) {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    return;
  }

  try {
    process.kill(pid, 0);
  } catch {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    console.log('✅ Independent gateway process stopped successfully.');
    return;
  }

  try {
    process.kill(pid, 'SIGTERM');
    console.log(`Sent terminate signal to independent gateway process (PID ${pid})`);
  } catch (e) {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    return;
  }

  await new Promise((resolve) => {
    let attempts = 0;
    const checkInterval = setInterval(() => {
      try {
        process.kill(pid, 0);
        attempts++;
        if (attempts > 10) {
          clearInterval(checkInterval);
          try { process.kill(pid, 'SIGKILL'); } catch {}
          console.log('Gateway force killed');
          if (fs.existsSync(PID_FILE)) {
            try { fs.unlinkSync(PID_FILE); } catch {}
          }
          resolve();
        }
      } catch {
        clearInterval(checkInterval);
        if (fs.existsSync(PID_FILE)) {
          try { fs.unlinkSync(PID_FILE); } catch {}
        }
        console.log('✅ Independent gateway process stopped successfully.');
        resolve();
      }
    }, 300);
  });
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
      console.log('Gateway Status: 🔴 STOPPED (stale PID file cleared)');
      try {
        fs.unlinkSync(PID_FILE);
      } catch {}
      return;
    }
  }

  // 3. Verify real-time IPC response
  const ipcStatus = await sendIpcRequest('status', {}, 1000);
  if (runningMode || ipcStatus) {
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
  if (svc.exists && svc.running) {
    console.error(`⚠️  Legacy Session 0 NSSM service (${SERVICE_NAME}) is still running.`);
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
    await installWindowsInteractiveTask();
    return;
  }

  if (!isAdmin()) {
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
  if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    const svc = getWindowsServiceStatus();

    if (interactiveTask.exists) {
      console.log(`Uninstalling interactive logon task (${INTERACTIVE_TASK_NAME})...`);
      await sendIpcRequest('stop', {}, 1200);
      try {
        runPowershellEncoded(
          `Stop-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -Confirm:$false`
        );
        console.log(`✅ Interactive logon task uninstalled: ${INTERACTIVE_TASK_NAME}`);
      } catch (e) {
        console.error('❌ Failed to uninstall interactive logon task:', e.message);
      }
      if (!svc.exists) return;
    }

    if (!svc.exists) {
      console.log('No registered Brain gateway service or interactive task found.');
      return;
    }
  }

  if (!isAdmin()) {
    if (platform === 'win32') {
      console.log('🔄 Administrator privileges are required. Attempting elevation...');
      elevateWindows(['shutdown']);
      return;
    } else if (platform === 'linux') {
      console.error('❌ This command requires root privileges.');
      console.log('💡 Please run with sudo before the command:');
      console.log(`   sudo node ${path.basename(process.argv[1])} shutdown`);
      process.exit(1);
    }
  }
  console.log(`Uninstalling ${SERVICE_NAME} service...`);

  if (platform === 'linux') {
    try {
      execSync(`sudo systemctl stop ${SERVICE_NAME}`, { stdio: 'inherit' });
      execSync(`sudo systemctl disable ${SERVICE_NAME}`, { stdio: 'inherit' });
      execSync(`sudo rm -f /etc/systemd/system/${SERVICE_NAME}.service`, {
        stdio: 'inherit',
      });
      execSync(`sudo systemctl daemon-reload`, { stdio: 'inherit' });
      console.log('✅ systemd service uninstalled successfully.');
    } catch (e) {
      console.error('❌ Failed to uninstall systemd service:', e.message);
    }
  } else if (platform === 'win32') {
    const nssmPath = path.resolve(PROJECT_ROOT, 'tools', 'nssm.exe');
    if (!fs.existsSync(nssmPath)) {
      console.error('❌ NSSM not found. Cannot automatically remove service.');
      process.exit(1);
    }
    try {
      execSync(`"${nssmPath}" stop ${SERVICE_NAME}`, { stdio: 'inherit' });
      execSync(`"${nssmPath}" remove ${SERVICE_NAME} confirm`, {
        stdio: 'inherit',
      });
      console.log('✅ NSSM service uninstalled successfully.');
    } catch (e) {
      console.error('❌ Failed to uninstall NSSM service:', e.message);
    }
  }
}

async function installSystemdService() {
  const servicePath = `/etc/systemd/system/${SERVICE_NAME}.service`;
  const user = process.env.SUDO_USER || process.env.USER;
  const nodePath = process.execPath;
  const targetScript = GATEWAY_ENTRY;

  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });

  const execStart = `"${nodePath}" "${targetScript}"`;

  const serviceContent = `[Unit]
Description=Brain Harness Gateway
After=network.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${resolveDefaultWorkspace()}
ExecStart=${execStart}
Restart=always
RestartSec=5
StandardOutput=append:${LOG_FILE}
StandardError=append:${ERROR_LOG_FILE}
Environment=NODE_ENV=production
Environment=BRAIN_HOME=${USER_HOME}${resolveConfiguredDataDir() ? `\nEnvironment=BRAIN_DATA_DIR=${resolveConfiguredDataDir()}` : ''}
Environment=BRAIN_WORKSPACE=${resolveDefaultWorkspace()}

[Install]
WantedBy=multi-user.target
`;

  const tmpPath = path.join(os.tmpdir(), `${SERVICE_NAME}_${Date.now()}.service`);
  try {
    fs.writeFileSync(tmpPath, serviceContent);

    execSync(`sudo cp "${tmpPath}" "${servicePath}"`, { stdio: 'inherit' });
    execSync(`sudo systemctl daemon-reload`, { stdio: 'inherit' });
    execSync(`sudo systemctl enable ${SERVICE_NAME}`, { stdio: 'inherit' });
    execSync(`sudo systemctl start ${SERVICE_NAME}`, { stdio: 'inherit' });

    console.log(`✅ systemd service installed: ${SERVICE_NAME}`);
  } catch (e) {
    console.error('❌ Failed:', e.message);
    process.exit(1);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
  }
}

async function installNSSMService() {
  const nssmPath = path.resolve(PROJECT_ROOT, 'tools', 'nssm.exe');
  const nodePath = process.execPath;
  const targetScript = GATEWAY_ENTRY;

  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });

  if (!fs.existsSync(nssmPath)) {
    console.error('❌ NSSM not found. Place at: tools/nssm.exe');
    process.exit(1);
  }

  try {
    const appParams = `"${targetScript}"`;

    let serviceAlreadyInstalled = false;
    try {
      execSync(`sc query ${SERVICE_NAME}`, { stdio: 'ignore' });
      serviceAlreadyInstalled = true;
    } catch {}

    if (serviceAlreadyInstalled) {
      console.log(`[OS Service] Updating existing service (${SERVICE_NAME}) configuration to latest ${targetScript}...`);
      execSync(`"${nssmPath}" set ${SERVICE_NAME} Application "${nodePath}"`, { stdio: 'inherit' });
      execSync(`"${nssmPath}" set ${SERVICE_NAME} AppParameters ${appParams}`, { stdio: 'inherit' });
    } else {
      execSync(
        `"${nssmPath}" install ${SERVICE_NAME} "${nodePath}" ${appParams}`,
        { stdio: 'inherit' },
      );
    }
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppDirectory "${resolveDefaultWorkspace()}"`,
      { stdio: 'inherit' },
    );
    const extraEnv = [
      `"BRAIN_HOME=${USER_HOME}"`,
      ...(resolveConfiguredDataDir() ? [`"BRAIN_DATA_DIR=${resolveConfiguredDataDir()}"`] : []),
      `"BRAIN_WORKSPACE=${resolveDefaultWorkspace()}"`,
    ].join(' ');
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppEnvironmentExtra ${extraEnv}`,
      { stdio: 'inherit' },
    );
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppStdout "${LOG_FILE}"`,
      { stdio: 'inherit' },
    );
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppStderr "${ERROR_LOG_FILE}"`,
      { stdio: 'inherit' },
    );
    execSync(`"${nssmPath}" set ${SERVICE_NAME} AppRotateFiles 1`, {
      stdio: 'inherit',
    });
    execSync(`"${nssmPath}" set ${SERVICE_NAME} AppRotateBytes 10485760`, {
      stdio: 'inherit',
    });
    execSync(`"${nssmPath}" set ${SERVICE_NAME} Start SERVICE_AUTO_START`, {
      stdio: 'inherit',
    });
    execSync(`"${nssmPath}" restart ${SERVICE_NAME}`, { stdio: 'inherit' });

    console.log(`✅ NSSM service configured & started: ${SERVICE_NAME}`);
  } catch (e) {
    console.error('❌ Failed:', e.message);
    process.exit(1);
  }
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
  const psArgsArray = `@(${allArgs.map((arg) => `'${String(arg).replace(/'/g, "''")}'`).join(', ')})`;
  const psCommand = `Start-Process -FilePath '${String(nodePath).replace(/'/g, "''")}' -ArgumentList ${psArgsArray} -Verb RunAs`;

  try {
    runPowershellEncoded(psCommand, { stdio: 'inherit' });
    process.exit(0);
  } catch {
    console.error('❌ Administrator elevation was denied or failed.');
    process.exit(1);
  }
}

// Supports both one-shot CLI 'brain gateway <cmd>' and direct 'node scripts/run_gateway.js <cmd>' invocation
const rawArg2 = (process.argv[2] || '').toLowerCase();
const isCliSubcommand = rawArg2 === 'gateway';
const command = ((isCliSubcommand ? process.argv[3] : process.argv[2]) || 'start').toLowerCase();
const extraArgs = isCliSubcommand ? process.argv.slice(4) : process.argv.slice(3);

switch (command) {
  case 'foreground':
  case 'run': {
    if (extraArgs.includes('--log-file')) {
      attachUtf8FileLogging();
    }
    if (GATEWAY_ENTRY.endsWith('.ts')) {
      const { register } = await import('tsx/esm/api');
      register();
    }
    const mod = await import(pathToFileURL(GATEWAY_ENTRY).href);
    const fn = mod.main || (mod.default && mod.default.main);
    if (typeof fn === 'function') {
      fn().catch((err) => {
        console.error('Gateway foreground error:', err);
        process.exit(1);
      });
    }
    break;
  }
  case 'start':
    if (extraArgs.includes('--foreground') || extraArgs.includes('-f')) {
      if (GATEWAY_ENTRY.endsWith('.ts')) {
        const { register } = await import('tsx/esm/api');
        register();
      }
      const mod = await import(pathToFileURL(GATEWAY_ENTRY).href);
      const fn = mod.main || (mod.default && mod.default.main);
      if (typeof fn === 'function') {
        fn().catch((err) => {
          console.error('Gateway foreground error:', err);
          process.exit(1);
        });
      }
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
    cmdStartup(extraArgs).catch(() => process.exit(1));
    break;
  case 'setup':
  case 'wizard':
    cmdSetup().catch((err) => {
      console.error('[Gateway Setup Error]', err?.message || err);
      process.exit(1);
    });
    break;
  case 'shutdown':
    cmdShutdown().catch(() => process.exit(1));
    break;
  default:
    console.log(
      'Usage: brain gateway [setup|start|stop|restart|status|startup|shutdown]',
    );
    process.exit(1);
}
