#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon & Service Runner
 * Entry point preserving Windows NSSM, Interactive Logon Task, Linux systemd, and CLI compatibility.
 * Implementation modules live in ./gateway/{env,ipc-and-logs,os-service}.js.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, execSync, spawn } from 'child_process';
import { pathToFileURL } from 'url';
import {
  GATEWAY_DATA_DIR,
  GATEWAY_ENTRY,
  INTERACTIVE_TASK_NAME,
  IPC_SOCKET_PATH,
  LOG_FILE,
  PID_FILE,
  PROJECT_ROOT,
  SERVICE_NAME,
  SERVICE_RUNNER,
  SOURCE_ROOT,
  USER_HOME,
  isWindows,
  resolveConfiguredDataDir,
  resolveDefaultWorkspace,
  resolveGatewayWizardEntry,
  servicePlan,
  timestamp,
} from './gateway/env.js';
import {
  attachUtf8FileLogging,
  cleanupAndExit,
  clearDeadGatewayPid,
  isPidAlive,
  queryGatewayIdentity,
  readGatewayPid,
  requestOwnedStop,
  sendIpcRequest,
  showRecentLogs,
  waitForGatewayIpcReady,
} from './gateway/ipc-and-logs.js';
import {
  assertServiceRegistrationCurrent,
  cmdShutdown,
  cmdStartup,
  elevateWindows,
  ensureInteractiveLauncherScript,
  getLinuxServiceStatus,
  getWindowsInteractiveTaskStatus,
  getWindowsServiceStatus,
  isAdmin,
  requireNoElevation,
  runPowershellEncoded,
  runSystemctl,
} from './gateway/os-service.js';

// Supports both one-shot CLI 'brain gateway <cmd>' and direct 'node scripts/run_gateway.js <cmd>' invocation
const rawArg2 = (process.argv[2] || '').toLowerCase();
const isCliSubcommand = rawArg2 === 'gateway';
const command = ((isCliSubcommand ? process.argv[3] : process.argv[2]) || 'start').toLowerCase();
const extraArgs = isCliSubcommand ? process.argv.slice(4) : process.argv.slice(3);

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

async function startGateway() {
  const platform = os.platform();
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
    runPowershellEncoded(`Start-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}'`, { stdio: 'inherit' });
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

  if (hasService) {
    assertServiceRegistrationCurrent();
    const running = platform === 'linux' ? getLinuxServiceStatus().running : getWindowsServiceStatus().running;
    if (running && (await waitForGatewayIpcReady(2000))) {
      console.log('Gateway service is already running.');
      return;
    }
    if (!running && (await queryGatewayIdentity(1000))) {
      throw new Error('Another gateway is active; stop it before starting the service.');
    }
    if (!isAdmin()) {
      requireNoElevation(extraArgs);
      if (platform === 'win32') {
        console.log('🔄 Administrator privileges are required to start the OS service...');
        elevateWindows(['start']);
        return;
      }
      if (platform === 'linux') {
        console.error('❌ Root privileges are required to start the systemd service.');
        console.log('💡 Please run with: sudo brain-gateway start');
        process.exit(1);
      }
    }

    console.log(`[OS Service] Starting existing registered service: ${SERVICE_NAME}`);
    if (platform === 'linux') runSystemctl(['start', SERVICE_NAME]);
    else if (platform === 'win32') execFileSync('net.exe', ['start', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
    if (!(await waitForGatewayIpcReady(15000))) {
      throw new Error('Service start requested, but gateway IPC did not become ready.');
    }
    console.log('Gateway service started and IPC is ready.');
    return;
  }

  if (await queryGatewayIdentity(1000)) {
    throw new Error('A gateway is already active on the IPC endpoint. Stop it before starting another instance.');
  }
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
    for (const envPath of [
      path.join(USER_HOME, '.env'),
      path.join(process.cwd(), '.env'),
      path.join(PROJECT_ROOT, '.env'),
      path.join(SOURCE_ROOT, '.env'),
    ]) {
      if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        break;
      }
    }
  } catch {}

  console.log('Spawning gateway process...');
  const outFd = fs.openSync(LOG_FILE, 'a');
  const child = spawn(process.execPath, [SERVICE_RUNNER, 'foreground'], {
    cwd: resolveDefaultWorkspace(),
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
    ...(isWindows ? { windowsHide: true } : {}),
  });
  try { fs.closeSync(outFd); } catch {}

  if (!child.pid) {
    console.error('Failed to spawn child process.');
    cleanupAndExit(1, logStream);
  }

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
      child.unref();
      logStream.end();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  if (!exited) child.unref();
  logStream.end();
  throw new Error('Gateway did not become ready. Check gateway status and logs before retrying.');
}

