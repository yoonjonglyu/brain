// src/modules/tasks/assistant.ts
// Brain Agent 24/7 Autonomous Secretary & Task Worker Engine
// 24/7 Assistant Operations: task queue management, autonomous background execution, periodic status briefings, and system health monitoring

import path from 'path';
import { randomUUID as uuidv4 } from 'crypto';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import stateManager from '../../infra/state/index.js';
import PATHS from '../../infra/paths.js';
import { ensureDir } from '../../infra/fs-utils.js';
import { validateLifecycleSafety } from './lifecycle-guard.js';
import { TaskStore } from './task-store.js';
import { CronScheduler } from './cron-scheduler.js';
import { TaskWorker } from './worker.js';
import { BriefingManager } from './briefing.js';
import { formatHitlRequestMessage, dispatchDelivery, type DeliveryAttachment } from './delivery.js';
import { abortTaskExecution, executeAssistantTask, syncAssistantHitlDecision } from './task-executor.js';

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
  private _lastPollAt: number = 0;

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
        if (prev === value) return true;
        try {
          const fresh = self.store.saveViewField(target.id, target, prop as keyof AssistantTask, value);
          if (fresh) Object.assign(target, fresh);
        } catch (err: any) {
          logger.debug(`[Assistant] Auto-save task failed for ${target.id}:`, err);
        }
        return true;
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
      executeTask: (task, claimed) => this.executeTask(task, claimed),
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
    catchUpPolicy = 'run_once',
    metadata = {}
  }: EnqueueTaskOptions): AssistantTask {
    validateLifecycleSafety(prompt, `task prompt "${title || 'task'}"`);
    if (script) validateLifecycleSafety(script, `task script "${title || 'task'}"`);

    const resolvedTitle = (title || '').trim() || (cron ? `[Cron] ${cron}` : 'Autonomous Task');

    if (!cron) {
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
      catchUpPolicy: catchUpPolicy || metadata?.catchUpPolicy || 'run_once',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      logs: [],
      metadata,
    };

    if (cron) return this._wrapTask(this.store.registerCron(rawTask));
    this.store.saveTask(rawTask);
    const task = this._wrapTask(rawTask);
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

  prepareTaskForManualRun(id: string, allowUncertain = false): AssistantTask | null {
    const task = this.store.prepareManualTaskRun(id, allowUncertain);
    return task ? this._wrapTask(task) : null;
  }

  private readonly hitlCancellations = new Map<string, (reason: string) => void>();

  watchHitlCancellation(id: string, token: string, abort: (reason: string) => void): () => void {
    const key = id + ':' + token;
    this.hitlCancellations.set(key, abort);
    return () => { this.hitlCancellations.delete(key); };
  }

  private abortOwner(task: AssistantTask, reason: string): void {
    abortTaskExecution(task, reason);
    const token = task.metadata?.hitlResumeClaim?.token;
    if (token) this.hitlCancellations.get(task.id + ':' + token)?.(reason);
  }

  cancelTask(id: string, reason: string = 'User cancelled'): AssistantTask | null {
    const transition = this.store.cancelWithOwner(id, reason);
    if (!transition) return null;
    const { previous, task } = transition;
    if (task.status === 'cancelled' && task.metadata?.cancelRequestedAt &&
        task.metadata.cancelRequestedAt !== previous.metadata?.cancelRequestedAt) {
      // Do not clear activeTaskExecution while the original run is still unwinding.
      this._wrapTask(task);
      this.abortOwner(previous, reason);

      try {
        const session = stateManager.loadSession(`assistant-${id}`);
        if (session.interrupted && session.interrupted.interruptId === previous.metadata.interruptId &&
            session.interrupted.executionPhase !== 'executing') {
          stateManager.clearInterruptIfCurrent(session, previous.metadata.interruptId);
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
    const deleted = this.store.deleteTask(id);
    if (deleted) this.abortOwner(deleted, 'Task deleted');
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
      this._lastPollAt = Date.now();
    }
    this._worker.start(runnerOrInterval);
  }

  stopWorker(): void {
    this._lastPollAt = 0;
    this._worker.stop();
  }

  async _pollAndExecute(): Promise<void> {
    if (this.activeTaskExecution) return;

    const nowMs = Date.now();
    const wakeThresholdMs = Math.max(60_000, this.pollIntervalMs * 6);
    if (this._lastPollAt > 0 && nowMs - this._lastPollAt > wakeThresholdMs) {
      logger.info(`[Assistant] Detected wall-clock jump (${Math.round((nowMs - this._lastPollAt) / 1000)}s); evaluating missed cron catch-up.`);
      this._rescheduleMissedCrons();
    }
    this._lastPollAt = nowMs;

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

        proactiveSensor.probeCompanionImpulses().then((impulses: any[]) => {
          if (impulses && impulses.length > 0) {
            proactiveSensor.notifyCompanionImpulses(impulses).catch((impErr: any) => {
              logger.debug(`[Assistant] Companion impulse notify skipped: ${impErr?.message || impErr}`);
            });
          }
        }).catch((impProbeErr: any) => {
          logger.debug(`[Assistant] Companion impulse probe skipped: ${impProbeErr?.message || impProbeErr}`);
        });

        import('../knowledge/inbox-ingestor.js').then(({ default: inboxIngestor }) => {
          inboxIngestor.scanInboxAsync({ moveProcessed: true }).catch(() => {});
        }).catch(() => {});

        import('../dolls/index.js').then(({ default: dollManager }) => {
          dollManager.tickHeartbeatIfDueAsync().catch(() => {});
        }).catch(() => {});
      } catch (sensorErr: any) {
        logger.debug(`[Assistant] ProactiveSensor import skipped: ${sensorErr?.message || sensorErr}`);
      }
    }

    // Recover claims that expire after startup, not only at process launch.
    this._recoverOrphanedTasks();
    const nowIso = new Date().toISOString();
    const nextTask = this.store.claimNextDueTask(nowIso, process.pid);
    if (!nextTask) return;

    await this.executeTask(nextTask, true);
  }

  /**
   * Autonomous single task execution (delegated to task-executor.ts)
   */
  async executeTask(task: AssistantTask, alreadyClaimed: boolean = false): Promise<any> {
    return executeAssistantTask(
      {
        store: this.store,
        getRunner: () => this.runner,
        setActiveTaskExecution: (id) => {
          if (id || this.activeTaskExecution === task.id) this.activeTaskExecution = id;
        },
        wrapTask: (t) => this._wrapTask(t),
        archiveOldTasks: (keepCount) => this._archiveOldTasks(keepCount),
        recordBriefing: (entry) => this.recordBriefing(entry),
        dispatchDelivery: (target, t, msg, attachments) => this.dispatchDelivery(target, t, msg, attachments),
      },
      task,
      alreadyClaimed
    );
  }

  async dispatchDelivery(
    target: string,
    task: AssistantTask,
    resultText: string,
    attachments?: DeliveryAttachment[]
  ): Promise<boolean> {
    const key = task.metadata?.deliveryIdempotencyKey;
    const generation = Number(task.metadata?.claimGeneration || 0);
    return dispatchDelivery(target, task, resultText, attachments, key
      ? (part, status) => this.store.recordDeliveryPart(key, generation, part, status)
      : undefined);
  }

  /** Own the resumed phase from durable reservation through acknowledgement. */
  async deliverHitlOutcome(task: AssistantTask, result: import('types').EngineResult): Promise<void> {
    const { deliveryTarget: target, deliveryIdempotencyKey: key, claimGeneration: generation = 0 } = task.metadata;
    if (!target || !key) return;
    // Never let the gateway independently resend an uncertain or already claimed phase.
    if (target !== 'local') result.assistantDeliveryStatus = 'uncertain';
    if (!this.store.beginTaskDelivery(task.id, key, generation)) return;
    const text = task.metadata.interrupted
      ? formatHitlRequestMessage(task.title, task.metadata.interruptId, task.metadata.interruptPayload)
      : result.output || task.error || 'Task finished';
    let delivered = false;
    try {
      delivered = await this.dispatchDelivery(target, task, text, result.attachments) === true;
    } catch (err: any) {
      logger.warn('[Assistant] HITL delivery unconfirmed', err?.message);
    }
    const saved = this.store.finishTaskDelivery(task.id, key, generation, delivered ? 'delivered' : 'uncertain',
      delivered ? null : 'HITL delivery not confirmed. Do not resend automatically.');
    if (target !== 'local' && delivered && saved) result.assistantDeliveryStatus = 'delivered';
  }

  recordBriefing({ taskId, title, status, summary, tokens = 0 }: { taskId: string; title: string; status: TaskStatus; summary: string; tokens?: number }): BriefingItem {
    return BriefingManager.recordBriefing(this.store, { taskId, title, status, summary, tokens });
  }

  getBriefings(limit: number = 10): BriefingItem[] {
    return BriefingManager.getBriefings(this.store, limit);
  }

  canResumeHitl(taskId: string, interruptId: string): boolean | null {
    const task = this.store.getTask(taskId);
    return task ? task.status === 'pending' && task.metadata?.interrupted === true &&
      Boolean(interruptId) && task.metadata?.interruptId === interruptId && !task.metadata.hitlResumeClaim : null;
  }

  claimHitlResume(taskId: string, interruptId: string): string | null | false {
    return this.store.claimHitlResume(taskId, interruptId);
  }

  renewHitlResumeClaim(taskId: string, token: string): boolean {
    return this.store.renewHitlResumeClaim(taskId, token);
  }

  syncHitlDecision(taskId: string, approved: boolean, resumeResult: any, feedback: string = '', expectedInterruptId?: string, claimToken?: string): AssistantTask | null {
    return syncAssistantHitlDecision(
      {
        store: this.store,
        wrapTask: (t) => this._wrapTask(t),
        recordBriefing: (entry) => this.recordBriefing(entry),
      },
      taskId,
      approved,
      resumeResult,
      feedback,
      expectedInterruptId,
      claimToken
    );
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

import { registerProactiveAssistantBridge } from './types.js';

const defaultAssistant = new AssistantEngine();
registerProactiveAssistantBridge(defaultAssistant);
export default defaultAssistant;
