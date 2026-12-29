// src/infra/telemetry/disk-probe.ts
// Fast zero-subprocess disk volume probe backed by Node 22 built-in fs.promises.statfs().

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { DiskVolumeInfo } from './types.js';

const BYTES_PER_GB = 1024 * 1024 * 1024;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface StatfsLike {
  bsize: number;
  blocks: number;
  bavail: number;
  bfree?: number;
}

export function buildDiskVolumeFromStatfs(mount: string, st: StatfsLike): DiskVolumeInfo {
  const bsize = Number(st.bsize) || 0;
  const totalBytes = Math.max(0, (Number(st.blocks) || 0) * bsize);
  const availBytes = Math.max(0, (Number(st.bavail ?? st.bfree) || 0) * bsize);
  const freeBytes = Math.min(totalBytes, availBytes);
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPct = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;

  return {
    mount,
    totalBytes,
    usedBytes,
    freeBytes,
    totalGb: round1(totalBytes / BYTES_PER_GB),
    usedGb: round1(usedBytes / BYTES_PER_GB),
    freeGb: round1(freeBytes / BYTES_PER_GB),
    usedPct,
  };
}

function extractWinDriveRoot(target?: string): string | null {
  if (!target) return null;
  const m = String(target).match(/^([A-Za-z]):/);
  return m ? `${m[1].toUpperCase()}:\\` : null;
}

export function resolveCandidateMounts(workspaceRoot?: string): string[] {
  const seen = new Set<string>();
  const add = (m: string | null | undefined) => {
    if (!m) return;
    const norm = process.platform === 'win32' ? m.toUpperCase() : m;
    if (!seen.has(norm)) seen.add(norm);
  };

  if (process.platform === 'win32') {
    add(extractWinDriveRoot(process.env.SystemDrive || 'C:'));
    add(extractWinDriveRoot(workspaceRoot));
    add(extractWinDriveRoot(process.cwd()));
    add(extractWinDriveRoot(os.homedir()));
    for (const letter of ['C', 'D', 'E', 'F']) {
      add(`${letter}:\\`);
    }
    return Array.from(seen)
      .filter((drive) => {
        try {
          return fs.existsSync(drive);
        } catch {
          return false;
        }
      })
      .slice(0, 4);
  }

  add('/');
  if (workspaceRoot) add(path.resolve(workspaceRoot));
  add(os.homedir());
  return Array.from(seen).slice(0, 4);
}

export async function probeDisks(
  options: {
    workspaceRoot?: string;
    mounts?: readonly string[];
    statfsImpl?: (p: string) => Promise<StatfsLike>;
  } = {}
): Promise<DiskVolumeInfo[]> {
  const mounts = options.mounts ? Array.from(options.mounts) : resolveCandidateMounts(options.workspaceRoot);
  const statfsFn = options.statfsImpl || ((p: string) => fs.promises.statfs(p) as Promise<StatfsLike>);
  const results: DiskVolumeInfo[] = [];
  const signatures = new Set<string>();

  for (const mount of mounts) {
    try {
      const st = await statfsFn(mount);
      const vol = buildDiskVolumeFromStatfs(mount, st);
      if (vol.totalBytes <= 0) continue;
      // On POSIX, home/workspace often share the root filesystem; deduplicate identical volumes.
      const sig = `${vol.totalBytes}:${vol.freeBytes}`;
      if (process.platform !== 'win32' && signatures.has(sig)) continue;
      signatures.add(sig);
      results.push(vol);
    } catch {
      // Ignore inaccessible or virtual mount points.
    }
  }

  return results;
}
