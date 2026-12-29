// scripts/gateway/ipc-and-logs.js
// IPC control client, PID ownership helpers, and UTF-8 log rotation/printing for run_gateway.js.

import fs from 'fs';
import net from 'net';
import path from 'path';
import {
  ERROR_LOG_FILE,
  GATEWAY_DATA_DIR,
  IPC_SOCKET_PATH,
  LEGACY_SERVICE_LOG,
  LOG_FILE,
  PID_FILE,
  PROJECT_ROOT,
  timestamp,
} from './env.js';

export function cleanupAndExit(code, logStream) {
  if (logStream && !logStream.destroyed) {
    logStream.end();
  }
  process.exit(code);
}

/**
 * Sends a command to the running gateway daemon via IPC socket (for status checks and graceful shutdown)
 */
export function sendIpcRequest(action, payload = {}, timeoutMs = 1500) {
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
        clearTimeout(timer);
        client.destroy();
        done(null);
        return;
      }
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      clearTimeout(timer);
      try { done(JSON.parse(buffer.slice(0, newline).trim())); } catch { done(null); }
      client.end();
    });
    client.on('end', () => { clearTimeout(timer); done(null); });
    client.on('error', () => { clearTimeout(timer); done(null); });
  });
}

export async function queryGatewayIdentity(timeoutMs = 1000) {
  const ping = await sendIpcRequest('ping', {}, timeoutMs);
  if (ping?.ipcAddress && ping?.pid) return ping;
  // Supports pre-migration daemons, which did not implement ping.
  return ping ? await sendIpcRequest('status', {}, timeoutMs) : null;
}

export function readGatewayPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function isPidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function clearDeadGatewayPid(pid) {
  if (pid && readGatewayPid() === pid && !isPidAlive(pid)) {
    try { fs.unlinkSync(PID_FILE); } catch {}
  }
}

export async function requestOwnedStop(pid, status, action = 'stop') {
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
  try {
    heartbeat = JSON.parse(fs.readFileSync(path.join(GATEWAY_DATA_DIR, 'heartbeat.json'), 'utf8'));
  } catch {}
  if (heartbeat?.pid !== pid) {
    throw new Error('Cannot identify legacy gateway from its heartbeat; stop it using its original service.');
  }
  fs.writeFileSync(
    path.join(GATEWAY_DATA_DIR, 'control.json'),
    JSON.stringify({ action, requestedAt: Date.now() }),
    'utf8'
  );
}

export function sanitizeCorruptLogFile(filePath) {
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

export function rotateLogIfNeeded(filePath, maxBytes = 10 * 1024 * 1024) {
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

export function attachUtf8FileLogging() {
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

export async function waitForGatewayIpcReady(timeoutMs = 15000, previousPid = null) {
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

/**
 * Common log printer (supports both production data/gateway/gateway.log and legacy service log path)
 */
export function showRecentLogs() {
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
