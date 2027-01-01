// src/commands/task.ts
// Task & Automation Slash Commands: /tasks, /task, /briefing, /cron, /goal, /project
// HITL approval commands (/approve, /reject, /yolo) are modularized in ./approval.ts.

import { t } from '../infra/i18n/index.js';
import assistant, { projectOrchestrator } from '../modules/tasks/index.js';
import { isValidCron, getNextCronOccurrence, formatNextRun } from '../infra/cron-utils.js';
import pathGuard from '../guards/path-guard.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export { approveHandler, yoloHandler } from './approval.js';

export const tasksHandler: SlashCommandHandler = {
  name: 'tasks',
  descriptionKo: "백그라운드 작업 대기열 확인",
  menu: {"description": "Inspect background tasks", "args": {"description": "Task status filter", "required": false}},
  description: 'Inspect 24/7 assistant background task queue (/tasks [all|pending|running|completed|failed|cancelled])',
  category: 'task',
  usage: '[all|pending|running|completed|failed|cancelled]',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const status = assistant.getStatus();
    const validStatuses = new Set(['all', 'pending', 'running', 'completed', 'failed', 'cancelled']);
    const filterStatus = args[0] ? args[0].toLowerCase() : null;
    if (filterStatus && !validStatuses.has(filterStatus)) {
      return {
        output: t('cmd.task.badFilter', { filter: args[0] }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const allTasks = assistant.listTasks(filterStatus && filterStatus !== 'all' ? { status: filterStatus as any } : {});
    const list = allTasks.slice(0, 15);
    const rows = list.map((taskItem: any) => `• [${taskItem.status.toUpperCase()}] (${taskItem.priority}) ${taskItem.title}\n   └ ID: ${taskItem.id}`).join('\n');
    return {
      output: `${t('cmd.task.queueHeader', { suffix: filterStatus ? ` (${filterStatus})` : '' })}\n` +
        `${t('cmd.task.workerState', { state: status.workerRunning ? t('cmd.task.workerRunning') : t('cmd.task.workerIdle') })}\n` +
        `${t('cmd.task.queueCounts', { pending: status.pending, running: status.running, completed: status.completed, failed: status.failed })}\n\n` +
        `${t('cmd.task.listSubheader', { shown: list.length, total: allTasks.length })}\n${rows || t('cmd.task.listEmpty')}\n\n` +
        `Commands: /task <title> | <prompt> [--wt] | /task status <id> | /task run <id> | /task cancel <id> | /task delete <id> | /task clear`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const taskHandler: SlashCommandHandler = {
  name: 'task',
  descriptionKo: "백그라운드 작업 등록 및 관리",
  description: 'Register, inspect, stop, and manage 24/7 background tasks (/task [add|list|status|run|cancel|delete|clear|worktrees|merge])',
  category: 'task',
  usage: '[add|list|status|run|cancel|delete|clear|worktrees|merge]',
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
          output: t('cmd.task.notFound', { id: targetId }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = [
        t('cmd.task.detailsHeader', { id: task.id }),
        `• Title: ${task.title}`,
        `• Status: ${task.status.toUpperCase()}${task.metadata?.interrupted ? ' (⚠️ Awaiting HITL approval)' : ''}`,
        `• Priority: ${task.priority} | Profile: ${task.profileId}`,
        `• Cron Expression: ${task.cron || '(One-time task)'}`,
        `• Scheduled At: ${task.scheduledAt || '-'}`,
        `• Started At: ${task.startedAt || '-'} | Finished At: ${task.finishedAt || '-'}`,
        `• Prompt: ${task.prompt}`,
      ];
      if (task.error) lines.push(`• Error: ${task.error}`);
      if (task.result) {
        const resStr = String(task.result);
        const truncated = resStr.length > 600 ? `\n... (truncated at 600 of ${resStr.length} chars)` : '';
        lines.push(`\n[Latest Execution Result]\n${resStr.slice(0, 600)}${truncated}`);
      }
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'run' || sub === 'trigger' || sub === 'retry' || sub === 'retry-confirmed') {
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
          output: t('cmd.task.notFound', { id: targetId }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (task.status === 'running') {
        return {
          output: t('cmd.task.alreadyRunning', { id: task.id, title: task.title }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (task.metadata?.interrupted || task.metadata?.hitlResumeClaim) {
        return {
          output: 'Task is awaiting an exact HITL decision. Resume or reject that approval instead of rerunning the original task.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (task.metadata?.recoveryRequiresReview && sub !== 'retry-confirmed') {
        return {
          output: `Previous execution outcome is uncertain. Verify the external outcome first; only then use /task retry-confirmed ${task.id} to start a new execution.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const ready = assistant.store.claimManualTaskRun(task, sub === 'retry-confirmed');
      if (!ready) {
        return {
          output: 'Task cannot be run in its current state (running, cancelled, awaiting approval, or changed concurrently).',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const execRes = await assistant.executeTask(ready, true);
      const latest = assistant.store.getTask(task.id);
      if (!execRes || execRes.cancelled || !latest || latest.status === 'running' ||
          latest.metadata.claimGeneration !== ready.metadata.claimGeneration) {
        return {
          output: 'Manual execution was not confirmed. Current status: ' + (latest?.status || 'deleted'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `${t('cmd.task.runDone', { id: task.id, title: task.title, status: latest.status.toUpperCase() })}\n\n${execRes?.output || latest.error || '(No output)'}`,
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
          output: t('cmd.task.cancelled', { id: task.id, title: task.title }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: t('cmd.task.notFound', { id: targetId }),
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
          output: t('cmd.task.deleted', { id: deleted.id, title: deleted.title }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: t('cmd.task.notFound', { id: targetId }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'clear' || sub === 'clean' || sub === 'purge') {
      const count = assistant.clearTasks(['completed', 'cancelled', 'failed']);
      return {
        output: t('cmd.task.cleared', { count }),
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
        output: `${t('cmd.task.helpHeader')}\n` +
          `• Enqueue:    /task <task title> | <prompt> [--wt] (or /task add ...)\n` +
          `• Inspect:    /task status <taskId>\n` +
          `• Run now:    /task run <taskId>\n` +
          `• Stop/Cancel:/task cancel <taskId> or /task stop <taskId>\n` +
          `• Delete:     /task delete <taskId>\n` +
          `• Bulk clear: /task clear (removes completed/cancelled/failed items)\n` +
          `• Worktrees:  /task worktrees | /task merge <branch> (diff/prune: /worktree)\n` +
          `• View queue: /tasks [all|pending|running|completed|failed|cancelled]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const parts = rest.split('|');
    const title = parts[0].trim();
    const prompt = parts.length > 1 ? parts.slice(1).join('|').trim() : title;
    const currentProfile = session.profile?.profileId || 'developer';
    const isolateWorktree = Boolean(ctx.flags?.worktree || ctx.flags?.wt);

    const task = assistant.enqueueTask({
      title,
      prompt,
      profileId: currentProfile,
      priority: 'high',
      metadata: isolateWorktree ? { isolateWorktree: true } : {},
    });

    return {
      output: `${t('cmd.task.queued')}\n• ID: ${task.id}\n• Title: ${task.title}\n• Profile: ${task.profileId}\n• Priority: ${task.priority}${isolateWorktree ? '\n• Isolation: Isolated git worktree' : ''}\n\nIt will execute autonomously in the background. Status: /tasks | Details: /task status ${task.id} | Cancel: /task cancel ${task.id}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const worktreeHandler: SlashCommandHandler = {
  name: 'worktree',
  descriptionKo: "격리 Git 작업 영역 관리",
  aliases: ['wt'],
  description: 'Manage isolated git worktrees (/worktree [list|diff <branch>|merge <branch>|prune <branch>])',
  category: 'task',
  usage: '[list|diff <branch>|merge <branch>|prune <branch>]',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();
    const { default: worktreeManager } = await import('../core/sandbox/worktree.js');

    if (sub === 'diff') {
      const target = args[1];
      if (!target) {
        return { output: 'Usage: /worktree diff <branchOrPath>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await worktreeManager.getWorktreeDiff(target, process.cwd());
      if (!res.success) {
        return { output: `❌ ${res.message || 'Diff failed'}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `=== 🌿 Worktree Diff [${res.branch}] ===\n${res.stat || '(No file stats)'}\n\n${res.patch || '(Clean — no diff against HEAD)'}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'merge') {
      const target = args[1];
      if (!target) {
        return { output: 'Usage: /worktree merge <branch>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await worktreeManager.mergeSubagentWorktree(process.cwd(), target);
      return {
        output: res.success ? `✅ ${res.message}` : `❌ ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'prune' || sub === 'remove' || sub === 'rm') {
      const target = args[1];
      if (!target) {
        return { output: 'Usage: /worktree prune <branchOrPath>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await worktreeManager.removeWorktree(target, process.cwd());
      return {
        output: res.success ? `🧹 ${res.message}` : `❌ ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const wts = await worktreeManager.listSubagentWorktrees(process.cwd());
    if (wts.length === 0) {
      return { output: t('cmd.worktree.none'), stats: { apiCalls: 0, tokens: 0 } };
    }
    const listStr = wts.map((w, idx) => `[${idx + 1}] ${w.branch}\n   └ Path: ${w.path}\n   └ HEAD: ${w.head.substring(0, 7)}`).join('\n');
    return {
      output: `${t('cmd.worktree.listHeader')}\n${listStr}\n\nCommands: /worktree diff <branch> | /worktree merge <branch> | /worktree prune <branch>`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const briefingHandler: SlashCommandHandler = {
  name: 'briefing',
  descriptionKo: "완료된 작업 브리핑 확인",
  description: 'View recent 24/7 assistant completion briefings',
  category: 'task',
  async execute(): Promise<CommandExecutionResult> {
    const briefings = assistant.getBriefings(5);
    if (briefings.length === 0) {
      return {
        output: t('cmd.briefing.empty'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const list = briefings.map((b: any) => `• [${b.timestamp.slice(11, 19)}] ${b.title} (${b.status}): ${b.summary.slice(0, 120)}... (🪙 ${b.tokens} tokens)`).join('\n');
    return {
      output: `${t('cmd.briefing.header')}\n${list}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const cronHandler: SlashCommandHandler = {
  name: 'cron',
  descriptionKo: "반복 예약 작업 관리",
  menu: {"description": "Manage scheduled cron jobs", "args": {"description": "Cron subcommand", "required": false}},
  description: 'Manage 24/7 recurring cronjobs (/cron [list|add|remove|pause|resume|run]; flags: --deliver, --tz, --catch-up, --no-agent, --script)',
  category: 'task',
  usage: '[list|add|remove|pause|resume|run]',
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
          output: t('cmd.cron.removed', { id: removed.id, title: removed.title }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `${t('cmd.cron.notFound', { id: targetId })} (/cron list)`,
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
          output: `${t('cmd.cron.paused', { id: paused.id, title: paused.title })}\nResume with: /cron resume ${paused.id}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: t('cmd.cron.notFound', { id: targetId }),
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
          output: `${t('cmd.cron.resumed', { id: resumed.id, title: resumed.title })}\nNext scheduled run: ${resumed.scheduledAt}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: t('cmd.cron.notFound', { id: targetId }),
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
      const rawCatchUp = String(flags['catch-up'] || flags.catchUpPolicy || 'run_once').toLowerCase();
      const catchUpPolicy = rawCatchUp === 'skip' ? 'skip' : 'run_once';

      // Consistently block arbitrary shell --script registration from any remote messenger gateway session (Telegram, Slack, Discord)
      const isRemoteGatewaySession =
        Boolean(gwCtx?.platform) || /^(telegram|slack|discord)-/i.test(session.sessionId || '');
      if (isRemoteGatewaySession && script) {
        return {
          output: `${t('cmd.cron.remoteScriptBlocked', { platform: gwCtx?.platform || 'gateway' })}\nPlease register directly from the local CLI console or use LLM agent mode.`,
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
        metadata: { workspaceRoot: session.context?.workspaceRoot || pathGuard.getWorkspaceRoot() },
      });

      const nextRun = getNextCronOccurrence(schedule, new Date(), timezone);

      return {
        output: `${t('cmd.cron.scheduled')}\n` +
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
        output: `${t('cmd.cron.emptyHeader')}\n\n` +
          `👉 Example: /cron add "0 8 * * *" "Daily Morning Briefing" --deliver telegram\n` +
          `👉 Commands: /cron add | /cron remove <id> | /cron run <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const rows = jobs.map((j: any) => {
      let nextFormatted = 'N/A';
      try {
        if (j.cron) nextFormatted = formatNextRun(new Date(j.scheduledAt), { timeZone: j.metadata?.timezone });
      } catch {}
      const deliverTag = j.deliver ? ` [📬 ${j.deliver}]` : '';
      const noAgentTag = j.noAgent ? ' [⚡ no-agent]' : '';
      const catchUpTag = ` [🔁 ${j.catchUpPolicy || j.metadata?.catchUpPolicy || 'run_once'}]`;
      const statusTag = j.status === 'paused' ? ' [⏸️ PAUSED]' : '';
      const reasonTag = j.pausedReason ? ` (Reason: ${j.pausedReason})` : '';
      return `• [${j.id}] "${j.metadata?.cronName || j.title}"${statusTag}\n   └ Schedule: ${j.cron} | Next Run: ${nextFormatted}${deliverTag}${catchUpTag}${noAgentTag}${reasonTag}`;
    }).join('\n\n');

    return {
      output: `${t('cmd.cron.listHeader', { count: jobs.length })}\n\n${rows}\n\n` +
        `👉 Schedule: /cron add "<schedule>" <name> [| <prompt>] [--deliver <channel>]\n` +
        `👉 Pause / Resume: /cron pause <id> | /cron resume <id>\n` +
        `👉 Remove / Run: /cron remove <id> | /cron run <id>`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const goalHandler: SlashCommandHandler = {
  name: 'goal',
  descriptionKo: "장기 프로젝트 목표 등록",
  aliases: ['project'],
  description: 'Automatically decompose a long-term project goal into 5 autonomous milestones and start (/goal <objective>)',
  category: 'task',
  usage: '<objective>',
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
