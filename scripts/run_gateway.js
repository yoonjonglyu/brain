#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon Runner
 * 백그라운드에서 게이트웨이를 독립 프로세스로 실행 (Windows / POSIX 완벽 호환)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const os = require('os');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PID_FILE = path.join(PROJECT_ROOT, 'data', 'gateway', 'gateway.pid');
const LOG_FILE = path.join(PROJECT_ROOT, 'data', 'gateway', 'gateway.log');
const GATEWAY_ENTRY = path.join(PROJECT_ROOT, 'src', 'gateway.ts');
const SERVICE_NAME = 'brain-harness-gateway';

const isWindows = process.platform === 'win32';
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

async function startGateway() {
  const platform = os.platform();
  
  // 1. OS 서비스가 이미 등록되어 있는지 체크
  let hasService = false;
  if (platform === 'linux') {
    try {
      // systemctl list-unit-files로 서비스가 등록되어 있는지 확인
      const list = execSync(
        `systemctl list-unit-files ${SERVICE_NAME}.service`,
        { stdio: 'pipe' },
      ).toString();
      if (list.includes(SERVICE_NAME)) hasService = true;
    } catch {}
  } else if (platform === 'win32') {
    try {
      // sc query로 서비스 존재 여부 확인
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
    return; // 일반 spawn 로직으로 넘어가지 않고 종료
  }
  const pidDir = path.dirname(PID_FILE);
  if (!fs.existsSync(pidDir)) {
    fs.mkdirSync(pidDir, { recursive: true });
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
    } catch (e) {
      try {
        fs.unlinkSync(PID_FILE);
      } catch {}
    }
  }

  const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
  logStream.write(`\n[${timestamp()}] Starting Brain Harness Gateway...\n`);

  try {
    require('dotenv').config({ path: path.join(PROJECT_ROOT, '.env') });
  } catch (err) {}

  console.log('Spawning gateway process...');

  // POSIX에서는 기동 확인을 위해 우선 'pipe'로 연결하고, 확인 후 파일로 전환하거나 unref 합니다.
  // Windows는 파이프 유지가 까다로우므로 바로 파일 디스크립터나 ignore를 추천합니다.
  let spawnOptions;
  if (isWindows) {
    const outFd = fs.openSync(LOG_FILE, 'a');
    spawnOptions = {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: ['ignore', outFd, outFd],
      windowsHide: true,
      env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
    };
  } else {
    spawnOptions = {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'], // 출력 스트림을 부모가 가로챔
      env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
    };
  }

  const isTs = GATEWAY_ENTRY.endsWith('.ts');
  const spawnArgs = isTs ? ['--import', 'tsx', GATEWAY_ENTRY] : [GATEWAY_ENTRY];
  const child = spawn(process.execPath, spawnArgs, spawnOptions);

  if (!child.pid) {
    console.error('Failed to spawn child process.');
    cleanupAndExit(1, logStream);
  }

  fs.writeFileSync(PID_FILE, String(child.pid));
  console.log(`Gateway spawned with PID ${child.pid}`);
  logStream.write(`[${timestamp()}] Gateway spawned with PID ${child.pid}\n`);

  if (!isWindows) {
    // 로그 파일에 자식 프로세스 스트림을 직접 연결해 주는 프록시 역할
    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);

    child.on('error', (err) => {
      console.error('Child process error:', err);
      cleanupAndExit(1, logStream);
    });

    console.log('Waiting for gateway to be ready...');

    let startupConfirmed = false;
    const startupTimeout = setTimeout(() => {
      if (!startupConfirmed) {
        console.error(
          'Gateway startup timeout - child may have failed silently',
        );
        cleanupAndExit(1, logStream);
      }
    }, 15000);

    const checkStartup = (data) => {
      const msg = data.toString();
      if (
        msg.includes('Telegram callback query handler registered') ||
        msg.includes('IPC server listening') ||
        msg.includes('Gateway created')
      ) {
        startupConfirmed = true;
        clearTimeout(startupTimeout);
        console.log('Gateway startup confirmed!');

        // 중요: 부모가 종료되어도 자식이 살아남도록 레퍼런스 해제
        child.unref();
        logStream.end();
        process.exit(0);
      }
    };

    child.stdout.on('data', checkStartup);
    child.stderr.on('data', checkStartup);
  } else {
    child.unref();
    console.log('Windows Background Mode initialized.');
    setTimeout(() => {
      logStream.end();
      process.exit(0);
    }, 2000);
  }
}

