// src/commands/task.ts
// Task & Automation Slash Commands: /approve, /reject, /tasks, /task, /briefing, /cron, /goal, /project

import assistant, { projectOrchestrator } from '../modules/tasks/index.js';
import { isValidCron, getNextCronOccurrence, formatNextRun } from '../infra/cron-utils.js';
import approvalGrantManager from '../guards/approval-grants.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const approveHandler: SlashCommandHandler = {
  name: 'approve',
  aliases: ['reject'],
  description: 'Approve/reject Tier 4 HITL actions or manage approval mode & grants (/approve [once|session|always|mode <manual|auto|turbo>|list|clear|revoke <id>] | /reject [reason])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;
    const sub = (args[0] || '').toLowerCase();

    if (rawCmd === '/approve' && (sub === 'mode' || sub === 'policy')) {
      const target = args[1];
      if (!target) {
        const current = approvalGrantManager.getMode(session);
        return {
          output:
            `=== 🛡️ HITL Approval Policy Mode ===\n` +
            `• Current Mode: ${current.toUpperCase()}\n\n` +
            `• manual : Always prompt for Tier 4 actions not in Allowlist\n` +
            `• auto   : Read-only & Allowlist auto-approved; Tier 4 asks once (default)\n` +
            `• turbo  : Auto-approve all commands except Hardline Blocklist (alias: /yolo)\n\n` +
            `Switch: /approve mode <manual|auto|turbo>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const normalized = approvalGrantManager.normalizeMode(target);
      if (!normalized) {
        return {
          output: `❌ Unknown approval mode '${target}'. Choose: manual | auto | turbo`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      approvalGrantManager.setMode(normalized, session, true);
      return {
        output: `✅ HITL Approval Mode switched to '${normalized.toUpperCase()}' (Hardline Blocklist always active).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'list' || sub === 'grants')) {
      const mode = approvalGrantManager.getMode(session);
      const persistent = approvalGrantManager.listGrants();
      const sessionGrants: string[] = Array.isArray((session.context as any)?.approvedGrants)
        ? (session.context as any).approvedGrants
        : [];
      const lines = persistent.length > 0
        ? persistent.map((g, i) => `  ${i + 1}. ${g}`).join('\n')
        : '  (No persistent approval grants recorded.)';
      return {
        output:
          `=== 🛡️ HITL Approval Grants ===\n` +
          `• Approval Mode: ${mode.toUpperCase()}\n` +
          `• Persistent Grants (${persistent.length}):\n${lines}\n` +
          `• Session Grants: ${sessionGrants.length}\n\n` +
          `Commands: /approve mode <manual|auto|turbo> | /approve list | /approve revoke <index|pattern> | /approve clear`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'clear' || sub === 'reset')) {
      const removedCount = approvalGrantManager.clearGrants(session);
      return {
        output: `🧹 Cleared ${removedCount} persistent approval grant(s) and session grants.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'revoke' || sub === 'rm' || sub === 'delete')) {
      const target = args.slice(1).join(' ').trim();
      if (!target) {
        return {
          output: 'Usage: /approve revoke <index|pattern> (inspect with /approve list)',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = approvalGrantManager.revokeGrant(target, session);
      return {
        output: res.removed
          ? `🗑️ Revoked approval grant: ${res.removed}`
          : `❌ No matching approval grant found for '${target}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!session.interrupted || !session.interrupted.interruptId) {
      return { output: 'No pending Tier 4 approval requests.', stats: { apiCalls: 0, tokens: 0 } };
    }
    const isApproved = rawCmd === '/approve';
    let scope: 'once' | 'session' | 'always' | undefined;
    let feedbackArgs = args;
    if (isApproved && (sub === 'once' || sub === 'session' || sub === 'always')) {
      scope = sub;
      feedbackArgs = args.slice(1);
    }
    return runner.resume(session, session.interrupted.interruptId, isApproved, feedbackArgs.join(' '), scope);
  },
};

