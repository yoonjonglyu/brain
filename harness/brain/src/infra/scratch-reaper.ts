// src/infra/scratch-reaper.ts
// Safe TTL-based idle reaper for PATHS.scratch (inspired by Hermes v1.0.8 scratch retention).

import fs from 'fs';
import path from 'path';
import PATHS from './paths.js';

export const DEFAULT_SCRATCH_MAX_IDLE_MS = 24 * 60 * 60 * 1000; // 24 hours
const CLOCK_SKEW_ALLOWANCE_MS = 24 * 60 * 60 * 1000; // Treat future mtimes (up to +24h) as active

export interface ScratchReapOptions {
  scratchDir?: string;
  maxIdleMs?: number;
  nowMs?: number;
  dryRun?: boolean;
}

export interface ScratchReapResult {
  scratchDir: string;
  dryRun: boolean;
  scanned: number;
  removed: string[];
  skipped: Array<{ name: string; reason: 'active' | 'locked' | 'clock-skew' | 'symlink' }>;
  freedBytes: number;
  errors: string[];
}

function measureEntry(targetPath: string): { bytes: number; newestMtimeMs: number; hasLock: boolean } {
  let bytes = 0;
  let newestMtimeMs = 0;
  let hasLock = false;

  const stack = [targetPath];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(curr);
    } catch {
      continue;
    }
    if (stat.mtimeMs > newestMtimeMs) newestMtimeMs = stat.mtimeMs;
    const base = path.basename(curr).toLowerCase();
    if (base.endsWith('.lock') || base === '.keep') {
      hasLock = true;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      try {
        for (const child of fs.readdirSync(curr)) {
          stack.push(path.join(curr, child));
        }
      } catch {}
    } else {
      bytes += stat.size;
    }
  }

  return { bytes, newestMtimeMs, hasLock };
}

export function reapScratchDirectory(options: ScratchReapOptions = {}): ScratchReapResult {
  const scratchDir = path.resolve(options.scratchDir || PATHS.scratch);
  const maxIdleMs = typeof options.maxIdleMs === 'number' ? options.maxIdleMs : DEFAULT_SCRATCH_MAX_IDLE_MS;
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  const dryRun = options.dryRun === true;
  const cutoffMs = nowMs - maxIdleMs;

  const result: ScratchReapResult = {
    scratchDir,
    dryRun,
    scanned: 0,
    removed: [],
    skipped: [],
    freedBytes: 0,
    errors: [],
  };

  if (!fs.existsSync(scratchDir)) return result;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(scratchDir, { withFileTypes: true });
  } catch (err: any) {
    result.errors.push(`Failed to read scratch dir: ${err?.message || err}`);
    return result;
  }

  for (const entry of entries) {
    result.scanned++;
    const fullPath = path.join(scratchDir, entry.name);
    if (entry.isSymbolicLink()) {
      result.skipped.push({ name: entry.name, reason: 'symlink' });
      continue;
    }
    const { bytes, newestMtimeMs, hasLock } = measureEntry(fullPath);
    if (hasLock) {
      result.skipped.push({ name: entry.name, reason: 'locked' });
      continue;
    }
    if (newestMtimeMs > nowMs + CLOCK_SKEW_ALLOWANCE_MS) {
      result.skipped.push({ name: entry.name, reason: 'clock-skew' });
      continue;
    }
    if (newestMtimeMs >= cutoffMs) {
      result.skipped.push({ name: entry.name, reason: 'active' });
      continue;
    }

    if (dryRun) {
      result.removed.push(entry.name);
      result.freedBytes += bytes;
      continue;
    }

    try {
      fs.rmSync(fullPath, { recursive: true, force: true });
      result.removed.push(entry.name);
      result.freedBytes += bytes;
    } catch (err: any) {
      result.errors.push(`Failed to remove ${entry.name}: ${err?.message || err}`);
    }
  }

  return result;
}

export function cleanStaleGatewayPid(gatewayDir: string = PATHS.gateway, pidChecker?: (pid: number) => boolean): boolean {
  const pidFile = path.join(gatewayDir, 'gateway.pid');
  if (!fs.existsSync(pidFile)) return false;
  try {
    const raw = fs.readFileSync(pidFile, 'utf8').trim();
    const pid = parseInt(raw, 10);
    const alive = pidChecker
      ? pidChecker(pid)
      : (() => {
          if (!Number.isInteger(pid) || pid <= 0) return false;
          try {
            process.kill(pid, 0);
            return true;
          } catch (err: any) {
            return err?.code === 'EPERM';
          }
        })();
    if (!alive) {
      fs.unlinkSync(pidFile);
      return true;
    }
  } catch {}
  return false;
}
