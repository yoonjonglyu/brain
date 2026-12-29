// src/agent-tools/system/diagnostics-ops.ts
// PowerShell runner, system diagnostics, ports, dependencies, storage, logs, and image generation

import os from 'os';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { execSync } from 'child_process';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import pathGuard from '../../guards/path-guard.js';
import dataManager from '../../infra/data-manager.js';
import { generateImage } from '../../models/image-gen.js';
import { scrubSecretsDeep } from '../../infra/secret-scrubber.js';
import {
  hostResourceCollector,
  proprioceptionMonitor,
  formatResourceSummaryLine,
} from '../../infra/telemetry/index.js';

const WORKSPACE_ROOT = PATHS.root;

/**
 * Execute PowerShell script with clean output and error handling
 */
export function runPowershell(script: string, options: any = {}): string {
  const fullScript = `$ProgressPreference = 'SilentlyContinue';\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;\n` + script;
  const b64 = Buffer.from(fullScript, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    ...options,
  });
}

/**
 * 1. System and runtime environment diagnostics
 */
export async function getDiagnosticsAsync(): Promise<any> {
  logger.info('[SystemSkill] Gathering system diagnostics...');

  let pythonVersion = 'Not installed / not in PATH';
  for (const pyBin of ['python', 'python3']) {
    try {
      const py = execSync(`${pyBin} --version`, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (py && py.trim()) {
        pythonVersion = py.trim();
        break;
      }
    } catch (_) {}
  }

  let gitVersion = 'Not installed';
  try {
    const g = execSync('git --version', { windowsHide: true, encoding: 'utf8' });
    gitVersion = g.trim();
  } catch (_) {}

  const memTotalMB = Math.round(os.totalmem() / (1024 * 1024));
  const memFreeMB = Math.round(os.freemem() / (1024 * 1024));
  const memUsedMB = memTotalMB - memFreeMB;

  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpus: os.cpus().length,
    nodeVersion: process.version,
    pythonVersion,
    gitVersion,
    memory: {
      totalMB: memTotalMB,
      freeMB: memFreeMB,
      usedMB: memUsedMB,
      usagePercent: Math.round((memUsedMB / memTotalMB) * 100),
    },
    uptimeSeconds: Math.round(os.uptime()),
    workingDirectory: pathGuard.getWorkspaceRoot(),
  };
}

/**
 * 2. Check whether a specific TCP port is in use
 */
export async function checkPortAsync(port: number | string): Promise<any> {
  const portNum = Number(port);
  logger.info(`[SystemSkill] Checking port ${portNum}...`);

  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        resolve({
          port: portNum,
          inUse: true,
          status: 'OCCUPIED',
          message: `Port ${portNum} is currently in use by an active process.`,
        });
      } else {
        resolve({
          port: portNum,
          inUse: false,
          status: 'ERROR',
          error: err.message,
        });
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve({
          port: portNum,
          inUse: false,
          status: 'AVAILABLE',
          message: `Port ${portNum} is free to bind.`,
        });
      });
    });

    server.listen(portNum, '127.0.0.1');
  });
}

/**
 * 3. Check package.json dependency integrity
 */