/**
 * 게이트웨이 정지 (권한 자동 상승 반영)(일반 PID 프로세스 및 OS 서비스 통합 제어)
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
      if (query.includes('RUNNING')) hasService = true;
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

  // 3. 권한 검증 완료 후 실제 정지 로직 수행
  console.log('Stopping active gateway services...');

  if (platform === 'linux' && hasService) {
    // 이미 위에서 isAdmin()을 통과했으므로 sudo 없이 실행 가능
    execSync(`systemctl stop ${SERVICE_NAME}`, { stdio: 'inherit' });
    console.log('✅ [systemd] Service stopped successfully.');
    return;
  } else if (platform === 'win32' && hasService) {
    execSync(`net stop ${SERVICE_NAME}`, { stdio: 'inherit' });
    console.log('✅ [Windows Service] Service stopped successfully.');
    return;
  }

  // 4. OS 서비스가 없다면 일반 PID 파일 기반 독립 데몬 정지 (일반 권한으로도 가능)
  if (!fs.existsSync(PID_FILE)) {
    console.log('Gateway not running (No active OS service or PID file found)');
    return;
  }

  const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
  if (isNaN(pid)) {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    return;
  }

  try {
    process.kill(pid, 'SIGTERM');
    console.log(
      `Sent terminate signal to independent gateway process (PID ${pid})`,
    );

    let attempts = 0;
    const checkInterval = setInterval(() => {
      try {
        process.kill(pid, 0);
        attempts++;
        if (attempts > 10) {
          clearInterval(checkInterval);
          process.kill(pid, 'SIGKILL');
          console.log('Gateway force killed');
          if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
        }
      } catch {
        clearInterval(checkInterval);
        if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
        console.log('✅ Independent gateway process stopped successfully.');
      }
    }, 500);
  } catch (e) {
    console.error('Failed to stop gateway:', e.message);
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  }
}

/**
 * 게이트웨이 상태 확인 (일반 및 OS 서비스 통합)
 */
function statusGateway() {
  const platform = os.platform();

  // 1. OS 서비스 상태 조회
  if (platform === 'linux') {
    try {
      const status = execSync(`systemctl status ${SERVICE_NAME}`, {
        stdio: 'pipe',
      }).toString();
      if (status.includes('Active: active')) {
        console.log(`Gateway Status: 🟢 RUNNING (Managed by systemd)`);
        showRecentLogs();
        return;
      }
    } catch (e) {}
  } else if (platform === 'win32') {
    try {
      const query = execSync(`sc query ${SERVICE_NAME}`, {
        stdio: 'pipe',
      }).toString();
      if (query.includes('RUNNING')) {
        console.log(`Gateway Status: 🟢 RUNNING (Managed by Windows Service)`);
        showRecentLogs();
        return;
      } else if (query.includes('PAUSED')) {
        console.log(`Gateway Status: ⏸️ PAUSED (Windows Service is paused - run 'pnpm run gateway:restart' to resume)`);
        showRecentLogs();
        return;
      }
    } catch (e) {}
  }

  // 2. 일반 백그라운드 프로세스 상태 조회
  if (!fs.existsSync(PID_FILE)) {
    console.log('Gateway Status: 🔴 STOPPED');
    return;
  }

  try {
    const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
    process.kill(pid, 0);
    console.log(`Gateway Status: 🟢 RUNNING (Independent Daemon, PID ${pid})`);
    showRecentLogs();
  } catch {
    console.log('Gateway Status: 🔴 STOPPED (stale PID file cleared)');
    try {
      fs.unlinkSync(PID_FILE);
    } catch {}
  }
}

// 공통 로그 출력 함수
function showRecentLogs() {
  if (fs.existsSync(LOG_FILE)) {
    const logs = fs
      .readFileSync(LOG_FILE, 'utf-8')
      .trim()
      .split('\n')
      .slice(-15)
      .join('\n');
    console.log('\n--- Recent Logs ---');
    console.log(logs);
  }
}

