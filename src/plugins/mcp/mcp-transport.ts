// src/plugins/mcp/mcp-transport.ts
// Zero-Dependency Stdio & HTTP JSON-RPC 2.0 Transports for MCP Servers

import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import type { McpTransport } from './mcp-types.js';

export class StdioMcpTransport implements McpTransport {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private buffer = '';
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private command: string;
  private args: string[];
  private env: Record<string, string>;
  private timeoutMs: number;

  constructor(command: string, args: string[] = [], env: Record<string, string> = {}, timeoutMs: number = 15000) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.timeoutMs = timeoutMs;
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed) return this.proc;

    const sanitizedParentEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (/(?:KEY|TOKEN|SECRET|PASSWORD|AUTH|CREDENTIAL|PRIVATE)/i.test(k)) continue;
      sanitizedParentEnv[k] = v;
    }

    this.proc = spawn(this.command, this.args, {
      env: { ...sanitizedParentEnv, ...this.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc.stderr.resume();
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
            if (msg.error) {
              entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            } else {
              entry.resolve(msg.result);
            }
          }
        } catch {}
      }
    });

    const failPending = (reason: string) => {
      for (const [, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
      }
      this.pending.clear();
      this.proc = null;
    };

    this.proc.on('error', (err) => {
      failPending(`MCP stdio process error (${this.command}): ${err.message}`);
    });

    this.proc.on('exit', () => {
      failPending(`MCP stdio process exited (${this.command})`);
    });

    return this.proc;
  }

  async request(method: string, params: Record<string, any> = {}): Promise<any> {
    const proc = this.ensureProcess();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP stdio request timeout (${method})`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      proc.stdin.write(payload);
    });
  }

  async notify(method: string, params: Record<string, any> = {}): Promise<void> {
    const proc = this.ensureProcess();
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    proc.stdin.write(payload);
  }

  async close(): Promise<void> {
    for (const [, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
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
  private nextId = 1;

  constructor(url: string, headers: Record<string, string> = {}) {
    this.url = url;
    this.headers = headers;
  }

  async request(method: string, params: Record<string, any> = {}): Promise<any> {
    const id = this.nextId++;
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...this.headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status} from ${this.url}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const raw = await res.text();
      const lines = raw.split(/\r?\n/).filter((l) => l.startsWith('data:'));
      for (const line of lines.reverse()) {
        try {
          const parsed = JSON.parse(line.slice(5).trim());
          if (parsed.error) throw new Error(parsed.error.message || 'MCP error');
          if (parsed.result !== undefined) return parsed.result;
        } catch (err: any) {
          if (err?.message && !err.message.includes('JSON')) throw err;
        }
      }
      return null;
    }

    const data: any = await res.json();
    if (data?.error) {
      throw new Error(data.error.message || JSON.stringify(data.error));
    }
    return data?.result;
  }

  async notify(method: string, params: Record<string, any> = {}): Promise<void> {
    await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...this.headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', method, params }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => {});
  }

  async close(): Promise<void> {
    // Stateless HTTP transport
  }
}
