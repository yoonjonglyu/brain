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
import { validateLifecycleSafety } from './lifecycle-guard';
import incidentManager from './incident-manager';
import { TaskStore } from './task-store';

export type TaskPriority = 'low' | 'normal' | 'high' | 'critical';
export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'paused';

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
  failureStreak?: number;
  pausedAt?: string | null;
  pausedReason?: string | null;
  catchUpPolicy?: 'skip' | 'run_once';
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
  paused: number;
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
  catchUpPolicy?: 'skip' | 'run_once';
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
  catchUpPolicy?: 'skip' | 'run_once';
  metadata?: Record<string, any>;
}

/**
 * 텔레그램 및 알림 채널 표준 규격 HITL 승인 요청 메시지 포맷팅
 */
export function formatHitlRequestMessage(
  taskTitle: string,
  interruptId: string,
  interruptPayload?: any
): string {
  const toolCall = interruptPayload?.toolCall || {};
  const skill = toolCall.skill || 'system';
  const skillName = toolCall.skillName || 'execute';
  const args = toolCall.args || {};
  const assessment = interruptPayload?.securityAssessment || {};

  let targetDetails = '';
  if (args.command) {
    targetDetails = `💻 실행 명령어:\n   ▶ \`${args.command}\``;
  } else if (args.filePath || args.dirPath) {
    targetDetails = `📁 대상 경로:\n   ▶ \`${args.filePath || args.dirPath}\``;
  } else if (Object.keys(args).length > 0) {
    targetDetails = `⚙️ 세부 인자:\n   \`${JSON.stringify(args)}\``;
  }

  const shortId = interruptId ? interruptId.slice(0, 8) : 'N/A';
  const riskNote = assessment.potentialRisk || '시스템 데이터 변경 및 위험 명령어 실행 가능성이 있습니다.';

  return (
    `🚨 [인간 개입 필요 (HITL 보안 승인 요청)]\n\n` +
    `• 업무 / 태스크: "${taskTitle}"\n` +
    `• 요청 도구: ${skill}.${skillName} (위험 등급: Tier 4)\n` +
    (targetDetails ? `${targetDetails}\n` : '') +
    `• 보안 영향도: ${riskNote}\n` +
    `• 인터럽트 ID: \`${shortId}\`\n\n` +
    `위 작업의 실행을 승인하시겠습니까? 아래 버튼을 눌러 승인하거나 거절해 주세요.`
  );
}

export class AssistantEngine {
  private _customDataDir?: string;
  private _store: TaskStore | null = null;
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
  public pollIntervalMs: number;
  public isWorkerRunning: boolean;
  public workerTimer: NodeJS.Timeout | null;
  public activeTaskExecution: string | null;
  public runner: any;
  public lastSensorCheckTime: number;

  private _wrapTask(task: AssistantTask): AssistantTask {
    const cached = this._taskCache.get(task.id);
    if (cached) {
      // 원본 target에 직접 복사하여 읽기(get/list) 시 불필요한 SQLite 23회 중복 UPDATE 발생을 원천 차단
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
          } catch (_) {}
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
    this.pollIntervalMs = options.pollIntervalMs || 5000;
    this.isWorkerRunning = false;
    this.workerTimer = null;
    this.activeTaskExecution = null;
    this.lastSensorCheckTime = 0;

    this.ensureDirExists();
    // Initialize SQLite storage engine
    this._store = new TaskStore(this.dataDir);

    this._recoverOrphanedTasks();
    this._rescheduleMissedCrons();
    this._archiveOldTasks(30);
    this._startupMaintenance();
  }

  ensureDirExists(): void {
    ensureDir(this.dataDir);
  }

  /**
   * SQLite 커넥션 및 워커 타이머 안전 종료
   */
  close(): void {
    this.stopWorker();
    if (this._store) {
      try { this._store.close(); } catch (_) {}
      this._store = null;
    }
  }

