// src/agent-tools/cron/index.ts
// Hermes-compatible Recurring Cronjob & Delivery Scheduler Tool for Agents

import assistant, { TaskPriority } from '../../modules/tasks/index.js';
import config from '../../infra/config/index.js';
import pathGuard from '../../guards/path-guard.js';
import { isValidCron, getNextCronOccurrence, formatNextRun } from '../../infra/cron-utils.js';

function resolveDefaultGatewayDeliver(): string | null {
  if (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') {
    return null;
  }
  const gw: any = config.get('gateway') || {};
  const candidates: Array<{ platform: string; token?: string; target?: string }> = [
    { platform: 'telegram', token: gw.telegram?.botToken, target: gw.telegram?.chatId ? String(gw.telegram.chatId) : '' },
    { platform: 'slack', token: gw.slack?.botToken, target: gw.slack?.channelId ? String(gw.slack.channelId) : '' },
    { platform: 'discord', token: gw.discord?.botToken, target: gw.discord?.channelId ? String(gw.discord.channelId) : '' },
  ];
  const ready = candidates.filter((c) => Boolean(c.token && c.target));
  if (ready.length === 1) {
    return `${ready[0].platform}:${ready[0].target}`;
  }
  return null;
}

function normalizeDeliverOption(deliver?: string): string | null | undefined {
  if (deliver === undefined) return undefined;
  if (deliver && deliver.toLowerCase() === 'local') return null;
  if (deliver && deliver.toLowerCase() !== 'auto') return deliver;
  return resolveDefaultGatewayDeliver();
}

export async function scheduleCronAsync(
  name: string,
  schedule: string,
  prompt?: string,
  script?: string,
  noAgent?: boolean,
  deliver?: string,
  profileId: string = 'developer',
  priority: TaskPriority = 'normal',
  catchUpPolicy: 'skip' | 'run_once' = 'run_once',
  timezone?: string
) {
  if (!isValidCron(schedule)) {
    return {
      success: false,
      error: `Invalid cron schedule '${schedule}'. Expected standard 5-part format (e.g. '0 8 * * *' for 08:00 daily or '@daily').`,
    };
  }

  const normalizedDeliver = normalizeDeliverOption(deliver ?? 'auto') ?? null;
  const task = assistant.scheduleCron({
    name,
    schedule,
    prompt: prompt || (script ? `Execute script: ${script}` : `Recurring cronjob: ${name}`),
    script: script || null,
    noAgent: !!noAgent,
    deliver: normalizedDeliver,
    profileId,
    priority,
    catchUpPolicy,
    timezone,
    metadata: { workspaceRoot: pathGuard.getWorkspaceRoot() },
  });

  const resolvedTz = task.metadata?.timezone || timezone;
  const nextOccurrence = getNextCronOccurrence(schedule, new Date(), resolvedTz);

  return {
    success: true,
    cronId: task.id,
    name,
    schedule,
    timezone: resolvedTz,
    nextRun: nextOccurrence.toISOString(),
    nextRunFormatted: formatNextRun(nextOccurrence, { timeZone: resolvedTz }),
    deliver: task.deliver || 'local',
    noAgent: task.noAgent,
    message: `Cronjob '${name}' scheduled successfully. Next execution: ${formatNextRun(nextOccurrence, { timeZone: resolvedTz })}.`,
  };
}

export async function listCronJobsAsync() {
  const jobs = assistant.listCronJobs();
  return {
    total: jobs.length,
    jobs: jobs.map((j) => {
      const tz = j.metadata?.timezone || null;
      let nextRunFormatted = 'N/A';
      try {
        if (j.cron) nextRunFormatted = formatNextRun(new Date(j.scheduledAt), { timeZone: tz || undefined });
      } catch {}

      return {
        id: j.id,
        name: j.metadata?.cronName || j.title,
        schedule: j.cron,
        nextRun: j.scheduledAt,
        nextRunFormatted,
        status: j.status,
        catchUpPolicy: j.catchUpPolicy || j.metadata?.catchUpPolicy || 'run_once',
        timezone: tz,
        lastRunAt: j.finishedAt || null,
        failureStreak: j.failureStreak || 0,
        lastError: j.error || null,
        deliver: j.deliver || 'local',
        noAgent: j.noAgent || false,
        script: j.script || null,
        profileId: j.profileId,
      };
    }),
  };
}