export async function checkDependenciesAsync(): Promise<any> {
  logger.info('[SystemSkill] Checking package.json dependencies...');
  const wsRoot = pathGuard.getWorkspaceRoot();
  const pkgPath = path.join(wsRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { success: false, error: 'package.json not found' };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const deps = pkg.dependencies || {};
  const devDeps = pkg.devDependencies || {};
  const allDeps: Record<string, string> = { ...deps, ...devDeps };

  const missing: Array<{ name: string; versionSpec: string }> = [];
  const installed: Array<{ name: string; versionSpec: string }> = [];

  for (const dep of Object.keys(allDeps)) {
    const modPath = path.join(wsRoot, 'node_modules', dep);
    if (fs.existsSync(modPath)) {
      installed.push({ name: dep, versionSpec: allDeps[dep] });
    } else {
      missing.push({ name: dep, versionSpec: allDeps[dep] });
    }
  }

  return {
    packageName: pkg.name,
    packageVersion: pkg.version,
    totalDependencies: Object.keys(allDeps).length,
    installedCount: installed.length,
    missingCount: missing.length,
    allSatisfied: missing.length === 0,
    missing,
  };
}

/**
 * 15. Get data directory and log storage statistics
 */
export async function getStorageUsageAsync(): Promise<any> {
  const stats = dataManager.getStorageStats();
  return {
    success: true,
    totalBytes: stats.totalBytes,
    totalFormatted: stats.totalFormatted,
    categories: stats.categories,
  };
}

/**
 * 16. Search system and error logs
 */
export async function queryLogsAsync(level: string = 'error', limit: number = 20, sinceMinutes: number = 60): Promise<any> {
  const logs = dataManager.queryLogs({
    level: level as any,
    limit,
    sinceMinutes,
  });
  return {
    success: true,
    count: logs.length,
    logs: scrubSecretsDeep(logs),
  };
}

/**
 * 17. Clean up old log and session files past retention period
 */
export async function cleanupLogsAsync(maxDays: number = 7): Promise<any> {
  const logClean = dataManager.cleanOldLogs(maxDays);
  const sessionClean = dataManager.cleanOldSessions(maxDays * 2);
  return {
    success: true,
    logClean,
    sessionClean,
    message: `Cleaned logs older than ${maxDays} days (${logClean.freedFormatted} freed).`,
  };
}

/**
 * 24. Generate an image using configured Google Gemini/Imagen or OpenAI-compatible endpoints
 */
export async function generateImageAsync(
  prompt: string,
  model?: string,
  endpoint?: string,
  size?: string,
  savePath?: string
): Promise<any> {
  const res = await generateImage({
    prompt,
    ...(model ? { model } : {}),
    ...(endpoint ? { endpoint } : {}),
    ...(size ? { size } : {}),
    savePath: savePath || 'auto',
  });
  if (!res.success) {
    return {
      success: false,
      provider: res.provider,
      model: res.model,
      error: res.error || 'Image generation failed.',
    };
  }
  return {
    success: true,
    provider: res.provider,
    model: res.model,
    mimeType: res.mimeType,
    ...(res.filePath ? { filePath: res.filePath } : {}),
    sizeBytes: res.sizeBytes,
    ...(res.revisedPrompt ? { revisedPrompt: res.revisedPrompt } : {}),
    _visionImage: {
      mimeType: res.mimeType,
      base64: res.base64,
      label: prompt.slice(0, 60),
    },
  };
}

/**
 * 25. Collect live host CPU/RAM/Disk/GPU/top-process resources and Proprioception pressure recommendation.
 */
export async function getHostResourcesAsync(includeSlow: boolean = false): Promise<any> {
  const workspaceRoot = pathGuard.getWorkspaceRoot();
  const snapshot = await hostResourceCollector
    .collect({ includeSlow: Boolean(includeSlow), workspaceRoot })
    .catch(() => hostResourceCollector.getCachedSnapshot({ workspaceRoot }));
  const maxDiskUsedPct =
    Array.isArray(snapshot.disks) && snapshot.disks.length > 0
      ? Math.max(...snapshot.disks.map((d) => d.usedPct))
      : null;
  const host = proprioceptionMonitor.sample({
    cpuUsagePct: snapshot.cpu.usagePct,
    maxDiskUsedPct,
  });
  return {
    success: true,
    summary: formatResourceSummaryLine(snapshot),
    pressureLevel: host.pressureLevel,
    recommendedParallelism: host.recommendedParallelism,
    preferCompactContext: host.preferCompactContext,
    reasons: host.reasons,
    cpu: snapshot.cpu,
    memory: snapshot.memory,
    disks: snapshot.disks,
    gpu: snapshot.gpu,
    topProcesses: snapshot.topProcesses,
    storage: host.storage,
  };
}
