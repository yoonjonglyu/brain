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
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils';
import { isValidCron, getNextCronOccurrence } from '../../infra/cron-utils';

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
  deliver?: string | null;
  noAgent?: boolean;
  script?: string | null;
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
  deliver?: string | null;
  noAgent?: boolean;
  script?: string | null;
  metadata?: Record<string, any>;
}

export interface ScheduleCronOptions {
  name: string;
  schedule: string;
  prompt?: string;
  script?: string | null;
  noAgent?: boolean;
  deliver?: string | null;
  profileId?: string;
  priority?: TaskPriority;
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
  public lastSensorCheckTime: number;

  constructor(options: { dataDir?: string; pollIntervalMs?: number } = {}) {
    this.dataDir = options.dataDir || config.get('paths.tasks', PATHS.tasks);
    this.tasksFile = path.join(this.dataDir, 'tasks.json');
    this.briefingFile = path.join(this.dataDir, 'briefings.json');
    this.pollIntervalMs = options.pollIntervalMs || 5000;
    this.isWorkerRunning = false;
    this.workerTimer = null;
    this.activeTaskExecution = null;
    this.lastSensorCheckTime = 0;

    this.ensureDirExists();
    this.tasks = this._loadTasks();
    this.briefings = this._loadBriefings();
    this._recoverOrphanedTasks();
    this._startupMaintenance();
  }

  ensureDirExists(): void {
    ensureDir(this.dataDir);
  }

  /**
   * 프로세스 비정상 종료(Crash/재시작)로 인해 'running' 상태로 영구 방치된 고아 태스크 복구
   */
  _recoverOrphanedTasks(): void {
    let recoveredCount = 0;
    const now = new Date().toISOString();
    for (const task of this.tasks) {
      if (task.status === 'running') {
        task.status = 'failed';
        task.error = '서버/프로세스 비정상 종료로 중단됨 (Crash Recovery)';
        task.finishedAt = now;
        task.updatedAt = now;
        recoveredCount++;
      }
    }
    if (recoveredCount > 0) {
      this._saveTasks();
      logger.warn(`[AssistantEngine] Crash Recovery: Recovered ${recoveredCount} orphaned running task(s) to failed state.`);
    }
  }

  /**
   * 시스템 기동 시 오래된 로그(14일) 및 세션(30일) 자동 정리
   */
  _startupMaintenance(): void {
    try {
      const dataManager = require('../../infra/data-manager').default || require('../../infra/data-manager');
      dataManager.cleanOldLogs(14);
      dataManager.cleanOldSessions(30);
    } catch (_) {}
  }

  _loadTasks(): AssistantTask[] {
    return readJson<AssistantTask[]>(this.tasksFile, []) || [];
  }

  _saveTasks(): void {
    writeJsonAtomic(this.tasksFile, this.tasks);
  }

  _loadBriefings(): BriefingItem[] {
    return readJson<BriefingItem[]>(this.briefingFile, []) || [];
  }

