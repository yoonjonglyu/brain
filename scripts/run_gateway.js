#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon & Service Runner
 * 백그라운드에서 게이트웨이를 독립 프로세스 또는 OS 서비스(NSSM / systemd)로 실행 및 제어
 */

import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn, execSync } from 'child_process';
import os from 'os';
import { pathToFileURL } from 'url';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(os.homedir(), '.brain');

function resolveGatewayDataDir() {
  if (process.env.BRAIN_DATA_DIR) {
    return path.join(path.resolve(process.env.BRAIN_DATA_DIR), 'gateway');
  }
  const isDevRepo =
    fs.existsSync(path.join(PROJECT_ROOT, '.git')) &&
    (path.resolve(process.cwd()) === path.resolve(PROJECT_ROOT) || process.env.BRAIN_DEV_MODE === '1');
  if (isDevRepo) {
    return path.join(PROJECT_ROOT, 'data', 'gateway');
  }
  return path.join(USER_HOME, 'data', 'gateway');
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
 * IPC 소켓을 통해 실행 중인 게이트웨이 데몬에 명령 전달 (상태 조회 및 우아한 종료용)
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

async function startGateway() {
  const platform = os.platform();

  // 1. OS 서비스가 이미 등록되어 있는지 체크
  let hasService = false;
  if (platform === 'linux') {
    try {
      const list = execSync(
        `systemctl list-unit-files ${SERVICE_NAME}.service`,
        { stdio: 'pipe' },
      ).toString();
      if (list.includes(SERVICE_NAME)) hasService = true;
    } catch {}
  } else if (platform === 'win32') {
    try {
      execSync(`sc query ${SERVICE_NAME}`, { stdio: 'ignore' });
      hasService = true;
    } catch {}
  }

  // 2. OS 서비스가 존재한다면 일반 spawn 대신 서비스를 기동(Start)시킴
  if (hasService) {
    if (!isAdmin()) {
      if (platform === 'win32') {
        console.log('🔄 OS 서비스를 시작하기 위해 관리자 권한이 필요합니다...');
        elevateWindows(['start']);
        return;
      } else if (platform === 'linux') {
        console.error('❌ systemd 서비스를 시작하려면 root 권한이 필요합니다.');
        console.log(`💡 sudo brain-gateway start 로 실행해주세요.`);
        process.exit(1);
      }
    }

    console.log(
      `[OS Service] 기존에 등록된 서비스를 시작합니다: ${SERVICE_NAME}`,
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
    console.log('🟢 서비스가 성공적으로 시작되었습니다.');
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
      path.join(process.cwd(), '.env'),
      path.join(USER_HOME, '.env'),
      path.join(PROJECT_ROOT, '.env'),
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
    cwd: PROJECT_ROOT,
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
 * 게이트웨이 재시작 (OS 서비스 실행 중 비관리자 환경에서는 IPC stop을 통해 NSSM/systemd 자동 재기동 유도)
 */
async function restartGateway() {
  const platform = os.platform();
  let hasService = false;
  if (platform === 'win32') {
    try {
      const query = execSync(`sc query ${SERVICE_NAME}`, { stdio: 'pipe' }).toString();
      if (query.includes('RUNNING')) hasService = true;
    } catch {}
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
 * 게이트웨이 정지 (IPC 우아한 종료 우선 시도 후 PID 시그널 및 OS 서비스 통합 제어)
 */
async function stopGateway() {
  const platform = os.platform();

  // 1. 현재 OS 서비스가 등록 및 실행 중인지 체크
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
    try {
      const query = execSync(`sc query ${SERVICE_NAME}`, {
        stdio: 'pipe',
      }).toString();
      if (query.includes('RUNNING') || query.includes('PAUSED')) hasService = true;
    } catch {}
  }

  // 2. OS 서비스가 실행 중인데 관리자 권한이 없다면 권한 상승 시도
  if (hasService && !isAdmin()) {
    if (platform === 'win32') {
      console.log(
        '🔄 서비스를 정지하기 위해 관리자 권한이 필요합니다. 권한 상승을 시도합니다...',
      );
      elevateWindows(['stop']);
      return;
    } else if (platform === 'linux') {
      console.error('❌ systemd 서비스를 정지하려면 root 권한이 필요합니다.');
      console.log(
        `💡 sudo node ${path.basename(process.argv[1])} stop 으로 실행해주세요.`,
      );
      process.exit(1);
    }
  }

  // 3. 권한 검증 완료 후 OS 서비스 정지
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

  // 4. 독립 데몬 정지: 우선 IPC 'stop' 명령으로 SQLite/Telegram 안전 종료 유도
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
 * 게이트웨이 상태 확인 (일반 프로세스, OS 서비스, IPC 실시간 상태 통합)
 */
async function statusGateway() {
  const platform = os.platform();
  let runningMode = null;

  // 1. OS 서비스 상태 조회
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
    try {
      const query = execSync(`sc query ${SERVICE_NAME}`, {
        stdio: 'pipe',
      }).toString();
      if (query.includes('RUNNING')) {
        runningMode = 'Managed by Windows Service';
      } else if (query.includes('PAUSED')) {
        console.log(`Gateway Status: ⏸️ PAUSED (Windows Service is paused - run 'pnpm run gateway:restart' to resume)`);
        showRecentLogs();
        return;
      }
    } catch {}
  }

  // 2. 일반 백그라운드 PID 상태 조회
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

  // 3. IPC 실시간 응답 확인
  const ipcStatus = await sendIpcRequest('status', {}, 1000);
  if (runningMode || ipcStatus) {
    console.log(`Gateway Status: 🟢 RUNNING (${runningMode || 'Active via IPC'})`);
    if (ipcStatus && typeof ipcStatus === 'object') {
      const tgInfo = ipcStatus.botInfo ? ` (@${ipcStatus.botInfo.username})` : '';
      console.log(`• Telegram: ${ipcStatus.telegram || 'unknown'}${tgInfo}`);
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

// 공통 로그 출력 함수 (운영 data/gateway/gateway.log 및 레거시 서비스 로그 경로 모두 지원)
function showRecentLogs() {
  const candidates = [LOG_FILE, ERROR_LOG_FILE, LEGACY_SERVICE_LOG];
  for (const logPath of candidates) {
    if (fs.existsSync(logPath)) {
      const content = fs.readFileSync(logPath, 'utf-8').trim();
      if (!content) continue;
      const logs = content.split('\n').slice(-15).join('\n');
      console.log(`\n--- Recent Logs (${path.relative(PROJECT_ROOT, logPath) || logPath}) ---`);
      console.log(logs);
      return;
    }
  }
}

async function cmdStartup(args) {
  const platform = os.platform();

  if (!isAdmin()) {
    if (platform === 'win32') {
      console.log('🔄 관리자 권한이 필요합니다. 권한 상승을 시도합니다...');
      elevateWindows(['startup', ...args]);
      return;
    } else if (platform === 'linux') {
      console.error('❌ 이 명령은 root 권한이 필요합니다.');
      console.log('💡 의도하신 명령 앞에 sudo를 붙여서 실행해주세요:');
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
 * 서비스 제거 커맨드
 * 사용법: node scripts/run_gateway.js shutdown
 */
async function cmdShutdown() {
  const platform = os.platform();
  if (!isAdmin()) {
    if (platform === 'win32') {
      console.log('🔄 관리자 권한이 필요합니다. 권한 상승을 시도합니다...');
      elevateWindows(['shutdown']);
      return;
    } else if (platform === 'linux') {
      console.error('❌ 이 명령은 root 권한이 필요합니다.');
      console.log('💡 의도하신 명령 앞에 sudo를 붙여서 실행해주세요:');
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

  const execStart = `${nodePath} ${targetScript}`;

  const serviceContent = `[Unit]
Description=Brain Harness Gateway
After=network.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${PROJECT_ROOT}
ExecStart=${execStart}
Restart=always
RestartSec=5
StandardOutput=append:${LOG_FILE}
StandardError=append:${ERROR_LOG_FILE}
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
`;

  try {
    const tmpPath = path.join(PROJECT_ROOT, 'deploy', `${SERVICE_NAME}.service`);
    fs.mkdirSync(path.dirname(tmpPath), { recursive: true });
    fs.writeFileSync(tmpPath, serviceContent);

    execSync(`sudo cp ${tmpPath} ${servicePath}`, { stdio: 'inherit' });
    execSync(`sudo systemctl daemon-reload`, { stdio: 'inherit' });
    execSync(`sudo systemctl enable ${SERVICE_NAME}`, { stdio: 'inherit' });
    execSync(`sudo systemctl start ${SERVICE_NAME}`, { stdio: 'inherit' });

    console.log(`✅ systemd service installed: ${SERVICE_NAME}`);
  } catch (e) {
    console.error('❌ Failed:', e.message);
    process.exit(1);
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
      console.log(`[OS Service] 기존 등록된 서비스(${SERVICE_NAME}) 설정을 최신 ${targetScript}로 갱신합니다...`);
      execSync(`"${nssmPath}" set ${SERVICE_NAME} Application "${nodePath}"`, { stdio: 'inherit' });
      execSync(`"${nssmPath}" set ${SERVICE_NAME} AppParameters ${appParams}`, { stdio: 'inherit' });
    } else {
      execSync(
        `"${nssmPath}" install ${SERVICE_NAME} "${nodePath}" ${appParams}`,
        { stdio: 'inherit' },
      );
    }
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppDirectory "${PROJECT_ROOT}"`,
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
 * 현재 프로세스가 관리자 권한을 가지고 있는지 확인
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
 * 관리자 권한으로 자기 자신을 다시 실행 (Windows 전용 자동 팝업)
 */
function elevateWindows(args) {
  const nodePath = process.execPath;
  const scriptPath = import.meta.filename;
  const allArgs = [scriptPath, ...args];
  const psArgsArray = `@(${allArgs.map((arg) => `'${arg.replace(/'/g, "''")}'`).join(', ')})`;
  const psCommand = `Start-Process -FilePath '${nodePath}' -ArgumentList ${psArgsArray} -Verb RunAs`;

  try {
    execSync(`powershell -NoProfile -NonInteractive -Command "${psCommand}"`, {
      stdio: 'inherit',
    });
    process.exit(0);
  } catch {
    console.error('❌ 관리자 권한 승인이 거부되었거나 실패했습니다.');
    process.exit(1);
  }
}

// 'brain gateway <cmd>' 원샷 CLI 호출과 'node scripts/run_gateway.js <cmd>' 직접 호출 모두 지원
const rawArg2 = (process.argv[2] || '').toLowerCase();
const isCliSubcommand = rawArg2 === 'gateway';
const command = ((isCliSubcommand ? process.argv[3] : process.argv[2]) || 'start').toLowerCase();
const extraArgs = isCliSubcommand ? process.argv.slice(4) : process.argv.slice(3);

switch (command) {
  case 'foreground':
  case 'run': {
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
