// src/infra/telemetry/host-resources.ts
// Unified cached Host Resource Collector & pure text/markdown formatters.
// Zone B: safe to call from CLI commands, HTTP routes, SSE loops, and diagnostics.

import os from 'os';
import PATHS from '../paths.js';
import { CpuUsageSampler } from './cpu-sampler.js';
import { probeDisks } from './disk-probe.js';
import { probeGpu } from './gpu-probe.js';
import { ProcessProbe } from './process-probe.js';
import type {
  DiskVolumeInfo,
  GpuProbeResult,
  HostResourceSnapshot,
  MemoryResourceInfo,
  ProprioceptionSnapshot,
  TopProcessesResult,
} from './types.js';

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function formatResourceBar(pct: number | null, width: number = 12): string {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) {
    return `[${'·'.repeat(width)}]`;
  }
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return `[${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}]`;
}

export function formatResourceSummaryLine(snap: HostResourceSnapshot): string {
  const cpuPart = snap.cpu.usagePct !== null
    ? `CPU ${snap.cpu.usagePct}% (${snap.cpu.cores}c)`
    : `CPU — (${snap.cpu.cores}c)`;
  const ramPart = `RAM ${snap.memory.usedGb}/${snap.memory.totalGb}GB (${snap.memory.usedPct}%)`;
  const parts = [cpuPart, ramPart];
  if (snap.disks.length > 0) {
    const primary = snap.disks[0];
    const shortMount = primary.mount.replace(/\\+$/, '');
    parts.push(`Disk ${shortMount} ${primary.usedPct}%`);
  }
  if (snap.gpu.available && snap.gpu.gpus.length > 0) {
    const g = snap.gpu.gpus[0];
    const gUtil = g.utilizationPct !== null ? `${g.utilizationPct}%` : '—';
    const gMem = g.memoryUsedMb !== null && g.memoryTotalMb !== null
      ? ` ${Math.round(g.memoryUsedMb)}/${Math.round(g.memoryTotalMb)}MB`
      : '';
    parts.push(`GPU ${gUtil}${gMem}`);
  }
  return parts.join(' · ');
}

export function formatResourceReportMarkdown(snap: HostResourceSnapshot): string {
  const icon =
    snap.pressureLevel === 'critical'
      ? '🔴'
      : snap.pressureLevel === 'high'
        ? '🟠'
        : snap.pressureLevel === 'moderate'
          ? '🟡'
          : '🟢';

  const lines: string[] = [
    `📊 **Host System Resources** (${icon} ${snap.pressureLevel} · P${snap.recommendedParallelism})`,
    `• **Host:** \`${snap.hostname}\` (${snap.cpu.platform}/${snap.cpu.arch}, uptime ${formatUptime(snap.uptimeSec)})`,
    `• **CPU:** ${formatResourceBar(snap.cpu.usagePct)} **${snap.cpu.usagePct !== null ? `${snap.cpu.usagePct}%` : 'sampling…'}** — ${snap.cpu.model} (${snap.cpu.cores} cores${snap.cpu.platform !== 'win32' ? `, load ${snap.cpu.loadAvg1m}/${snap.cpu.loadAvg5m}/${snap.cpu.loadAvg15m}` : ''})`,
    `• **RAM:** ${formatResourceBar(snap.memory.usedPct)} **${snap.memory.usedPct}%** (${snap.memory.usedGb} / ${snap.memory.totalGb} GB, free ${snap.memory.freeGb} GB)`,
    `• **Brain Process:** RSS \`${snap.memory.processRssMb} MB\` · Heap \`${snap.memory.heapUsedMb}/${snap.memory.heapTotalMb} MB\` · WAL \`${round1(snap.storage.walTotalBytes / BYTES_PER_MB)} MB\` (${snap.storage.walFiles} files)`,
  ];

  if (snap.disks.length > 0) {
    lines.push('', `**Disks**`);
    for (const d of snap.disks) {
      lines.push(`• \`${d.mount}\` ${formatResourceBar(d.usedPct)} **${d.usedPct}%** (${d.usedGb} / ${d.totalGb} GB, free ${d.freeGb} GB)`);
    }
  }

  if (snap.gpu.available && snap.gpu.gpus.length > 0) {
    lines.push('', `**GPU (${snap.gpu.vendor.toUpperCase()})**`);
    for (const g of snap.gpu.gpus) {
      const utilStr = g.utilizationPct !== null ? `${g.utilizationPct}%` : '—';
      const vramStr = g.memoryUsedMb !== null && g.memoryTotalMb !== null
        ? `VRAM ${Math.round(g.memoryUsedMb)}/${Math.round(g.memoryTotalMb)} MB (${g.memoryUsedPct ?? 0}%)`
        : 'VRAM —';
      const tempStr = g.temperatureC !== null ? ` · ${g.temperatureC}°C` : '';
      lines.push(`• [#${g.index}] ${g.name}: ${formatResourceBar(g.utilizationPct)} **${utilStr}** · ${vramStr}${tempStr}`);
    }
  }

  if (snap.topProcesses.available) {
    if (snap.topProcesses.byMemory.length > 0) {
      lines.push('', `**Top Processes (RAM)**`);
      for (const p of snap.topProcesses.byMemory) {
        const cpuTxt = p.cpuPct !== null ? ` · CPU ${p.cpuPct}%` : (typeof p.cpuSec === 'number' ? ` · ${p.cpuSec}s` : '');
        lines.push(`• [${p.pid}] **${p.name}** — ${p.memoryMb} MB${cpuTxt}`);
      }
    }
    if (snap.topProcesses.byCpu.length > 0) {
      lines.push('', `**Top Processes (CPU)**`);
      for (const p of snap.topProcesses.byCpu) {
        const cpuTxt = p.cpuPct !== null ? `${p.cpuPct}%` : (typeof p.cpuSec === 'number' ? `${p.cpuSec}s total` : '—');
        lines.push(`• [${p.pid}] **${p.name}** — ${cpuTxt} · ${p.memoryMb} MB`);
      }
    }
  }

  if (snap.reasons.length > 0) {
    lines.push('', `**Pressure Notes:** ${snap.reasons.join('; ')}`);
  }

  return lines.join('\n');
}

