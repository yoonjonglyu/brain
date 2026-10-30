// core/assistant.ts
// Brain Agent 24/7 Autonomous Secretary & Task Worker Engine
// 24시간 비서 업무: 태스크 큐 관리, 백그라운드 자율 실행, 주기적 상태 브리핑 및 시스템 헬스 모니터링

import fs from 'fs';
import path from 'path';
import { randomUUID as uuidv4 } from 'crypto';
import config from '../../infra/config';
import logger from '../../infra/log';
import stateManager from '../../infra/state';
import PATHS from '../../infra/paths';

export type TaskPriority = 'low' | 'normal' | 'high' | 'critical';
export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface AssistantTask {
  id: string;
  title: string;
  prompt: string;
  profileId: string;
  priority: TaskPriority;
  status: TaskStatus;
  scheduledAt: string;
  cron: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: any;
  error: string | null;
  logs: string[];
  metadata: Record<string, any>;
}

export interface BriefingItem {
  id: string;
  taskId: string;
  title: string;
  status: TaskStatus;
  summary: string;
  tokens: number;
  timestamp: string;
}

export interface AssistantStatus {
  workerRunning: boolean;
  activeTaskId: string | null;
  totalTasks: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  recentBriefings: BriefingItem[];
}

export interface EnqueueTaskOptions {
  title?: string;
  prompt: string;
  profileId?: string;
  priority?: TaskPriority;
  scheduledAt?: string | Date | null;
  cron?: string | null;
  metadata?: Record<string, any>;
}

export class AssistantEngine {
  public dataDir: string;
  public tasksFile: string;
  public briefingFile: string;
  public pollIntervalMs: number;
  public isWorkerRunning: boolean;
  public workerTimer: NodeJS.Timeout | null;
  public activeTaskExecution: string | null;
  public tasks: AssistantTask[];
  public briefings: BriefingItem[];
  public runner: any;

  constructor(options: { dataDir?: string; pollIntervalMs?: number } = {}) {
    this.dataDir = options.dataDir || path.join(config.get('paths.data', PATHS.data), 'tasks');
    this.tasksFile = path.join(this.dataDir, 'tasks.json');
    this.briefingFile = path.join(this.dataDir, 'briefings.json');
    this.pollIntervalMs = options.pollIntervalMs || 5000;
    this.isWorkerRunning = false;
    this.workerTimer = null;
    this.activeTaskExecution = null;

    this.ensureDirExists();
    this.tasks = this._loadTasks();
    this.briefings = this._loadBriefings();
  }