export async function updateCronJobAsync(
  idOrName: string,
  schedule?: string,
  prompt?: string,
  script?: string,
  noAgent?: boolean,
  deliver?: string,
  profileId?: string,
  priority?: TaskPriority,
  catchUpPolicy?: 'skip' | 'run_once',
  timezone?: string,
  name?: string
) {
  try {
    if (schedule !== undefined && !isValidCron(schedule)) {
      return {
        success: false,
        error: `Invalid cron schedule '${schedule}'. Expected standard 5-part format (e.g. '0 8 * * *' or '@daily').`,
      };
    }

    const updated = assistant.updateCronJob(idOrName, {
      ...(schedule !== undefined ? { schedule } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
      ...(script !== undefined ? { script } : {}),
      ...(noAgent !== undefined ? { noAgent } : {}),
      ...(deliver !== undefined ? { deliver: normalizeDeliverOption(deliver) ?? null } : {}),
      ...(profileId !== undefined ? { profileId } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(catchUpPolicy !== undefined ? { catchUpPolicy } : {}),
      ...(timezone !== undefined ? { timezone } : {}),
      ...(name !== undefined ? { name } : {}),
    });

    if (!updated) {
      return {
        success: false,
        error: `Cronjob '${idOrName}' not found or not active.`,
      };
    }

    const resolvedTz = updated.metadata?.timezone || timezone;
    return {
      success: true,
      id: updated.id,
      name: updated.metadata?.cronName || updated.title,
      schedule: updated.cron,
      timezone: resolvedTz,
      profileId: updated.profileId,
      deliver: updated.deliver || 'local',
      noAgent: updated.noAgent || false,
      nextRun: updated.scheduledAt,
      nextRunFormatted: updated.scheduledAt ? formatNextRun(new Date(updated.scheduledAt), { timeZone: resolvedTz }) : 'N/A',
      message: `Cronjob '${idOrName}' updated successfully (profile: ${updated.profileId}, schedule: ${updated.cron}).`,
    };
  } catch (err: any) {
    return {
      success: false,
      error: `Failed to update cronjob: ${err.message}`,
    };
  }
}

export async function removeCronJobAsync(idOrName: string) {
  const removed = assistant.removeCronJob(idOrName);
  if (!removed) {
    return {
      success: false,
      error: `Cronjob '${idOrName}' not found or already cancelled.`,
    };
  }

  return {
    success: true,
    id: removed.id,
    name: removed.metadata?.cronName || removed.title,
    message: `Cronjob '${idOrName}' cancelled successfully.`,
  };
}

export async function triggerCronJobAsync(idOrName: string) {
  try {
    const result = await assistant.triggerCronJob(idOrName);
    return {
      success: true,
      message: `Cronjob '${idOrName}' triggered immediately.`,
      result,
    };
  } catch (err: any) {
    return {
      success: false,
      error: `Failed to trigger cronjob: ${err.message}`,
    };
  }
}

export async function pauseCronJobAsync(idOrName: string, reason?: string) {
  const paused = assistant.pauseCronJob(idOrName, reason);
  if (!paused) {
    return {
      success: false,
      error: `Cronjob '${idOrName}' not found or not active.`,
    };
  }

  return {
    success: true,
    id: paused.id,
    name: paused.metadata?.cronName || paused.title,
    status: paused.status,
    pausedReason: paused.pausedReason,
    message: `Cronjob '${idOrName}' paused successfully.`,
  };
}

export async function resumeCronJobAsync(idOrName: string) {
  const resumed = assistant.resumeCronJob(idOrName);
  if (!resumed) {
    return {
      success: false,
      error: `Cronjob '${idOrName}' not found or not active.`,
    };
  }

  return {
    success: true,
    id: resumed.id,
    name: resumed.metadata?.cronName || resumed.title,
    status: resumed.status,
    nextRun: resumed.scheduledAt,
    message: `Cronjob '${idOrName}' resumed successfully. Next scheduled execution: ${resumed.scheduledAt}`,
  };
}

export default {
  scheduleCronAsync,
  updateCronJobAsync,
  listCronJobsAsync,
  removeCronJobAsync,
  triggerCronJobAsync,
  pauseCronJobAsync,
  resumeCronJobAsync,
};
