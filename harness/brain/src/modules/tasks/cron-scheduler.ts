// src/modules/tasks/cron-scheduler.ts
// Encapsulates cron job scheduling, recurrence evaluation, and catch-up recovery.

import { isValidCron, getNextCronOccurrence, resolveCronTimezone } from '../../infra/cron-utils.js';
import { validateLifecycleSafety } from './lifecycle-guard.js';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import type { TaskStore } from './task-store.js';
import type { AssistantTask, ScheduleCronOptions, UpdateCronOptions, EnqueueTaskOptions } from './types.js';

export interface CronSchedulerContext {
  store: TaskStore;
  getTasks: () => AssistantTask[];
  enqueueTask: (opts: EnqueueTaskOptions) => AssistantTask;
  cancelTask: (id: string, reason?: string) => AssistantTask | null;
  executeTask: (task: AssistantTask) => Promise<any>;
  wrapTask: (task: AssistantTask) => AssistantTask;
}

export class CronScheduler {
  constructor(private context: CronSchedulerContext) {}

  /**
   * Recover missed cron schedules on wake from sleep or server restart (Hermes catch_up_occurrences pattern)
   */
  rescheduleMissedCrons(): void {
    const now = new Date();
    const cronTasks = this.context.store.listCronJobs();
    for (const task of cronTasks) {
      if (task.status === 'pending' && !task.metadata?.interrupted && !task.metadata?.hitlResumeClaim) {
        const previous = structuredClone(task);
        const scheduledTime = new Date(task.scheduledAt);
        // When scheduled time is more than 10 minutes in the past (missed due to sleep or downtime)
        if (scheduledTime.getTime() < now.getTime() - 10 * 60 * 1000) {
          const policy = task.catchUpPolicy || task.metadata?.catchUpPolicy || 'run_once';
          if (policy === 'skip') {
            const nextRun = getNextCronOccurrence(task.cron!, now, task.metadata?.timezone);
            task.scheduledAt = nextRun.toISOString();
            task.updatedAt = now.toISOString();
            if (!this.context.store.saveTaskIfIdle(task, previous)) continue;
            this.context.wrapTask(task);
            logger.info(`[CronScheduler] Missed cron [${task.id}] advanced to next cycle per catchUpPolicy=skip: ${task.scheduledAt}`);
          } else if (policy === 'run_once') {
            task.scheduledAt = now.toISOString();
            task.updatedAt = now.toISOString();
            if (!this.context.store.saveTaskIfIdle(task, previous)) continue;
            this.context.wrapTask(task);
            logger.info(`[CronScheduler] Missed cron [${task.id}] queued for catch-up run per catchUpPolicy=run_once.`);
          }
        }
      }
    }
  }

