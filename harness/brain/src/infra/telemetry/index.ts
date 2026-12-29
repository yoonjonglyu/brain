// src/infra/telemetry/index.ts
// Zone B (Atomic Functional — Proprioception / Host & Runtime Telemetry):
// Deterministic host resource & model-latency sensor providing immutable ProprioceptionSnapshot DTOs.
// Zero core/* or modules/* dependencies; safe to call from any layer.

import fs from 'fs';
import os from 'os';
import path from 'path';
import PATHS from '../paths.js';
import { getTrackedSqliteDatabasePaths } from '../sqlite.js';
import { HostResourceCollector } from './host-resources.js';
import { CpuUsageSampler } from './cpu-sampler.js';
import type {
  HostPressureLevel,
  MemoryTelemetry,
  CpuTelemetry,
  StorageTelemetry,
  ModelLatencyMetrics,
  ProprioceptionSnapshot,
  PressureClassificationInput,
  PressureClassificationResult,
} from './types.js';

export type {
  HostPressureLevel,
  MemoryTelemetry,
  CpuTelemetry,
  StorageTelemetry,
  ModelLatencyMetrics,
  ProprioceptionSnapshot,
  PressureClassificationInput,
  PressureClassificationResult,
  CpuTickTotals,
  CpuResourceInfo,
  MemoryResourceInfo,
  DiskVolumeInfo,
  GpuResourceInfo,
  GpuProbeResult,
  TopProcessEntry,
  TopProcessesResult,
  HostResourceSnapshot,
} from './types.js';
export { readCpuTicks, computeCpuDeltaPct, CpuUsageSampler } from './cpu-sampler.js';
export { buildDiskVolumeFromStatfs, resolveCandidateMounts, probeDisks } from './disk-probe.js';
export { parseNvidiaSmiCsv, probeGpu } from './gpu-probe.js';
export { parsePosixPsOutput, parseWindowsProcessJson, ProcessProbe } from './process-probe.js';
export {
  HostResourceCollector,
  formatResourceBar,
  formatResourceSummaryLine,
  formatResourceReportMarkdown,
} from './host-resources.js';

const BYTES_PER_MB = 1024 * 1024;
const WAL_WARN_BYTES = 64 * BYTES_PER_MB;
const WAL_CRITICAL_BYTES = 256 * BYTES_PER_MB;
const EWMA_ALPHA = 0.3;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Pure deterministic pressure classifier — unit-testable without touching live OS metrics.
 */
export function classifyHostPressure(input: PressureClassificationInput): PressureClassificationResult {
  const reasons: string[] = [];
  let severity = 0; // 0=nominal, 1=moderate, 2=high, 3=critical

  if (input.memoryUsedRatio >= 0.92) {
    severity = Math.max(severity, 3);
    reasons.push(`memory usage critical (${Math.round(input.memoryUsedRatio * 100)}%)`);
  } else if (input.memoryUsedRatio >= 0.85) {
    severity = Math.max(severity, 2);
    reasons.push(`memory usage high (${Math.round(input.memoryUsedRatio * 100)}%)`);
  } else if (input.memoryUsedRatio >= 0.75) {
    severity = Math.max(severity, 1);
    reasons.push(`memory usage elevated (${Math.round(input.memoryUsedRatio * 100)}%)`);
  }

  // Note: os.loadavg() returns [0, 0, 0] on Windows, so cpuUsagePct closes that blind spot.
  if (input.cpuLoadPerCore >= 1.5) {
    severity = Math.max(severity, 3);
    reasons.push(`CPU load saturated (${round1(input.cpuLoadPerCore)}/core)`);
  } else if (input.cpuLoadPerCore >= 1.0) {
    severity = Math.max(severity, 2);
    reasons.push(`CPU load high (${round1(input.cpuLoadPerCore)}/core)`);
  } else if (input.cpuLoadPerCore >= 0.75) {
    severity = Math.max(severity, 1);
    reasons.push(`CPU load elevated (${round1(input.cpuLoadPerCore)}/core)`);
  }

  if (typeof input.cpuUsagePct === 'number' && Number.isFinite(input.cpuUsagePct)) {
    if (input.cpuUsagePct >= 92) {
      severity = Math.max(severity, 3);
      reasons.push(`CPU usage critical (${round1(input.cpuUsagePct)}%)`);
    } else if (input.cpuUsagePct >= 82) {
      severity = Math.max(severity, 2);
      reasons.push(`CPU usage high (${round1(input.cpuUsagePct)}%)`);
    } else if (input.cpuUsagePct >= 70) {
      severity = Math.max(severity, 1);
      reasons.push(`CPU usage elevated (${round1(input.cpuUsagePct)}%)`);
    }
  }

  if (typeof input.maxDiskUsedPct === 'number' && Number.isFinite(input.maxDiskUsedPct)) {
    if (input.maxDiskUsedPct >= 95) {
      severity = Math.max(severity, 2);
      reasons.push(`disk space critical (${round1(input.maxDiskUsedPct)}% used)`);
    } else if (input.maxDiskUsedPct >= 90) {
      severity = Math.max(severity, 1);
      reasons.push(`disk space low (${round1(input.maxDiskUsedPct)}% used)`);
    }
  }

  if (input.walTotalBytes >= WAL_CRITICAL_BYTES) {
    severity = Math.max(severity, 2);
    reasons.push(`SQLite WAL footprint high (${round1(input.walTotalBytes / BYTES_PER_MB)} MB)`);
  } else if (input.walTotalBytes >= WAL_WARN_BYTES) {
    severity = Math.max(severity, 1);
    reasons.push(`SQLite WAL footprint elevated (${round1(input.walTotalBytes / BYTES_PER_MB)} MB)`);
  }

  if (input.maxModelEwmaMs >= 30_000) {
    severity = Math.max(severity, 2);
    reasons.push(`model latency high (${Math.round(input.maxModelEwmaMs)}ms EWMA)`);
  } else if (input.maxModelEwmaMs >= 12_000) {
    severity = Math.max(severity, 1);
    reasons.push(`model latency elevated (${Math.round(input.maxModelEwmaMs)}ms EWMA)`);
  }

  const levels: HostPressureLevel[] = ['nominal', 'moderate', 'high', 'critical'];
  const pressureLevel = levels[severity] || 'nominal';
  const recommendedParallelism = severity === 0 ? 4 : severity === 1 ? 3 : severity === 2 ? 2 : 1;
  const preferCompactContext = severity >= 2;

  return {
    pressureLevel,
    recommendedParallelism,
    preferCompactContext,
    reasons,
  };
}