async function restartGateway() {
  const platform = os.platform();
  if (platform === 'win32') {
    const interactiveTask = getWindowsInteractiveTaskStatus();
    if (interactiveTask.exists) {
      if (getWindowsServiceStatus().exists) {
        throw new Error('Both startup modes are registered. Resolve the duplicate registration before restart.');
      }
      console.log(`🔄 Restarting interactive logon task (${INTERACTIVE_TASK_NAME})...`);
      await stopGateway();
      await new Promise((r) => setTimeout(r, 800));
      await startGateway();
      await statusGateway();
      return;
    }
  }

  const svc = platform === 'win32'
    ? getWindowsServiceStatus()
    : platform === 'linux'
      ? getLinuxServiceStatus()
      : { exists: false, running: false };
  if (svc.exists) assertServiceRegistrationCurrent();
  if (svc.running && !isAdmin()) {
    const previousPid = readGatewayPid();
    if (!previousPid) throw new Error('Cannot verify service restart: no active gateway PID. Restart it as administrator.');
    const current = await queryGatewayIdentity(1200);
    if (current?.pid && current.pid !== previousPid) throw new Error('IPC belongs to a different gateway; refusing reload.');
    console.log('🔄 Sending reload signal to active gateway service (NSSM/systemd auto-restart)...');
    await requestOwnedStop(previousPid, current, 'reload');
    console.log('Waiting for service supervisor to respawn gateway daemon...');
    if (!(await waitForGatewayIpcReady(15000, previousPid))) {
      throw new Error('Service supervisor did not confirm a new gateway process.');
    }
    await statusGateway();
    return;
  }

  await stopGateway();
  await startGateway();
}

async function stopGateway() {
  const platform = os.platform();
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

  let hasService = false;
  if (platform === 'linux') {
    try {
      if (execSync(`systemctl is-active ${SERVICE_NAME}`, { stdio: 'pipe' }).toString().trim() === 'active') {
        hasService = true;
      }
    } catch {}
  } else if (platform === 'win32') {
    const svc = getWindowsServiceStatus();
    if (svc.running || svc.paused) hasService = true;
  }

  if (hasService && !isAdmin()) {
    requireNoElevation(extraArgs);
    if (platform === 'win32') {
      console.log('🔄 Administrator privileges are required to stop the service. Attempting elevation...');
      elevateWindows(['stop']);
      return;
    }
    if (platform === 'linux') {
      console.error('❌ Root privileges are required to stop the systemd service.');
      console.log(`💡 Please run with: sudo node ${path.basename(process.argv[1])} stop`);
      process.exit(1);
    }
  }

  if (hasService) {
    console.log('Stopping active gateway OS service...');
    if (platform === 'linux') {
      runSystemctl(['stop', SERVICE_NAME]);
      console.log('✅ [systemd] Service stopped successfully.');
      return;
    }
    if (platform === 'win32') {
      execFileSync('net.exe', ['stop', SERVICE_NAME], { stdio: 'inherit', windowsHide: true });
      console.log('✅ [Windows Service] Service stopped successfully.');
      return;
    }
  }

  const pid = readGatewayPid();
  const status = await queryGatewayIdentity(1200);
  if (!status) {
    if (pid && isPidAlive(pid)) {
      throw new Error('Gateway PID is alive but IPC cannot identify it. Inspect the process manually; no signal sent.');
    }
    clearDeadGatewayPid(pid);
    console.log('Gateway not running.');
    return;
  }
  if (!pid || (status.pid && status.pid !== pid)) {
    throw new Error('Gateway IPC does not match the tracked PID. Refusing to stop another process.');
  }
  await requestOwnedStop(pid, status);
  const deadline = Date.now() + 10000;
  while (isPidAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 300));
  if (isPidAlive(pid)) throw new Error('Gateway did not exit after graceful stop. No force kill was attempted.');
  clearDeadGatewayPid(pid);
  console.log('Standalone gateway stopped.');
}

