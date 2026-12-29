// scripts/gateway/os-service.js
// Windows NSSM / Interactive Logon Task and Linux systemd lifecycle helpers for run_gateway.js.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, execSync } from 'child_process';
import { isCurrentServiceCommand } from '../gateway-service-config.js';
import {
  GATEWAY_DATA_DIR,
  INTERACTIVE_LAUNCHER,
  INTERACTIVE_TASK_NAME,
  NSSM_PATH,
  RUN_GATEWAY_PATH,
  SERVICE_NAME,
  SERVICE_RUNNER,
  USER_HOME,
  isWindows,
  resolveConfiguredDataDir,
  resolveDefaultWorkspace,
  servicePlan,
} from './env.js';
import {
  queryGatewayIdentity,
  showRecentLogs,
  waitForGatewayIpcReady,
} from './ipc-and-logs.js';

export function runPowershellEncoded(script, opts = {}) {
  const wrapped = `$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`;
  const b64 = Buffer.from(wrapped, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

export function getWindowsServiceStatus() {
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

export function getWindowsInteractiveTaskStatus() {
  if (!isWindows) return { exists: false, running: false, state: 'unsupported' };
  try {
    const ps = `$t = Get-ScheduledTask -TaskName '${INTERACTIVE_TASK_NAME}' -ErrorAction SilentlyContinue; if ($t) { @{ exists = $true; state = [string]$t.State; running = ([string]$t.State -eq 'Running') } | ConvertTo-Json -Compress } else { '{"exists":false,"running":false,"state":"none"}' }`;
    const out = runPowershellEncoded(ps).trim();
    if (out) return JSON.parse(out);
  } catch {}
  return { exists: false, running: false, state: 'none' };
}

export function getLinuxServiceStatus() {
  try {
    const out = execFileSync(
      'systemctl',
      ['show', SERVICE_NAME + '.service', '--property=LoadState', '--property=ActiveState', '--property=ExecStart'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    return {
      exists: /LoadState=(?!not-found\b)\S+/.test(out),
      running: /ActiveState=(?:active|activating|reloading)\b/.test(out),
      command: out,
    };
  } catch {
    return { exists: false, running: false, command: '' };
  }
}

export function assertServiceRegistrationCurrent() {
  let command = '';
  if (isWindows) {
    try {
      command = runPowershellEncoded(
        "$p=Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\brain-harness-gateway\\Parameters' -ErrorAction Stop; [string]$p.AppParameters"
      );
    } catch {}
  } else if (process.platform === 'linux') {
    command = getLinuxServiceStatus().command;
  }
  if (!isCurrentServiceCommand(command, SERVICE_RUNNER, RUN_GATEWAY_PATH, process.platform)) {
    throw new Error(
      'Gateway service uses a legacy or unverifiable entry point. Re-register it from this checkout: ' +
        (isWindows ? 'brain gateway startup --service' : 'sudo brain gateway startup') +
        '. Existing data is retained.'
    );
  }
}

export function nssm(args) {
  if (!fs.existsSync(NSSM_PATH)) throw new Error('NSSM not found in Brain package. Reinstall the package.');
  return execFileSync(NSSM_PATH, args, { stdio: 'inherit', windowsHide: true });
}

export function runSystemctl(args) {
  return execFileSync('systemctl', args, { stdio: 'inherit' });
}

export function requireNoElevation(extraArgs) {
  if (extraArgs.includes('--no-elevate')) {
    throw new Error('Administrator privileges are required. Run the command in an elevated terminal.');
  }
}

export function ensureInteractiveLauncherScript() {
  fs.mkdirSync(GATEWAY_DATA_DIR, { recursive: true });
  const legacyPsLauncher = path.join(GATEWAY_DATA_DIR, 'launch-interactive.ps1');
  if (fs.existsSync(legacyPsLauncher)) {
    try { fs.unlinkSync(legacyPsLauncher); } catch {}
  }
  const vbsEsc = (s) => String(s).replace(/"/g, '""');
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
    `cmd = """${vbsEsc(process.execPath)}"" ""${vbsEsc(SERVICE_RUNNER)}"" foreground --log-file"`,
    'exitCode = sh.Run(cmd, 0, True)',
    'WScript.Quit exitCode',
    '',
  ];
  fs.writeFileSync(INTERACTIVE_LAUNCHER, vbsLines.join('\r\n'), 'utf8');
  return INTERACTIVE_LAUNCHER;
}

export async function installWindowsInteractiveTask() {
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

export async function installSystemdService() {
  const plan = servicePlan('systemd');
  const user = process.env.SUDO_USER || os.userInfo().username;
  if (user === 'root') throw new Error('Register systemd from the non-root Brain account using sudo.');
  const servicePath = '/etc/systemd/system/' + SERVICE_NAME + '.service';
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
  if (!(await waitForGatewayIpcReady(15000))) {
    throw new Error('systemd registered the gateway, but IPC is not ready. Inspect journalctl and gateway logs.');
  }
  console.log('systemd gateway registered and ready.');
}

export async function installNSSMService() {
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
  if (!(await waitForGatewayIpcReady(15000))) {
    throw new Error('NSSM registered the gateway, but IPC is not ready. Inspect gateway logs.');
  }
  console.log('NSSM gateway registered and ready.');
}

/**
 * Check whether the current process has administrator privileges
 */
export function isAdmin() {
  const platform = os.platform();
  if (platform === 'linux' || platform === 'darwin') {
    return process.getuid && process.getuid() === 0;
  }
  if (platform === 'win32') {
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
 * Re-run scripts/run_gateway.js with administrator privileges (Windows auto-elevation prompt)
 */
export function elevateWindows(args) {
  const nodePath = process.execPath;
  const allArgs = [RUN_GATEWAY_PATH, ...args];
  if (allArgs.some((arg) => /["\r\n\0]/.test(String(arg)))) {
    throw new Error('Invalid elevation argument.');
  }
  const commandLine = allArgs.map((arg) => '"' + String(arg) + '"').join(' ');
  const esc = (value) => String(value).replace(/'/g, "''");
  const psCommand =
    "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath '" +
    esc(nodePath) +
    "' -ArgumentList '" +
    esc(commandLine) +
    "' -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode";
  try {
    runPowershellEncoded(psCommand, { stdio: 'inherit' });
    process.exit(0);
  } catch {
    console.error('Administrator elevation was denied or the elevated gateway command failed.');
    process.exit(1);
  }
}

export async function cmdStartup(args, stopGatewayFn) {
  const platform = os.platform();
  const forceService = args.includes('--service') || args.includes('--headless');

  if (platform === 'win32' && !forceService) {
    if (getWindowsServiceStatus().exists) {
      throw new Error('NSSM is registered. Run brain gateway shutdown before switching startup modes.');
    }
    const task = getWindowsInteractiveTaskStatus();
    if (task.running) await stopGatewayFn();
    else if (!task.exists && (await queryGatewayIdentity(1000))) {
      throw new Error('Stop the standalone gateway before registering startup.');
    }
    await installWindowsInteractiveTask();
    return;
  }

  if (!isAdmin()) {
    requireNoElevation(args);
    if (platform === 'win32') {
      console.log('🔄 Administrator privileges are required for headless NSSM service installation. Attempting elevation...');
      elevateWindows(['startup', ...args]);
      return;
    }
    if (platform === 'linux') {
      console.error('❌ This command requires root privileges.');
      console.log(`💡 Please run with sudo before the command:`);
      console.log(`   sudo node ${path.basename(RUN_GATEWAY_PATH)} startup`);
      process.exit(1);
    }
  }

  if (platform === 'win32' && getWindowsInteractiveTaskStatus().exists) {
    throw new Error('Interactive startup is registered. Run brain gateway shutdown before switching to NSSM.');
  }
  const registered = platform === 'linux' ? getLinuxServiceStatus().exists : getWindowsServiceStatus().exists;
  if (!registered && (await queryGatewayIdentity(1000))) {
    throw new Error('Stop the standalone gateway before registering startup.');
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

export async function cmdShutdown(extraArgs, stopGatewayFn) {
  const platform = os.platform();
  if (platform !== 'win32' && platform !== 'linux') return;
  const task = platform === 'win32' ? getWindowsInteractiveTaskStatus() : { exists: false };
  const svc = platform === 'win32' ? getWindowsServiceStatus() : getLinuxServiceStatus();
  if (svc.exists && !isAdmin()) {
    requireNoElevation(extraArgs);
    if (platform === 'win32') { elevateWindows(['shutdown']); return; }
    throw new Error('Root privileges required: sudo brain gateway shutdown');
  }
  if (task.exists) {
    if (task.running) await stopGatewayFn();
    runPowershellEncoded(
      "$ErrorActionPreference='Stop'; Unregister-ScheduledTask -TaskName '" + INTERACTIVE_TASK_NAME + "' -Confirm:$false"
    );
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
    if (getWindowsServiceStatus().exists) {
      throw new Error('Service deletion is pending. Close service handles and retry before purging data.');
    }
  }
  console.log('Gateway service unregistered; user data preserved.');
}
