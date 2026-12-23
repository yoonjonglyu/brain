// src/commands/backup.ts
// Safe Backup, Verification, Storage Stats & Ephemeral Cleanup Slash Command: /backup
// Destructive operations (restore, reset, uninstall) are restricted to local CLI only.

import dataManager, { formatBytes } from '../infra/data-manager.js';
import {
  ALL_BACKUP_SCOPES,
  createBackupArchive,
  listBackupArchives,
  verifyBackupArchive,
  type BackupScope,
} from '../infra/backup/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export function buildBackupHelpText(): string {
  return [
    '=== 💾 Brain Backup & Storage Commands (/backup) ===',
    'Creates single .tar.gz archives (WAL-safe SQLite snapshots). .env secrets are ALWAYS excluded.',
    '',
    '[Safe Commands (CLI / Telegram / Web)]',
    '  • /backup | /backup list         - List available .tar.gz backup archives',
    '  • /backup create [--workspace]   - Create a single backup archive in ~/.brain/backups/',
    '  • /backup verify <path>          - Verify SHA-256 checksums & SQLite integrity',
    '  • /backup storage                - Show disk usage breakdown across data categories',
    '  • /backup clean                  - Clean expired logs & temporary media files',
    '',
    '[CLI-Only Destructive / Migration Commands]',
    '  • brain backup restore <archive> [--scopes=a,b] [--dry-run] [--remap-paths]',
    '  • brain data reset <scope> [--backup] [--dry-run] [--yes]',
    '  • brain uninstall [--purge-data] [--dry-run]',
  ].join('\n');
}

export const backupHandler: SlashCommandHandler = {
  name: 'backup',
  aliases: ['backups'],
  description: 'Manage single .tar.gz Brain backups (.env excluded) (/backup [create|list|verify|storage|clean])',
  category: 'system',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (Boolean(ctx?.flags?.help || ctx?.flags?.h) || sub === 'help' || sub === '?' || sub === '-h' || sub === '--help') {
      return { output: buildBackupHelpText(), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'restore' || sub === 'reset' || sub === 'uninstall') {
      return {
        output:
          `🛡️ '${sub}' is restricted to local CLI for safety.\n` +
          `• Restore   : \`brain backup restore <archive.tar.gz> [--dry-run] [--remap-paths]\`\n` +
          `• Reset     : \`brain data reset <scope> [--backup] [--dry-run]\`\n` +
          `• Uninstall : \`brain uninstall [--purge-data] [--dry-run]\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'create') {
      const includeWorkspace = args.includes('--workspace') || Boolean(ctx?.flags?.workspace);
      const scopeArg = args.find((a) => a.startsWith('--scopes='));
      const scopes = scopeArg
        ? (scopeArg
            .slice('--scopes='.length)
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter((s): s is BackupScope => ALL_BACKUP_SCOPES.includes(s as BackupScope)))
        : undefined;

      try {
        const res = await createBackupArchive({
          scopes: scopes && scopes.length > 0 ? scopes : undefined,
          includeWorkspace,
        });
        return {
          output:
            `✅ Backup archive created (secrets/.env excluded)\n` +
            `• File   : \`${res.archivePath}\`\n` +
            `• Size   : ${formatBytes(res.bytes)} (${res.manifest.files.length} files)\n` +
            `• Scopes : ${res.manifest.scopes.join(', ')}\n` +
            `• Verify : \`/backup verify ${res.archivePath}\``,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Backup failed: ${err?.message || err}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'list') {
      const items = listBackupArchives();
      if (items.length === 0) {
        return {
          output: 'ℹ️ No backup archives found in `~/.brain/backups/`. Run `/backup create` to create one.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = items.slice(0, 15).map(
        (b) => `• \`${b.fileName}\` — ${formatBytes(b.bytes)} (${b.createdAt.slice(0, 19)})`
      );
      return {
        output: `=== 💾 Brain Backup Archives (${items.length}) ===\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'verify') {
      const target = args.slice(1).join(' ').trim();
      if (!target) {
        return { output: 'Usage: /backup verify <archive-path>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = verifyBackupArchive(target);
      if (res.valid) {
        return {
          output:
            `✅ Backup archive is valid!\n` +
            `• Version : v${res.manifest?.brainVersion || '?'} (format v${res.manifest?.formatVersion})\n` +
            `• Checked : ${res.checkedFiles} files (SHA-256 + SQLite integrity OK)\n` +
            `• Secrets : excluded`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `❌ Backup verification failed:\n${res.errors.map((e) => `  • ${e}`).join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'storage' || sub === 'stats') {
      const st = dataManager.getStorageStats();
      const lines = Object.entries(st.categories).map(
        ([k, v]) => `  • ${k.padEnd(14)} : ${v.formatted} (${v.fileCount} files)`
      );
      return {
        output: `=== 💽 Brain Storage Usage (${st.totalFormatted}) ===\nRoot: \`${st.root}\`\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'clean') {
      const logsRes = dataManager.cleanOldLogs(7);
      const mediaRes = dataManager.cleanOldMedia(7, 200);
      return {
        output:
          `🧹 Cleaned ephemeral files:\n` +
          `• Logs  : ${logsRes.deletedFiles} files (${logsRes.freedFormatted})\n` +
          `• Media : ${mediaRes.deletedFiles} files (${mediaRes.freedFormatted})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: `❓ Unknown /backup subcommand: '${sub}'\n\n${buildBackupHelpText()}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default backupHandler;
