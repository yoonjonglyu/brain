// src/infra/backup/uninstall-service.ts
// Safe CLI-Only Scope Reset, Ephemeral Cleanup & Uninstall Engine (Preserves Data by Default)

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import PATHS from '../paths.js';
import { closeAllSqliteDatabases } from '../sqlite.js';
import { createBackupArchive } from './archive-service.js';
import { ALL_BACKUP_SCOPES, resolveScopeDefinition } from './scope-catalog.js';
import type {
  BackupScope,
  ResetScopeOptions,
  ResetScopeResult,
  UninstallOptions,
  UninstallResult,
  UninstallStep,
} from './types.js';

function calcPathBytes(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  try {
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) return stat.size;
    let total = 0;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      total += calcPathBytes(path.join(targetPath, entry.name));
    }
    return total;
  } catch {
    return 0;
  }
}

function collectResetPaths(
  scope: ResetScopeOptions['scope'],
  brainHome: string,
  dataDir: string
): string[] {
  const paths: string[] = [];
  if (scope === 'logs') {
    paths.push(path.join(dataDir, 'logs'));
    return paths;
  }
  if (scope === 'media') {
    paths.push(path.join(dataDir, 'screenshots'), path.join(brainHome, 'scratch', 'gateway_media'));
    return paths;
  }
  if (scope === 'checkpoints') {
    paths.push(path.join(dataDir, 'checkpoints'));
    return paths;
  }
  if (scope === 'cache') {
    paths.push(
      path.join(dataDir, 'update-check.json'),
      path.join(dataDir, 'checkpoints'),
      path.join(brainHome, 'scratch')
    );
    return paths;
  }
  if (scope === 'sessions') {
    paths.push(path.join(dataDir, 'sessions'));
    return paths;
  }
  if (scope === 'all-data') {
    paths.push(dataDir);
    return paths;
  }

  const def = resolveScopeDefinition(scope as BackupScope);
  if (def) {
    for (const t of def.targets) {
      const base = t.root === 'data' ? dataDir : brainHome;
      paths.push(path.resolve(base, t.relPath));
    }
  }
  return paths;
}

export async function resetBrainScope(options: ResetScopeOptions): Promise<ResetScopeResult> {
  const brainHome = path.resolve(options.brainHome || PATHS.brain);
  const dataDir = path.resolve(
    options.dataDir || (options.brainHome ? path.join(brainHome, 'data') : PATHS.data)
  );
  const dryRun = options.dryRun === true;
  const candidates = collectResetPaths(options.scope, brainHome, dataDir).filter((p) =>
    fs.existsSync(p)
  );
  const freedBytes = candidates.reduce((acc, p) => acc + calcPathBytes(p), 0);

  if (dryRun) {
    return {
      success: true,
      dryRun: true,
      scope: options.scope,
      affectedPaths: candidates,
      freedBytes,
      errors: [],
    };
  }

  let backupPath: string | undefined;
  if (options.backup && candidates.length > 0 && ALL_BACKUP_SCOPES.includes(options.scope as BackupScope)) {
    try {
      const b = await createBackupArchive({
        brainHome,
        dataDir,
        scopes: [options.scope as BackupScope],
        label: `pre-reset-${options.scope}`,
      });
      backupPath = b.archivePath;
    } catch (err: any) {
      return {
        success: false,
        dryRun: false,
        scope: options.scope,
        affectedPaths: [],
        freedBytes: 0,
        errors: [`Pre-reset backup failed: ${err?.message || err}`],
      };
    }
  }

  if (!options.brainHome && !options.dataDir) {
    try {
      closeAllSqliteDatabases();
    } catch {}
  }

  const errors: string[] = [];
  const removed: string[] = [];
  for (const targetPath of candidates) {
    try {
      fs.rmSync(targetPath, { recursive: true, force: true });
      for (const ext of ['-wal', '-shm']) {
        const comp = `${targetPath}${ext}`;
        if (fs.existsSync(comp)) {
          fs.rmSync(comp, { force: true });
        }
      }
      removed.push(targetPath);
    } catch (err: any) {
      errors.push(`Failed to remove ${targetPath}: ${err?.message || err}`);
    }
  }

  return {
    success: errors.length === 0,
    dryRun: false,
    scope: options.scope,
    affectedPaths: removed,
    freedBytes,
    backupPath,
    errors,
  };
}

