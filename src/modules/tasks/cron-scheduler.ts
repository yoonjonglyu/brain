// src/modules/tasks/cron-scheduler.ts
// Encapsulates cron job scheduling, recurrence evaluation, and catch-up recovery.

import { isValidCron, getNextCronOccurrence, resolveCronTimezone } from '../../infra/cron-utils.js';
import { validateLifecycleSafety } from './lifecycle-guard.js';
import logger from '../../infra/log/index.js';
import type { TaskStore } from './task-store.js';
import type { AssistantTask, ScheduleCronOptions, EnqueueTaskOptions } from './assistant.js';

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
   * 절전 모드 복귀 또는 서버 재시작 시 놓친 크론잡 스케줄 복구 (Hermes catch_up_occurrences 패턴)
   */
  rescheduleMissedCrons(): void {
    const now = new Date();
    const cronTasks = this.context.getTasks().filter((t) => t.cron !== null);
    for (const task of cronTasks) {
      if (task.status === 'pending') {
        const scheduledTime = new Date(task.scheduledAt);
        // 예정 시각이 과거 10분 이상 지난 경우 (절전 또는 다운타임으로 놓친 경우)
        if (scheduledTime.getTime() < now.getTime() - 10 * 60 * 1000) {
          const policy = task.catchUpPolicy || task.metadata?.catchUpPolicy || 'skip';
          if (policy === 'skip') {
            const nextRun = getNextCronOccurrence(task.cron!, now, task.metadata?.timezone);
            task.scheduledAt = nextRun.toISOString();
            task.updatedAt = now.toISOString();
            this.context.store.saveTask(task);
            logger.info(`[CronScheduler] Missed cron [${task.id}] advanced to next cycle per catchUpPolicy=skip: ${task.scheduledAt}`);
          } else if (policy === 'run_once') {
            task.scheduledAt = now.toISOString();
            task.updatedAt = now.toISOString();
            this.context.store.saveTask(task);
            logger.info(`[CronScheduler] Missed cron [${task.id}] queued for catch-up run per catchUpPolicy=run_once.`);
          }
        }
      }
    }
  }

  /**
   * 정기 크론잡(Cronjob) 등록 (Hermes 호환 스케줄러)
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
    catchUpPolicy = 'skip',
    timezone,
    metadata = {},
  }: ScheduleCronOptions): AssistantTask {
    // Lifecycle Guard 검증
    validateLifecycleSafety(prompt, `cron prompt "${name}"`);
    if (script) validateLifecycleSafety(script, `cron script "${name}"`);

    if (!isValidCron(schedule)) {
      throw new Error(`Invalid cron expression '${schedule}'. Expected 5 fields (e.g. '0 8 * * *' or '*/15 * * * *')`);
    }

    const resolvedTz = resolveCronTimezone(timezone || metadata?.timezone);
    const nextRun = getNextCronOccurrence(schedule, new Date(), resolvedTz);
    const effectiveName = (name || '').trim() || `[Cron] ${schedule}`;
    const workspaceRoot = metadata?.workspaceRoot || process.cwd();

    // 이미 동일한 이름의 크론잡이 존재하는 경우 업데이트 (중복 등록 방지)
    const existing = this.context.store.findActiveCronByName(effectiveName);
    if (existing) {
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
      this.context.store.saveTask(existing);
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
   * 등록된 모든 활성 크론잡 목록 조회
   */
  listCronJobs(): AssistantTask[] {
    return this.context.store.listCronJobs();
  }

  /**
   * 크론잡 제거/해제
   */
  removeCronJob(idOrName: string): AssistantTask | null {
    const task = this.listCronJobs().find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName)
    );
    if (!task) return null;
    return this.context.cancelTask(task.id, 'Cronjob cancelled by user or agent');
  }

  /**
   * 크론잡 일시중지 (Circuit Breaker 또는 수동)
   */
  pauseCronJob(idOrName: string, reason?: string): AssistantTask | null {
    const task = this.listCronJobs().find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName)
    );
    if (!task) return null;
    task.status = 'paused';
    task.pausedAt = new Date().toISOString();
    task.pausedReason = reason || 'Paused by user or system';
    task.updatedAt = new Date().toISOString();
    this.context.store.saveTask(task);
    logger.info(`[CronScheduler] Cronjob [${task.id}] paused: ${task.pausedReason}`);
    return task;
  }

  /**
   * 크론잡 재개 (Unpause)
   */
  resumeCronJob(idOrName: string): AssistantTask | null {
    const task = this.listCronJobs().find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName)
    );
    if (!task) return null;
    task.status = 'pending';
    task.failureStreak = 0;
    task.pausedAt = null;
    task.pausedReason = null;
    task.updatedAt = new Date().toISOString();
    if (task.cron) {
      task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
    }
    this.context.store.saveTask(task);
    logger.info(`[CronScheduler] Cronjob [${task.id}] resumed. Next scheduled run: ${task.scheduledAt}`);
    return task;
  }

  /**
   * 크론잡 즉시 수동 1회 트리거
   */
  async triggerCronJob(idOrName: string): Promise<any> {
    const task = this.listCronJobs().find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName)
    );
    if (!task) throw new Error(`Cronjob '${idOrName}' not found`);

    // 즉시 실행되도록 스케줄 당김
    task.scheduledAt = new Date().toISOString();
    task.status = 'pending';
    this.context.store.saveTask(task);
    return await this.context.executeTask(task);
  }
}