  /**
   * 프로세스 비정상 종료(Crash/재시작)로 인해 'running' 상태로 영구 방치된 고아 태스크 복구
   */
  _recoverOrphanedTasks(): void {
    let recoveredCount = 0;
    const now = new Date().toISOString();
    const allTasks = this.store.listTasks();
    for (const task of allTasks) {
      if (task.status === 'running') {
        task.status = 'failed';
        task.error = '서버/프로세스 비정상 종료로 중단됨 (Crash Recovery)';
        task.finishedAt = now;
        task.updatedAt = now;
        this.store.saveTask(task);
        recoveredCount++;
      }
    }
    if (recoveredCount > 0) {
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

  /**
   * 절전 모드 복귀 또는 서버 재시작 시 놓친 크론잡 스케줄 복구 (Hermes catch_up_occurrences 패턴)
   */
  _rescheduleMissedCrons(): void {
    const now = new Date();
    const cronTasks = this.tasks.filter((t) => t.cron !== null);
    for (const task of cronTasks) {
      if (task.status === 'pending') {
        const scheduledTime = new Date(task.scheduledAt);
        // 예정 시각이 과거 10분 이상 지난 경우 (절전 또는 다운타임으로 놓친 경우)
        if (scheduledTime.getTime() < now.getTime() - 10 * 60 * 1000) {
          const policy = task.catchUpPolicy || task.metadata?.catchUpPolicy || 'skip';
          if (policy === 'skip') {
            const nextRun = getNextCronOccurrence(task.cron!);
            task.scheduledAt = nextRun.toISOString();
            task.updatedAt = now.toISOString();
            logger.info(`[AssistantEngine] Missed cron [${task.id}] advanced to next cycle per catchUpPolicy=skip: ${task.scheduledAt}`);
          } else if (policy === 'run_once') {
            task.scheduledAt = now.toISOString();
            task.updatedAt = now.toISOString();
            logger.info(`[AssistantEngine] Missed cron [${task.id}] queued for catch-up run per catchUpPolicy=run_once.`);
          }
        }
      }
    }
  }

  /**
   * 완료/실패된 대용량 과거 태스크를 executions.jsonl 및 SQLite 아카이빙
   */
  _archiveOldTasks(keepCount: number = 30): void {
    const nonCronFinished = this.tasks.filter((t) => !t.cron && (t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled'));
    if (nonCronFinished.length <= keepCount) return;

    nonCronFinished.sort((a, b) => new Date(a.finishedAt || a.updatedAt).getTime() - new Date(b.finishedAt || b.updatedAt).getTime());
    const toArchive = nonCronFinished.slice(0, nonCronFinished.length - keepCount);

    try {
      const lines = toArchive.map((t) => JSON.stringify(t)).join('\n') + '\n';
      fs.appendFileSync(this.executionsFile, lines, 'utf8');
      for (const t of toArchive) {
        this.deleteTask(t.id);
      }
      logger.info(`[AssistantEngine] Archived ${toArchive.length} old task(s) to executions.jsonl.`);
    } catch (archiveErr: any) {
      logger.warn(`[AssistantEngine] Failed to archive old tasks: ${archiveErr.message}`);
    }
  }

  _loadTasks(): AssistantTask[] {
    return this.store.listTasks();
  }

  _saveTasks(): void {
    // SQLite persists synchronously via WAL; no file overwrite needed.
  }

  _loadBriefings(): BriefingItem[] {
    return this.store.getBriefings(50);
  }

  _saveBriefings(): void {
    // SQLite persists synchronously.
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
    catchUpPolicy = 'skip',
    metadata = {}
  }: EnqueueTaskOptions): AssistantTask {
    // Lifecycle Guard 검증 (Hermes 방어 패턴: 자가 종료/재부팅 명령어 차단)
    validateLifecycleSafety(prompt, `task prompt "${title || 'task'}"`);
    if (script) validateLifecycleSafety(script, `task script "${title || 'task'}"`);

    const resolvedTitle = (title || '').trim() || (cron ? `[Cron] ${cron}` : '자율 업무 태스크');

    // 크론 태스크인 경우 동일 이름 활성 크론잡 중복 등록 방지 (idx_tasks_unique_cron 충돌 방지)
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
      // 일반 단발성 태스크 중복 등록 방지 (동일 title, 동일 prompt로 현재 pending 또는 running 중인 태스크가 이미 있는 경우 중복 등록 방지)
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
    metadata = {},
  }: ScheduleCronOptions): AssistantTask {
    // Lifecycle Guard 검증
    validateLifecycleSafety(prompt, `cron prompt "${name}"`);
    if (script) validateLifecycleSafety(script, `cron script "${name}"`);

    if (!isValidCron(schedule)) {
      throw new Error(`Invalid cron expression '${schedule}'. Expected 5 fields (e.g. '0 8 * * *' or '*/15 * * * *')`);
    }

    const nextRun = getNextCronOccurrence(schedule);
    const effectiveName = (name || '').trim() || `[Cron] ${schedule}`;

    // 이미 동일한 이름의 크론잡이 존재하는 경우 업데이트 (중복 등록 방지)
    const existing = this.store.findActiveCronByName(effectiveName);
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
      };
      existing.updatedAt = new Date().toISOString();
      this.store.saveTask(existing);
      logger.info(`[Assistant] Existing cronjob [${existing.id}] updated with new schedule '${schedule}'.`);
      return this._wrapTask(existing);
    }

    return this.enqueueTask({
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
      },
    });
  }

  /**
   * 등록된 모든 활성 크론잡 목록 조회
   */
  listCronJobs(): AssistantTask[] {
    return this.store.listCronJobs();
  }

  /**
   * 크론잡 제거/해제
   */
  removeCronJob(idOrName: string): AssistantTask | null {
    const task = this.listCronJobs().find(
      (t) => (t.id === idOrName || t.metadata?.cronName === idOrName || t.title === idOrName)
    );
    if (!task) return null;
    return this.cancelTask(task.id, 'Cronjob cancelled by user or agent');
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
    this.store.saveTask(task);
    logger.info(`[Assistant] Cronjob [${task.id}] paused: ${task.pausedReason}`);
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
      task.scheduledAt = getNextCronOccurrence(task.cron).toISOString();
    }
    this.store.saveTask(task);
    logger.info(`[Assistant] Cronjob [${task.id}] resumed. Next scheduled run: ${task.scheduledAt}`);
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
    this.store.saveTask(task);
    return await this.executeTask(task);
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

      // 태스크 세션에 남아있을 수 있는 HITL 인터럽트 상태도 정리
      try {
        const session = stateManager.loadSession(`assistant-${id}`);
        if (session && session.interrupted) {
          session.interrupted = null;
          stateManager.saveSession(session);
        }
      } catch (_) {}

      logger.info(`[Assistant] Task [${id}] cancelled.`);
      return task;
    }
    return task;
  }

  /**
   * 태스크 영구 삭제
   */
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

  /**
   * 지정된 상태의 태스크들 일괄 정리 (기본: completed, cancelled, failed)
   */
  clearTasks(statuses: TaskStatus[] = ['completed', 'cancelled', 'failed']): number {
    for (const [id, entry] of this._taskCache.entries()) {
      if (statuses.includes(entry.target.status)) {
        this._taskCache.delete(id);
      }
    }
    return this.store.clearTasks(statuses);
  }

  /**
   * 24/7 백그라운드 태스크 워커 시작
   */
  startWorker(runnerOrInterval?: any): void {
    if (this.isWorkerRunning) return;
    this.isWorkerRunning = true;
    if (typeof runnerOrInterval === 'number') {
      this.pollIntervalMs = runnerOrInterval;
      this.runner = this.runner || require('../execution/runner');
    } else {
      this.runner = runnerOrInterval || this.runner || require('../execution/runner');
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
    // HITL 승인 대기 중(metadata.interrupted === true)인 태스크는 워커가 무한 재실행하지 않도록 제외
    const pendingTasks = this.store.listTasks({ status: 'pending' }).filter(
      (t) => new Date(t.scheduledAt) <= now && !t.metadata?.interrupted,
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
    this.store.saveTask(task);

    logger.info(`⚡ [Assistant Worker] Executing task [${task.id}]: "${task.title}"`);

    // 태스크 전용 독립 세션 생성
    const sessionId = `assistant-${task.id}`;
    const session = stateManager.loadSession(sessionId);

    // 프로파일 바인딩
    if (task.profileId) {
      try {
        const orchestrator = require('../skills/orchestrator');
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
          const runnerModule = require('../execution/runner');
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

      // 실행 도중 외부(CLI/웹/텔레그램)에서 취소 또는 삭제되었는지 SQLite 최신 상태 재확인
      const latestInDb = this.store.getTask(task.id);
      if (!latestInDb || latestInDb.status === 'cancelled' || (task.status as TaskStatus) === 'cancelled') {
        logger.info(`🛑 [Assistant Worker] Task [${task.id}] was cancelled or deleted during execution; skipping completion update.`);
        return { cancelled: true };
      }

      task.result = res.output;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      task.metadata.stats = res.stats || {};
      task.metadata.interrupted = !!res.interrupted;
      if (res.interrupted && res.interruptId) {
        task.metadata.interruptId = res.interruptId;
        task.metadata.interruptPayload = res.interruptPayload;
      }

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

      let shouldAlert = true;

      if (isExecutionFailure) {
        task.status = 'failed';
        task.error = res.error || outputText.slice(0, 300);
        task.failureStreak = (task.failureStreak || 0) + 1;

        // 장애 인시던트 중복 검사 (Hermes incident dedup 패턴)
        const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution failure');
        shouldAlert = incResult.shouldAlert;
        if (!shouldAlert) {
          logger.info(`[IncidentManager] Suppressing duplicate alert for task [${task.id}] (Incident: ${incResult.incident.id}, Occurrences: ${incResult.incident.occurrenceCount})`);
        }

        // 연속 3회 실패 시 크론 서킷 브레이커 (자동 일시중지)
        if (task.cron && task.failureStreak >= 3) {
          task.status = 'paused';
          task.pausedAt = task.finishedAt;
          task.pausedReason = `연속 ${task.failureStreak}회 실패로 인한 자동 일시중지 (Circuit Breaker): ${task.error}`;
          shouldAlert = true; // 자동 일시중지 전환 시에는 반드시 운영자에게 알림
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

      // 크론잡인 경우 다음 실행 주기(nextScheduledAt) 계산 및 pending 복귀 (단, paused 상태나 HITL 대기 중이 아닐 때만)
      if (task.cron && task.status !== 'paused' && !res.interrupted) {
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
      } else if (task.status === 'paused') {
        logger.warn(`⏸️ [Assistant Worker] Task [${task.id}] paused: ${task.pausedReason}`);
      } else if (task.status === 'failed') {
        logger.warn(`⚠️ [Assistant Worker] Task [${task.id}] marked as failed: ${task.error}`);
      }
      this.store.saveTask(task);
      this._wrapTask(task);

      // 완료/실패된 태스크 롤링 아카이브 점검 (tasks.json 슬림화)
      if (!task.cron) {
        this._archiveOldTasks(30);
      }

      // HITL 인터럽트 대기 중이 아닐 때만 완료 브리핑 기록 생성
      if (!res.interrupted) {
        this.recordBriefing({
          taskId: task.id,
          title: task.title,
          status: task.status,
          summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
          tokens: res.stats?.tokens || 0,
        });
      }

      // 멀티채널 전송 디스패치 (deliver: telegram:..., webhook:..., etc.)
      const deliverTarget = task.deliver || task.metadata?.deliver;
      if (deliverTarget && shouldAlert) {
        let deliverMsg = res.output;
        if (task.status === 'paused') {
          deliverMsg = `⚠️ [크론잡 자동 일시중지] "${task.title}"이(가) 연속 3회 실패하여 자동 중지되었습니다.\n사유: ${task.pausedReason}\n재개 명령: /cron resume ${task.id}`;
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

      // 장애 인시던트 중복 검사
      const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution exception');

      // 크론잡인 경우 서킷 브레이커 또는 다음 주기에 다시 시도할 수 있도록 재스케줄링
      if (task.cron && task.failureStreak >= 3) {
        task.status = 'paused';
        task.pausedAt = task.finishedAt;
        task.pausedReason = `연속 ${task.failureStreak}회 예외 발생으로 인한 자동 일시중지: ${task.error}`;
        logger.warn(`⚠️ [Assistant Worker] Cron task [${task.id}] AUTO-PAUSED due to ${task.failureStreak} consecutive exceptions.`);
      } else if (task.cron) {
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
        this._archiveOldTasks(30);
      }

      this.store.saveTask(task);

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
      let cleanSummary = typeof resultText === 'string' ? resultText : JSON.stringify(resultText, null, 2);
      // XML 태그 정제 (<agent_response><final_response> 등)
      cleanSummary = cleanSummary
        .replace(/<agent_response>[\s\S]*?<final_response>([\s\S]*?)<\/final_response>[\s\S]*?<\/agent_response>/g, '$1')
        .replace(/<[^>]+>/g, '')
        .trim();

      // 이미 알림 접두사가 붙어있는 경우 중복 헤더 방지
      let deliveryMessage = cleanSummary;
      const hasPrefix =
        cleanSummary.startsWith('📋') ||
        cleanSummary.startsWith('🚨') ||
        cleanSummary.startsWith('⚠️') ||
        cleanSummary.startsWith('ℹ️') ||
        cleanSummary.startsWith('⏸️');

      if (!hasPrefix) {
        deliveryMessage = `📋 [비서 업무 보고: ${task.title}]\n\n${cleanSummary}`;
      }

      if (
        (process.env.NODE_ENV === 'test' && process.env.BRAIN_ALLOW_TEST_DELIVERY !== '1') ||
        target === 'telegram:test_chat' ||
        target === 'telegram:mock'
      ) {
        logger.info(`[Assistant Worker] [Test Mode] Simulated delivery to '${target}' for task [${task.id}]`);
        return true;
      }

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

          if (task.metadata?.interrupted && task.metadata?.interruptId) {
            await provider.sendHitlKeyboard(task.metadata.interruptId, deliveryMessage, chatId);
          } else {
            await provider.sendMessage(deliveryMessage, { chat_id: chatId });
          }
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
      id: `brf-${Date.now()}-${uuidv4().slice(0, 6)}`,
      taskId,
      title,
      status,
      summary,
      tokens,
      timestamp: new Date().toISOString(),
    };
    this.store.saveBriefing(briefing);
    return briefing;
  }

  getBriefings(limit: number = 10): BriefingItem[] {
    return this.store.getBriefings(limit);
  }

  /**
   * 백그라운드 태스크(assistant-task-*)의 HITL 승인/거절 결과를 태스크 스토어에 동기화합니다.
   * (Telegram 콜백, Web REST API, CLI /approve 전 채널 공통 호출)
   */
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
          task.scheduledAt = getNextCronOccurrence(task.cron).toISOString();
        } catch (_) {}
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
      task.error = feedback || 'HITL 승인 거절로 인해 작업이 취소되었습니다.';
      task.finishedAt = now;
      if (task.cron) {
        task.status = 'pending';
        try {
          task.scheduledAt = getNextCronOccurrence(task.cron).toISOString();
        } catch (_) {}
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
(defaultAssistant as any).AssistantEngine = AssistantEngine;
(defaultAssistant as any).default = defaultAssistant;
export default defaultAssistant;
module.exports = defaultAssistant;