export const KNOWN_DATA_WAL_RELATIVE_PATHS: readonly string[] = Object.freeze([
  'audit.db',
  'budget.db',
  'semantic_dictionary.db',
  path.join('agent', 'chronicle.db'),
  path.join('backend', 'agent_jobs.db'),
  path.join('dolls', 'dolls.db'),
  path.join('domain_library', 'domain_library.db'),
  path.join('gateway', 'gateway.db'),
  path.join('profiles', 'profiles.db'),
  path.join('rsi', 'proposals.db'),
  path.join('sessions', 'sessions.db'),
  path.join('tasks', 'tasks.db'),
  path.join('yongyeon', 'yongyeon.db'),
]);

function toWalTargetPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return resolved.endsWith('-wal') ? resolved : `${resolved}-wal`;
}

/**
 * Measures SQLite WAL footprint using explicit/tracked DB targets and known canonical DB paths
 * instead of recursive directory crawling.
 */
export function measureWalFootprint(
  dataDir: string,
  explicitDbPaths?: readonly string[]
): StorageTelemetry {
  const walTargets = new Set<string>();

  if (explicitDbPaths && explicitDbPaths.length > 0) {
    for (const dbPath of explicitDbPaths) {
      if (dbPath) walTargets.add(toWalTargetPath(dbPath));
    }
  } else if (dataDir) {
    for (const relDb of KNOWN_DATA_WAL_RELATIVE_PATHS) {
      walTargets.add(toWalTargetPath(path.join(dataDir, relDb)));
    }
    try {
      if (path.resolve(dataDir) === path.resolve(PATHS.data)) {
        for (const tracked of getTrackedSqliteDatabasePaths()) {
          walTargets.add(toWalTargetPath(tracked));
        }
      }
    } catch {}
    // Fallback for custom/test DBs placed directly in dataDir
    try {
      if (fs.existsSync(dataDir)) {
        const entries = fs.readdirSync(dataDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile() && entry.name.endsWith('-wal')) {
            walTargets.add(path.resolve(path.join(dataDir, entry.name)));
          }
        }
      }
    } catch {}
  }

  let walTotalBytes = 0;
  let walFiles = 0;
  for (const walPath of walTargets) {
    try {
      const st = fs.statSync(walPath);
      if (st.isFile()) {
        walTotalBytes += st.size;
        walFiles += 1;
      }
    } catch {}
  }

  return { dataDir, walTotalBytes, walFiles };
}

export class ProprioceptionMonitor {
  private static instance: ProprioceptionMonitor | null = null;
  private readonly latencyMap = new Map<string, ModelLatencyMetrics>();
  private readonly cpuSampler = new CpuUsageSampler();
  private resourceHintProvider: (() => { cpuUsagePct?: number | null; maxDiskUsedPct?: number | null }) | null = null;

  public static getInstance(): ProprioceptionMonitor {
    if (!ProprioceptionMonitor.instance) {
      ProprioceptionMonitor.instance = new ProprioceptionMonitor();
    }
    return ProprioceptionMonitor.instance;
  }

