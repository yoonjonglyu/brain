import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { USER_HOME } from './paths.js';

const active = new Set<ChildProcess>();
interface Server {
  child: ChildProcess;
  waiters: number;
  warm: boolean;
  failure?: Error;
}
const servers = new Map<number, Server>();
let shutdown = new AbortController();

function track(child: ChildProcess): void {
  if (!process.listeners('exit').includes(stopLocalVoice)) process.once('exit', stopLocalVoice);
  active.add(child);
  child.once('close', () => {
    active.delete(child);
    if (!active.size) process.off('exit', stopLocalVoice);
  });
}

function terminate(child: ChildProcess): void {
  if (!active.delete(child) || !child.pid || child.exitCode !== null || child.signalCode !== null || child.killed) return;
  // A Windows venv launcher can own another python.exe. Kill its tree before the launcher exits.
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore', timeout: 3000 });
      return;
    } catch { /* Already gone or taskkill unavailable. */ }
  }
  child.kill('SIGKILL');
}

export function stopLocalVoice(): void {
  shutdown.abort();
  shutdown = new AbortController();
  for (const child of active) terminate(child);
  servers.clear();

}

function environment() {
  return { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
}

async function ready(port: number, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/health', {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(800)]),
    });
    const status = await response.json() as { ok?: boolean; engine?: string };
    return response.ok && status.ok === true && status.engine === 'sherpa-onnx-sense-voice-int8';
  } catch {
    return false;
  }
}

async function warmServer(port: number, python: string, script: string, signal: AbortSignal): Promise<void> {
  if (await ready(port, signal)) {
    const existing = servers.get(port);
    if (existing) existing.warm = true;
    return; // A server started elsewhere is never adopted or killed.
  }
  signal.throwIfAborted();
  let server = servers.get(port);
  if (!server) {
    const child = spawn(python, [script], {
      cwd: path.dirname(script), env: environment(), windowsHide: true, shell: false, stdio: 'ignore',
    });
    const entry: Server = { child, waiters: 0, warm: false };
    servers.set(port, entry);
    server = entry;
    track(child);
    child.once('error', error => { entry.failure = error; });
    child.once('close', () => {
      if (servers.get(port) === entry) servers.delete(port);
    });
    child.unref(); // A one-shot CLI must still be able to exit.
  }
  server.waiters++;
  try {
    for (;;) {
      if (server.failure) throw server.failure;
      if (servers.get(port) !== server) throw new Error('Local STT server exited before readiness');
      await delay(200, undefined, { signal });
      if (await ready(port, signal)) {
        server.warm = true;
        return;
      }
    }
  } finally {
    server.waiters--;
    if (!server.waiters && !server.warm && servers.get(port) === server) {
      servers.delete(port);
      terminate(server.child);
    }
  }
}

// Only the standard Windows SenseVoice pair has the daemon contract. Other CLI providers run unchanged.
function localPair(command: string, args: string[]) {
  if (process.platform !== 'win32' || args.length < 2 || !['--file', '--timeout'].includes(args[1])) return;
  const dir = path.join(USER_HOME, 'tools', 'stt');
  const bin = path.join(dir, '.venv', 'Scripts');
  const script = path.join(dir, 'stt_server.py');
  if (path.relative(bin, command).toLowerCase() !== 'python.exe' ||
      path.relative(dir, args[0]).toLowerCase() !== 'stt_cli.py' || !existsSync(script)) return;
  const pythonw = path.join(bin, 'pythonw.exe');
  return { python: existsSync(pythonw) ? pythonw : command, script };
}

export async function runLocalVoice(command: string, args: string[], timeoutMs: number, external?: AbortSignal) {
  const timeout = AbortSignal.timeout(Math.max(1, Math.trunc(timeoutMs)));
  const signal = AbortSignal.any([shutdown.signal, timeout, ...(external ? [external] : [])]);
  signal.throwIfAborted();
  const pair = localPair(command, args);
  if (pair) {
    const port = Number(process.env.BRAIN_STT_PORT || 8765);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid BRAIN_STT_PORT');
    await warmServer(port, pair.python, pair.script, signal);
    signal.throwIfAborted();
    command = pair.python;
  }

  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(command, args, {
      windowsHide: true, shell: false, encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024, env: environment(),
    }, (error, stdout, stderr) => {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) reject(signal.reason);
      else if (error) reject(error);
      else resolve({ stdout, stderr });
    });
    track(child);
    const cancel = () => terminate(child);
    signal.addEventListener('abort', cancel, { once: true });
    child.stdin?.end();
  });
}
