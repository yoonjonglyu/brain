// src/agent-tools/cron/index.ts
// Hermes-compatible Recurring Cronjob & Delivery Scheduler Tool for Agents

import assistant, { TaskPriority } from '../../core/tasks/assistant';
import { isValidCron, getNextCronOccurrence, formatNextRun } from '../../infra/cron-utils';

export async function scheduleCronAsync(
  name: string,
  schedule: string,
  prompt?: string,
  script?: string,
  noAgent?: boolean,
  deliver?: string,
  profileId: string = 'developer',
  priority: TaskPriority = 'normal'
) {
  if (!isValidCron(schedule)) {
    return {
      success: false,
      error: `Invalid cron schedule '${schedule}'. Expected standard 5-part format (e.g. '0 8 * * *' for 08:00 daily).`,
    };
  }

  const task = assistant.scheduleCron({
    name,
    schedule,
    prompt: prompt || (script ? `Execute script: ${script}` : `Recurring cronjob: ${name}`),
    script: script || null,
    noAgent: !!noAgent,
    deliver: deliver || null,
    profileId,
    priority,
  });

  const nextOccurrence = getNextCronOccurrence(schedule);

  return {
    success: true,
    cronId: task.id,
    name,
    schedule,
    nextRun: nextOccurrence.toISOString(),
    nextRunFormatted: formatNextRun(nextOccurrence),
    deliver: task.deliver || 'local',
    noAgent: task.noAgent,
    message: `Cronjob '${name}' scheduled successfully. Next execution: ${formatNextRun(nextOccurrence)}.`,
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

