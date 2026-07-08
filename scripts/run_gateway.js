#!/usr/bin/env node
/**
 * Brain Harness Gateway - Daemon Runner
 * 백그라운드에서 게이트웨이를 독립 프로세스로 실행 (Windows / POSIX 완벽 호환)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PID_FILE = path.join(PROJECT_ROOT, 'data', 'gateway', 'gateway.pid');
const LOG_FILE = path.join(PROJECT_ROOT, 'data', 'gateway', 'gateway.log');
const GATEWAY_ENTRY = path.join(PROJECT_ROOT, 'src', 'gateway.js');

const isWindows = process.platform === 'win32';
const timestamp = () => new Date().toISOString();

/**
 * 전역 자원 정리 및 종료 함수
 */
function cleanupAndExit(code, logStream) {
  if (fs.existsSync(PID_FILE)) {
    try { fs.unlinkSync(PID_FILE); } catch {}
  }
  if (logStream && !logStream.destroyed) {
    logStream.end();
  }
  process.exit(code);
}

/**
 * 게이트웨이 데몬 시작
 */
async function startGateway() {
  // PID 및 로그 파일 디렉토리 생성
  const pidDir = path.dirname(PID_FILE);
  if (!fs.existsSync(pidDir)) {
    fs.mkdirSync(pidDir, { recursive: true });
  }

  // 이미 실행 중인지 확인
  if (fs.existsSync(PID_FILE)) {
    try {
      const existingPid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
      if (!isNaN(existingPid)) {
        process.kill(existingPid, 0); // 프로세스 존재 여부만 체크
        console.error(`Gateway already running with PID ${existingPid}`);
        process.exit(1);
      }
    } catch (e) {
      // 윈도우/리눅스 공통: ESRCH 에러(프로세스 없음)면 기존 파일 삭제 후 진행
      try { fs.unlinkSync(PID_FILE); } catch {}
    }
  }

  // 로그 파일 스트림 열기
  const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
  logStream.write(`\n[${timestamp()}] Starting Brain Harness Gateway...\n`);

  // 환경 변수 로드
  try {
    require('dotenv').config({ path: path.join(PROJECT_ROOT, '.env') });
  } catch (err) {
    // dotenv가 없거나 로드 실패 시 가볍게 무시하거나 디폴트 처리
  }

  console.log('Spawning gateway process...');

  /**
   * 크로스 플랫폼 데몬화 핵심 설정:
   * Windows든 POSIX든 부모 터미널 종료 시 자식이 죽지 않으려면 
   * detached: true가 필수이며, stdio가 'inherit'이 아니어야 합니다.
   */
  const outFd = fs.openSync(LOG_FILE, 'a');
  const spawnOptions = {
    cwd: PROJECT_ROOT,
    detached: true, 
    // 부모 터미널 표준 입출력과 완전히 단절 ('ignore' 또는 파일 직접 연결)
    stdio: ['ignore',outFd, outFd],//isWindows ? ['ignore', 'ignore', 'ignore'] : ['ignore', 'pipe', 'pipe'],
    windowsHide: true, // Windows에서 백그라운드 실행 시 CMD 창 깜빡임 방지
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV || 'production'
    }
  };

  // Windows의 경우 자식이 로그 파일 스트림에 직접 접근할 수 없으므로 
  // 게이트웨이 내부(gateway/index.js)에서 파일 로그를 작성하도록 설계하는 것이 가장 안전합니다.
  // 만약 런타임 자체 표준 출력을 쥐어짜서 파일로 강제 리다이렉트 해야 한다면 Windows인 경우 아래 주석을 해제하세요.
  /*
  if (isWindows) {
    const outFd = fs.openSync(LOG_FILE, 'a');
    spawnOptions.stdio = ['ignore', outFd, outFd];
  }
  */

  const child = spawn(process.execPath, [GATEWAY_ENTRY], spawnOptions);

  if (!child.pid) {
    console.error('Failed to spawn child process.');
    cleanupAndExit(1, logStream);
  }

  // PID 저장
  fs.writeFileSync(PID_FILE, String(child.pid));
  console.log(`Gateway spawned with PID ${child.pid}`);
  logStream.write(`[${timestamp()}] Gateway spawned with PID ${child.pid}\n`);

  // 중요: 부모 프로세스에서 자식에 대한 참조 포인터를 끊어주어야 
  // 부모가 종료(`process.exit`)되어도 Windows가 자식을 잡고 늘어지지 않습니다.
  child.unref();

  // POSIX 환경인 경우에만 실시간 스트림 관측 및 기동 확인 진행
  if (!isWindows) {
    child.on('error', (err) => {
      console.error('Child process error:', err);
      logStream.write(`[${timestamp()}] Child process error: ${err.message}\n`);
      cleanupAndExit(1, logStream);
    });

    child.on('exit', (code, signal) => {
      const msg = `Gateway exited prematurely (code: ${code}, signal: ${signal})`;
      logStream.write(`[${timestamp()}] ${msg}\n`);
      console.log(msg);
      if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
      logStream.end();
    });

    console.log('Waiting for gateway to be ready...');
    
    let startupConfirmed = false;
    const startupTimeout = setTimeout(() => {
      if (!startupConfirmed) {
        console.error('Gateway startup timeout - child may have failed silently');
        logStream.write(`[${timestamp()}] STARTUP TIMEOUT\n`);
        cleanupAndExit(1, logStream);
      }
    }, 15000);

    const checkStartup = (data) => {
      const msg = data.toString();
      if (msg.includes('Telegram callback query handler registered') ||
          msg.includes('IPC server listening') ||
          msg.includes('Gateway created')) {
        startupConfirmed = true;
        clearTimeout(startupTimeout);
        console.log('Gateway startup confirmed!');
        logStream.write(`[${timestamp()}] Gateway startup confirmed\n`);
        
        logStream.end();
        process.exit(0); // 부모 정상 종료, 자식은 백그라운드 순항
      }
    };

    child.stdout.on('data', checkStartup);
    child.stderr.on('data', checkStartup);
  } else {
    // Windows 환경 런타임 핸들링
    console.log('Windows Background Mode initialized.');
    console.log('Check status later via: node scripts/run_gateway.js status');
    
    // 자식이 완벽히 정착할 수 있도록 안전하게 2초 후 부모만 탈출
    setTimeout(() => {
      logStream.write(`[${timestamp()}] Detached parent process in Windows mode.\n`);
      logStream.end();
      //process.exit(0);
    }, 2000);
  }
}

