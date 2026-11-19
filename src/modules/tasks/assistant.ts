// src/modules/tasks/assistant.ts
// Brain Agent 24/7 Autonomous Secretary & Task Worker Engine
// 24/7 Assistant Operations: task queue management, autonomous background execution, periodic status briefings, and system health monitoring

import fs from 'fs';
import path from 'path';
import { randomUUID as uuidv4 } from 'crypto';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import stateManager from '../../infra/state/index.js';
import PATHS from '../../infra/paths.js';
import { ensureDir } from '../../infra/fs-utils.js';
import { getNextCronOccurrence } from '../../infra/cron-utils.js';
import { validateLifecycleSafety } from './lifecycle-guard.js';
import incidentManager from './incident-manager.js';
import { TaskStore } from './task-store.js';
import { CronScheduler } from './cron-scheduler.js';
import { TaskWorker } from './worker.js';
import { BriefingManager } from './briefing.js';
import { executeScriptTask } from './script-runner.js';
import { formatHitlRequestMessage, dispatchDelivery } from './delivery.js';

import type {
  TaskPriority,
  TaskStatus,
  AssistantTask,
  BriefingItem,
  AssistantStatus,
  EnqueueTaskOptions,
  ScheduleCronOptions,
  UpdateCronOptions,
} from './types.js';

export type {
  TaskPriority,
  TaskStatus,
  AssistantTask,
  BriefingItem,
  AssistantStatus,
  EnqueueTaskOptions,
  ScheduleCronOptions,
  UpdateCronOptions,
};

export { formatHitlRequestMessage, dispatchDelivery };

export class AssistantEngine {
  private static _instance: AssistantEngine | null = null;
  public static getInstance(): AssistantEngine {
    if (!AssistantEngine._instance) {
      AssistantEngine._instance = defaultAssistant;
    }
    return AssistantEngine._instance;
  }

  private _customDataDir?: string;
  private _store: TaskStore | null = null;
  private _cronScheduler: CronScheduler;
  private _worker: TaskWorker;
  private _taskCache = new Map<string, { target: AssistantTask; proxy: AssistantTask }>();

  get dataDir(): string { return this._customDataDir || PATHS.tasks; }
  set dataDir(dir: string) {
    if (this._store) {
      try { this._store.close(); } catch (_) {}
      this._store = null;
    }
    this._taskCache.clear();
    this._customDataDir = dir;
    this.tasksFile = path.join(dir, 'tasks.json');
    this.briefingFile = path.join(dir, 'briefings.json');
    this.executionsFile = path.join(dir, 'executions.jsonl');
    this._store = new TaskStore(dir);
    this._cronScheduler = this._initCronScheduler();
  }

  get store(): TaskStore {
    if (!this._store) {
      this._store = new TaskStore(this.dataDir);
    }
    return this._store;
  }

  public tasksFile: string;
  public briefingFile: string;
  public executionsFile: string;
  public activeTaskExecution: string | null = null;
  public lastSensorCheckTime: number = 0;

  get pollIntervalMs(): number { return this._worker.pollIntervalMs; }
  set pollIntervalMs(ms: number) { this._worker.pollIntervalMs = ms; }

  get isWorkerRunning(): boolean { return this._worker.isRunning; }
  set isWorkerRunning(val: boolean) { this._worker.isRunning = val; }

  get workerTimer(): NodeJS.Timeout | null { return this._worker.timer; }
  set workerTimer(timer: NodeJS.Timeout | null) { this._worker.timer = timer; }

  get runner(): any { return this._worker.runner; }
  set runner(r: any) { this._worker.runner = r; }

  private _wrapTask(task: AssistantTask): AssistantTask {
    const cached = this._taskCache.get(task.id);
    if (cached) {
      Object.assign(cached.target, task);
      return cached.proxy;
    }
    const self = this;
    const proxy = new Proxy(task, {
      set(target, prop, value, receiver) {
        const prev = Reflect.get(target, prop, receiver);
        const res = Reflect.set(target, prop, value, receiver);
        if (prev !== value) {
          try {
            self.store.saveTask(target);
          } catch (err: any) {
            logger.debug(`[Assistant] Auto-save task failed for ${target.id}:`, err);
          }
        }
        return res;
      },
    });
    this._taskCache.set(task.id, { target: task, proxy });
    return proxy;
  }

