// src/commands/backup.ts
// Safe Backup, Verification, Storage Stats & Ephemeral Cleanup Slash Command: /backup
// Destructive operations (restore, reset, uninstall) are restricted to local CLI only.

import { t } from '../infra/i18n/index.js';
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
    t('cmd.backup.helpHeader'),
    t('cmd.backup.helpIntro'),
    '',
    t('cmd.backup.helpSafe'),
    t('cmd.backup.helpList'),
    t('cmd.backup.helpCreate'),
    t('cmd.backup.helpVerify'),
    t('cmd.backup.helpStorage'),
    t('cmd.backup.helpClean'),
    '',
    t('cmd.backup.helpCliOnly'),
    '  • brain backup restore <archive> [--scopes=a,b] [--dry-run] [--remap-paths]',
    '  • brain data reset <scope> [--backup] [--dry-run] [--yes]',
    '  • brain uninstall [--purge-data] [--dry-run]',
  ].join('\n');
}

export const backupHandler: SlashCommandHandler = {
  renderHelp: buildBackupHelpText,
  name: 'backup',
  descriptionKo: "백업 생성·검증 및 저장소 관리",
  menu: {"description": "Create and verify backups", "args": {"description": "Backup subcommand", "required": false}},
  aliases: ['backups'],
  description: 'Manage single .tar.gz Brain backups (.env excluded) (/backup [create|list|verify|storage|clean])',
  category: 'system',
  usage: '[create|list|verify|storage|clean]',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (Boolean(ctx?.flags?.help || ctx?.flags?.h) || sub === 'help' || sub === '?' || sub === '-h' || sub === '--help') {
      return { output: buildBackupHelpText(), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'restore' || sub === 'reset' || sub === 'uninstall') {
      return {
        output:
          `${t('cmd.backup.restricted', { sub })}\n` +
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
            `${t('cmd.backup.created')}\n` +
            `${t('cmd.backup.file', { path: res.archivePath })}\n` +
            `${t('cmd.backup.size', { size: formatBytes(res.bytes), count: res.manifest.files.length })}\n` +
            `${t('cmd.backup.scopes', { scopes: res.manifest.scopes.join(', ') })}\n` +
            t('cmd.backup.verifyTip', { path: res.archivePath }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: t('cmd.backup.failed', { error: err?.message || err }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'list') {
      const items = listBackupArchives();
      if (items.length === 0) {
        return {
          output: t('cmd.backup.empty'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = items.slice(0, 15).map(
        (b) => `• \`${b.fileName}\` — ${formatBytes(b.bytes)} (${b.createdAt.slice(0, 19)})`
      );
      return {
        output: `${t('cmd.backup.listHeader', { count: items.length })}\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'verify') {
      const target = args.slice(1).join(' ').trim();
      if (!target) {
        return { output: t('cmd.backup.verifyUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = verifyBackupArchive(target);
      if (res.valid) {
        return {
          output:
            `${t('cmd.backup.valid')}\n` +
            `${t('cmd.backup.version', { ver: res.manifest?.brainVersion || '?', fmt: res.manifest?.formatVersion })}\n` +
            `${t('cmd.backup.checked', { count: res.checkedFiles })}\n` +
            t('cmd.backup.secretsExcl'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `${t('cmd.backup.verifyFail')}\n${res.errors.map((e) => `  • ${e}`).join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'storage' || sub === 'stats') {
      const st = dataManager.getStorageStats();
      const lines = Object.entries(st.categories).map(
        ([k, v]) => `  • ${k.padEnd(14)} : ${v.formatted} (${v.fileCount} files)`
      );
      return {
        output: `${t('cmd.backup.storageHeader', { total: st.totalFormatted })}\n${t('cmd.backup.storageRoot', { root: st.root })}\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'clean') {
      const logsRes = dataManager.cleanOldLogs(7);
      const mediaRes = dataManager.cleanOldMedia(7, 200);
      return {
        output:
          `${t('cmd.backup.cleaned')}\n` +
          `${t('cmd.backup.cleanLogs', { count: logsRes.deletedFiles, freed: logsRes.freedFormatted })}\n` +
          t('cmd.backup.cleanMedia', { count: mediaRes.deletedFiles, freed: mediaRes.freedFormatted }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: `${t('cmd.backup.unknown', { sub })}\n\n${buildBackupHelpText()}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default backupHandler;
