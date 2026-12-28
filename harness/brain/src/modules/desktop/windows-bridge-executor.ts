// src/modules/desktop/windows-bridge-executor.ts
// Persistent Hidden Win32 + UIA PowerShell Bridge Executor for Windows Desktop Control

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import readline from 'readline';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import envSanitizer from '../../core/sandbox/env-sanitizer.js';
import type {
  DesktopExecutor,
  DesktopPoint,
  RawCapturePayload,
  ScreenInfo,
  WindowInfo,
} from './types.js';

import { POWERSHELL_BRIDGE_SCRIPT } from './windows-bridge-script.js';

export function toArray<T>(val: any): T[] {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') return [val];
  return [];
}

function ensureBridgeScriptFile(): string {
  const fullHash = crypto.createHash('sha256').update(POWERSHELL_BRIDGE_SCRIPT).digest('hex');
  const shortHash = fullHash.slice(0, 12);
  const bridgeDir = path.join(PATHS.data, 'desktop-bridge');
  fs.mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
  const scriptPath = path.join(bridgeDir, `brain-desktop-bridge-${shortHash}.ps1`);
  const expectedContent = '\uFEFF' + POWERSHELL_BRIDGE_SCRIPT.replace(/\r?\n/g, '\r\n');
  let needsWrite = true;
  if (fs.existsSync(scriptPath)) {
    try {
      const existing = fs.readFileSync(scriptPath, 'utf8');
      const existingHash = crypto.createHash('sha256').update(existing).digest('hex');
      const expectedHash = crypto.createHash('sha256').update(expectedContent).digest('hex');
      needsWrite = existingHash !== expectedHash;
    } catch {
      needsWrite = true;
    }
  }
  if (needsWrite) {
    fs.writeFileSync(scriptPath, expectedContent, { encoding: 'utf8', mode: 0o600 });
  }
  return scriptPath;
}

export class WindowsBridgeExecutor implements DesktopExecutor {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private isStarting = false;
  private pending = new Map<string, { resolve: (val: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }>();
  private reqCounter = 0;

  constructor(private readonly testOptions: {
    spawnWorker?: () => ChildProcessWithoutNullStreams;
    bootTimeoutMs?: number;
  } = {}) {}

  private spawnWorker(): ChildProcessWithoutNullStreams {
    if (this.testOptions.spawnWorker) return this.testOptions.spawnWorker();
    const scriptPath = ensureBridgeScriptFile();
    return spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { windowsHide: true, env: envSanitizer.sanitize(), stdio: ['pipe', 'pipe', 'pipe'] }
    );
  }

  private syncWorkerRef(): void {
    const child = this.proc;
    if (!child) return;
    const active = this.isStarting || this.pending.size > 0;
    try {
      if (active) {
        child.ref?.();
        (child.stdin as any)?.ref?.();
        (child.stdout as any)?.ref?.();
        (child.stderr as any)?.ref?.();
      } else {
        child.unref?.();
        (child.stdin as any)?.unref?.();
        (child.stdout as any)?.unref?.();
        (child.stderr as any)?.unref?.();
      }
    } catch (err: any) {
      logger.debug(`[WindowsBridge] syncWorkerRef skipped: ${err?.message || err}`);
    }
  }

  private ensureWorker(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.isStarting = true;
    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      const child = this.spawnWorker();
      this.proc = child;
      this.syncWorkerRef();
      child.stdin.on('error', () => {});

      let readyResolved = false;
      const bootTimeoutMs = this.testOptions.bootTimeoutMs ?? 15_000;
      const bootTimer = setTimeout(() => {
        if (!readyResolved) {
          readyResolved = true;
          if (this.proc === child) this.isStarting = false;
          try {
            child.kill();
          } catch (err: any) {
            logger.debug(`[WindowsBridge] kill on boot timeout skipped: ${err?.message || err}`);
          }
          this.cleanupProcess(child);
          rejectReady(new Error(`Windows desktop bridge startup timed out (${bootTimeoutMs / 1000}s)`));
        }
      }, bootTimeoutMs);

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (rawLine: string) => {
        if (this.proc !== child) return;
        const line = rawLine.trim();
        if (!line) return;
        try {
          const msg: any = JSON.parse(line);
          if (msg.ready) {
            if (!readyResolved) {
              readyResolved = true;
              this.isStarting = false;
              clearTimeout(bootTimer);
              this.syncWorkerRef();
              resolveReady();
            }
            return;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            this.syncWorkerRef();
            if (msg.ok) {
              entry.resolve(msg.data);
            } else {
              entry.reject(new Error(msg.error || 'Desktop bridge RPC error'));
            }
          }
        } catch {
          // Ignore non-JSON diagnostic noise
        }
      });

