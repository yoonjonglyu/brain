// src/infra/telemetry/gpu-probe.ts
// Optional non-shell NVIDIA GPU probe via nvidia-smi with strict timeout and graceful fallback.

import { execFile } from 'child_process';
import type { GpuProbeResult, GpuResourceInfo } from './types.js';

function parseOptionalNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || /^\[?N\/A\]?$/i.test(cleaned) || cleaned === '-') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num * 10) / 10 : null;
}

export function parseNvidiaSmiCsv(stdout: string): GpuResourceInfo[] {
  const gpus: GpuResourceInfo[] = [];
  const lines = String(stdout || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(',').map((c) => c.trim());
    if (cols.length < 5) continue;
    const idx = parseInt(cols[0], 10);
    const name = cols[1] || `GPU ${gpus.length}`;
    const utilizationPct = parseOptionalNumber(cols[2]);
    const memoryUsedMb = parseOptionalNumber(cols[3]);
    const memoryTotalMb = parseOptionalNumber(cols[4]);
    const temperatureC = parseOptionalNumber(cols[5]);
    const memoryUsedPct =
      memoryUsedMb !== null && memoryTotalMb !== null && memoryTotalMb > 0
        ? Math.round((memoryUsedMb / memoryTotalMb) * 1000) / 10
        : null;

    gpus.push({
      index: Number.isFinite(idx) ? idx : gpus.length,
      name,
      utilizationPct,
      memoryUsedMb,
      memoryTotalMb,
      memoryUsedPct,
      temperatureC,
    });
  }
  return gpus;
}

export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { timeout?: number; maxBuffer?: number; windowsHide?: boolean }
) => Promise<{ stdout: string; stderr: string }>;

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

export async function probeGpu(
  options: { timeoutMs?: number; execFileImpl?: ExecFileLike } = {}
): Promise<GpuProbeResult> {
  const sampledAt = new Date().toISOString();
  const execFn = options.execFileImpl || defaultExecFile;
  try {
    const { stdout } = await execFn(
      'nvidia-smi',
      [
        '--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: options.timeoutMs ?? 1500, maxBuffer: 512 * 1024, windowsHide: true }
    );
    const gpus = parseNvidiaSmiCsv(stdout);
    if (gpus.length === 0) {
      return { available: false, vendor: 'none', gpus: [], sampledAt };
    }
    return { available: true, vendor: 'nvidia', gpus, sampledAt };
  } catch {
    return { available: false, vendor: 'none', gpus: [], sampledAt };
  }
}
