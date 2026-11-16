// src/agent-tools/cron/index.ts
// Hermes-compatible Recurring Cronjob & Delivery Scheduler Tool for Agents

import assistant, { TaskPriority } from '../../modules/tasks/index.js';
import config from '../../infra/config/index.js';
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

export async function scheduleCronAsync(
  name: string,
  schedule: string,
  prompt?: string,
  script?: string,
  noAgent?: boolean,
  deliver?: string,
  profileId: string = 'developer',
  priority: TaskPriority = 'normal',
  catchUpPolicy: 'skip' | 'run_once' = 'skip',
  timezone?: string
) {
  if (!isValidCron(schedule)) {
    return {
      success: false,
      error: `Invalid cron schedule '${schedule}'. Expected standard 5-part format (e.g. '0 8 * * *' for 08:00 daily or '@daily').`,
    };
  }

  let normalizedDeliver: string | null = null;
  if (deliver && deliver.toLowerCase() === 'local') {
    normalizedDeliver = null;
  } else if (deliver && deliver.toLowerCase() !== 'auto') {
    normalizedDeliver = deliver;
  } else {
    normalizedDeliver = resolveDefaultGatewayDeliver();
  }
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
    metadata: { workspaceRoot: process.cwd() },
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
      let nextRunFormatted = 'N/A';
      try {
        if (j.cron) nextRunFormatted = formatNextRun(new Date(j.scheduledAt));
      } catch {}

      return {
        id: j.id,
        name: j.metadata?.cronName || j.title,
        schedule: j.cron,
        nextRun: j.scheduledAt,
        nextRunFormatted,
        status: j.status,
        deliver: j.deliver || 'local',
        noAgent: j.noAgent || false,
        script: j.script || null,
        profileId: j.profileId,
      };
    }),
  };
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
  listCronJobsAsync,
  removeCronJobAsync,
  triggerCronJobAsync,
  pauseCronJobAsync,
  resumeCronJobAsync,
};