  /**
   * Register a recurring cronjob (Hermes-compatible scheduler)
   */
  scheduleCron({
    name,
    schedule,
    prompt = '',
    script = null,
    noAgent = false,
    deliver = null,
    profileId = 'developer',
    priority = 'normal',
    catchUpPolicy = 'run_once',
    timezone,
    metadata = {},
  }: ScheduleCronOptions): AssistantTask {
    // Lifecycle Guard validation
    validateLifecycleSafety(prompt, `cron prompt "${name}"`);
    if (script) validateLifecycleSafety(script, `cron script "${name}"`);

    if (!isValidCron(schedule)) {
      throw new Error(`Invalid cron expression '${schedule}'. Expected 5 fields (e.g. '0 8 * * *' or '*/15 * * * *')`);
    }

    const resolvedTz = resolveCronTimezone(timezone || metadata?.timezone);
    const nextRun = getNextCronOccurrence(schedule, new Date(), resolvedTz);
    const effectiveName = (name || '').trim() || `[Cron] ${schedule}`;
    const workspaceRoot = metadata?.workspaceRoot || pathGuard.getWorkspaceRoot();

    // Update existing cronjob if one with the same name already exists (prevent duplicate registration)
    const existing = this.context.store.findActiveCronByName(effectiveName);
    if (existing) {
      const previous = structuredClone(existing);
      if (existing.status === 'running' || existing.metadata?.interrupted ||
          existing.metadata?.hitlResumeClaim || existing.metadata?.recoveryRequiresReview) {
        throw new Error('Cron job has an active or uncertain execution; review its outcome before replacing the schedule');
      }
      existing.title = effectiveName;
      existing.prompt = prompt || (script ? `Execute script: ${script}` : `Scheduled cron execution (${schedule})`);
      existing.profileId = profileId;
      existing.priority = priority;
      existing.cron = schedule;
      existing.scheduledAt = nextRun.toISOString();
      existing.deliver = deliver;
      existing.noAgent = noAgent;
      existing.script = script;
      existing.catchUpPolicy = catchUpPolicy;
      existing.status = 'pending';
      existing.failureStreak = 0;
      existing.pausedAt = null;
      existing.pausedReason = null;
      existing.metadata = {
        ...existing.metadata,
        ...metadata,
        cronName: effectiveName,
        no_agent: noAgent,
        script,
        deliver,
        catchUpPolicy,
        timezone: resolvedTz,
        workspaceRoot,
      };
      existing.updatedAt = new Date().toISOString();
      if (!this.context.store.saveTaskIfIdle(existing, previous)) throw new Error('Cron job changed concurrently; retry scheduling');
      logger.info(`[CronScheduler] Existing cronjob [${existing.id}] updated with new schedule '${schedule}' (${resolvedTz}).`);
      return this.context.wrapTask(existing);
    }

    return this.context.enqueueTask({
      title: effectiveName,
      prompt: prompt || (script ? `Execute script: ${script}` : `Scheduled cron execution (${schedule})`),
      profileId,
      priority,
      scheduledAt: nextRun,
      cron: schedule,
      deliver,
      noAgent,
      script,
      catchUpPolicy,
      metadata: {
        ...metadata,
        cronName: effectiveName,
        no_agent: noAgent,
        script,
        deliver,
        catchUpPolicy,
        timezone: resolvedTz,
        workspaceRoot,
      },
    });
  }

  /**
   * List all registered active cronjobs
   */
  listCronJobs(): AssistantTask[] {
    return this.context.store.listCronJobs();
  }

  private _findCronJob(idOrName: string): AssistantTask | undefined {
    return this.listCronJobs().find(
      (t) => t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName
    );
  }

  /**
   * Update an existing recurring cronjob in place without losing its identity or history
   */
  updateCronJob(idOrName: string, patch: UpdateCronOptions = {}): AssistantTask | null {
    const task = this._findCronJob(idOrName);
    if (!task || task.status === 'running' || task.metadata?.interrupted || task.metadata?.hitlResumeClaim) return null;
    const previous = structuredClone(task);

    if (patch.prompt !== undefined) {
      validateLifecycleSafety(patch.prompt, `cron prompt "${task.title}"`);
      task.prompt = patch.prompt;
    }
    if (patch.script !== undefined) {
      if (patch.script) validateLifecycleSafety(patch.script, `cron script "${task.title}"`);
      task.script = patch.script;
      if (task.metadata) task.metadata.script = patch.script;
    }
    if (patch.name !== undefined && patch.name.trim()) {
      task.title = patch.name.trim();
      if (task.metadata) task.metadata.cronName = task.title;
    }
    if (patch.profileId !== undefined && patch.profileId.trim()) {
      task.profileId = patch.profileId.trim();
    }
    if (patch.priority !== undefined) {
      task.priority = patch.priority;
    }
    if (patch.noAgent !== undefined) {
      task.noAgent = Boolean(patch.noAgent);
      if (task.metadata) task.metadata.no_agent = task.noAgent;
    }
    if (patch.deliver !== undefined) {
      task.deliver = patch.deliver;
      if (task.metadata) task.metadata.deliver = patch.deliver;
    }
    if (patch.catchUpPolicy !== undefined) {
      task.catchUpPolicy = patch.catchUpPolicy;
      if (task.metadata) task.metadata.catchUpPolicy = patch.catchUpPolicy;
    }

    const effectiveSchedule = patch.schedule !== undefined ? patch.schedule : task.cron;
    if (patch.schedule !== undefined) {
      if (!isValidCron(patch.schedule)) {
        throw new Error(`Invalid cron expression '${patch.schedule}'. Expected 5 fields (e.g. '0 8 * * *' or '*/15 * * * *')`);
      }
      task.cron = patch.schedule;
    }

    const resolvedTz = patch.timezone !== undefined
      ? resolveCronTimezone(patch.timezone)
      : (task.metadata?.timezone || resolveCronTimezone());
    if (task.metadata) task.metadata.timezone = resolvedTz;

    if ((patch.schedule !== undefined || patch.timezone !== undefined) && effectiveSchedule) {
      task.scheduledAt = getNextCronOccurrence(effectiveSchedule, new Date(), resolvedTz).toISOString();
    }

    task.updatedAt = new Date().toISOString();
    if (!this.context.store.saveTaskIfIdle(task, previous)) return null;
    this.context.wrapTask(task);
    logger.info(`[CronScheduler] Cronjob [${task.id}] updated (profile: ${task.profileId}, schedule: ${task.cron}, deliver: ${task.deliver || 'local'}).`);
    return task;
  }

