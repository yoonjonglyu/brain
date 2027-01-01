// src/commands/gateway.ts
// Gateway, Logs & Data Slash Commands: /logs, /data

import { t } from '../infra/i18n/index.js';
import PATHS from '../infra/paths.js';
import dataManager from '../infra/data-manager.js';
import auditLogger from '../infra/audit-logger.js';
import { proactiveSensor } from '../modules/tasks/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const logsHandler: SlashCommandHandler = {
  name: 'logs',
  descriptionKo: "로그·감사 및 시스템 상태 조회",
  aliases: ['data'],
  description: 'Inspect logs, audit trail, data directory status, and run sensor diagnostics (/logs [stats|tail|errors|clean|sensor|audit])',
  category: 'tools',
  usage: '[stats|tail|errors|clean|sensor|audit]',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'stats').toLowerCase();

    if (sub === 'audit') {
      const count = parseInt(args[1], 10) || 20;
      const records = auditLogger.queryRecent(count);
      if (records.length === 0) {
        return {
          output: t('cmd.logs.auditEmpty'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = records
        .map(
          (r: any) =>
            `[${r.timestamp.slice(11, 19)}] [${r.platform}/${r.role}] ${r.userName || r.userId || '-'} -> ${r.actionType}:${r.actionName} (${r.decision})`
        )
        .join('\n');
      return {
        output: `${t('cmd.logs.auditHeader', { count: records.length })}\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'tail') {
      const count = parseInt(args[1], 10) || 15;
      const logs = dataManager.queryLogs({ limit: count });
      if (logs.length === 0) {
        return {
          output: t('cmd.logs.tailEmpty'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = logs.map((l: any) => `[${l.timestamp.slice(11, 19)}] [${l.level.toUpperCase()}] [${l.category}] ${l.message}`).join('\n');
      return {
        output: `${t('cmd.logs.tailHeader', { count: logs.length })}\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'errors' || sub === 'error') {
      const sinceMin = parseInt(args[1], 10) || 60;
      const result = dataManager.getRecentErrorRate(sinceMin);
      if (result.errorCount === 0) {
        return {
          output: t('cmd.logs.errorsNone', { min: sinceMin }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = result.errors.map((e: any, idx: number) => `[${idx + 1}] [${e.timestamp.slice(11, 19)}] [${e.category}] ${e.message}`).join('\n');
      return {
        output: `${t('cmd.logs.errorsHeader', { min: sinceMin, count: result.errorCount })}\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'clean' || sub === 'purge') {
      const days = parseInt(args[1], 10) || 7;
      const logClean = dataManager.cleanOldLogs(days);
      const sessionClean = dataManager.cleanOldSessions(days * 2);
      return {
        output: `${t('cmd.logs.cleanHeader')}\n` +
          `${t('cmd.logs.cleanLogs', { days, count: logClean.deletedFiles, freed: logClean.freedFormatted })}\n` +
          `${t('cmd.logs.cleanSessions', { days: days * 2, count: sessionClean.deletedFiles, freed: sessionClean.freedFormatted })}\n` +
          t('cmd.logs.cleanFreed', { freed: logClean.freedFormatted }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'sensor' || sub === 'probe') {
      const anomalies = await proactiveSensor.probeAnomalies();
      if (anomalies.length === 0) {
        return {
          output: t('cmd.logs.sensorOk'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = anomalies.map((a: any) => `• [${a.severity.toUpperCase()}] ${a.title}\n   └ ${a.summary}\n   ${t('cmd.logs.suggested', { actions: a.suggestedActions.join(', ') })}`).join('\n\n');
      return {
        output: `${t('cmd.logs.sensorHeader', { count: anomalies.length })}\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const stats = dataManager.getStorageStats();
    return {
      output: `${t('cmd.logs.statsHeader')}\n\n` +
        `${t('cmd.logs.totalSize', { size: stats.totalFormatted })}\n` +
        `  ├ 📜 Logs (data/logs):         ${stats.categories.logs.formatted} (${stats.categories.logs.fileCount} files)\n` +
        `  ├ 💾 Sessions (data/sessions): ${stats.categories.sessions.formatted} (${stats.categories.sessions.fileCount} files)\n` +
        `  ├ ⚡ Tasks (data/tasks):       ${stats.categories.tasks.formatted} (${stats.categories.tasks.fileCount} files)\n` +
        `  ├ 🧠 Profiles (data/profiles): ${stats.categories.profiles.formatted} (${stats.categories.profiles.fileCount} files)\n` +
        `  ├ 📖 Chronicle (data/agent):   ${stats.categories.agent?.formatted || '0 B'} (${stats.categories.agent?.fileCount || 0} files)\n` +
        `  ├ 🛡️ Gateway (data/gateway):   ${stats.categories.gateway?.formatted || '0 B'} (${stats.categories.gateway?.fileCount || 0} files)\n` +
        `  └ 📚 Knowledge (domain_library): ${stats.categories.domainLibrary.formatted} (${stats.categories.domainLibrary.fileCount} files)\n\n` +
        t('cmd.logs.tips'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
