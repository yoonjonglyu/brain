// src/modules/tasks/worker.ts
// Background Polling Worker, Crash Recovery & Archiving Engine for 24/7 Autonomous Tasks

import fs from 'fs';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import dataManager from '../../infra/data-manager.js';
import defaultRunner from '../../core/engine/runner.js';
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
   * 24/7 백그라운드 태스크 워커 시작
   */
  public start(runnerOrInterval?: any): void {
    if (this.isRunning) return;
    this.isRunning = true;

    if (typeof runnerOrInterval === 'number') {
      this.pollIntervalMs = runnerOrInterval;
      this.runner = this.runner || defaultRunner;
    } else if (runnerOrInterval) {
      this.runner = runnerOrInterval;
    } else {
      this.runner = this.runner || defaultRunner;
    }

    logger.info(`[TaskWorker] 24/7 Autonomous Worker started (Poll: ${this.pollIntervalMs}ms).`);
    this.timer = setInterval(() => {
      this.onPoll().catch((err: any) => {
        logger.warn(`[TaskWorker] Polling iteration error: ${err.message}`);
      });
    }, this.pollIntervalMs);

    // 즉시 첫 회차 실행
    this.onPoll().catch(() => {});
  }

  /**
   * 백그라운드 워커 정지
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
   * 프로세스 비정상 종료(Crash/재시작)로 인해 'running' 상태로 방치된 고아 태스크 복구.
   * 다른 활성 워커 프로세스(workerPid가 살아있는 경우)가 실행 중인 태스크는 건드리지 않습니다.
   */
  public static recoverOrphanedTasks(store: TaskStore, maxFailureStreak?: number): number {
    const cbLimit = maxFailureStreak ?? config.get('tasks.cronCircuitBreakerLimit', 3);
    let recoveredCount = 0;
    const now = new Date().toISOString();
    const allTasks = store.listTasks({ status: 'running' });
    for (const task of allTasks) {
      const ownerPid = Number(task.metadata?.workerPid);
      if (ownerPid && ownerPid !== process.pid && TaskWorker.isProcessAlive(ownerPid)) {
        continue;
      }
      if (task.cron) {
        task.failureStreak = (task.failureStreak || 0) + 1;
        task.error = '서버/프로세스 비정상 종료로 중단됨 (Crash Recovery)';
        task.updatedAt = now;
        if (task.failureStreak >= cbLimit) {
          task.status = 'paused';
          task.pausedAt = now;
          task.pausedReason = `비정상 종료 ${task.failureStreak}회 누적으로 자동 일시중지`;
        } else {
          task.status = 'pending';
          const policy = task.catchUpPolicy || task.metadata?.catchUpPolicy || 'skip';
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
      task.error = '서버/프로세스 비정상 종료로 중단됨 (Crash Recovery)';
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
   * 시스템 기동 시 오래된 로그(14일) 및 세션(30일) 자동 정리
   */
  public static startupMaintenance(): void {
    try {
      const logDays = config.get('retention.logDays', 14);
      const sessionDays = config.get('retention.sessionDays', 30);
      dataManager.cleanOldLogs(logDays);
      dataManager.cleanOldSessions(sessionDays);
    } catch (err: any) {
      logger.debug('[TaskWorker] startupMaintenance error:', err);
    }
  }

  /**
   * 완료/실패된 대용량 과거 태스크를 executions.jsonl 및 SQLite 아카이빙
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
