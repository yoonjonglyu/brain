// src/infra/backup/restore-service.ts
// Safe CLI-Only Backup Restore & Cross-PC Migration Engine (with auto pre-restore backup & path remapping)

import fs from 'fs';
import os from 'os';
import path from 'path';
import PATHS from '../paths.js';
import { closeAllSqliteDatabases } from '../sqlite.js';
import {
  createBackupArchive,
  extractArchiveToDir,
  verifyBackupArchive,
} from './archive-service.js';
import { isForbiddenBackupPath } from './scope-catalog.js';
import type { BackupManifest, BackupScope, RestoreOptions, RestoreResult } from './types.js';

function remapPathsInJsonFile(
  filePath: string,
  oldHome: string,
  newHome: string
): boolean {
  if (!oldHome || !newHome || oldHome === newHome) return false;
  if (!/\.json$/i.test(filePath)) return false;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const jsonOld = JSON.stringify(oldHome).slice(1, -1);
    const jsonNew = JSON.stringify(newHome).slice(1, -1);
    const oldFwd = oldHome.replace(/\\/g, '/');
    const newFwd = newHome.replace(/\\/g, '/');
    let updated = raw;
    if (updated.includes(jsonOld)) updated = updated.split(jsonOld).join(jsonNew);
    if (updated.includes(oldFwd)) updated = updated.split(oldFwd).join(newFwd);
    if (updated !== raw) {
      JSON.parse(updated); // Validate JSON remains well-formed
      fs.writeFileSync(filePath, updated, 'utf8');
      return true;
    }
  } catch {}
  return false;
}

export async function restoreBackupArchive(options: RestoreOptions): Promise<RestoreResult> {
  const archivePath = path.resolve(options.archivePath);
  const targetHome = path.resolve(options.brainHome || PATHS.brain);
  const targetData = path.resolve(
    options.dataDir || (options.brainHome ? path.join(targetHome, 'data') : PATHS.data)
  );
  const dryRun = options.dryRun === true;
  const scopeFilter = options.scopes && options.scopes.length > 0 ? new Set<BackupScope>(options.scopes) : null;

  const verifyRes = verifyBackupArchive(archivePath);
  if (!verifyRes.valid || !verifyRes.manifest) {
    return {
      success: false,
      dryRun,
      archivePath,
      restoredFiles: [],
      skippedFiles: [],
      remappedConfigFiles: [],
      errors: verifyRes.errors.length > 0 ? verifyRes.errors : ['Backup archive verification failed.'],
    };
  }

  const manifest: BackupManifest = verifyRes.manifest;
  const restoredFiles: string[] = [];
  const skippedFiles: string[] = [];
  const remappedConfigFiles: string[] = [];
  const errors: string[] = [];

  const targetFiles = manifest.files.filter((f) => !scopeFilter || scopeFilter.has(f.scope));
  for (const f of manifest.files) {
    if (scopeFilter && !scopeFilter.has(f.scope)) {
      skippedFiles.push(`${f.root}/${f.relPath}`);
    }
  }

  if (dryRun) {
    return {
      success: true,
      dryRun: true,
      archivePath,
      restoredFiles: targetFiles.map((f) => `${f.root}/${f.relPath}`),
      skippedFiles,
      remappedConfigFiles: [],
      errors: [],
    };
  }

  let preBackupPath: string | undefined;
  const hasExistingData =
    fs.existsSync(targetHome) &&
    fs.readdirSync(targetHome).some((name) => name !== 'backups' && name !== '.env');
  if (options.preBackup !== false && hasExistingData) {
    try {
      const pre = await createBackupArchive({
        brainHome: targetHome,
        dataDir: targetData,
        label: 'pre-restore',
      });
      preBackupPath = pre.archivePath;
    } catch (err: any) {
      return {
        success: false,
        dryRun: false,
        archivePath,
        restoredFiles: [],
        skippedFiles,
        remappedConfigFiles: [],
        errors: [`Pre-restore safety backup failed: ${err?.message || err}`],
      };
    }
  }

  // Close open SQLite handles only when restoring into active default runtime dir
  if (!options.brainHome && !options.dataDir) {
    try {
      closeAllSqliteDatabases();
    } catch {}
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-backup-restore-'));
  try {
    extractArchiveToDir(archivePath, tempDir);
    for (const file of targetFiles) {
      if (isForbiddenBackupPath(file.relPath)) {
        skippedFiles.push(`${file.root}/${file.relPath}`);
        continue;
      }
      const srcPath = path.resolve(tempDir, file.root, file.relPath);
      const destBase = file.root === 'data' ? targetData : targetHome;
      const destPath = path.resolve(destBase, file.relPath);

      if (!destPath.startsWith(destBase + path.sep)) {
        errors.push(`Blocked path escaping destination root: ${file.relPath}`);
        continue;
      }

      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      if (file.kind === 'sqlite') {
        // Remove stale WAL/SHM companions before replacing the main DB snapshot
        for (const ext of ['-wal', '-shm']) {
          const companion = `${destPath}${ext}`;
          if (fs.existsSync(companion)) {
            try { fs.unlinkSync(companion); } catch {}
          }
        }
      }
      const tmpDest = `${destPath}.restore.tmp`;
      fs.copyFileSync(srcPath, tmpDest);
      fs.renameSync(tmpDest, destPath);

      if (
        options.remapPaths &&
        file.scope === 'config' &&
        remapPathsInJsonFile(destPath, manifest.sourceBrainHome, targetHome)
      ) {
        remappedConfigFiles.push(`${file.root}/${file.relPath}`);
      }

      restoredFiles.push(`${file.root}/${file.relPath}`);
    }

    return {
      success: errors.length === 0,
      dryRun: false,
      archivePath,
      restoredFiles,
      skippedFiles,
      preBackupPath,
      remappedConfigFiles,
      errors,
    };
  } catch (err: any) {
    errors.push(err?.message || String(err));
    return {
      success: false,
      dryRun: false,
      archivePath,
      restoredFiles,
      skippedFiles,
      preBackupPath,
      remappedConfigFiles,
      errors,
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}