export async function uninstallBrain(options: UninstallOptions = {}): Promise<UninstallResult> {
  const brainHome = path.resolve(options.brainHome || PATHS.brain);
  const purgeData = options.purgeData === true;
  const dryRun = options.dryRun === true;
  const steps: UninstallStep[] = [];
  // A user-selected home may be inside a checkout, but purging must never erase the
  // checkout itself or an ancestor of the installed harness package.
  const repoRoot = path.resolve(PATHS.repoRoot);
  const packageRoot = path.resolve(PATHS.packageRoot);
  const contains = (parent: string, child: string): boolean => {
    const rel = path.relative(parent, child);
    return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
  };
  if (purgeData && (contains(brainHome, packageRoot) || contains(brainHome, repoRoot))) {
    return {
      success: false, dryRun, purgedData: false, brainHome,
      steps: [{ step: 'purge-data', status: 'failed', detail: 'Refusing to purge a path that contains the Brain repository or package.' }],
    };
  }

  // 1. Stop gateway daemon
  const gwScript = path.join(PATHS.packageRoot, 'scripts', 'run_gateway.js');
  if (options.stopGateway !== false && fs.existsSync(gwScript)) {
    if (dryRun) {
      steps.push({ step: 'stop-gateway', status: 'skipped', detail: 'Would stop running gateway daemon' });
    } else {
      try {
        execFileSync(process.execPath, [gwScript, 'stop'], {
          stdio: 'pipe',
          windowsHide: true,
          timeout: 15_000,
        });
        steps.push({ step: 'stop-gateway', status: 'ok', detail: 'Stopped gateway daemon' });
      } catch (err: any) {
        steps.push({
          step: 'stop-gateway',
          status: 'skipped',
          detail: `Gateway not running or stop skipped (${err?.message || 'unknown'})`,
        });
      }
    }
  } else {
    steps.push({ step: 'stop-gateway', status: 'skipped', detail: 'Skipped by option' });
  }

  // 2. Unregister Windows Interactive Logon Task if present (only when not isolated test brainHome)
  if (!options.brainHome && process.platform === 'win32') {
    const taskName = 'BrainHarnessGatewayInteractive';
    if (dryRun) {
      steps.push({
        step: 'unregister-startup',
        status: 'skipped',
        detail: `Would remove Scheduled Task '${taskName}' if registered`,
      });
    } else {
      try {
        execFileSync('schtasks.exe', ['/Delete', '/TN', taskName, '/F'], {
          stdio: 'pipe',
          windowsHide: true,
          timeout: 10_000,
        });
        steps.push({ step: 'unregister-startup', status: 'ok', detail: `Removed '${taskName}'` });
      } catch {
        steps.push({ step: 'unregister-startup', status: 'skipped', detail: `Task '${taskName}' not registered` });
      }
    }
  } else {
    steps.push({ step: 'unregister-startup', status: 'skipped', detail: 'No startup registration removed' });
  }

  // 3. Purge or preserve ~/.brain data
  if (purgeData) {
    if (dryRun) {
      steps.push({
        step: 'purge-data',
        status: 'skipped',
        detail: `Would permanently delete ${brainHome}`,
      });
    } else {
      if (!options.brainHome) {
        try {
          closeAllSqliteDatabases();
        } catch {}
      }
      try {
        fs.rmSync(brainHome, { recursive: true, force: true });
        steps.push({ step: 'purge-data', status: 'ok', detail: `Deleted ${brainHome}` });
      } catch (err: any) {
        steps.push({
          step: 'purge-data',
          status: 'failed',
          detail: `Failed to delete ${brainHome}: ${err?.message || err}`,
        });
      }
    }
  } else {
    steps.push({
      step: 'purge-data',
      status: 'skipped',
      detail: `Preserved user data at ${brainHome} (pass --purge-data to delete)`,
    });
  }

  // 4. Global CLI removal guidance
  steps.push({
    step: 'cli-uninstall',
    status: 'skipped',
    detail: 'Run manually if installed or linked globally: npm uninstall -g ryuis-brain. Source checkouts and other workspace packages are never deleted by uninstall.',
  });

  const failed = steps.some((s) => s.status === 'failed');
  return {
    success: !failed,
    dryRun,
    purgedData: purgeData && !dryRun && !failed,
    brainHome,
    steps,
  };
}
