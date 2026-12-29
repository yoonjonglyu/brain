// src/infra/telemetry/cpu-sampler.ts
// Cross-platform CPU utilization sampler using Node os.cpus() tick deltas (works on Windows & POSIX).

import os from 'os';
import type { CpuResourceInfo, CpuTickTotals } from './types.js';

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function readCpuTicks(cpus: readonly os.CpuInfo[] = os.cpus()): CpuTickTotals {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total };
}

export function computeCpuDeltaPct(prev: CpuTickTotals, next: CpuTickTotals): number | null {
  const totalDiff = next.total - prev.total;
  if (!Number.isFinite(totalDiff) || totalDiff <= 0) return null;
  const idleDiff = next.idle - prev.idle;
  const busyRatio = 1 - idleDiff / totalDiff;
  const clamped = Math.max(0, Math.min(1, busyRatio));
  return round1(clamped * 100);
}

export class CpuUsageSampler {
  private lastTicks: CpuTickTotals;
  private lastPct: number | null = null;

  constructor(initialCpus?: readonly os.CpuInfo[]) {
    this.lastTicks = readCpuTicks(initialCpus);
  }

  public sample(cpus: readonly os.CpuInfo[] = os.cpus()): CpuResourceInfo {
    const nextTicks = readCpuTicks(cpus);
    const deltaPct = computeCpuDeltaPct(this.lastTicks, nextTicks);
    if (deltaPct !== null) {
      this.lastTicks = nextTicks;
      this.lastPct = deltaPct;
    }

    const cores = Math.max(1, Array.isArray(cpus) ? cpus.length : 1);
    const model = (cpus[0]?.model || 'Unknown CPU').trim();
    const loads = os.loadavg?.() || [0, 0, 0];
    const loadAvg1m = round3(loads[0] || 0);
    const loadAvg5m = round3(loads[1] || 0);
    const loadAvg15m = round3(loads[2] || 0);

    return {
      model,
      cores,
      usagePct: this.lastPct,
      loadAvg1m,
      loadAvg5m,
      loadAvg15m,
      loadPerCore: round3(loadAvg1m / cores),
      platform: process.platform,
      arch: process.arch,
    };
  }

  public async sampleAsync(windowMs: number = 120): Promise<CpuResourceInfo> {
    if (this.lastPct === null && windowMs > 0) {
      this.lastTicks = readCpuTicks();
      await new Promise<void>((resolve) => setTimeout(resolve, windowMs));
    }
    return this.sample();
  }
}
