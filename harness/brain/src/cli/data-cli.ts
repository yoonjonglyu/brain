// src/cli/data-cli.ts
// CLI-Only Handlers for `brain backup`, `brain data`, and `brain uninstall`

import readline from 'readline';
import dataManager, { formatBytes } from '../infra/data-manager.js';
import {
  ALL_BACKUP_SCOPES,
  createBackupArchive,
  listBackupArchives,
  resetBrainScope,
  restoreBackupArchive,
  uninstallBrain,
  verifyBackupArchive,
  type BackupScope,
  type ResetTargetScope,
} from '../infra/backup/index.js';

function promptLine(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function parseFlagValue(args: string[], flag: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('-')) {
    return args[idx + 1];
  }
  return undefined;
}

export async function runBackupCli(args: string[]): Promise<void> {
  const sub = (args[0] || 'list').toLowerCase();

  if (sub === 'create') {
    const outPath = parseFlagValue(args, '--out');
    const rawScopes = parseFlagValue(args, '--scopes');
    const includeWorkspace = args.includes('--include-workspace') || args.includes('--workspace');
    const scopes = rawScopes
      ? rawScopes
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter((s): s is BackupScope => ALL_BACKUP_SCOPES.includes(s as BackupScope))
      : undefined;

    const res = await createBackupArchive({
      outPath,
      scopes: scopes && scopes.length > 0 ? scopes : undefined,
      includeWorkspace,
    });
    console.log(
      `✅ Backup created (.env secrets excluded): ${res.archivePath}\n` +
        `• Size   : ${formatBytes(res.bytes)} (${res.manifest.files.length} files)\n` +
        `• Scopes : ${res.manifest.scopes.join(', ')}`
    );
    return;
  }

  if (sub === 'list') {
    const items = listBackupArchives();
    if (items.length === 0) {
      console.log('ℹ️ No backup archives found in ~/.brain/backups/.');
      return;
    }
    console.log(`=== Brain Backup Archives (${items.length}) ===`);
    for (const item of items) {
      console.log(`• ${item.fileName} — ${formatBytes(item.bytes)} (${item.createdAt.slice(0, 19)})`);
      console.log(`  ${item.archivePath}`);
    }
    return;
  }

  if (sub === 'verify') {
    const archivePath = args[1];
    if (!archivePath) {
      console.error('Usage: brain backup verify <archive.tar.gz>');
      process.exit(1);
    }
    const res = verifyBackupArchive(archivePath);
    if (!res.valid) {
      console.error(`❌ Invalid backup archive:\n${res.errors.map((e) => `  • ${e}`).join('\n')}`);
      process.exit(1);
    }
    console.log(
      `✅ Backup verified: v${res.manifest?.brainVersion} (${res.checkedFiles} files, SHA-256 + SQLite OK, secrets excluded)`
    );
    return;
  }

  if (sub === 'restore') {
    const archivePath = args[1];
    if (!archivePath) {
      console.error('Usage: brain backup restore <archive.tar.gz> [--scopes=a,b] [--dry-run] [--no-pre-backup] [--remap-paths]');
      process.exit(1);
    }
    const dryRun = args.includes('--dry-run');
    const preBackup = !args.includes('--no-pre-backup');
    const remapPaths = args.includes('--remap-paths');
    const rawScopes = parseFlagValue(args, '--scopes');
    const scopes = rawScopes
      ? rawScopes
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter((s): s is BackupScope => ALL_BACKUP_SCOPES.includes(s as BackupScope))
      : undefined;

    const res = await restoreBackupArchive({ archivePath, scopes, dryRun, preBackup, remapPaths });
    if (!res.success) {
      console.error(`❌ Restore failed:\n${res.errors.map((e) => `  • ${e}`).join('\n')}`);
      process.exit(1);
    }
    console.log(
      `${dryRun ? '🔍 [Dry-Run] ' : '✅ '}Restore ${dryRun ? 'preview' : 'completed'}: ` +
        `${res.restoredFiles.length} restored, ${res.skippedFiles.length} skipped`
    );
    if (res.preBackupPath) {
      console.log(`• Safety pre-restore backup: ${res.preBackupPath}`);
    }
    if (res.remappedConfigFiles.length > 0) {
      console.log(`• Remapped paths in: ${res.remappedConfigFiles.join(', ')}`);
    }
    if (!dryRun) {
      console.log('ℹ️ .env secrets are not part of backups. Run `brain env wizard` if setting up a new PC.');
    }
    return;
  }

  console.log('Usage: brain backup <create|list|verify|restore> [options]');
}