/**
 * 게이트웨이 데몬 중지
 */
function stopGateway() {
  if (!fs.existsSync(PID_FILE)) {
    console.log('Gateway not running (no PID file)');
    return;
  }

  const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
  if (isNaN(pid)) {
    console.log('Invalid PID file found. Cleaning up.');
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    return;
  }
  
  try {
    // Windows는 원래 SIGTERM이 없으나 Node.js가 내부적으로 
    // 무조건적인 프로세스 종료(Terminate)로 에뮬레이트합니다.
    process.kill(pid, 'SIGTERM');
    console.log(`Sent terminate signal to gateway (PID ${pid})`);
    
    let attempts = 0;
    const checkInterval = setInterval(() => {
      try {
        process.kill(pid, 0); // 아직 살아있는지 확인
        attempts++;
        if (attempts > 10) {
          clearInterval(checkInterval);
          // 안 꺼지면 강력하게 강제 종료
          process.kill(pid, 'SIGKILL'); 
          console.log('Gateway force killed');
          if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
        }
      } catch {
        // 프로세스가 죽어서 에러가 발생하면 성공적으로 멈춘 것임
        clearInterval(checkInterval);
        if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
        console.log('Gateway stopped successfully.');
      }
    }, 500);
  } catch (e) {
    console.error('Failed to stop gateway:', e.message);
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  }
}

/**
 * 게이트웨이 상태 확인
 */
function statusGateway() {
  if (!fs.existsSync(PID_FILE)) {
    console.log('Gateway: STOPPED');
    return;
  }

  try {
    const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
    process.kill(pid, 0);
    console.log(`Gateway: RUNNING (PID ${pid})`);
    
    if (fs.existsSync(LOG_FILE)) {
      const logs = fs.readFileSync(LOG_FILE, 'utf-8')
        .trim()
        .split('\n')
        .slice(-15)
        .join('\n');
      console.log('\n--- Recent Logs ---');
      console.log(logs);
    }
  } catch {
    console.log('Gateway: STOPPED (stale PID file cleared)');
    try { fs.unlinkSync(PID_FILE); } catch {}
  }
}

// CLI 로직 진입점
const command = process.argv[2] || 'start';

switch (command) {
  case 'start':
    startGateway().catch(err => {
      console.error('Start failed:', err);
      process.exit(1);
    });
    break;
  case 'stop':
    stopGateway();
    break;
  case 'restart':
    stopGateway();
    setTimeout(() => {
      startGateway().catch(err => {
        console.error('Restart failed:', err);
        process.exit(1);
      });
    }, 2500);
    break;
  case 'status':
    statusGateway();
    break;
  default:
    console.log('Usage: node run_gateway.js [start|stop|restart|status]');
    process.exit(1);
}