  public setResourceHintProvider(
    fn: (() => { cpuUsagePct?: number | null; maxDiskUsedPct?: number | null }) | null
  ): void {
    this.resourceHintProvider = fn;
  }

  public recordModelLatency(modelId: string, durationMs: number, ok: boolean = true): ModelLatencyMetrics {
    const key = String(modelId || 'unknown').trim() || 'unknown';
    const clampedMs = Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : 0;
    const prev = this.latencyMap.get(key);

    if (!prev) {
      const next: ModelLatencyMetrics = {
        ewmaMs: clampedMs,
        samples: 1,
        lastMs: clampedMs,
        errorCount: ok ? 0 : 1,
        errorRate: ok ? 0 : 1,
      };
      this.latencyMap.set(key, next);
      return { ...next };
    }

    const samples = prev.samples + 1;
    const errorCount = prev.errorCount + (ok ? 0 : 1);
    const ewmaMs = Math.round(EWMA_ALPHA * clampedMs + (1 - EWMA_ALPHA) * prev.ewmaMs);
    const next: ModelLatencyMetrics = {
      ewmaMs,
      samples,
      lastMs: clampedMs,
      errorCount,
      errorRate: round3(errorCount / samples),
    };
    this.latencyMap.set(key, next);
    return { ...next };
  }

  public getModelLatency(modelId: string): ModelLatencyMetrics | null {
    const found = this.latencyMap.get(modelId);
    return found ? { ...found } : null;
  }

  public sample(
    options: {
      dataDir?: string;
      dbPaths?: readonly string[];
      cpuUsagePct?: number | null;
      maxDiskUsedPct?: number | null;
    } = {}
  ): ProprioceptionSnapshot {
    const totalBytes = os.totalmem();
    const freeBytes = os.freemem();
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedRatio = totalBytes > 0 ? round3(usedBytes / totalBytes) : 0;
    const procMem = process.memoryUsage();

    const memory: MemoryTelemetry = {
      totalMb: round1(totalBytes / BYTES_PER_MB),
      freeMb: round1(freeBytes / BYTES_PER_MB),
      usedMb: round1(usedBytes / BYTES_PER_MB),
      usedRatio,
      processRssMb: round1(procMem.rss / BYTES_PER_MB),
      heapUsedMb: round1(procMem.heapUsed / BYTES_PER_MB),
    };

    const hint = this.resourceHintProvider ? this.resourceHintProvider() : null;
    const cpus = os.cpus();
    const cores = Math.max(1, Array.isArray(cpus) ? cpus.length : 1);
    const loadAvg1m = round3((os.loadavg?.()[0] || 0));
    const loadPerCore = round3(loadAvg1m / cores);
    const sampledCpuPct = this.cpuSampler.sample(cpus).usagePct;
    const resolvedCpuUsagePct =
      options.cpuUsagePct !== undefined
        ? options.cpuUsagePct
        : (sampledCpuPct ?? hint?.cpuUsagePct ?? null);
    const cpu: CpuTelemetry = {
      cores,
      loadAvg1m,
      loadPerCore,
      usagePct: resolvedCpuUsagePct,
      platform: process.platform,
    };

    const resolvedMaxDiskUsedPct =
      options.maxDiskUsedPct !== undefined
        ? options.maxDiskUsedPct
        : (hint?.maxDiskUsedPct ?? null);
    const dataDir = options.dataDir ?? PATHS.data;
    const storage: StorageTelemetry = {
      ...measureWalFootprint(dataDir, options.dbPaths),
      maxDiskUsedPct: resolvedMaxDiskUsedPct,
    };

    const modelLatency: Record<string, ModelLatencyMetrics> = {};
    let maxModelEwmaMs = 0;
    for (const [id, metrics] of this.latencyMap.entries()) {
      modelLatency[id] = { ...metrics };
      if (metrics.ewmaMs > maxModelEwmaMs) {
        maxModelEwmaMs = metrics.ewmaMs;
      }
    }

    const classification = classifyHostPressure({
      memoryUsedRatio: usedRatio,
      cpuLoadPerCore: loadPerCore,
      cpuUsagePct: resolvedCpuUsagePct,
      walTotalBytes: storage.walTotalBytes,
      maxDiskUsedPct: resolvedMaxDiskUsedPct,
      maxModelEwmaMs,
    });

    return {
      sampledAt: new Date().toISOString(),
      memory,
      cpu,
      storage,
      modelLatency,
      ...classification,
    };
  }

  public reset(): void {
    this.latencyMap.clear();
  }
}

export const proprioceptionMonitor = ProprioceptionMonitor.getInstance();
export const hostResourceCollector = new HostResourceCollector({
  sampleProprioception: (opts) => proprioceptionMonitor.sample(opts),
});
proprioceptionMonitor.setResourceHintProvider(() => hostResourceCollector.getQuickPressureHints());
export default proprioceptionMonitor;