function readMemoryResource(): MemoryResourceInfo {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPct = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;
  const proc = process.memoryUsage();

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    totalGb: round1(totalBytes / BYTES_PER_GB),
    usedGb: round1(usedBytes / BYTES_PER_GB),
    freeGb: round1(freeBytes / BYTES_PER_GB),
    usedPct,
    processRssMb: round1(proc.rss / BYTES_PER_MB),
    heapUsedMb: round1(proc.heapUsed / BYTES_PER_MB),
    heapTotalMb: round1(proc.heapTotal / BYTES_PER_MB),
  };
}

export interface HostResourceCollectorOptions {
  fastTtlMs?: number;
  slowTtlMs?: number;
  sampleProprioception?: (opts: {
    dataDir?: string;
    cpuUsagePct?: number | null;
    maxDiskUsedPct?: number | null;
  }) => ProprioceptionSnapshot;
  diskProbeImpl?: (opts: { workspaceRoot?: string }) => Promise<DiskVolumeInfo[]>;
  gpuProbeImpl?: () => Promise<GpuProbeResult>;
  processProbeImpl?: () => Promise<TopProcessesResult>;
  cpuSampler?: CpuUsageSampler;
}

function getMaxDiskUsedPct(disks: readonly DiskVolumeInfo[]): number | null {
  if (!Array.isArray(disks) || disks.length === 0) return null;
  let max = -1;
  for (const d of disks) {
    if (typeof d.usedPct === 'number' && Number.isFinite(d.usedPct) && d.usedPct > max) {
      max = d.usedPct;
    }
  }
  return max >= 0 ? max : null;
}

export class HostResourceCollector {
  private readonly fastTtlMs: number;
  private readonly slowTtlMs: number;
  private readonly cpuSampler: CpuUsageSampler;
  private readonly processProbe = new ProcessProbe();
  private readonly sampleProprioception: (opts: {
    dataDir?: string;
    cpuUsagePct?: number | null;
    maxDiskUsedPct?: number | null;
  }) => ProprioceptionSnapshot;
  private readonly diskProbeImpl: (opts: { workspaceRoot?: string }) => Promise<DiskVolumeInfo[]>;
  private readonly gpuProbeImpl: () => Promise<GpuProbeResult>;
  private readonly processProbeImpl: () => Promise<TopProcessesResult>;

  private cachedSnapshot: HostResourceSnapshot | null = null;
  private lastFastSampleMs = 0;
  private lastSlowSampleMs = 0;
  private cachedDisks: DiskVolumeInfo[] = [];
  private cachedGpu: GpuProbeResult = { available: false, vendor: 'none', gpus: [], sampledAt: '' };
  private cachedProcesses: TopProcessesResult = { available: false, byCpu: [], byMemory: [], sampledAt: '' };
  private inFlightPromise: Promise<HostResourceSnapshot> | null = null;

  constructor(options: HostResourceCollectorOptions = {}) {
    this.fastTtlMs = options.fastTtlMs ?? 3_000;
    this.slowTtlMs = options.slowTtlMs ?? 10_000;
    this.cpuSampler = options.cpuSampler || new CpuUsageSampler();
    this.sampleProprioception =
      options.sampleProprioception ||
      (() => ({
        sampledAt: new Date().toISOString(),
        memory: { totalMb: 0, freeMb: 0, usedMb: 0, usedRatio: 0, processRssMb: 0, heapUsedMb: 0 },
        cpu: { cores: 1, loadAvg1m: 0, loadPerCore: 0, platform: process.platform },
        storage: { dataDir: PATHS.data, walTotalBytes: 0, walFiles: 0 },
        modelLatency: {},
        pressureLevel: 'nominal',
        recommendedParallelism: 4,
        preferCompactContext: false,
        reasons: [],
      }));
    this.diskProbeImpl = options.diskProbeImpl || ((opts) => probeDisks(opts));
    this.gpuProbeImpl = options.gpuProbeImpl || (() => probeGpu());
    this.processProbeImpl = options.processProbeImpl || (() => this.processProbe.probe({ limit: 5 }));
  }

