// src/commands/gateway.ts
// Gateway, Logs, Data & Harness² Slash Commands: /logs, /data, /harness2, /gate

import PATHS from '../infra/paths.js';
import dataManager from '../infra/data-manager.js';
import auditLogger from '../infra/audit-logger.js';
import { proactiveSensor } from '../modules/tasks/index.js';
import domainLib from '../core/memory/domain-library.js';
import GateStore from '../gateway/gateStore.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const logsHandler: SlashCommandHandler = {
  name: 'logs',
  aliases: ['data'],
  description: 'Inspect logs, audit trail, data directory status, and run sensor diagnostics (/logs [stats|tail|errors|clean|sensor|audit])',
  category: 'tools',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'stats').toLowerCase();

    if (sub === 'audit') {
      const count = parseInt(args[1], 10) || 20;
      const records = auditLogger.queryRecent(count);
      if (records.length === 0) {
        return {
          output: `🛡️ No audit trail records found.`,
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
        output: `=== 🛡️ Gateway / RBAC Audit Log (Recent ${records.length}) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'tail') {
      const count = parseInt(args[1], 10) || 15;
      const logs = dataManager.queryLogs({ limit: count });
      if (logs.length === 0) {
        return {
          output: `📋 No logs recorded.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = logs.map((l: any) => `[${l.timestamp.slice(11, 19)}] [${l.level.toUpperCase()}] [${l.category}] ${l.message}`).join('\n');
      return {
        output: `=== 📜 Latest System Logs (Recent ${logs.length}) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'errors' || sub === 'error') {
      const sinceMin = parseInt(args[1], 10) || 60;
      const result = dataManager.getRecentErrorRate(sinceMin);
      if (result.errorCount === 0) {
        return {
          output: `✅ No errors occurred in the last ${sinceMin} minutes. (System healthy)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = result.errors.map((e: any, idx: number) => `[${idx + 1}] [${e.timestamp.slice(11, 19)}] [${e.category}] ${e.message}`).join('\n');
      return {
        output: `=== 🚨 Error Logs in the Last ${sinceMin} Minutes (${result.errorCount}) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'clean' || sub === 'purge') {
      const days = parseInt(args[1], 10) || 7;
      const logClean = dataManager.cleanOldLogs(days);
      const sessionClean = dataManager.cleanOldSessions(days * 2);
      return {
        output: `🧹 [Data & Log Cleanup Complete]\n` +
          `• Deleted logs older than ${days} days: ${logClean.deletedFiles} files (${logClean.freedFormatted})\n` +
          `• Deleted sessions older than ${days * 2} days: ${sessionClean.deletedFiles} files (${sessionClean.freedFormatted})\n` +
          `• Disk space freed from logs: ${logClean.freedFormatted}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'sensor' || sub === 'probe') {
      const anomalies = await proactiveSensor.probeAnomalies();
      if (anomalies.length === 0) {
        return {
          output: `✅ [Proactive Sensor Diagnostics] No anomalies detected. All systems operational.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = anomalies.map((a: any) => `• [${a.severity.toUpperCase()}] ${a.title}\n   └ ${a.summary}\n   👉 Suggested actions: ${a.suggestedActions.join(', ')}`).join('\n\n');
      return {
        output: `=== ⚠️ Proactive Sensor Findings (${anomalies.length} total) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const stats = dataManager.getStorageStats();
    return {
      output: `=== 📊 Brain Data Directory & Log Status ===\n\n` +
        `• 📁 Total data directory size: ${stats.totalFormatted}\n` +
        `  ├ 📜 Logs (data/logs):         ${stats.categories.logs.formatted} (${stats.categories.logs.fileCount} files)\n` +
        `  ├ 💾 Sessions (data/sessions): ${stats.categories.sessions.formatted} (${stats.categories.sessions.fileCount} files)\n` +
        `  ├ ⚡ Tasks (data/tasks):       ${stats.categories.tasks.formatted} (${stats.categories.tasks.fileCount} files)\n` +
        `  ├ 🧠 Profiles (data/profiles): ${stats.categories.profiles.formatted} (${stats.categories.profiles.fileCount} files)\n` +
        `  ├ 📖 Chronicle (data/agent):   ${stats.categories.agent?.formatted || '0 B'} (${stats.categories.agent?.fileCount || 0} files)\n` +
        `  ├ 🛡️ Gateway (data/gateway):   ${stats.categories.gateway?.formatted || '0 B'} (${stats.categories.gateway?.fileCount || 0} files)\n` +
        `  └ 📚 Knowledge (domain_library): ${stats.categories.domainLibrary.formatted} (${stats.categories.domainLibrary.fileCount} files)\n\n` +
        `👉 View latest logs: /logs tail [count]\n` +
        `👉 View recent errors: /logs errors [minutes]\n` +
        `👉 View audit trail: /logs audit [count]\n` +
        `👉 Clean old data: /logs clean [days=7] (removes logs > days & sessions > days*2)\n` +
        `👉 Proactive diagnostics: /logs sensor`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const harness2Handler: SlashCommandHandler = {
  name: 'harness2',
  description: 'Google Research Harness² 2-stage recursive harnessing status and domain knowledge library (/harness2 [status|domains|guidance|reflect])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'domains' || sub === 'list') {
      const domains = Array.from(domainLib.cache.keys());
      return {
        output: `=== Harness² Domain Library ===\n` +
          (domains.length > 0 ? domains.map(d => `• [${d}]: ${domainLib.getDomainGuidance(d).length} lessons accumulated`).join('\n') : 'No domains accumulated yet.\n') +
          `\nInspect: /harness2 guidance <domain>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'guidance') {
      const domain = args[1] || 'general';
      const guidance = domainLib.getDomainGuidance(domain, 10);
      return {
        output: `=== Harness² Guidance for [${domain}] ===\n` +
          (guidance.length > 0 ? guidance.map((g: any, idx: number) => `${idx + 1}. ${g}`).join('\n') : 'No lessons registered for this domain.'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reflect') {
      const text = args.slice(1).join(' ');
      const parts = text.split('|');
      const domain = parts.length > 1 ? parts[0].trim() : 'general';
      const lesson = parts.length > 1 ? parts.slice(1).join('|').trim() : text.trim();

      if (!lesson) {
        return {
          output: `Usage: /harness2 reflect <domain> | <success pattern or lesson to record>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      domainLib.reflect({
        taskPrompt: lesson,
        resultOutput: 'Manual user reflection registered.',
        success: true,
        domain,
      });

      return {
        output: `✅ [Harness² Reflection] Lesson persisted to domain [${domain}] library.\n• Content: ${lesson}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const domainCount = domainLib.cache.size;
    return {
      output: `=== Google Research Harness² Architecture Status ===\n` +
        `• 8 Components (c1..c8): Active (Omitted-is-Inherited differential inheritance)\n` +
        `• Task-Level Recursion: Propose-Probe-Compose (PPC) contrast refinement engine active\n` +
        `• Harnessing-Level: Experience Reflector & Domain Library (${domainCount} domains loaded)\n\n` +
        `Available subcommands:\n` +
        `• /harness2 domains            - List accumulated domains\n` +
        `• /harness2 guidance <domain>  - View empirical lessons for a domain\n` +
        `• /harness2 reflect <domain>|<lesson> - Manually register a domain lesson`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const gateHandler: SlashCommandHandler = {
  name: 'gate',
  description: 'Inspect or delete Harness deployment gates (/gate [list [status]|status <id>|delete <id>])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const store = new GateStore({ dataDir: PATHS.gateway });
    try {
      const sub = (args[0] || 'list').toLowerCase();
      if (sub === 'list' || sub === 'ls') {
        const statusFilter = args[1] ? args[1].toLowerCase() : undefined;
        const gates = store.list(statusFilter);
        if (gates.length === 0) {
          return { output: 'No gates found.', stats: { apiCalls: 0, tokens: 0 } };
        }
        const rows = gates
          .map((g: any) => `• ${g.gateId} [${g.status}] - ${g.pipelineName || '-'}/${g.stageName || '-'}`)
          .join('\n');
        return {
          output: `=== 🚦 Harness Deployment Gates (${gates.length}) ===\n${rows}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'status' || sub === 'info') {
        const gateId = args[1];
        if (!gateId) {
          return { output: 'Usage: /gate status <gateId> (inspect with /gate list)', stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const gate = store.read(gateId);
          return {
            output: `Gate [${gateId}] Status: ${gate.status}\n• Pipeline: ${gate.pipelineName || '-'} / Stage: ${gate.stageName || '-'}\n• Updated: ${gate.updatedAt || '-'}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch {
          return { output: `Gate ${gateId} not found. (Check with /gate list)`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'delete' || sub === 'del') {
        const gateId = args[1];
        if (!gateId) {
          return { output: 'Usage: /gate delete <gateId> (inspect with /gate list)', stats: { apiCalls: 0, tokens: 0 } };
        }
        const deleted = store.delete(gateId);
        return {
          output: deleted ? `🗑️ Gate [${gateId}] deleted.` : `Gate ${gateId} not found. (Check with /gate list)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      return {
        output: 'Usage: /gate [list [status]|status <id>|delete <id>]',
        stats: { apiCalls: 0, tokens: 0 },
      };
    } finally {
      store.close();
    }
  },
};