      let stderrBuf = '';
      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        if (stderrBuf.length > 2000) stderrBuf = stderrBuf.slice(-2000);
      });

      child.on('exit', (code) => {
        if (this.proc === child) this.isStarting = false;
        rl.close();
        if (!readyResolved) {
          readyResolved = true;
          clearTimeout(bootTimer);
          rejectReady(new Error(`Windows desktop bridge exited early (${code}): ${stderrBuf}`));
        }
        this.cleanupProcess(child);
      });

      child.on('error', (err) => {
        if (this.proc === child) this.isStarting = false;
        rl.close();
        if (!readyResolved) {
          readyResolved = true;
          clearTimeout(bootTimer);
          rejectReady(err);
        }
        this.cleanupProcess(child);
      });
    });

    return this.readyPromise;
  }

  private cleanupProcess(child?: ChildProcessWithoutNullStreams): void {
    // A late exit/error from a timed-out worker must not clear a replacement.
    if (child && this.proc !== child) return;
    this.isStarting = false;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Windows desktop bridge closed'));
      this.pending.delete(id);
    }
    this.proc = null;
    this.readyPromise = null;
  }

  private async rpc<T = any>(op: string, params: Record<string, any> = {}, timeoutMs: number = 15_000): Promise<T> {
    await this.ensureWorker();
    if (!this.proc || this.proc.killed) {
      throw new Error('Windows desktop bridge is unavailable');
    }
    const id = `rpc_${++this.reqCounter}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.syncWorkerRef();
        reject(new Error(`Desktop bridge RPC "${op}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.syncWorkerRef();
      try {
        this.proc!.stdin.write(JSON.stringify({ id, op, params }) + '\n');
      } catch (err: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        this.syncWorkerRef();
        reject(err);
      }
    });
  }

  async getScreenInfo(): Promise<ScreenInfo> {
    return this.rpc<ScreenInfo>('getScreenInfo');
  }

  async getCursorPosition(): Promise<DesktopPoint> {
    return this.rpc<DesktopPoint>('getCursorPosition');
  }

  async listWindows(filter?: string): Promise<WindowInfo[]> {
    const res = await this.rpc<WindowInfo[]>('listWindows', { filter: filter || '' });
    return toArray<WindowInfo>(res);
  }

  async getActiveWindow(): Promise<WindowInfo | null> {
    return this.rpc<WindowInfo | null>('getActiveWindow');
  }

  async focusWindow(target: string): Promise<{ success: boolean; window?: WindowInfo | null; error?: string }> {
    return this.rpc('focusWindow', { target });
  }

  async capture(options: {
    format: 'jpeg' | 'png';
    quality: number;
    maxWidth: number;
    drawGrid: boolean;
    drawSoM: boolean;
    includeUiTree: boolean;
    includeBase64: boolean;
    hwnd?: string;
    savePath?: string;
  }): Promise<RawCapturePayload> {
    return this.rpc<RawCapturePayload>('capture', options);
  }

  async move(pxX: number, pxY: number): Promise<void> {
    await this.rpc('move', { x: Math.round(pxX), y: Math.round(pxY) });
  }

  async click(pxX: number, pxY: number, button: 'left' | 'right' | 'middle', doubleClick: boolean): Promise<void> {
    await this.rpc('click', { x: Math.round(pxX), y: Math.round(pxY), button, doubleClick });
  }

  async invokeElement(hwnd: string, mark: import('./types.js').UiElementMark): Promise<{ status: 'invoked' | 'unsupported' | 'stale' | 'failed' }> {
    return this.rpc('invokeElement', { hwnd, runtimeId: mark.runtimeId, bounds: mark.boundsPhysical });
  }

  async drag(fromPxX: number, fromPxY: number, toPxX: number, toPxY: number, button: 'left' | 'right' | 'middle'): Promise<void> {
    await this.rpc('drag', { x1: Math.round(fromPxX), y1: Math.round(fromPxY), x2: Math.round(toPxX), y2: Math.round(toPxY), button });
  }

  async scroll(pxX: number, pxY: number, deltaX: number, deltaY: number): Promise<void> {
    await this.rpc('scroll', { x: Math.round(pxX), y: Math.round(pxY), deltaX: Math.round(deltaX), deltaY: Math.round(deltaY) });
  }

  async typeText(text: string): Promise<void> {
    await this.rpc('typeText', { text });
  }

  async sendHotkey(keys: string): Promise<void> {
    await this.rpc('sendHotkey', { keys });
  }

  async getUiTree(hwnd?: string, maxElements: number = 60): Promise<any[]> {
    const res = await this.rpc('getUiTree', { hwnd: hwnd || '', maxElements });
    return toArray<any>(res);
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.end();
      } catch (err: any) {
        logger.debug(`[WindowsBridge] stdin.end on dispose skipped: ${err?.message || err}`);
      }
      try {
        this.proc.kill();
      } catch (err: any) {
        logger.debug(`[WindowsBridge] kill on dispose skipped: ${err?.message || err}`);
      }
    }
    this.cleanupProcess();
  }
}
