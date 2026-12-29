// src/infra/telemetry/types.ts
// Zone B (Atomic Functional — Proprioception & Host Resource DTOs).
// Zero core/*, modules/*, server/*, commands/*, or guards/* dependencies.

export type HostPressureLevel = 'nominal' | 'moderate' | 'high' | 'critical';

export interface MemoryTelemetry {
  totalMb: number;
  freeMb: number;
  usedMb: number;
  usedRatio: number;
  processRssMb: number;
  heapUsedMb: number;
}

export interface CpuTelemetry {
  cores: number;
  loadAvg1m: number;
  loadPerCore: number;
  usagePct?: number | null;
  platform: NodeJS.Platform;
}

export interface StorageTelemetry {
  dataDir: string;
  walTotalBytes: number;
  walFiles: number;
  maxDiskUsedPct?: number | null;
}

export interface ModelLatencyMetrics {
  ewmaMs: number;
  samples: number;
  lastMs: number;
  errorCount: number;
  errorRate: number;
}

export interface ProprioceptionSnapshot {
  sampledAt: string;
  memory: MemoryTelemetry;
  cpu: CpuTelemetry;
  storage: StorageTelemetry;
  modelLatency: Record<string, ModelLatencyMetrics>;
  pressureLevel: HostPressureLevel;
  recommendedParallelism: number;
  preferCompactContext: boolean;
  reasons: string[];
}

export interface PressureClassificationInput {
  memoryUsedRatio: number;
  cpuLoadPerCore: number;
  cpuUsagePct?: number | null;
  walTotalBytes: number;
  maxDiskUsedPct?: number | null;
  maxModelEwmaMs: number;
}

export interface PressureClassificationResult {
  pressureLevel: HostPressureLevel;
  recommendedParallelism: number;
  preferCompactContext: boolean;
  reasons: string[];
}

export interface CpuTickTotals {
  idle: number;
  total: number;
}

export interface CpuResourceInfo {
  model: string;
  cores: number;
  usagePct: number | null;
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
  loadPerCore: number;
  platform: NodeJS.Platform;
  arch: string;
}

export interface MemoryResourceInfo {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPct: number;
  processRssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
}

export interface DiskVolumeInfo {
  mount: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPct: number;
}

export interface GpuResourceInfo {
  index: number;
  name: string;
  utilizationPct: number | null;
  memoryUsedMb: number | null;
  memoryTotalMb: number | null;
  memoryUsedPct: number | null;
  temperatureC: number | null;
}

export interface GpuProbeResult {
  available: boolean;
  vendor: 'nvidia' | 'none';
  gpus: GpuResourceInfo[];
  sampledAt: string;
}

export interface TopProcessEntry {
  pid: number;
  name: string;
  cpuPct: number | null;
  cpuSec?: number | null;
  memoryMb: number;
}

export interface TopProcessesResult {
  available: boolean;
  byCpu: TopProcessEntry[];
  byMemory: TopProcessEntry[];
  sampledAt: string;
}

export interface HostResourceSnapshot {
  sampledAt: string;
  hostname: string;
  osRelease: string;
  uptimeSec: number;
  cpu: CpuResourceInfo;
  memory: MemoryResourceInfo;
  disks: DiskVolumeInfo[];
  gpu: GpuProbeResult;
  topProcesses: TopProcessesResult;
  storage: StorageTelemetry;
  pressureLevel: HostPressureLevel;
  recommendedParallelism: number;
  preferCompactContext: boolean;
  reasons: string[];
}