  get tasks(): AssistantTask[] {
    const list = this.store.listTasks();
    const resolvedList = list.map((t) => this._wrapTask(t));
    const self = this;
    return new Proxy(resolvedList, {
      get(target, prop, receiver) {
        if (prop === 'push') {
          return (...items: AssistantTask[]) => {
            for (const item of items) {
              const wrapped = self._wrapTask(item);
              self.store.saveTask(wrapped);
              target.push(wrapped);
            }
            return target.length;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  }
  set tasks(taskList: AssistantTask[]) {
    const current = this.store.listTasks();
    const newIds = new Set(taskList.map((t) => t.id));
    for (const c of current) {
      if (!newIds.has(c.id)) {
        this.store.deleteTask(c.id);
      }
    }
    for (const t of taskList) {
      this.store.saveTask(t);
    }
  }

  get briefings(): BriefingItem[] {
    return this.store.getBriefings(50);
  }
  set briefings(items: BriefingItem[]) {
    for (const item of items) {
      this.store.saveBriefing(item);
    }
  }

  constructor(options: { dataDir?: string; pollIntervalMs?: number } = {}) {
    if (options.dataDir) this._customDataDir = options.dataDir;
    const resolvedDir = this.dataDir;
    this.tasksFile = path.join(resolvedDir, 'tasks.json');
    this.briefingFile = path.join(resolvedDir, 'briefings.json');
    this.executionsFile = path.join(resolvedDir, 'executions.jsonl');

    this.ensureDirExists();
    this._store = new TaskStore(this.dataDir);
    this._cronScheduler = this._initCronScheduler();

    this._worker = new TaskWorker({
      pollIntervalMs: options.pollIntervalMs || 5000,
      onPoll: () => this._pollAndExecute(),
    });
  }

  private _initCronScheduler(): CronScheduler {
    return new CronScheduler({
      store: this.store,
      getTasks: () => this.tasks,
      enqueueTask: (opts) => this.enqueueTask(opts),
      cancelTask: (id, reason) => this.cancelTask(id, reason),
      executeTask: (task) => this.executeTask(task),
      wrapTask: (task) => this._wrapTask(task),
    });
  }

  ensureDirExists(): void {
    ensureDir(this.dataDir);
  }

  close(): void {
    this.stopWorker();
    if (this._store) {
      try { this._store.close(); } catch (_) {}
      this._store = null;
    }
  }

  _recoverOrphanedTasks(): void {
    TaskWorker.recoverOrphanedTasks(this.store);
  }

  _startupMaintenance(): void {
    TaskWorker.startupMaintenance();
  }

  _rescheduleMissedCrons(): void {
    this._cronScheduler.rescheduleMissedCrons();
  }

  _archiveOldTasks(keepCount: number = 30): void {
    TaskWorker.archiveOldTasks(this.store, this.executionsFile, this.tasks, keepCount);
  }

  _loadTasks(): AssistantTask[] {
    return this.store.listTasks();
  }

  _saveTasks(): void {}

  _loadBriefings(): BriefingItem[] {
    return this.store.getBriefings(50);
  }

  _saveBriefings(): void {}

  /**
   * Enqueue a new task
   */
  enqueueTask({
    title,
    prompt,
    profileId = 'developer',
    priority = 'normal',
    scheduledAt = null,
    cron = null,
    deliver = null,
    noAgent = false,
    script = null,
    catchUpPolicy = 'skip',
    metadata = {}
  }: EnqueueTaskOptions): AssistantTask {
    validateLifecycleSafety(prompt, `task prompt "${title || 'task'}"`);
    if (script) validateLifecycleSafety(script, `task script "${title || 'task'}"`);

    const resolvedTitle = (title || '').trim() || (cron ? `[Cron] ${cron}` : 'Autonomous Task');

    if (cron) {
      const existingCron = this.store.findActiveCronByName(resolvedTitle);
      if (existingCron) {
        existingCron.title = resolvedTitle;
        existingCron.prompt = prompt || existingCron.prompt;
        existingCron.profileId = profileId;
        existingCron.priority = priority;
        existingCron.cron = cron;
        existingCron.scheduledAt = scheduledAt ? new Date(scheduledAt).toISOString() : existingCron.scheduledAt;
        existingCron.deliver = deliver || metadata?.deliver || existingCron.deliver || null;
        existingCron.noAgent = noAgent || metadata?.no_agent || false;
        existingCron.script = script || metadata?.script || null;
        existingCron.catchUpPolicy = catchUpPolicy || metadata?.catchUpPolicy || 'skip';
        existingCron.status = 'pending';
        existingCron.failureStreak = 0;
        existingCron.pausedAt = null;
        existingCron.pausedReason = null;
        existingCron.metadata = { ...existingCron.metadata, ...metadata };
        existingCron.updatedAt = new Date().toISOString();
        this.store.saveTask(existingCron);
        return this._wrapTask(existingCron);
      }
    } else {
      const existingPending = this.store.findPendingOneOffTask(resolvedTitle, prompt || '');
      if (existingPending) {
        logger.info(`[Assistant] Duplicate task suppressed: "${resolvedTitle}" is already in queue [${existingPending.id}].`);
        return this._wrapTask(existingPending);
      }
    }

    const id = `task-${Date.now()}-${uuidv4().slice(0, 8)}`;
    const rawTask: AssistantTask = {
      id,
      title: resolvedTitle,
      prompt: prompt || '',
      profileId,
      priority,
      status: 'pending',
      scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : new Date().toISOString(),
      cron: cron || null,
      deliver: deliver || metadata?.deliver || null,
      noAgent: noAgent || metadata?.no_agent || false,
      script: script || metadata?.script || null,
      failureStreak: 0,
      pausedAt: null,
      pausedReason: null,
      catchUpPolicy: catchUpPolicy || metadata?.catchUpPolicy || 'skip',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      logs: [],
      metadata,
    };

    const task = this._wrapTask(rawTask);
    this.store.saveTask(task);
    logger.info(`[Assistant] Task [${id}] enqueued: "${task.title}" (Priority: ${priority}, Cron: ${cron || 'none'}, Deliver: ${task.deliver || 'local'})`);
    return task;
  }

  scheduleCron(options: ScheduleCronOptions): AssistantTask {
    return this._cronScheduler.scheduleCron(options);
  }

  updateCronJob(idOrName: string, patch: UpdateCronOptions): AssistantTask | null {
    return this._cronScheduler.updateCronJob(idOrName, patch);
  }

  listCronJobs(): AssistantTask[] {
    return this._cronScheduler.listCronJobs();
  }

  removeCronJob(idOrName: string): AssistantTask | null {
    return this._cronScheduler.removeCronJob(idOrName);
  }

  pauseCronJob(idOrName: string, reason?: string): AssistantTask | null {
    return this._cronScheduler.pauseCronJob(idOrName, reason);
  }

  resumeCronJob(idOrName: string): AssistantTask | null {
    return this._cronScheduler.resumeCronJob(idOrName);
  }

  async triggerCronJob(idOrName: string): Promise<any> {
    return this._cronScheduler.triggerCronJob(idOrName);
  }

  listTasks(filter: { status?: TaskStatus; profileId?: string } = {}): AssistantTask[] {
    return this.store.listTasks(filter);
  }

  getTask(id: string): AssistantTask | null {
    const row = this.store.getTask(id);
    if (!row) {
      this._taskCache.delete(id);
      return null;
    }
    return this._wrapTask(row);
  }

  cancelTask(id: string, reason: string = 'User cancelled'): AssistantTask | null {
    const task = this.getTask(id);
    if (!task) return null;
    if (task.status === 'running' || task.status === 'pending' || task.status === 'paused') {
      task.status = 'cancelled';
      task.error = reason;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      if (task.metadata) {
        task.metadata.interrupted = false;
        delete task.metadata.interruptId;
      }
      if (this.activeTaskExecution === id) {
        this.activeTaskExecution = null;
      }
      this.store.saveTask(task);

      try {
        const session = stateManager.loadSession(`assistant-${id}`);
        if (session && session.interrupted) {
          session.interrupted = null;
          stateManager.saveSession(session);
        }
      } catch (err: any) {
        logger.debug(`[Assistant] Clean interrupted session failed for assistant-${id}:`, err);
      }

      logger.info(`[Assistant] Task [${id}] cancelled.`);
      return task;
    }
    return task;
  }

  deleteTask(id: string): AssistantTask | null {
    this._taskCache.delete(id);
    if (this.activeTaskExecution === id) {
      this.activeTaskExecution = null;
    }
    const deleted = this.store.deleteTask(id);
    if (deleted) {
      logger.info(`[Assistant] Task [${id}] deleted permanently.`);
    }
    return deleted;
  }

  clearCompletedTasks(): number {
    return this.clearTasks(['completed', 'failed', 'cancelled']);
  }

  clearTasks(statuses: TaskStatus[] = ['completed', 'cancelled', 'failed']): number {
    for (const [id, entry] of this._taskCache.entries()) {
      if (statuses.includes(entry.target.status)) {
        this._taskCache.delete(id);
      }
    }
    return this.store.clearTasks(statuses);
  }

  startWorker(runnerOrInterval?: any): void {
    if (!this._worker.isRunning) {
      this._recoverOrphanedTasks();
      this._rescheduleMissedCrons();
      this._archiveOldTasks(30);
      this._startupMaintenance();
    }
    this._worker.start(runnerOrInterval);
  }

  stopWorker(): void {
    this._worker.stop();
  }

  async _pollAndExecute(): Promise<void> {
    if (this.activeTaskExecution) return;

    const sensorIntervalMs = config.get('tasks.sensorIntervalMs', 5 * 60 * 1000);
    if (Date.now() - this.lastSensorCheckTime > sensorIntervalMs) {
      this.lastSensorCheckTime = Date.now();
      try {
        const { default: proactiveSensor } = await import('./proactive-sensor.js');
        proactiveSensor.probeAnomalies().then((anomalies: any[]) => {
          if (anomalies && anomalies.length > 0) {
            proactiveSensor.notifyAnomalies(anomalies).catch((notifyErr: any) => {
              logger.debug(`[Assistant] Proactive notify skipped: ${notifyErr?.message || notifyErr}`);
            });
          }
        }).catch((probeErr: any) => {
          logger.debug(`[Assistant] Proactive probe skipped: ${probeErr?.message || probeErr}`);
        });
      } catch (sensorErr: any) {
        logger.debug(`[Assistant] ProactiveSensor import skipped: ${sensorErr?.message || sensorErr}`);
      }
    }

    const nowIso = new Date().toISOString();
    const nextTask = this.store.claimNextDueTask(nowIso, process.pid);
    if (!nextTask) return;

    await this.executeTask(nextTask, true);
  }

  /**
   * Autonomous single task execution
   */
  async executeTask(task: AssistantTask, alreadyClaimed: boolean = false): Promise<any> {
    if (!task || (!alreadyClaimed && task.status !== 'pending')) return;
    this.activeTaskExecution = task.id;

    if (!alreadyClaimed) {
      task.status = 'running';
      task.startedAt = new Date().toISOString();
      task.updatedAt = task.startedAt;
      task.metadata = { ...(task.metadata || {}), workerPid: process.pid, heartbeatAt: task.startedAt };
      this.store.saveTask(task);
    }

    logger.info(`⚡ [Assistant Worker] Executing task [${task.id}]: "${task.title}"`);

    const sessionId = `assistant-${task.id}`;
    const session = stateManager.loadSession(sessionId);
    if (!session.context) session.context = {};
    if (task.metadata?.requireHitl !== true) {
      (session.context as any).unattended = true;
      if (task.cron) (session.context as any).unattendedCron = true;
    }

    if (task.profileId) {
      try {
        const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
        orchestrator.bindProfile(session, task.profileId);
      } catch (err: any) {
        logger.warn(`[Assistant] Profile bind warning: ${err.message}`);
      }
    }

    const circuitBreakerLimit = config.get('tasks.cronCircuitBreakerLimit', 3);
    const archiveKeepCount = config.get('tasks.archiveKeepCount', 30);

    let worktreeInfo: any = null;
    let basePrompt = task.prompt;
    if (task.metadata?.worktree || task.metadata?.isolateWorktree) {
      try {
        const { default: worktreeManager } = await import('../../core/sandbox/worktree.js');
        worktreeInfo = await worktreeManager.createSubagentWorktree(process.cwd(), task.id);
        if (worktreeInfo) {
          session.context = { ...(session.context || {}), workspaceRoot: worktreeInfo.path };
          basePrompt += worktreeManager.buildWorktreeContextNote(worktreeInfo);
        }
      } catch (wtErr: any) {
        logger.warn(`[Assistant] Worktree creation skipped: ${wtErr.message}`);
      }
    }

    try {
      let res: any;
      let handledByRunner = false;
      const isNoAgent = Boolean(task.noAgent || task.metadata?.no_agent);
      if (isNoAgent) {
        res = await executeScriptTask(task);
      } else {
        // For hybrid crons/tasks with an attached script, execute the deterministic script first and inject its output as prompt context
        let executionPrompt = basePrompt;
        if (task.script || task.metadata?.script) {
          const preScriptRes = await executeScriptTask(task);
          if (preScriptRes?.output) {
            executionPrompt =
              `${basePrompt}\n\n` +
              `[Deterministic Script Execution Output (${task.script || task.metadata?.script})]\n` +
              `${preScriptRes.output}\n` +
              `Summarize a concise final briefing based on the script execution output above.`;
          }
        }

        if (this.runner && typeof this.runner.run === 'function') {
          const prevHistory = (session.history || []).slice(-3);
          res = await this.runner.run(session, executionPrompt, prevHistory);
          handledByRunner = true;
        } else {
          try {
            const { default: runnerModule } = await import('../../core/engine/runner.js');
            const prevHistory = (session.history || []).slice(-3);
            res = await runnerModule.run(session, executionPrompt, prevHistory);
            handledByRunner = true;
          } catch (runnerErr: any) {
            logger.warn(`[Assistant] Runner unavailable, using simulated execution: ${runnerErr.message}`);
            res = {
              output: `[Autonomous Worker] Task processed: "${task.title}". Status: OK`,
              stats: { model: 'local-assistant', tokens: 120 }
            };
          }
        }
      }

      const latestInDb = this.store.getTask(task.id);
      if (!latestInDb || latestInDb.status === 'cancelled' || (task.status as TaskStatus) === 'cancelled') {
        logger.info(`🛑 [Assistant Worker] Task [${task.id}] was cancelled or deleted during execution; skipping completion update.`);
        return { cancelled: true };
      }

      if (!task.metadata) task.metadata = {};
      task.result = res.output;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      task.metadata.stats = res.stats || {};
      task.metadata.interrupted = !!res.interrupted;
      if (res.interrupted && res.interruptId) {
        task.metadata.interruptId = res.interruptId;
        task.metadata.interruptPayload = res.interruptPayload;
      }

      if (!handledByRunner) {
        if (!session.history) session.history = [];
        session.history.push({ input: basePrompt, output: res.output });
        stateManager.saveSession(session);
      }

      const outputText = typeof res.output === 'string' ? res.output : '';
      const isExecutionFailure =
        !!res.error ||
        outputText.startsWith('❌ Execution Error') ||
        outputText.startsWith('[Script Error]:') ||
        outputText.includes('"RESOURCE_EXHAUSTED"') ||
        outputText.includes('Quota exceeded');

      let shouldAlert = true;

      if (isExecutionFailure) {
        task.status = 'failed';
        task.error = res.error || outputText.slice(0, 300);
        task.failureStreak = (task.failureStreak || 0) + 1;

        const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution failure');
        shouldAlert = incResult.shouldAlert;
        if (!shouldAlert) {
          logger.info(`[IncidentManager] Suppressing duplicate alert for task [${task.id}] (Incident: ${incResult.incident.id}, Occurrences: ${incResult.incident.occurrenceCount})`);
        }

        if (task.cron && task.failureStreak >= circuitBreakerLimit) {
          task.status = 'paused';
          task.pausedAt = task.finishedAt;
          task.pausedReason = `Auto-paused after ${task.failureStreak} consecutive failures (Circuit Breaker): ${task.error}`;
          shouldAlert = true;
          logger.warn(`⚠️ [Assistant Worker] Cron task [${task.id}] AUTO-PAUSED due to ${task.failureStreak} consecutive failures.`);
        }
      } else if (res.interrupted) {
        task.status = 'pending';
      } else {
        task.failureStreak = 0;
        incidentManager.resolveIncident(task.id);
        if (!task.cron) {
          task.status = 'completed';
        }
      }

      if (task.cron && task.status !== 'paused' && !res.interrupted) {
        try {
          const nextRun = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone);
          task.status = 'pending';
          task.scheduledAt = nextRun.toISOString();
          logger.info(`⏰ [Assistant Worker] Recurring cron task [${task.id}] rescheduled for next run: ${nextRun.toISOString()} (${task.cron})`);
        } catch (cronErr: any) {
          logger.warn(`[Assistant Worker] Failed to reschedule cron task [${task.id}]: ${cronErr.message}`);
          task.status = isExecutionFailure ? 'failed' : 'completed';
        }
      }

      if (task.status === 'completed') {
        logger.info(`✅ [Assistant Worker] Task [${task.id}] finished successfully.`);
      } else if (task.status === 'paused') {
        logger.warn(`⏸️ [Assistant Worker] Task [${task.id}] paused: ${task.pausedReason}`);
      } else if (task.status === 'failed') {
        logger.warn(`⚠️ [Assistant Worker] Task [${task.id}] marked as failed: ${task.error}`);
      }
      this.store.saveTask(task);
      this._wrapTask(task);

      if (!task.cron) {
        this._archiveOldTasks(archiveKeepCount);
      }

      if (!res.interrupted) {
        this.recordBriefing({
          taskId: task.id,
          title: task.title,
          status: task.status,
          summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
          tokens: res.stats?.tokens || 0,
        });
      }

      const deliverTarget = task.deliver || task.metadata?.deliver;
      if (deliverTarget && shouldAlert) {
        let deliverMsg = res.output;
        if (task.status === 'paused') {
          deliverMsg = `⚠️ [Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak || circuitBreakerLimit} consecutive failures.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`;
        } else if (res.interrupted) {
          deliverMsg = formatHitlRequestMessage(task.title, res.interruptId, res.interruptPayload);
        }
        await this.dispatchDelivery(deliverTarget, task, deliverMsg);
      }

      return res;
    } catch (err: any) {
      task.error = err.message;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      task.failureStreak = (task.failureStreak || 0) + 1;

      const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution exception');

      if (task.cron && task.failureStreak >= circuitBreakerLimit) {
        task.status = 'paused';
        task.pausedAt = task.finishedAt;
        task.pausedReason = `Auto-paused after ${task.failureStreak} consecutive exceptions: ${task.error}`;
        logger.warn(`⚠️ [Assistant Worker] Cron task [${task.id}] AUTO-PAUSED due to ${task.failureStreak} consecutive exceptions.`);
      } else if (task.cron) {
        try {
          const nextRun = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone);
          task.status = 'pending';
          task.scheduledAt = nextRun.toISOString();
          logger.info(`⏰ [Assistant Worker] Rescheduled failed cron task [${task.id}] for next run: ${nextRun.toISOString()}`);
        } catch {
          task.status = 'failed';
        }
      } else {
        task.status = 'failed';
        this._archiveOldTasks(archiveKeepCount);
      }

      this.store.saveTask(task);
      const errDeliverTarget = task.deliver || task.metadata?.deliver;
      if (errDeliverTarget && errDeliverTarget !== 'local' && incResult.shouldAlert) {
        const errNotice =
          task.status === 'paused'
            ? `⚠️ [Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak} consecutive exceptions.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`
            : `❌ [Cron/Task Failed] "${task.title}": ${err.message}`;
        await this.dispatchDelivery(errDeliverTarget, task, errNotice).catch((delErr: any) => {
          logger.debug(`[Assistant Worker] Error notification dispatch skipped: ${delErr?.message || delErr}`);
        });
      }
      logger.error(`❌ [Assistant Worker] Task [${task.id}] failed: ${err.message}`, { error: err } as any);
      return { error: err.message };
    } finally {
      if (worktreeInfo) {
        try {
          const { default: worktreeManager } = await import('../../core/sandbox/worktree.js');
          const fin = await worktreeManager.finalizeSubagentWorktree(worktreeInfo, { prune: true });
          if (!task.metadata) task.metadata = {};
          task.metadata.worktree = fin;
          this.store.saveTask(task);
        } catch (wtFinErr: any) {
          logger.warn(`[Assistant] Worktree finalize warning: ${wtFinErr.message}`);
        }
      }
      this.activeTaskExecution = null;
    }
  }

  async dispatchDelivery(target: string, task: AssistantTask, resultText: string): Promise<boolean> {
    return dispatchDelivery(target, task, resultText);
  }

  recordBriefing({ taskId, title, status, summary, tokens = 0 }: { taskId: string; title: string; status: TaskStatus; summary: string; tokens?: number }): BriefingItem {
    return BriefingManager.recordBriefing(this.store, { taskId, title, status, summary, tokens });
  }

  getBriefings(limit: number = 10): BriefingItem[] {
    return BriefingManager.getBriefings(this.store, limit);
  }

  syncHitlDecision(taskId: string, approved: boolean, resumeResult: any, feedback: string = ''): AssistantTask | null {
    const task = this.store.getTask(taskId);
    if (!task) return null;

    const now = new Date().toISOString();
    if (!task.metadata) task.metadata = {};
    if (resumeResult?.interrupted) {
      task.metadata.interrupted = true;
      if (resumeResult?.interruptId) {
        task.metadata.interruptId = resumeResult.interruptId;
        task.metadata.interruptPayload = resumeResult.interruptPayload;
      }
    } else {
      delete task.metadata.interrupted;
      delete task.metadata.interruptId;
      delete task.metadata.interruptPayload;
    }

    if (approved) {
      task.result = resumeResult?.output || task.result;
      task.failureStreak = 0;
      task.finishedAt = now;
      if (resumeResult?.interrupted) {
        task.status = 'pending';
      } else if (task.cron) {
        task.status = 'pending';
        try {
          task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
        } catch (cronErr: any) {
          logger.debug(`[Assistant] getNextCronOccurrence failed for cron '${task.cron}':`, cronErr);
        }
      } else {
        task.status = 'completed';
      }

      if (!resumeResult?.interrupted) {
        this.recordBriefing({
          taskId: task.id,
          title: task.title,
          status: task.status,
          summary: typeof task.result === 'string' ? task.result.substring(0, 300) : '',
          tokens: resumeResult?.stats?.tokens || 0,
        });
      }
    } else {
      task.error = feedback || 'Task cancelled due to HITL approval rejection.';
      task.finishedAt = now;
      if (task.cron) {
        task.status = 'pending';
        try {
          task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
        } catch (cronErr: any) {
          logger.debug(`[Assistant] getNextCronOccurrence rejection fallback failed:`, cronErr);
        }
      } else {
        task.status = 'cancelled';
      }
    }

    task.updatedAt = now;
    this.store.saveTask(task);
    return this._wrapTask(task);
  }

  getStatus(): AssistantStatus {
    const tasks = this.store.listTasks();
    return {
      workerRunning: this.isWorkerRunning,
      activeTaskId: this.activeTaskExecution,
      totalTasks: tasks.length,
      pending: tasks.filter((t) => t.status === 'pending').length,
      running: tasks.filter((t) => t.status === 'running').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed').length,
      paused: tasks.filter((t) => t.status === 'paused').length,
      recentBriefings: this.getBriefings(5),
    };
  }
}

const defaultAssistant = new AssistantEngine();
export default defaultAssistant;