export async function runDataCli(args: string[]): Promise<void> {
  const sub = (args[0] || 'stats').toLowerCase();

  if (sub === 'stats' || sub === 'storage') {
    const st = dataManager.getStorageStats();
    console.log(`=== Brain Storage Usage (${st.totalFormatted}) ===`);
    console.log(`Root: ${st.root}`);
    for (const [k, v] of Object.entries(st.categories)) {
      console.log(`  • ${k.padEnd(14)} : ${v.formatted} (${v.fileCount} files)`);
    }
    return;
  }

  if (sub === 'clean') {
    const logsRes = dataManager.cleanOldLogs(7);
    const mediaRes = dataManager.cleanOldMedia(7, 200);
    console.log(`🧹 Logs cleaned : ${logsRes.deletedFiles} files (${logsRes.freedFormatted})`);
    console.log(`🧹 Media cleaned: ${mediaRes.deletedFiles} files (${mediaRes.freedFormatted})`);
    return;
  }

  if (sub === 'reset') {
    const scope = (args[1] || '') as ResetTargetScope;
    if (!scope) {
      console.error('Usage: brain data reset <logs|media|checkpoints|cache|sessions|dolls|memory|tasks|history|config|skills|all-data> [--backup] [--dry-run] [--yes]');
      process.exit(1);
    }
    const dryRun = args.includes('--dry-run');
    const backup = args.includes('--backup');
    const skipConfirm = args.includes('--yes') || args.includes('-y');

    if (!dryRun && !skipConfirm) {
      const preview = await resetBrainScope({ scope, dryRun: true });
      console.log(`⚠️ About to reset scope '${scope}' (${preview.affectedPaths.length} path(s), ${formatBytes(preview.freedBytes)}):`);
      for (const p of preview.affectedPaths) console.log(`  • ${p}`);
      const ans = await promptLine(`Type DELETE to confirm reset of '${scope}': `);
      if (ans !== 'DELETE') {
        console.log('Cancelled.');
        return;
      }
    }

    const res = await resetBrainScope({ scope, dryRun, backup });
    if (!res.success) {
      console.error(`❌ Reset failed:\n${res.errors.map((e) => `  • ${e}`).join('\n')}`);
      process.exit(1);
    }
    console.log(
      `${dryRun ? '🔍 [Dry-Run] ' : '✅ '}Reset '${scope}': ${res.affectedPaths.length} path(s), ${formatBytes(res.freedBytes)}`
    );
    if (res.backupPath) console.log(`• Pre-reset backup: ${res.backupPath}`);
    return;
  }

  console.log('Usage: brain data <stats|clean|reset <scope>> [options]');
}

export async function runUninstallCli(args: string[]): Promise<void> {
  const purgeData = args.includes('--purge-data');
  const dryRun = args.includes('--dry-run');
  const skipConfirm = args.includes('--yes') || args.includes('-y');

  if (purgeData && !dryRun && !skipConfirm) {
    const ans = await promptLine(
      '⚠️ This will stop the gateway, unregister startup service/task, and PERMANENTLY DELETE ~/.brain/. Type DELETE to confirm: '
    );
    if (ans !== 'DELETE') {
      console.log('Cancelled.');
      return;
    }
  }

  const res = await uninstallBrain({ purgeData, dryRun });
  console.log(`=== Brain Uninstall (${dryRun ? 'DRY-RUN' : res.success ? 'DONE' : 'ERRORS'}) ===`);
  for (const s of res.steps) {
    const icon = s.status === 'ok' ? '✅' : s.status === 'failed' ? '❌' : 'ℹ️';
    console.log(`  ${icon} [${s.step}] ${s.detail}`);
  }
  if (!res.success) process.exit(1);
}