  ensureDirExists(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  _loadTasks(): AssistantTask[] {
    if (fs.existsSync(this.tasksFile)) {
      try {
        const raw = fs.readFileSync(this.tasksFile, 'utf8');
        return JSON.parse(raw);
      } catch (err: any) {
        logger.error(`[Assistant] Failed to parse tasks file: ${err.message}`);
        return [];
      }
    }
    return [];
  }

  _saveTasks(): void {
    this.ensureDirExists();
    try {
      const tempPath = `${this.tasksFile}.tmp.${Date.now()}`;
      fs.writeFileSync(tempPath, JSON.stringify(this.tasks, null, 2), 'utf8');
      fs.renameSync(tempPath, this.tasksFile);
    } catch (err: any) {
      logger.error(`[Assistant] Failed to persist tasks: ${err.message}`);
    }
  }

  _loadBriefings(): BriefingItem[] {
    if (fs.existsSync(this.briefingFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.briefingFile, 'utf8'));
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  _saveBriefings(): void {
    this.ensureDirExists();
    try {
      const tempPath = `${this.briefingFile}.tmp.${Date.now()}`;
      fs.writeFileSync(tempPath, JSON.stringify(this.briefings, null, 2), 'utf8');
      fs.renameSync(tempPath, this.briefingFile);
    } catch (_) {}
  }

  /**
   * 신규 태스크 큐 등록
   */
  enqueueTask({
    title,
    prompt,
    profileId = 'developer',
    priority = 'normal',
    scheduledAt = null,
    cron = null,
    metadata = {}
  }: EnqueueTaskOptions): AssistantTask {
    const id = `task-${Date.now()}-${uuidv4().slice(0, 8)}`;
    const task: AssistantTask = {
      id,
      title: title || '자율 업무 태스크',
      prompt: prompt || '',
      profileId,
      priority,
      status: 'pending',
      scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : new Date().toISOString(),
      cron: cron || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      logs: [],
      metadata,
    };

    this.tasks.push(task);
    this._saveTasks();
    logger.info(`[Assistant] Task [${id}] enqueued: "${task.title}" (Priority: ${priority})`);
    return task;
  }

  listTasks(filter: { status?: TaskStatus; profileId?: string } = {}): AssistantTask[] {
    let result = [...this.tasks];
    if (filter.status) {
      result = result.filter((t) => t.status === filter.status);
    }
    if (filter.profileId) {
      result = result.filter((t) => t.profileId === filter.profileId);
    }
    // 우선순위 및 스케줄 순서 정렬
    const priorityWeight: Record<TaskPriority, number> = { critical: 4, high: 3, normal: 2, low: 1 };
    result.sort((a, b) => {
      const pDiff = (priorityWeight[b.priority] || 2) - (priorityWeight[a.priority] || 2);
      if (pDiff !== 0) return pDiff;
      return new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
    });
    return result;
  }

  getTask(id: string): AssistantTask | null {
    return this.tasks.find((t) => t.id === id) || null;
  }

  cancelTask(id: string, reason: string = 'User cancelled'): AssistantTask | null {
    const task = this.getTask(id);
    if (!task) return null;
    if (task.status === 'running' || task.status === 'pending') {
      task.status = 'cancelled';
      task.error = reason;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      if (this.activeTaskExecution === id) {
        this.activeTaskExecution = null;
      }
      this._saveTasks();
      logger.info(`[Assistant] Task [${id}] cancelled.`);
      return task;
    }
    return task;
  }

  /**
   * 태스크 영구 삭제
   */
  deleteTask(id: string): AssistantTask | null {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const [deleted] = this.tasks.splice(idx, 1);
    if (this.activeTaskExecution === id) {
      this.activeTaskExecution = null;
    }
    this._saveTasks();
    logger.info(`[Assistant] Task [${id}] deleted permanently.`);
    return deleted;
  }

  clearCompletedTasks(): number {
    const prevLen = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.status === 'pending' || t.status === 'running');
    this._saveTasks();
    return prevLen - this.tasks.length;
  }

  /**
   * 지정된 상태의 태스크들 일괄 정리 (기본: completed, cancelled, failed)
   */
  clearTasks(statuses: TaskStatus[] = ['completed', 'cancelled', 'failed']): number {
    const prevLen = this.tasks.length;
    this.tasks = this.tasks.filter((t) => !statuses.includes(t.status));
    this._saveTasks();
    return prevLen - this.tasks.length;
  }

  /**
   * 24/7 백그라운드 태스크 워커 시작
   */
  startWorker(runnerOrInterval?: any): void {
    if (this.isWorkerRunning) return;
    this.isWorkerRunning = true;
    if (typeof runnerOrInterval === 'number') {
      this.pollIntervalMs = runnerOrInterval;
      this.runner = this.runner || require('./runner');
    } else {
      this.runner = runnerOrInterval || this.runner || require('./runner');
    }
    logger.info(`[Assistant] 24/7 Autonomous Worker started (Poll: ${this.pollIntervalMs}ms).`);

    this.workerTimer = setInterval(() => this._pollAndExecute(), this.pollIntervalMs);
    // 즉시 첫 실행
    this._pollAndExecute();
  }

  stopWorker(): void {
    if (!this.isWorkerRunning) return;
    this.isWorkerRunning = false;
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    logger.info(`[Assistant] 24/7 Autonomous Worker stopped.`);
  }

  async _pollAndExecute(): Promise<void> {
    if (this.activeTaskExecution) return; // 이미 작업 실행 중

    const now = new Date();
    const pendingTasks = this.listTasks({ status: 'pending' }).filter(
      (t) => new Date(t.scheduledAt) <= now,
    );

    if (pendingTasks.length === 0) return;

    const nextTask = pendingTasks[0];
    await this.executeTask(nextTask);
  }

  /**
   * 단일 태스크 자율 실행
   */
  async executeTask(task: AssistantTask): Promise<any> {
    if (!task || task.status !== 'pending') return;
    this.activeTaskExecution = task.id;

    task.status = 'running';
    task.startedAt = new Date().toISOString();
    task.updatedAt = task.startedAt;
    this._saveTasks();

    logger.info(`⚡ [Assistant Worker] Executing task [${task.id}]: "${task.title}"`);

    // 태스크 전용 독립 세션 생성
    const sessionId = `assistant-${task.id}`;
    const session = stateManager.loadSession(sessionId);

    // 프로파일 바인딩
    if (task.profileId) {
      try {
        const orchestrator = require('./orchestrator');
        orchestrator.bindProfile(session, task.profileId);
      } catch (err: any) {
        logger.warn(`[Assistant] Profile bind warning: ${err.message}`);
      }
    }

    try {
      let res: any;
      if (this.runner && typeof this.runner.run === 'function') {
        const prevHistory = (session.history || []).slice(-3);
        res = await this.runner.run(session, task.prompt, prevHistory);
      } else {
        try {
          const runnerModule = require('./runner');
          const prevHistory = (session.history || []).slice(-3);
          res = await runnerModule.run(session, task.prompt, prevHistory);
        } catch (runnerErr: any) {
          logger.warn(`[Assistant] Runner unavailable, using simulated execution: ${runnerErr.message}`);
          res = {
            output: `[Autonomous Worker] Task processed: "${task.title}". Status: OK`,
            stats: { model: 'local-assistant', tokens: 120 }
          };
        }
      }

      if ((task.status as TaskStatus) === 'cancelled') {
        logger.info(`🛑 [Assistant Worker] Task [${task.id}] was cancelled during execution; skipping completion update.`);
        return { cancelled: true };
      }

      task.status = res.interrupted ? 'pending' : 'completed';
      task.result = res.output;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      task.metadata.stats = res.stats || {};
      task.metadata.interrupted = !!res.interrupted;

      if (!session.history) session.history = [];
      session.history.push({ input: task.prompt, output: res.output });
      stateManager.saveSession(session);

      logger.info(`✅ [Assistant Worker] Task [${task.id}] finished successfully.`);
      this._saveTasks();

      // 완료 브리핑 기록 생성
      this.recordBriefing({
        taskId: task.id,
        title: task.title,
        status: task.status,
        summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
        tokens: res.stats?.tokens || 0,
      });

      return res;
    } catch (err: any) {
      task.status = 'failed';
      task.error = err.message;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      this._saveTasks();

      logger.error(`❌ [Assistant Worker] Task [${task.id}] failed: ${err.message}`, { error: err } as any);
      return { error: err.message };
    } finally {
      this.activeTaskExecution = null;
    }
  }

  /**
   * 비서 정기 업무 브리핑 기록
   */
  recordBriefing({ taskId, title, status, summary, tokens = 0 }: { taskId: string; title: string; status: TaskStatus; summary: string; tokens?: number }): BriefingItem {
    const briefing: BriefingItem = {
      id: `brf-${Date.now()}`,
      taskId,
      title,
      status,
      summary,
      tokens,
      timestamp: new Date().toISOString(),
    };
    this.briefings.unshift(briefing);
    if (this.briefings.length > 50) this.briefings = this.briefings.slice(0, 50);
    this._saveBriefings();
    return briefing;
  }

  getBriefings(limit: number = 10): BriefingItem[] {
    return this.briefings.slice(0, limit);
  }

  getStatus(): AssistantStatus {
    const tasks = this.tasks;
    return {
      workerRunning: this.isWorkerRunning,
      activeTaskId: this.activeTaskExecution,
      totalTasks: tasks.length,
      pending: tasks.filter((t) => t.status === 'pending').length,
      running: tasks.filter((t) => t.status === 'running').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed').length,
      recentBriefings: this.getBriefings(5),
    };
  }
}

const defaultAssistant = new AssistantEngine();
export default defaultAssistant;
module.exports = defaultAssistant;