  /**
   * Remove/unregister a cronjob
   */
  removeCronJob(idOrName: string): AssistantTask | null {
    const task = this._findCronJob(idOrName);
    if (!task) return null;
    return this.context.cancelTask(task.id, 'Cronjob cancelled by user or agent');
  }

  /**
   * Pause a cronjob (Circuit Breaker or manual)
   */
  pauseCronJob(idOrName: string, reason?: string): AssistantTask | null {
    const task = this._findCronJob(idOrName);
    if (!task || task.status === 'running' || task.metadata?.interrupted || task.metadata?.hitlResumeClaim) return null;
    const previous = structuredClone(task);
    task.status = 'paused';
    task.pausedAt = new Date().toISOString();
    task.pausedReason = reason || 'Paused by user or system';
    task.updatedAt = new Date().toISOString();
    if (!this.context.store.saveTaskIfIdle(task, previous)) return null;
    this.context.wrapTask(task);
    logger.info(`[CronScheduler] Cronjob [${task.id}] paused: ${task.pausedReason}`);
    return task;
  }

  /**
   * Resume a cronjob (Unpause)
   */
  resumeCronJob(idOrName: string): AssistantTask | null {
    const task = this._findCronJob(idOrName);
    if (!task || task.status === 'running' || task.metadata?.interrupted || task.metadata?.hitlResumeClaim) return null;
    const previous = structuredClone(task);
    if (task.metadata?.recoveryRequiresReview) {
      task.metadata.reviewAcknowledgedAt = new Date().toISOString();
      delete task.metadata.recoveryRequiresReview;
    }
    task.status = 'pending';
    task.failureStreak = 0;
    task.pausedAt = null;
    task.pausedReason = null;
    task.updatedAt = new Date().toISOString();
    if (task.cron) {
      task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
    }
    if (!this.context.store.saveTaskIfIdle(task, previous)) return null;
    this.context.wrapTask(task);
    logger.info(`[CronScheduler] Cronjob [${task.id}] resumed. Next scheduled run: ${task.scheduledAt}`);
    return task;
  }

  /**
   * Manually trigger a single immediate cronjob run
   */
  async triggerCronJob(idOrName: string): Promise<any> {
    const task = this._findCronJob(idOrName);
    if (!task) throw new Error(`Cronjob '${idOrName}' not found`);

    if (task.status === 'running' || task.metadata?.interrupted ||
        task.metadata?.hitlResumeClaim || task.metadata?.recoveryRequiresReview) {
      throw new Error('Cron job has an active or uncertain execution; review/resume before manually triggering');
    }
    const previous = structuredClone(task);
    // Pull schedule forward to run immediately
    task.scheduledAt = new Date().toISOString();
    task.status = 'pending';
    if (!this.context.store.saveTaskIfIdle(task, previous)) throw new Error('Cron job changed concurrently; retry triggering');
    return await this.context.executeTask(task);
  }
}
