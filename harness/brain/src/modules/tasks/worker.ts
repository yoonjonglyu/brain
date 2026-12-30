// src/modules/tasks/worker.ts
// Background Polling Worker, Crash Recovery & Archiving Engine for 24/7 Autonomous Tasks

import fs from 'fs';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import dataManager from '../../infra/data-manager.js';
import { getRunnerFacade } from '../../kernel/contracts/runner.js';
import { getNextCronOccurrence } from '../../infra/cron-utils.js';
import type { TaskStore } from './task-store.js';
import type { AssistantTask } from './types.js';

export interface TaskWorkerOptions {
  pollIntervalMs?: number;
  onPoll: () => Promise<void>;
  runner?: any;
}

export class TaskWorker {
  public isRunning: boolean = false;
  public pollIntervalMs: number;
  public timer: NodeJS.Timeout | null = null;
  public runner: any = null;
  private onPoll: () => Promise<void>;

  constructor(options: TaskWorkerOptions) {
    this.pollIntervalMs = options.pollIntervalMs || 5000;
    this.onPoll = options.onPoll;
    this.runner = options.runner || null;
  }

  /**
   * Start 24/7 background task worker
   */
  public start(runnerOrInterval?: any): void {
    if (this.isRunning) return;
    this.isRunning = true;

    if (typeof runnerOrInterval === 'number') {
      this.pollIntervalMs = runnerOrInterval;
      this.runner = this.runner || getRunnerFacade();
    } else if (runnerOrInterval) {
      this.runner = runnerOrInterval;
    } else {
      this.runner = this.runner || getRunnerFacade();
    }

    logger.info(`[TaskWorker] 24/7 Autonomous Worker started (Poll: ${this.pollIntervalMs}ms).`);
    this.timer = setInterval(() => {
      this.onPoll().catch((err: any) => {
        logger.warn(`[TaskWorker] Polling iteration error: ${err.message}`);
      });
    }, this.pollIntervalMs);
    this.timer.unref?.();

    // Execute first iteration immediately
    this.onPoll().catch(() => {});
  }

  /**
   * Stop background worker
   */
  public stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.info(`[TaskWorker] 24/7 Autonomous Worker stopped.`);
  }

  private static isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err: any) {
      return err?.code === 'EPERM';
    }
  }

  /**
   * Recover orphaned tasks left in 'running' state due to abnormal process termination (Crash/restart).
   * Does not touch tasks currently being executed by another active worker process (where workerPid is alive).
   */
  public static recoverOrphanedTasks(store: TaskStore, maxFailureStreak?: number): number {
    const cbLimit = maxFailureStreak ?? config.get('tasks.cronCircuitBreakerLimit', 3);
    let recoveredCount = 0;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const allTasks = store.listTasks({ status: 'running' });
    for (const task of allTasks) {
      const ownerPid = Number(task.metadata?.workerPid);
      const leaseExpiresAtMs = task.metadata?.leaseExpiresAt ? Date.parse(String(task.metadata.leaseExpiresAt)) : NaN;
      const isLeaseExpired = Number.isFinite(leaseExpiresAtMs) && nowMs > leaseExpiresAtMs;
      if (!isLeaseExpired && ownerPid && ownerPid !== process.pid && TaskWorker.isProcessAlive(ownerPid)) {
        continue;
      }

      if (!task.metadata) task.metadata = {};
      // Bump generation so any late completion from the previous owner is fenced out by saveTaskIfRunning
      task.metadata.claimGeneration = (Number(task.metadata.claimGeneration) || 0) + 1;
      if (task.metadata.occurrenceKey) {
        task.metadata.lastRecoveredOccurrenceKey = task.metadata.occurrenceKey;
      }
      task.metadata.recoveryReason = isLeaseExpired ? 'lease_expired' : 'worker_unavailable';
      task.metadata.recoveredAt = now;

      if (task.cron) {
        task.failureStreak = (task.failureStreak || 0) + 1;
        task.error = isLeaseExpired
          ? 'Interrupted due to expired worker lease (Crash Recovery)'
          : 'Interrupted due to abnormal server/process termination (Crash Recovery)';
        task.updatedAt = now;
        if (task.failureStreak >= cbLimit) {
          task.status = 'paused';
          task.pausedAt = now;
          task.pausedReason = `Auto-paused after ${task.failureStreak} accumulated crashes`;
        } else {
          task.status = 'pending';
          const policy = task.catchUpPolicy || task.metadata?.catchUpPolicy || 'run_once';
          if (policy === 'run_once') {
            task.scheduledAt = now;
          } else {
            try {
              task.scheduledAt = getNextCronOccurrence(
                task.cron,
                new Date(),
                task.metadata?.timezone
              ).toISOString();
            } catch {
              task.scheduledAt = now;
            }
          }
        }
        store.saveTask(task);
        recoveredCount++;
        continue;
      }

      task.status = 'failed';
      task.error = isLeaseExpired
        ? 'Interrupted due to expired worker lease (Crash Recovery)'
        : 'Interrupted due to abnormal server/process termination (Crash Recovery)';
      task.finishedAt = now;
      task.updatedAt = now;
      store.saveTask(task);
      recoveredCount++;
    }
    if (recoveredCount > 0) {
      logger.warn(
        `[TaskWorker] Crash Recovery: Recovered ${recoveredCount} orphaned running task(s) to failed state.`
      );
    }
    return recoveredCount;
  }

  /**
   * Automatically clean up old logs (14 days) and sessions (30 days) on system startup
   */
  public static startupMaintenance(): void {
    try {
      const logDays = config.get('retention.logDays', 14);
      const sessionDays = config.get('retention.sessionDays', 30);
      dataManager.cleanOldLogs(logDays);
      dataManager.cleanOldSessions(sessionDays);
      dataManager.cleanOldMedia(logDays, 200);
    } catch (err: any) {
      logger.debug('[TaskWorker] startupMaintenance error:', err);
    }
  }

  /**
   * Archive completed/failed legacy tasks to executions.jsonl and SQLite
   */
  public static archiveOldTasks(
    store: TaskStore,
    executionsFile: string,
    tasks: AssistantTask[],
    keepCount: number = 30
  ): void {
    const nonCronFinished = tasks.filter(
      (t) =>
        !t.cron &&
        (t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled')
    );
    if (nonCronFinished.length <= keepCount) return;

    nonCronFinished.sort(
      (a, b) =>
        new Date(a.finishedAt || a.updatedAt).getTime() -
        new Date(b.finishedAt || b.updatedAt).getTime()
    );
    const toArchive = nonCronFinished.slice(0, nonCronFinished.length - keepCount);

    try {
      const lines = toArchive.map((t) => JSON.stringify(t)).join('\n') + '\n';
      fs.appendFileSync(executionsFile, lines, 'utf8');
      for (const t of toArchive) {
        store.deleteTask(t.id);
      }
      logger.info(`[TaskWorker] Archived ${toArchive.length} old task(s) to executions.jsonl.`);
    } catch (archiveErr: any) {
      logger.warn(`[TaskWorker] Failed to archive old tasks: ${archiveErr.message}`);
    }
  }
}