  public getQuickPressureHints(): { cpuUsagePct: number | null; maxDiskUsedPct: number | null } {
    return {
      cpuUsagePct: this.cachedSnapshot?.cpu.usagePct ?? null,
      maxDiskUsedPct: getMaxDiskUsedPct(this.cachedDisks),
    };
  }

  public getCachedSnapshot(options: { workspaceRoot?: string; dataDir?: string } = {}): HostResourceSnapshot {
    const nowMs = Date.now();
    const isStale = !this.cachedSnapshot || nowMs - this.lastFastSampleMs >= this.fastTtlMs;
    if (isStale && !this.inFlightPromise) {
      void this.collect({
        includeSlow: nowMs - this.lastSlowSampleMs >= this.slowTtlMs,
        workspaceRoot: options.workspaceRoot,
        dataDir: options.dataDir,
      }).catch(() => {});
    }

    if (this.cachedSnapshot) {
      return this.cachedSnapshot;
    }

    // Immediate non-blocking baseline snapshot before first async probe completes.
    const cpu = this.cpuSampler.sample();
    const memory = readMemoryResource();
    const proprio = this.sampleProprioception({
      dataDir: options.dataDir,
      cpuUsagePct: cpu.usagePct,
      maxDiskUsedPct: getMaxDiskUsedPct(this.cachedDisks),
    });
    return {
      sampledAt: new Date(nowMs).toISOString(),
      hostname: os.hostname(),
      osRelease: os.release(),
      uptimeSec: Math.floor(os.uptime()),
      cpu,
      memory,
      disks: this.cachedDisks,
      gpu: this.cachedGpu,
      topProcesses: this.cachedProcesses,
      storage: proprio.storage,
      pressureLevel: proprio.pressureLevel,
      recommendedParallelism: proprio.recommendedParallelism,
      preferCompactContext: proprio.preferCompactContext,
      reasons: proprio.reasons,
    };
  }

  public async collect(
    options: {
      force?: boolean;
      includeSlow?: boolean;
      workspaceRoot?: string;
      dataDir?: string;
      sampleWindowMs?: number;
    } = {}
  ): Promise<HostResourceSnapshot> {
    const nowMs = Date.now();
    if (!options.force && this.cachedSnapshot && nowMs - this.lastFastSampleMs < this.fastTtlMs) {
      return this.cachedSnapshot;
    }
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const shouldSampleSlow =
      Boolean(options.force) ||
      Boolean(options.includeSlow) ||
      this.lastSlowSampleMs === 0 ||
      nowMs - this.lastSlowSampleMs >= this.slowTtlMs;

    const task = (async (): Promise<HostResourceSnapshot> => {
      const cpuPromise = this.cpuSampler.sampleAsync(options.sampleWindowMs ?? 0);
      const diskPromise = this.diskProbeImpl({ workspaceRoot: options.workspaceRoot }).catch(() => this.cachedDisks);
      const slowPromises = shouldSampleSlow
        ? Promise.all([
            this.gpuProbeImpl().catch(() => this.cachedGpu),
            this.processProbeImpl().catch(() => this.cachedProcesses),
          ])
        : Promise.resolve([this.cachedGpu, this.cachedProcesses] as const);

      const [cpu, disks, [gpu, topProcesses]] = await Promise.all([cpuPromise, diskPromise, slowPromises]);
      const memory = readMemoryResource();
      this.cachedDisks = disks;
      const proprio = this.sampleProprioception({
        dataDir: options.dataDir,
        cpuUsagePct: cpu.usagePct,
        maxDiskUsedPct: getMaxDiskUsedPct(this.cachedDisks),
      });
      if (shouldSampleSlow) {
        this.cachedGpu = gpu;
        this.cachedProcesses = topProcesses;
        this.lastSlowSampleMs = Date.now();
      }
      this.lastFastSampleMs = Date.now();

      const snapshot: HostResourceSnapshot = {
        sampledAt: new Date(this.lastFastSampleMs).toISOString(),
        hostname: os.hostname(),
        osRelease: os.release(),
        uptimeSec: Math.floor(os.uptime()),
        cpu,
        memory,
        disks: this.cachedDisks,
        gpu: this.cachedGpu,
        topProcesses: this.cachedProcesses,
        storage: proprio.storage,
        pressureLevel: proprio.pressureLevel,
        recommendedParallelism: proprio.recommendedParallelism,
        preferCompactContext: proprio.preferCompactContext,
        reasons: proprio.reasons,
      };
      this.cachedSnapshot = snapshot;
      return snapshot;
    })();

    this.inFlightPromise = task;
    try {
      return await task;
    } finally {
      this.inFlightPromise = null;
    }
  }
}