async function cmdStartup(args) {
  const platform = os.platform();

  // 권한 체크 및 자동 상승 로직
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

  // --- 기존 서비스 설치 로직 시작 ---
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
 * 서비스 제거 커맨드 (추가 기능)
 * 사용법: node run_gateway.js shutdown
 */
async function cmdShutdown() {
  const platform = os.platform();
  // 권한 체크 및 자동 상승 로직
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

/** startup installation */

async function installSystemdService() {
  const servicePath = `/etc/systemd/system/${SERVICE_NAME}.service`;
  const user = process.env.SUDO_USER || process.env.USER;
  const nodePath = process.execPath;

  // 💡 포인트: 무한루프 방지를 위해 서비스 실행 타겟을 run_gateway.js가 아닌 GATEWAY_ENTRY(src/gateway.js)로 직접 타겟팅합니다.
  const targetScript = GATEWAY_ENTRY;
  const logDir = path.join(os.homedir(), '.brain-harness-gateway', 'logs');

  fs.mkdirSync(logDir, { recursive: true });

  const isTs = targetScript.endsWith('.ts');
  const execStart = isTs ? `${nodePath} --import tsx ${targetScript}` : `${nodePath} ${targetScript}`;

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
StandardOutput=append:${path.join(logDir, 'gateway.log')}
StandardError=append:${path.join(logDir, 'gateway-error.log')}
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

  // 💡 여기도 마찬가지로 서비스가 직접 코어 스크립트를 바라보게 설정합니다.
  const targetScript = GATEWAY_ENTRY;
  const logDir = path.join(os.homedir(), '.brain-harness-gateway', 'logs');
  fs.mkdirSync(logDir, { recursive: true });

  if (!fs.existsSync(nssmPath)) {
    console.error('❌ NSSM not found. Place at: tools/nssm.exe');
    process.exit(1);
  }

  try {
    const isTs = targetScript.endsWith('.ts');
    const appParams = isTs ? `--import tsx "${targetScript}"` : `"${targetScript}"`;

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
      `"${nssmPath}" set ${SERVICE_NAME} AppStdout "${path.join(logDir, 'gateway.log')}"`,
      { stdio: 'inherit' },
    );
    execSync(
      `"${nssmPath}" set ${SERVICE_NAME} AppStderr "${path.join(logDir, 'gateway-error.log')}"`,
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
    // UID가 0이면 root(관리자) 권한입니다.
    return process.getuid && process.getuid() === 0;
  } else if (platform === 'win32') {
    try {
      // Windows에서는 관리자 권한이 없으면 net session 명령이 실패합니다.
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

  // 💡 핵심 수정: process.argv[1] 대신 __filename을 사용하여
  // 글로벌 CLI 환경에서도 실제 run_gateway.js의 절대 경로를 참조하도록 합니다.
  const scriptPath = __filename;

  // 모든 인자를 배열화
  const allArgs = [scriptPath, ...args];

  // PowerShell 배열 문법 @('인자1', '인자2') 형태로 안전하게 매핑
  const psArgsArray = `@(${allArgs.map((arg) => `'${arg.replace(/'/g, "''")}'`).join(', ')})`;

  // 💡 문제 추적을 위해 새 창이 뜨고 에러가 나더라도 바로 닫히지 않도록
  // PowerShell의 -NoExit 옵션을 임시로 주거나, 안전하게 명령어 구조를 전달합니다.
  const psCommand = `Start-Process -FilePath '${nodePath}' -ArgumentList ${psArgsArray} -Verb RunAs`;

  try {
    execSync(`powershell -NoProfile -NonInteractive -Command "${psCommand}"`, {
      stdio: 'inherit',
    });
    process.exit(0);
  } catch (e) {
    console.error('❌ 관리자 권한 승인이 거부되었거나 실패했습니다.');
    process.exit(1);
  }
}

const command = process.argv[2] || 'start';

switch (command) {
  case 'start':
    startGateway().catch(() => process.exit(1));
    break;
  case 'stop':
    stopGateway().catch(() => process.exit(1)); // async 대응
    break;
  case 'restart':
    stopGateway().then(() => {
      setTimeout(() => {
        startGateway().catch(() => process.exit(1));
      }, 2500);
    });
    break;
  case 'status':
    statusGateway();
    break;
  case 'startup':
    cmdStartup(process.argv.slice(3)).catch(() => process.exit(1));
    break;
  case 'shutdown': // 서비스 완전 제거 메뉴 추가
    cmdShutdown().catch(() => process.exit(1));
    break;
  default:
    console.log(
      'Usage: node run_gateway.js [start|stop|restart|status|startup|shutdown]',
    );
    process.exit(1);
}
