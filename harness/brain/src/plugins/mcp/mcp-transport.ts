// src/plugins/mcp/mcp-transport.ts
// Zero-Dependency Stdio & Streamable HTTP JSON-RPC 2.0 Transports for MCP Servers

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import PATHS from '../../infra/paths.js';
import type { McpRequestOptions, McpTransport } from './mcp-types.js';
import envSanitizer from '../../core/sandbox/env-sanitizer.js';
import { assertSafePublicUrl } from '../../guards/ssrf-guard.js';

const MAX_STDERR_LINES = 25;
const WINDOWS_CMD_SHIM_RE = /^(?:npx|npm|pnpm|yarn|uvx)$/i;
const WINDOWS_CMD_META_RE = /[&|;<>^%!()\r\n"]/;
const NPX_RESOLVABLE_PKG_RE = /^((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:@latest)?$/i;

function isInsideDir(candidate: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolvePkgJsBin(pkgDir: string, pkgName: string): { binPath: string; mtimeMs: number } | null {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  try {
    if (!fs.existsSync(pkgJsonPath)) return null;
    const stat = fs.statSync(pkgJsonPath);
    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    const binField = pkgJson?.bin;
    let relBin: string | null = null;
    if (typeof binField === 'string') {
      relBin = binField;
    } else if (binField && typeof binField === 'object') {
      const shortName = pkgName.includes('/') ? pkgName.split('/')[1] : pkgName;
      const candidateKey =
        typeof binField[shortName] === 'string'
          ? shortName
          : Object.keys(binField).find((k) => typeof binField[k] === 'string');
      if (candidateKey) relBin = binField[candidateKey];
    }
    if (!relBin || !/\.(?:c|m)?js$/i.test(relBin)) return null;
    const absBin = path.resolve(pkgDir, relBin);
    if (!isInsideDir(absBin, pkgDir) || !fs.existsSync(absBin)) return null;
    return { binPath: absBin, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Resolves an unpinned or `@latest` `npx [-y|--yes] <pkg> ...args` invocation directly to a
 * preinstalled JS entrypoint (`<BRAIN_HOME>/mcp-bins`, global `node_modules`, or npm's `_npx` cache),
 * avoiding ~10s+ npx cold-spawn overhead. Returns null on any miss, semver pin, or unsafe bin path.
 */
export function resolveCachedNpxBin(
  command: string,
  args: string[] = [],
  opts: { cacheDirs?: string[]; nodeModuleDirs?: string[]; execPath?: string } = {}
): { command: string; args: string[] } | null {
  if (String(command || '').trim().toLowerCase() !== 'npx') return null;

  let idx = 0;
  while (idx < args.length && (args[idx] === '-y' || args[idx] === '--yes')) {
    idx++;
  }
  const rawPkg = args[idx];
  if (!rawPkg || rawPkg.startsWith('-')) return null;
  const pkgMatch = NPX_RESOLVABLE_PKG_RE.exec(rawPkg);
  if (!pkgMatch) return null;
  const pkgName = pkgMatch[1];
  const restArgs = args.slice(idx + 1);
  const execPath = opts.execPath || process.execPath;

  const defaultNodeModuleDirs = [
    path.join(PATHS.userHome, 'mcp-bins', 'node_modules'),
    process.env.npm_config_prefix
      ? path.join(
          process.env.npm_config_prefix,
          process.platform === 'win32' ? 'node_modules' : path.join('lib', 'node_modules')
        )
      : '',
    process.platform === 'win32' && process.env.APPDATA
      ? path.join(process.env.APPDATA, 'npm', 'node_modules')
      : '',
    process.platform !== 'win32' ? '/usr/local/lib/node_modules' : '',
    process.platform !== 'win32' ? '/usr/lib/node_modules' : '',
  ].filter(Boolean) as string[];
  const nodeModuleDirs = Array.from(new Set(opts.nodeModuleDirs || defaultNodeModuleDirs));

  for (const nmDir of nodeModuleDirs) {
    const hit = resolvePkgJsBin(path.join(nmDir, ...pkgName.split('/')), pkgName);
    if (hit) {
      return { command: execPath, args: [hit.binPath, ...restArgs] };
    }
  }

  const defaultCaches = [
    process.env.npm_config_cache,
    path.join(os.homedir(), 'npm-cache'),
    path.join(os.homedir(), '.npm'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'npm-cache') : '',
  ].filter(Boolean) as string[];
  const cacheDirs = Array.from(new Set(opts.cacheDirs || defaultCaches));

  let best: { binPath: string; mtimeMs: number } | null = null;
  for (const cacheDir of cacheDirs) {
    const npxRoot = path.join(cacheDir, '_npx');
    let hashDirs: fs.Dirent[];
    try {
      hashDirs = fs.readdirSync(npxRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of hashDirs) {
      if (!ent.isDirectory()) continue;
      const hit = resolvePkgJsBin(path.join(npxRoot, ent.name, 'node_modules', ...pkgName.split('/')), pkgName);
      if (hit && (!best || hit.mtimeMs > best.mtimeMs)) {
        best = hit;
      }
    }
  }

  if (!best) return null;
  return {
    command: execPath,
    args: [best.binPath, ...restArgs],
  };
}

export function resolveWindowsSpawnCommand(
  command: string,
  args: string[] = [],
  platform: NodeJS.Platform = process.platform
): { command: string; args: string[] } {
  if (platform === 'win32' && (WINDOWS_CMD_SHIM_RE.test(command) || /\.(?:cmd|bat)$/i.test(command))) {
    for (const part of [command, ...args]) {
      if (WINDOWS_CMD_META_RE.test(String(part ?? ''))) {
        throw new Error(`Security Violation: Unsafe cmd.exe metacharacter in MCP command/args: ${part}`);
      }
    }
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', command, ...args],
    };
  }
  return { command, args };
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof (AbortSignal as any).any === 'function') {
    return (AbortSignal as any).any([timeoutSignal, externalSignal]);
  }
  const controller = new AbortController();
  const onAbort = (src: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(src.reason || createAbortError('MCP request aborted'));
    }
  };
  if (externalSignal.aborted) {
    onAbort(externalSignal);
  } else {
    externalSignal.addEventListener('abort', () => onAbort(externalSignal), { once: true });
    timeoutSignal.addEventListener('abort', () => onAbort(timeoutSignal), { once: true });
  }
  return controller.signal;
}

export class StdioMcpTransport implements McpTransport {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private buffer = '';
  private stderrBuffer = '';
  private recentStderr: string[] = [];
  private notificationHandlers = new Set<(method: string, params: any) => void>();
  private pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; cleanupAbort?: () => void }
  >();
  private command: string;
  private args: string[];
  private env: Record<string, string>;
  private timeoutMs: number;

  constructor(command: string, args: string[] = [], env: Record<string, string> = {}, timeoutMs: number = 20000) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.timeoutMs = timeoutMs;
  }

  public getRecentStderr(): string[] {
    return [...this.recentStderr];
  }

  public isAlive(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  public onNotification(handler: (method: string, params: any) => void): void {
    this.notificationHandlers.add(handler);
  }

  private pushStderrLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    this.recentStderr.push(trimmed);
    if (this.recentStderr.length > MAX_STDERR_LINES) {
      this.recentStderr.shift();
    }
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return this.proc;

    const sanitizedParentEnv = envSanitizer.sanitize();

    const fastPath =
      process.env.BRAIN_MCP_DISABLE_NPX_FASTPATH === 'true'
        ? null
        : resolveCachedNpxBin(this.command, this.args);
    const resolved = fastPath || resolveWindowsSpawnCommand(this.command, this.args);
    this.proc = spawn(resolved.command, resolved.args, {
      env: { ...sanitizedParentEnv, ...this.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc.stdin.on('error', (err) => {
      failPending(`MCP stdio stdin error (${this.command}): ${scrubSecretsFromText(String(err.message || ''))}`);
    });

    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk: string) => {
      this.stderrBuffer += chunk;
      const lines = this.stderrBuffer.split(/\r?\n/);
      this.stderrBuffer = lines.pop() || '';
      for (const line of lines) {
        this.pushStderrLine(scrubSecretsFromText(line).slice(0, 160));
      }
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            entry.cleanupAbort?.();
            if (msg.error) {
              entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            } else {
              entry.resolve(msg.result);
            }
          } else if (typeof msg.method === 'string' && msg.id === undefined) {
            for (const handler of this.notificationHandlers) {
              try {
                handler(msg.method, msg.params);
              } catch {}
            }
          }
        } catch {}
      }
    });

    const failPending = (reason: string) => {
      for (const [, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.cleanupAbort?.();
        entry.reject(new Error(reason));
      }
      this.pending.clear();
      this.proc = null;
    };

    this.proc.on('error', (err) => {
      failPending(`MCP stdio process error (${this.command}): ${scrubSecretsFromText(String(err.message || ''))}`);
    });

    this.proc.on('exit', (code, signal) => {
      const safeStderr = this.recentStderr.slice(-2).map((l) => scrubSecretsFromText(l).slice(0, 140));
      const detail = safeStderr.length > 0 ? ` — stderr: ${safeStderr.join(' | ')}` : '';
      failPending(`MCP stdio process exited (${this.command}, code=${code ?? 'null'}, signal=${signal ?? 'none'})${detail}`);
    });

    return this.proc;
  }

  async request(method: string, params: Record<string, any> = {}, options?: McpRequestOptions): Promise<any> {
    if (options?.signal?.aborted) {
      throw createAbortError(`MCP stdio request aborted before start (${method})`);
    }
    const proc = this.ensureProcess();
    const id = this.nextId++;
    const effectiveTimeout = options?.timeoutMs ?? this.timeoutMs;

    return new Promise((resolve, reject) => {
      let cleanupAbort: (() => void) | undefined;

      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanupAbort?.();
        void this.notify('notifications/cancelled', { requestId: id, reason: 'Request timeout' }).catch(() => {});
        reject(new Error(`MCP stdio request timeout (${method})`));
      }, effectiveTimeout);

      if (options?.signal) {
        const onAbort = () => {
          if (!this.pending.has(id)) return;
          this.pending.delete(id);
          clearTimeout(timer);
          void this.notify('notifications/cancelled', { requestId: id, reason: 'Client cancelled' }).catch(() => {});
          reject(createAbortError(`MCP stdio request aborted (${method})`));
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
        cleanupAbort = () => options.signal?.removeEventListener('abort', onAbort);
      }

      this.pending.set(id, { resolve, reject, timer, cleanupAbort });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      try {
        if (!proc.stdin || proc.stdin.destroyed || !proc.stdin.writable) {
          throw new Error(`MCP stdio stdin is not writable (${this.command})`);
        }
        proc.stdin.write(payload);
      } catch (err: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        cleanupAbort?.();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async notify(method: string, params: Record<string, any> = {}): Promise<void> {
    const proc = this.ensureProcess();
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    try {
      if (!proc.stdin || proc.stdin.destroyed || !proc.stdin.writable) return;
      proc.stdin.write(payload);
    } catch {}
  }

  async close(): Promise<void> {
    for (const [, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.cleanupAbort?.();
      entry.reject(new Error(`MCP stdio transport closed (${this.command})`));
    }
    this.pending.clear();
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}

export class HttpMcpTransport implements McpTransport {
  private url: string;
  private headers: Record<string, string>;
  private timeoutMs: number;
  private nextId = 1;
  private sessionId: string | null = null;
  private notificationHandlers = new Set<(method: string, params: any) => void>();

  constructor(url: string, headers: Record<string, string> = {}, timeoutMs: number = 20000) {
    this.url = url;
    this.headers = headers;
    this.timeoutMs = timeoutMs;
  }

  public getSessionId(): string | null {
    return this.sessionId;
  }

  public isAlive(): boolean {
    return true;
  }

  public onNotification(handler: (method: string, params: any) => void): void {
    this.notificationHandlers.add(handler);
  }

  private buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      ...this.headers,
      ...extra,
    };
  }

  async request(method: string, params: Record<string, any> = {}, options?: McpRequestOptions): Promise<any> {
    if (options?.signal?.aborted) {
      throw createAbortError(`MCP HTTP request aborted before start (${method})`);
    }
    const id = this.nextId++;
    const effectiveTimeout = options?.timeoutMs ?? this.timeoutMs;
    const signal = combineAbortSignals(effectiveTimeout, options?.signal);

    let res: Response;
    try {
      await assertSafePublicUrl(this.url, { allowLocalhost: /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(this.url) });
      res = await fetch(this.url, {
        method: 'POST',
        redirect: 'error',
        headers: this.buildHeaders({
          accept: 'application/json, text/event-stream',
        }),
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal,
      });
    } catch (err: any) {
      if (options?.signal?.aborted) {
        void this.notify('notifications/cancelled', { requestId: id, reason: 'Client cancelled' }).catch(() => {});
        throw createAbortError(`MCP HTTP request aborted (${method})`);
      }
      throw err;
    }

    const incomingSessionId = res.headers.get('mcp-session-id');
    if (incomingSessionId) {
      this.sessionId = incomingSessionId;
    }

    if (!res.ok) {
      const bodyPreview = await res.text().catch(() => '');
      const suffix = bodyPreview ? ` — ${bodyPreview.slice(0, 200)}` : '';
      throw new Error(`MCP HTTP ${res.status} from ${this.url}${suffix}`);
    }

    if (res.status === 202 || res.status === 204) {
      return null;
    }

    const contentType = res.headers.get('content-type') || '';
    try {
      if (contentType.includes('text/event-stream')) {
        if (!res.body) throw new Error('MCP SSE response has no body');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
          for (;;) {
            const { done, value } = await reader.read();
            buffer += decoder.decode(value, { stream: !done });
            // SSE data frames are separated by an empty line; keep partial chunks.
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? '';
            if (done && buffer.trim()) frames.push(buffer);
            for (const frame of frames) {
              const data = frame.split(/\r?\n/)
                .filter(line => line.startsWith('data:'))
                .map(line => line.slice(5).replace(/^ /, ''))
                .join('\n');
              if (!data || data === '[DONE]') continue;
              let parsed: any;
              try { parsed = JSON.parse(data); } catch { continue; }
              if (typeof parsed.method === 'string' && parsed.id === undefined) {
                for (const handler of this.notificationHandlers) {
                  try { handler(parsed.method, parsed.params); } catch {}
                }
                continue;
              }
              if (parsed.id !== id) continue;
              if (parsed.error) throw new Error(parsed.error.message || JSON.stringify(parsed.error));
              if ('result' in parsed) return parsed.result;
            }
            if (done) break;
          }
          throw new Error(`MCP SSE response ended without matching request id ${id}`);
        } finally {
          // Do not wait for a server to finish a potentially persistent event stream.
          void reader.cancel().catch(() => {});
        }
      }

      const text = await res.text();
      if (!text.trim()) throw new Error('Empty MCP HTTP response');
      const data: any = JSON.parse(text);
      if (data?.id !== id) throw new Error(`MCP HTTP response id does not match request ${id}`);
      if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
      if (!('result' in data)) throw new Error('MCP HTTP response has no result');
      return data.result;
    } catch (err) {
      if (options?.signal?.aborted) {
        void this.notify('notifications/cancelled', { requestId: id, reason: 'Client cancelled' }).catch(() => {});
        throw createAbortError(`MCP HTTP request aborted (${method})`);
      }
      throw err;
    }
  }

  async notify(method: string, params: Record<string, any> = {}): Promise<void> {
    await assertSafePublicUrl(this.url, { allowLocalhost: /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(this.url) });
    await fetch(this.url, {
      method: 'POST',
      redirect: 'error',
      headers: this.buildHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', method, params }),
      signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10000)),
    }).catch(() => {});
  }

  async close(): Promise<void> {
    if (this.sessionId) {
      const sid = this.sessionId;
      this.sessionId = null;
      await fetch(this.url, {
        method: 'DELETE',
        headers: {
          ...this.headers,
          'mcp-session-id': sid,
        },
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
  }
}