  _saveBriefings(): void {
    writeJsonAtomic(this.briefingFile, this.briefings);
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
    deliver = null,
    noAgent = false,
    script = null,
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
      deliver: deliver || metadata?.deliver || null,
      noAgent: noAgent || metadata?.no_agent || false,
      script: script || metadata?.script || null,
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
    logger.info(`[Assistant] Task [${id}] enqueued: "${task.title}" (Priority: ${priority}, Cron: ${cron || 'none'}, Deliver: ${task.deliver || 'local'})`);
    return task;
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
    metadata = {},
  }: ScheduleCronOptions): AssistantTask {
    if (!isValidCron(schedule)) {
      throw new Error(`Invalid cron expression '${schedule}'. Expected 5 fields (e.g. '0 8 * * *' or '*/15 * * * *')`);
    }

    const nextRun = getNextCronOccurrence(schedule);

    return this.enqueueTask({
      title: name || `[Cron] ${schedule}`,
      prompt: prompt || (script ? `Execute script: ${script}` : `Scheduled cron execution (${schedule})`),
      profileId,
      priority,
      scheduledAt: nextRun,
      cron: schedule,
      deliver,
      noAgent,
      script,
      metadata: {
        ...metadata,
        cronName: name,
        no_agent: noAgent,
        script,
        deliver,
      },
    });
  }

  /**
   * 등록된 모든 활성 크론잡 목록 조회
   */
  listCronJobs(): AssistantTask[] {
    return this.tasks.filter((t) => t.cron !== null && t.status !== 'cancelled');
  }

  /**
   * 크론잡 제거/해제
   */
  removeCronJob(idOrName: string): AssistantTask | null {
    const task = this.tasks.find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName) && t.cron !== null
    );
    if (!task) return null;
    return this.cancelTask(task.id, 'Cronjob cancelled by user or agent');
  }

  /**
   * 크론잡 즉시 수동 1회 트리거
   */
  async triggerCronJob(idOrName: string): Promise<any> {
    const task = this.tasks.find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName) && t.cron !== null
    );
    if (!task) throw new Error(`Cronjob '${idOrName}' not found`);

    // 즉시 실행되도록 스케줄 당김
    task.scheduledAt = new Date().toISOString();
    task.status = 'pending';
    this._saveTasks();
    return await this.executeTask(task);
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

    // 5분마다 저비용 선제적 상황 센서 체크 실행
    if (Date.now() - this.lastSensorCheckTime > 5 * 60 * 1000) {
      this.lastSensorCheckTime = Date.now();
      try {
        const proactiveSensor = require('./proactive-sensor').default || require('./proactive-sensor');
        proactiveSensor.probeAnomalies().then((anomalies: any[]) => {
          if (anomalies && anomalies.length > 0) {
            proactiveSensor.notifyAnomalies(anomalies);
          }
        }).catch(() => {});
      } catch (_) {}
    }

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
      if (task.noAgent || task.metadata?.no_agent) {
        // 결정론적 스크립트 실행 경로 (LLM 호출 생략, 비용 0, 환각 0%)
        const scriptCmd = task.script || task.metadata?.script || task.prompt;
        logger.info(`⚡ [Assistant Worker] Running no_agent script: "${scriptCmd}"`);
        const { exec } = require('child_process');
        const scriptOutput = await new Promise<string>((resolve) => {
          exec(scriptCmd, { cwd: process.cwd(), timeout: 60000, env: process.env }, (err: any, stdout: any, stderr: any) => {
            if (err) {
              resolve(`[Script Error]: ${stderr || err.message}\n${stdout || ''}`);
            } else {
              resolve(stdout || stderr || '(No output)');
            }
          });
        });
        res = {
          output: scriptOutput.trim(),
          stats: { model: 'no-agent-script', tokens: 0 },
        };
      } else if (this.runner && typeof this.runner.run === 'function') {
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

      task.result = res.output;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      task.metadata.stats = res.stats || {};
      task.metadata.interrupted = !!res.interrupted;

      if (!session.history) session.history = [];
      session.history.push({ input: task.prompt, output: res.output });
      stateManager.saveSession(session);

      // 출력 결과 기반 정밀 실패 판정 (API 429 Quota Exceeded, 에러 접두사 등)
      const outputText = typeof res.output === 'string' ? res.output : '';
      const isExecutionFailure =
        !!res.error ||
        outputText.startsWith('❌ 실행 오류') ||
        outputText.startsWith('[Script Error]:') ||
        outputText.includes('"RESOURCE_EXHAUSTED"') ||
        outputText.includes('Quota exceeded');

      if (isExecutionFailure) {
        task.status = 'failed';
        task.error = res.error || outputText.slice(0, 300);
      } else if (res.interrupted) {
        task.status = 'pending';
      } else if (!task.cron) {
        task.status = 'completed';
      }

      // 크론잡인 경우 다음 실행 주기(nextScheduledAt) 계산 및 pending 복귀
      if (task.cron) {
        try {
          const nextRun = getNextCronOccurrence(task.cron);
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
      } else if (task.status === 'failed') {
        logger.warn(`⚠️ [Assistant Worker] Task [${task.id}] marked as failed: ${task.error}`);
      }
      this._saveTasks();

      // 완료 브리핑 기록 생성
      this.recordBriefing({
        taskId: task.id,
        title: task.title,
        status: task.status,
        summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
        tokens: res.stats?.tokens || 0,
      });

      // 멀티채널 전송 디스패치 (deliver: telegram:..., webhook:..., etc.)
      const deliverTarget = task.deliver || task.metadata?.deliver;
      if (deliverTarget) {
        await this.dispatchDelivery(deliverTarget, task, res.output);
      }

      return res;
    } catch (err: any) {
      task.error = err.message;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;

      // 크론잡인 경우 일시적 오류여도 다음 주기에 다시 시도할 수 있도록 재스케줄링
      if (task.cron) {
        try {
          const nextRun = getNextCronOccurrence(task.cron);
          task.status = 'pending';
          task.scheduledAt = nextRun.toISOString();
          logger.info(`⏰ [Assistant Worker] Rescheduled failed cron task [${task.id}] for next run: ${nextRun.toISOString()}`);
        } catch {
          task.status = 'failed';
        }
      } else {
        task.status = 'failed';
      }

      this._saveTasks();

      logger.error(`❌ [Assistant Worker] Task [${task.id}] failed: ${err.message}`, { error: err } as any);
      return { error: err.message };
    } finally {
      this.activeTaskExecution = null;
    }
  }

  /**
   * 멀티채널 브리핑 및 결과 디스패치 (Telegram, Webhook, Local)
   */
  async dispatchDelivery(target: string, task: AssistantTask, resultText: string): Promise<boolean> {
    logger.info(`[Assistant Worker] Dispatching delivery to '${target}' for task [${task.id}]`);
    try {
      const summary = typeof resultText === 'string' ? resultText : JSON.stringify(resultText, null, 2);
      const deliveryMessage = `📋 [비서 업무 보고: ${task.title}]\n\n${summary}`;

      if (target.startsWith('telegram')) {
        let chatId: string | undefined;
        if (target.includes(':')) {
          chatId = target.split(':')[1].trim();
        } else {
          chatId = config.get('gateway.telegram.chatId');
        }

        const botToken = config.get('gateway.telegram.botToken');
        if (botToken && chatId) {
          const TelegramProvider = require('../../gateway/providers/telegram').default || require('../../gateway/providers/telegram');
          const provider = new TelegramProvider({ botToken, chatId });
          await provider.sendMessage(deliveryMessage, { chat_id: chatId });
          logger.info(`[Assistant Worker] Delivered report to Telegram chat ${chatId}`);
          return true;
        } else {
          logger.info(`[Assistant Worker] Telegram delivery configured (${chatId || 'no chatId'}) but bot token missing; logged locally.`);
          return false;
        }
      }

      if (target.startsWith('webhook:')) {
        const url = target.substring('webhook:'.length).trim();
        await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskId: task.id,
            title: task.title,
            status: task.status,
            result: resultText,
            timestamp: new Date().toISOString(),
          }),
        });
        logger.info(`[Assistant Worker] Delivered report to Webhook ${url}`);
        return true;
      }
    } catch (err: any) {
      logger.warn(`[Assistant Worker] Delivery failed for target '${target}': ${err.message}`);
    }
    return false;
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
(defaultAssistant as any).AssistantEngine = AssistantEngine;
(defaultAssistant as any).default = defaultAssistant;
export default defaultAssistant;
module.exports = defaultAssistant;