export const yoloHandler: SlashCommandHandler = {
  name: 'yolo',
  aliases: ['turbo'],
  description: 'Toggle Turbo/YOLO auto-approval mode (Hardline Blocklist still enforced) (/yolo [on|off])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sub = (args[0] || '').toLowerCase();
    const current = approvalGrantManager.getMode(session);
    let next: 'auto' | 'turbo';
    if (sub === 'on' || sub === 'enable' || sub === 'true') {
      next = 'turbo';
    } else if (sub === 'off' || sub === 'disable' || sub === 'false') {
      next = 'auto';
    } else {
      next = current === 'turbo' ? 'auto' : 'turbo';
    }
    approvalGrantManager.setMode(next, session, true);
    return {
      output: next === 'turbo'
        ? '⚡ [Turbo / YOLO Mode ON] Non-catastrophic tools auto-approve without HITL prompts. (Hardline Blocklist remains active.)'
        : '🛡️ [Turbo / YOLO Mode OFF] Restored default AUTO approval mode.',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const tasksHandler: SlashCommandHandler = {
  name: 'tasks',
  description: 'Inspect 24/7 assistant background task queue (/tasks [all|pending|running|completed|failed])',
  category: 'task',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const status = assistant.getStatus();
    const filterStatus = args[0] ? args[0].toLowerCase() : null;
    const allTasks = assistant.listTasks(filterStatus && filterStatus !== 'all' ? { status: filterStatus as any } : {});
    const list = allTasks.slice(0, 15);
    const rows = list.map((t: any) => `• [${t.status.toUpperCase()}] (${t.priority}) ${t.title}\n   └ ID: ${t.id}`).join('\n');
    return {
      output: `=== 24/7 Assistant Task Queue${filterStatus ? ` (${filterStatus})` : ''} ===\n` +
        `• Worker Status: ${status.workerRunning ? '🟢 Running' : '⚪ Idle'}\n` +
        `• Pending: ${status.pending} | Running: ${status.running} | Completed: ${status.completed} | Failed: ${status.failed}\n\n` +
        `[Task List (${list.length} of ${allTasks.length} shown)]\n${rows || 'No tasks in this status.'}\n\n` +
        `Commands: /task <title> | <prompt> (enqueue) | /task cancel <id> | /task delete <id> | /task clear`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const taskHandler: SlashCommandHandler = {
  name: 'task',
  description: 'Register, inspect, stop, and manage 24/7 assistant background tasks (/task [add|status|run|cancel|delete|clear])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const runner = ctx.runner;
    const sub = (args[0] || '').toLowerCase();

    if (sub === 'list' || sub === 'ls') {
      const filterArg = args[1] ? ` ${args[1]}` : '';
      return runner.handleSlashCommand(session, `/tasks${filterArg}`);
    }

    if (sub === 'status' || sub === 'info' || sub === 'get') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `Usage: /task status <taskId>\nView all tasks: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.getTask(targetId);
      if (!task) {
        return {
          output: `❌ Task [${targetId}] not found. (Check list with /tasks)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = [
        `=== 📋 Task Details [${task.id}] ===`,
        `• Title: ${task.title}`,
        `• Status: ${task.status.toUpperCase()}${task.metadata?.interrupted ? ' (⚠️ Awaiting HITL approval)' : ''}`,
        `• Priority: ${task.priority} | Profile: ${task.profileId}`,
        `• Cron Expression: ${task.cron || '(One-time task)'}`,
        `• Scheduled At: ${task.scheduledAt || '-'}`,
        `• Started At: ${task.startedAt || '-'} | Finished At: ${task.finishedAt || '-'}`,
        `• Prompt: ${task.prompt}`,
      ];
      if (task.error) lines.push(`• Error: ${task.error}`);
      if (task.result) lines.push(`\n[Latest Execution Result]\n${String(task.result).slice(0, 600)}`);
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'run' || sub === 'trigger' || sub === 'retry') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `Usage: /task run <taskId>\nView registered tasks: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.getTask(targetId);
      if (!task) {
        return {
          output: `❌ Task [${targetId}] not found. (Check list with /tasks)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (task.status === 'running') {
        return {
          output: `⚠️ Task [${task.id}] ("${task.title}") is already running.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      task.status = 'pending';
      task.error = null;
      task.scheduledAt = new Date().toISOString();
      if (task.metadata?.interrupted) {
        delete task.metadata.interrupted;
        delete task.metadata.interruptId;
      }
      assistant.store.saveTask(task);
      const execRes = await assistant.executeTask(task);
      return {
        output: `🚀 [Immediate Task Execution Complete] [${task.id}] "${task.title}" (Status: ${task.status.toUpperCase()})\n\n${execRes?.output || task.error || '(No output)'}`,
        stats: execRes?.stats || { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'cancel' || sub === 'stop') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `Usage: /task cancel <taskId> or /task stop <taskId>\nView registered tasks: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.cancelTask(targetId, args.slice(2).join(' ') || 'Cancelled by user request');
      if (task) {
        return {
          output: `🛑 [Task Cancelled] Task [${task.id}] ("${task.title}") has been stopped and cancelled.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ Task [${targetId}] not found. (Check list with /tasks)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'delete' || sub === 'del' || sub === 'remove' || sub === 'rm') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `Usage: /task delete <taskId>\nView registered tasks: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const deleted = assistant.deleteTask(targetId);
      if (deleted) {
        return {
          output: `🗑️ [Task Deleted] Task [${deleted.id}] ("${deleted.title}") permanently deleted from the queue.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ Task [${targetId}] not found. (Check list with /tasks)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'clear' || sub === 'clean' || sub === 'purge') {
      const count = assistant.clearTasks(['completed', 'cancelled', 'failed']);
      return {
        output: `🧹 [Tasks Cleared] ${count} completed/cancelled/failed tasks removed from the queue.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'worktrees' || sub === 'worktree' || sub === 'wt') {
      const { default: worktreeManager } = await import('../core/sandbox/worktree.js');
      const wts = await worktreeManager.listSubagentWorktrees(process.cwd());
      if (wts.length === 0) {
        return {
          output: `ℹ️ No active isolated subagent worktrees found.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const listStr = wts.map((w, idx) => `[${idx + 1}] ${w.branch}\n   └ Path: ${w.path}\n   └ HEAD: ${w.head.substring(0, 7)}`).join('\n');
      return {
        output: `=== 🌿 Isolated Subagent Worktrees ===\n${listStr}\n\n👉 Merge worktree branch: /task merge <branch>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'merge') {
      const targetBranch = args[1];
      if (!targetBranch) {
        return {
          output: `Usage: /task merge <branch> (e.g., /task merge brain-subagent/subagent-123)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const { default: worktreeManager } = await import('../core/sandbox/worktree.js');
      const res = await worktreeManager.mergeSubagentWorktree(process.cwd(), targetBranch);
      return {
        output: res.success ? `✅ ${res.message}` : `❌ Merge failed: ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const rawArgs = sub === 'add' ? args.slice(1) : args;
    const rest = rawArgs.join(' ').trim();
    if (!rest) {
      return {
        output: `=== 24/7 Assistant Task Commands ===\n` +
          `• Enqueue:    /task <task title> | <prompt> (or /task add ...)\n` +
          `• Inspect:    /task status <taskId>\n` +
          `• Run now:    /task run <taskId>\n` +
          `• Stop/Cancel:/task cancel <taskId> or /task stop <taskId>\n` +
          `• Delete:     /task delete <taskId>\n` +
          `• Bulk clear: /task clear (remove completed/cancelled items)\n` +
          `• Worktrees:  /task worktrees | /task merge <branch>\n` +
          `• View queue: /tasks`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const parts = rest.split('|');
    const title = parts[0].trim();
    const prompt = parts.length > 1 ? parts.slice(1).join('|').trim() : title;
    const currentProfile = session.profile?.profileId || 'developer';

    const task = assistant.enqueueTask({
      title,
      prompt,
      profileId: currentProfile,
      priority: 'high',
    });

    return {
      output: `📋 [Assistant Task Queued] Task added to the queue.\n• ID: ${task.id}\n• Title: ${task.title}\n• Profile: ${task.profileId}\n• Priority: ${task.priority}\n\nIt will execute autonomously in the background. Status: /tasks | Details: /task status ${task.id} | Cancel: /task cancel ${task.id}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const briefingHandler: SlashCommandHandler = {
  name: 'briefing',
  description: 'View recent 24/7 assistant completion briefings',
  category: 'task',
  async execute(): Promise<CommandExecutionResult> {
    const briefings = assistant.getBriefings(5);
    if (briefings.length === 0) {
      return {
        output: `📋 No assistant task briefings recorded.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const list = briefings.map((b: any) => `• [${b.timestamp.slice(11, 19)}] ${b.title} (${b.status}): ${b.summary.slice(0, 120)}... (🪙 ${b.tokens} tokens)`).join('\n');
    return {
      output: `=== 24/7 Assistant Completion Briefings ===\n${list}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const cronHandler: SlashCommandHandler = {
  name: 'cron',
  description: 'Manage 24/7 recurring cronjob scheduling (/cron [list|add|remove|pause|resume|run])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || '').toLowerCase();
    const session = ctx.session;
    const flags = ctx.flags || {};

    if (sub === 'remove' || sub === 'del' || sub === 'cancel') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `Usage: /cron remove <cronId or name>\nView registered cronjobs: /cron list`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const removed = assistant.removeCronJob(targetId);
      if (removed) {
        return {
          output: `🛑 [Cronjob Removed] Cronjob [${removed.id}] ("${removed.title}") has been removed.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ Cronjob '${targetId}' not found. (Check with /cron list)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'pause') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `Usage: /cron pause <cronId or name>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const paused = assistant.pauseCronJob(targetId);
      if (paused) {
        return {
          output: `⏸️ [Cronjob Paused] Cronjob [${paused.id}] ("${paused.title}") paused.\nResume with: /cron resume ${paused.id}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ Cronjob '${targetId}' not found.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'resume' || sub === 'unpause') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `Usage: /cron resume <cronId or name>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resumed = assistant.resumeCronJob(targetId);
      if (resumed) {
        return {
          output: `▶️ [Cronjob Resumed] Cronjob [${resumed.id}] ("${resumed.title}") resumed.\nNext scheduled run: ${resumed.scheduledAt}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ Cronjob '${targetId}' not found.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'run' || sub === 'trigger') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `Usage: /cron run <cronId or name>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = await assistant.triggerCronJob(targetId);
        return {
          output: `⚡ [Manual Cronjob Run Complete] '${targetId}' result:\n${typeof res?.output === 'string' ? res.output : JSON.stringify(res, null, 2)}`,
          stats: { apiCalls: 1, tokens: res?.stats?.tokens || 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Manual cronjob run failed: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'add') {
      const bodyArgs = args.slice(1);
      let schedule = '';
      let restTokens: string[] = [];

      // 1. Prioritize single-token schedules already unquoted by FlagParser.tokenize() (@daily, "0 8 * * *", etc.)
      if (bodyArgs.length >= 1 && isValidCron(bodyArgs[0])) {
        schedule = bodyArgs[0].trim();
        restTokens = bodyArgs.slice(1);
      } else if (bodyArgs.length >= 5) {
        // 2. Fallback when 5 fields are space-separated without quotes
        const fiveFieldCandidate = bodyArgs.slice(0, 5).join(' ');
        if (isValidCron(fiveFieldCandidate)) {
          schedule = fiveFieldCandidate;
          restTokens = bodyArgs.slice(5);
        }
      }

      if (!schedule) {
        return {
          output: `Usage: /cron add "<5-field or @alias>" <name> [| <prompt>] [--deliver telegram|slack|discord|local] [--tz Asia/Seoul] [--catch-up skip|run_once] [--no-agent] [--script cmd]\nExample: /cron add "@daily" "Morning Briefing" | "Summarize today's task plan" --deliver slack`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const restAfterSchedule = restTokens.join(' ').trim();
      const pipeParts = restAfterSchedule.split('|');
      const name = pipeParts[0].trim() || `Cron-${schedule}`;
      const prompt = pipeParts.length > 1 ? pipeParts.slice(1).join('|').trim() : name;

      // Dynamic delivery target inference: explicit --deliver (unless 'local') > current remote gateway session > null
      const gwCtx = session.context?.gateway as { platform?: string; targetId?: string } | undefined;
      let deliver: string | null = typeof flags.deliver === 'string' ? flags.deliver.trim() : null;
      if (!deliver || deliver.toLowerCase() === 'auto') {
        if (flags.telegram) {
          deliver = 'telegram';
        } else if (gwCtx?.platform && gwCtx?.targetId) {
          deliver = `${gwCtx.platform}:${gwCtx.targetId}`;
        } else {
          deliver = null;
        }
      } else if (deliver.toLowerCase() === 'local') {
        deliver = null;
      }

      const noAgent = flags['no-agent'] === true || flags.noAgent === true;
      const script = (flags.script as string) || null;
      const profileId = (flags.profile as string) || session.profile?.profileId || 'developer';
      const timezone = typeof flags.tz === 'string' ? flags.tz.trim() : typeof flags.timezone === 'string' ? flags.timezone.trim() : undefined;
      const rawCatchUp = String(flags['catch-up'] || flags.catchUpPolicy || 'skip').toLowerCase();
      const catchUpPolicy = rawCatchUp === 'run_once' ? 'run_once' : 'skip';

      // Consistently block arbitrary shell --script registration from any remote messenger gateway session (Telegram, Slack, Discord)
      const isRemoteGatewaySession =
        Boolean(gwCtx?.platform) || /^(telegram|slack|discord)-/i.test(session.sessionId || '');
      if (isRemoteGatewaySession && script) {
        return {
          output: `⛔ Security Policy: Registering arbitrary shell scripts (--script) via remote messenger channels (${gwCtx?.platform || 'gateway'}) is restricted.\nPlease register directly from the local CLI console or use LLM agent mode.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const task = assistant.scheduleCron({
        name,
        schedule,
        prompt,
        script,
        noAgent,
        deliver,
        profileId,
        catchUpPolicy,
        timezone,
        metadata: { workspaceRoot: session.context?.workspaceRoot || process.cwd() },
      });

      const nextRun = getNextCronOccurrence(schedule, new Date(), timezone);

      return {
        output: `⏰ [Cronjob Scheduled] New recurring task registered.\n` +
          `• ID: ${task.id}\n` +
          `• Name: ${name}\n` +
          `• Schedule: ${schedule}\n` +
          `• Next Occurrence: ${formatNextRun(nextRun, { timeZone: timezone })}\n` +
          `• Delivery: ${task.deliver || 'local (dashboard/log)'}\n` +
          `• Catch-up Policy: ${catchUpPolicy}\n` +
          `• Execution Mode: ${noAgent ? '⚡ deterministic script' : script ? '🤖 hybrid (script + LLM synthesis)' : '🤖 LLM autonomous agent'}\n\n` +
          `👉 Test Run: /cron run ${task.id}\n` +
          `👉 Remove: /cron remove ${task.id}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const jobs = assistant.listCronJobs();
    if (jobs.length === 0) {
      return {
        output: `=== ⏰ 24/7 Scheduled Cronjobs ===\n` +
          `No recurring cronjobs scheduled.\n\n` +
          `👉 Example: /cron add "0 8 * * *" "Daily Morning Briefing" --deliver telegram\n` +
          `👉 Commands: /cron add | /cron remove <id> | /cron run <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const rows = jobs.map((j: any) => {
      let nextFormatted = 'N/A';
      try {
        if (j.cron) nextFormatted = formatNextRun(new Date(j.scheduledAt));
      } catch {}
      const deliverTag = j.deliver ? ` [📬 ${j.deliver}]` : '';
      const noAgentTag = j.noAgent ? ' [⚡ no-agent]' : '';
      const statusTag = j.status === 'paused' ? ' [⏸️ PAUSED]' : '';
      const reasonTag = j.pausedReason ? ` (Reason: ${j.pausedReason})` : '';
      return `• [${j.id}] "${j.metadata?.cronName || j.title}"${statusTag}\n   └ Schedule: ${j.cron} | Next Run: ${nextFormatted}${deliverTag}${noAgentTag}${reasonTag}`;
    }).join('\n\n');

    return {
      output: `=== ⏰ 24/7 Scheduled Cronjobs (${jobs.length} registered) ===\n\n${rows}\n\n` +
        `👉 Schedule: /cron add "<schedule>" <name> [| <prompt>] [--deliver <channel>]\n` +
        `👉 Pause / Resume: /cron pause <id> | /cron resume <id>\n` +
        `👉 Remove / Run: /cron remove <id> | /cron run <id>`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const goalHandler: SlashCommandHandler = {
  name: 'goal',
  aliases: ['project'],
  description: 'Automatically decompose a long-term project goal into 5 autonomous milestones and start (/goal <objective>)',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const goalText = args.join(' ').trim();
    if (!goalText) {
      return {
        output: `Usage: /goal <long-term goal description> or /project <long-term goal description>\nExample: /goal Build high-performance caching layer and write unit tests`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const currentProfile = session.profile?.profileId || 'developer';
    const plan = await projectOrchestrator.decomposeProjectAsync(goalText, {
      profileId: currentProfile,
      autoEnqueue: true,
    });

    const taskRows = plan.tasks.map((t: any, idx: number) => `  ${idx + 1}. [${t.priority.toUpperCase()}] ${t.title}`).join('\n');
    return {
      output: `🚀 [Autonomous Project Kickoff] Brain decomposed objective into ${plan.totalPhases} milestones and enrolled into 24/7 assistant queue.\n\n` +
        `🎯 Goal: "${goalText}"\n` +
        `🛠️ Assigned Profile: ${currentProfile}\n\n` +
        `[Decomposed Milestone Tasks]\n${taskRows}\n\n` +
        `The 24/7 background worker will autonomously execute each milestone, verifying tests and commits.\n` +
        `Status: /tasks | Briefings: /briefing`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
