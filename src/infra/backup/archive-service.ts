// src/infra/backup/archive-service.ts
// Single .tar.gz Backup Archive Creation, Listing & SHA-256 Integrity Verification (Zero Extra Dependencies)

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import PATHS from '../paths.js';
import { PACKAGE_VERSION } from '../version.js';
import {
  DEFAULT_BACKUP_SCOPES,
  collectScopeFiles,
  isForbiddenBackupPath,
  normalizeSafeRelPath,
} from './scope-catalog.js';
import { snapshotSqliteFile, verifySqliteIntegrity } from './sqlite-snapshot.js';
import type {
  BackupCreateOptions,
  BackupCreateResult,
  BackupListItem,
  BackupManifest,
  BackupManifestFile,
  BackupScope,
  BackupVerifyResult,
} from './types.js';

export function resolveBackupDir(brainHome?: string): string {
  return path.join(brainHome ? path.resolve(brainHome) : PATHS.brain, 'backups');
}

export function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function formatBackupTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

let cachedTarConfig: { bin: string; forceLocal: boolean } | null = null;

function resolveTarConfig(): { bin: string; forceLocal: boolean } {
  if (cachedTarConfig) return cachedTarConfig;
  if (process.platform === 'win32') {
    const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(winTar)) {
      cachedTarConfig = { bin: winTar, forceLocal: false };
      return cachedTarConfig;
    }
    try {
      const ver = execFileSync('tar', ['--version'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      if (/GNU tar/i.test(ver)) {
        cachedTarConfig = { bin: 'tar', forceLocal: true };
        return cachedTarConfig;
      }
    } catch {
      // Fall through to default tar binary
    }
  }
  cachedTarConfig = { bin: 'tar', forceLocal: false };
  return cachedTarConfig;
}

function runTar(args: string[]): string {
  const { bin, forceLocal } = resolveTarConfig();
  const finalArgs = forceLocal ? ['--force-local', ...args] : args;
  return execFileSync(bin, finalArgs, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function isSafeArchiveEntry(entryPath: string): boolean {
  const norm = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm === '.') return true;
  if (norm.endsWith('/')) return !norm.includes('..') && !path.isAbsolute(entryPath);
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.includes('..')) return false;
  return true;
}

export function listArchiveEntries(archivePath: string): string[] {
  const raw = runTar(['-tzf', archivePath]);
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export function extractArchiveToDir(archivePath: string, destDir: string): void {
  const entries = listArchiveEntries(archivePath);
  for (const entry of entries) {
    if (!isSafeArchiveEntry(entry)) {
      throw new Error(`Unsafe archive entry rejected (Zip-Slip guard): ${entry}`);
    }
  }
  fs.mkdirSync(destDir, { recursive: true });
  runTar(['-xzf', archivePath, '-C', destDir]);
}

export async function createBackupArchive(
  options: BackupCreateOptions = {}
): Promise<BackupCreateResult> {
  const brainHome = path.resolve(options.brainHome || PATHS.brain);
  const dataDir = path.resolve(options.dataDir || (options.brainHome ? path.join(brainHome, 'data') : PATHS.data));
  const requestedScopes: BackupScope[] =
    options.scopes && options.scopes.length > 0
      ? Array.from(new Set(options.scopes))
      : [...DEFAULT_BACKUP_SCOPES];
  if (options.includeWorkspace && !requestedScopes.includes('workspace')) {
    requestedScopes.push('workspace');
  }

  const label = (options.label || 'brain-backup').replace(/[^a-zA-Z0-9_-]/g, '-');
  const backupDir = resolveBackupDir(brainHome);
  const outPath = path.resolve(
    options.outPath || path.join(backupDir, `${label}-${formatBackupTimestamp()}.tar.gz`)
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-backup-stage-'));
  try {
    const discovered = collectScopeFiles(brainHome, dataDir, requestedScopes);
    const manifestFiles: BackupManifestFile[] = [];

    for (const file of discovered) {
      const stagedPath = path.join(stagingDir, file.root, file.relPath);
      fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
      if (file.kind === 'sqlite') {
        await snapshotSqliteFile(file.absPath, stagedPath);
      } else {
        fs.copyFileSync(file.absPath, stagedPath);
      }
      const stat = fs.statSync(stagedPath);
      manifestFiles.push({
        relPath: normalizeSafeRelPath(file.relPath),
        root: file.root,
        scope: file.scope,
        size: stat.size,
        sha256: sha256File(stagedPath),
        kind: file.kind,
      });
    }

    const manifest: BackupManifest = {
      formatVersion: 1,
      brainVersion: PACKAGE_VERSION,
      createdAt: new Date().toISOString(),
      platform: process.platform,
      sourceBrainHome: brainHome,
      sourceDataDir: dataDir,
      scopes: requestedScopes,
      includesSecrets: false,
      files: manifestFiles,
    };

    fs.writeFileSync(
      path.join(stagingDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    runTar(['-czf', outPath, '-C', stagingDir, '.']);
    const archiveStat = fs.statSync(outPath);

    return {
      success: true,
      archivePath: outPath,
      bytes: archiveStat.size,
      manifest,
    };
  } finally {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
  }
}

export function listBackupArchives(brainHome?: string): BackupListItem[] {
  const backupDir = resolveBackupDir(brainHome);
  if (!fs.existsSync(backupDir)) return [];
  const items: BackupListItem[] = [];
  for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tar.gz')) continue;
    const full = path.join(backupDir, entry.name);
    try {
      const stat = fs.statSync(full);
      items.push({
        archivePath: full,
        fileName: entry.name,
        bytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {}
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function verifyBackupArchive(archivePath: string): BackupVerifyResult {
  const resolved = path.resolve(archivePath);
  const errors: string[] = [];
  if (!fs.existsSync(resolved)) {
    return {
      valid: false,
      archivePath: resolved,
      checkedFiles: 0,
      errors: [`Archive not found: ${resolved}`],
    };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-backup-verify-'));
  try {
    extractArchiveToDir(resolved, tempDir);
    const manifestPath = path.join(tempDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return {
        valid: false,
        archivePath: resolved,
        checkedFiles: 0,
        errors: ['Missing manifest.json inside archive.'],
      };
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
    if (manifest.formatVersion !== 1 || !Array.isArray(manifest.files)) {
      return {
        valid: false,
        archivePath: resolved,
        manifest,
        checkedFiles: 0,
        errors: [`Unsupported manifest formatVersion: ${String(manifest.formatVersion)}`],
      };
    }

    if (manifest.includesSecrets !== false) {
      errors.push('Manifest indicates secrets may be included; refusing unsafe archive.');
    }

    let checkedFiles = 0;
    for (const file of manifest.files) {
      if (isForbiddenBackupPath(file.relPath)) {
        errors.push(`Forbidden or unsafe path in manifest: ${file.relPath}`);
        continue;
      }
      const extractedPath = path.resolve(tempDir, file.root, file.relPath);
      if (!extractedPath.startsWith(path.resolve(tempDir) + path.sep)) {
        errors.push(`Path escapes extraction root: ${file.relPath}`);
        continue;
      }
      if (!fs.existsSync(extractedPath)) {
        errors.push(`Missing file in archive: ${file.root}/${file.relPath}`);
        continue;
      }
      const actualSha = sha256File(extractedPath);
      if (actualSha !== file.sha256) {
        errors.push(`Checksum mismatch for ${file.root}/${file.relPath}`);
        continue;
      }
      if (file.kind === 'sqlite' && !verifySqliteIntegrity(extractedPath)) {
        errors.push(`SQLite integrity check failed for ${file.root}/${file.relPath}`);
        continue;
      }
      checkedFiles += 1;
    }

    return {
      valid: errors.length === 0,
      archivePath: resolved,
      manifest,
      checkedFiles,
      errors,
    };
  } catch (err: any) {
    errors.push(err?.message || String(err));
    return {
      valid: false,
      archivePath: resolved,
      checkedFiles: 0,
      errors,
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}