async function statusGateway() {
  const platform = os.platform();
  let runningMode = null;
  let session0Warning = false;

  if (platform === 'linux') {
    try {
      if (execSync(`systemctl status ${SERVICE_NAME}`, { stdio: 'pipe' }).toString().includes('Active: active')) {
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
      console.log("Gateway Status: ⏸️ PAUSED (Windows Service is paused - run 'pnpm run gateway:restart' to resume)");
      showRecentLogs();
      return;
    }
  }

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

  const ipcStatus = (await sendIpcRequest('status', {}, 3500)) || (await queryGatewayIdentity(1000));
  if (runningMode && !ipcStatus) {
    console.log('Gateway Status: NOT READY (' + runningMode + '; IPC unavailable)');
    showRecentLogs();
    return;
  }
  if (ipcStatus) {
    console.log(`Gateway Status: 🟢 RUNNING (${runningMode || 'Active via IPC'})`);
    if (session0Warning) {
      console.log('⚠️  Notice: Running under Windows Session 0 (LocalSystem). Desktop capture/input/app launch will be isolated.');
      console.log('   Switch to Interactive Logon mode with: brain gateway shutdown && brain gateway startup');
    }
    if (typeof ipcStatus === 'object') {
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
    console.log(
      JSON.stringify(
        servicePlan(
          process.platform === 'win32'
            ? extraArgs.includes('--service')
              ? 'nssm'
              : 'interactive-task'
            : process.platform === 'linux'
              ? 'systemd'
              : 'standalone'
        ),
        null,
        2
      )
    );
    break;
  case 'foreground':
  case 'run':
    await runForeground().catch((err) => { console.error('Gateway foreground error:', err); process.exit(1); });
    break;
  case 'start':
    if (extraArgs.includes('--foreground') || extraArgs.includes('-f')) {
      await runForeground().catch((err) => { console.error('Gateway foreground error:', err); process.exit(1); });
      break;
    }
    startGateway().catch((err) => { console.error('Failed to start gateway:', err.message); process.exit(1); });
    break;
  case 'stop':
    stopGateway().catch((err) => { console.error('Failed to stop gateway:', err.message); process.exit(1); });
    break;
  case 'restart':
  case 'reload':
    restartGateway().catch((err) => { console.error('Failed to restart gateway:', err.message); process.exit(1); });
    break;
  case 'status':
    statusGateway().catch((err) => { console.error('Failed to check gateway status:', err.message); process.exit(1); });
    break;
  case 'startup':
    cmdStartup(extraArgs, stopGateway).catch((err) => { console.error('Gateway startup:', err.message); process.exit(1); });
    break;
  case 'setup':
  case 'wizard':
    cmdSetup().catch((err) => { console.error('[Gateway Setup Error]', err?.message || err); process.exit(1); });
    break;
  case 'shutdown':
    cmdShutdown(extraArgs, stopGateway).catch((err) => { console.error('Gateway shutdown:', err.message); process.exit(1); });
    break;
  default:
    console.log('Usage: brain gateway [setup|plan|start|stop|restart|status|startup|shutdown]');
    process.exit(1);
}
