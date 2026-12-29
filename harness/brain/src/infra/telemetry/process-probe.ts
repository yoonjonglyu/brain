// src/infra/telemetry/process-probe.ts
// Top CPU/RAM process snapshot probe (PowerShell JSON on Windows, ps on POSIX).
// Always uses execFile with fixed arg arrays (never shell: true) and graceful fallback.

import { execFile } from 'child_process';
import os from 'os';
import type { TopProcessEntry, TopProcessesResult } from './types.js';
import type { ExecFileLike } from './gpu-probe.js';

const BYTES_PER_MB = 1024 * 1024;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { timeout?: number; maxBuffer?: number; windowsHide?: boolean }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args as string[], { ...options, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function rankTopProcesses(entries: TopProcessEntry[], limit: number): { byCpu: TopProcessEntry[]; byMemory: TopProcessEntry[] } {
  const safeLimit = Math.max(1, Math.min(20, limit));
  const byMemory = [...entries]
    .sort((a, b) => b.memoryMb - a.memoryMb)
    .slice(0, safeLimit);

  const byCpu = [...entries]
    .sort((a, b) => {
      const aHasPct = typeof a.cpuPct === 'number';
      const bHasPct = typeof b.cpuPct === 'number';
      if (aHasPct && bHasPct && b.cpuPct! !== a.cpuPct!) return b.cpuPct! - a.cpuPct!;
      if (aHasPct !== bHasPct) return bHasPct ? 1 : -1;
      const aSec = typeof a.cpuSec === 'number' ? a.cpuSec : -1;
      const bSec = typeof b.cpuSec === 'number' ? b.cpuSec : -1;
      if (bSec !== aSec) return bSec - aSec;
      return b.memoryMb - a.memoryMb;
    })
    .slice(0, safeLimit);

  return { byCpu, byMemory };
}

export function parsePosixPsOutput(stdout: string, limit: number = 5): TopProcessesResult {
  const sampledAt = new Date().toISOString();
  const entries: TopProcessEntry[] = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(\d+)\s+(\S+)\s+([0-9.]+)\s+(\d+)$/);
    if (!m) continue;
    const pid = parseInt(m[1], 10);
    const name = m[2];
    const cpuPct = round1(Number(m[3]) || 0);
    const rssKb = Number(m[4]) || 0;
    entries.push({
      pid,
      name,
      cpuPct,
      cpuSec: null,
      memoryMb: round1(rssKb / 1024),
    });
  }
  if (entries.length === 0) {
    return { available: false, byCpu: [], byMemory: [], sampledAt };
  }
  const ranked = rankTopProcesses(entries, limit);
  return { available: true, ...ranked, sampledAt };
}

export function parseWindowsProcessJson(
  stdout: string,
  options: {
    prevCpuSecByPid?: Map<number, number>;
    elapsedSec?: number;
    cores?: number;
    limit?: number;
  } = {}
): { result: TopProcessesResult; nextCpuSecByPid: Map<number, number> } {
  const sampledAt = new Date().toISOString();
  const nextCpuSecByPid = new Map<number, number>();
  const trimmed = String(stdout || '').trim();
  if (!trimmed) {
    return { result: { available: false, byCpu: [], byMemory: [], sampledAt }, nextCpuSecByPid };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { result: { available: false, byCpu: [], byMemory: [], sampledAt }, nextCpuSecByPid };
  }

  const rows: any[] = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  const prevMap = options.prevCpuSecByPid;
  const elapsedSec = options.elapsedSec ?? 0;
  const cores = Math.max(1, options.cores || 1);
  const limit = options.limit ?? 5;
  const entries: TopProcessEntry[] = [];

  for (const row of rows) {
    const pid = Number(row?.Id);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const name = String(row?.ProcessName || 'unknown');
    const wsBytes = Number(row?.WS) || 0;
    const cpuSecRaw = row?.CPU;
    const cpuSec = typeof cpuSecRaw === 'number' && Number.isFinite(cpuSecRaw) ? round1(cpuSecRaw) : null;

    let cpuPct: number | null = null;
    if (cpuSec !== null) {
      nextCpuSecByPid.set(pid, cpuSec);
      const prevSec = prevMap?.get(pid);
      if (typeof prevSec === 'number' && elapsedSec > 0.05 && cpuSec >= prevSec) {
        const rawPct = ((cpuSec - prevSec) / (elapsedSec * cores)) * 100;
        cpuPct = round1(Math.max(0, Math.min(100, rawPct)));
      }
    }

    entries.push({
      pid,
      name,
      cpuPct,
      cpuSec,
      memoryMb: round1(wsBytes / BYTES_PER_MB),
    });
  }

  if (entries.length === 0) {
    return { result: { available: false, byCpu: [], byMemory: [], sampledAt }, nextCpuSecByPid };
  }

  const ranked = rankTopProcesses(entries, limit);
  return { result: { available: true, ...ranked, sampledAt }, nextCpuSecByPid };
}

export class ProcessProbe {
  private prevCpuSecByPid = new Map<number, number>();
  private prevSampleMs = 0;

  public async probe(
    options: {
      limit?: number;
      timeoutMs?: number;
      platform?: NodeJS.Platform;
      execFileImpl?: ExecFileLike;
    } = {}
  ): Promise<TopProcessesResult> {
    const platform = options.platform || process.platform;
    const execFn = options.execFileImpl || defaultExecFile;
    const limit = options.limit ?? 5;
    const sampledAt = new Date().toISOString();

    try {
      if (platform === 'win32') {
        const nowMs = Date.now();
        const elapsedSec = this.prevSampleMs > 0 ? (nowMs - this.prevSampleMs) / 1000 : 0;
        const { stdout } = await execFn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Get-Process | Select-Object Id,ProcessName,WS,CPU | ConvertTo-Json -Compress',
          ],
          { timeout: options.timeoutMs ?? 2500, maxBuffer: 4 * 1024 * 1024, windowsHide: true }
        );
        const cores = Math.max(1, os.cpus()?.length || 1);
        const { result, nextCpuSecByPid } = parseWindowsProcessJson(stdout, {
          prevCpuSecByPid: this.prevCpuSecByPid,
          elapsedSec,
          cores,
          limit,
        });
        this.prevCpuSecByPid = nextCpuSecByPid;
        this.prevSampleMs = nowMs;
        return result;
      }

      const { stdout } = await execFn(
        'ps',
        ['-eo', 'pid=,comm=,%cpu=,rss='],
        { timeout: options.timeoutMs ?? 2000, maxBuffer: 4 * 1024 * 1024 }
      );
      return parsePosixPsOutput(stdout, limit);
    } catch {
      return { available: false, byCpu: [], byMemory: [], sampledAt };
    }
  }
}
