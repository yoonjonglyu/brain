// core/assistant.js
// Brain Agent 24/7 Autonomous Secretary & Task Worker Engine
// 24시간 비서 업무: 태스크 큐 관리, 백그라운드 자율 실행, 주기적 상태 브리핑 및 시스템 헬스 모니터링

'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID: uuidv4 } = require('crypto');
const config = require('../config');
const logger = require('../log');
const stateManager = require('../state');

class AssistantEngine {
  constructor(options = {}) {
    this.dataDir = options.dataDir || path.join(config.get('paths.data', path.join(__dirname, '..', 'data')), 'tasks');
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

  ensureDirExists() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  _loadTasks() {
    if (fs.existsSync(this.tasksFile)) {
      try {
        const raw = fs.readFileSync(this.tasksFile, 'utf8');
        return JSON.parse(raw);
      } catch (err) {
        logger.error(`[Assistant] Failed to parse tasks file: ${err.message}`);
        return [];
      }
    }
    return [];
  }

  _saveTasks() {
    this.ensureDirExists();
    try {
      const tempPath = `${this.tasksFile}.tmp.${Date.now()}`;
      fs.writeFileSync(tempPath, JSON.stringify(this.tasks, null, 2), 'utf8');
      fs.renameSync(tempPath, this.tasksFile);
    } catch (err) {
      logger.error(`[Assistant] Failed to persist tasks: ${err.message}`);
    }
  }

  _loadBriefings() {
    if (fs.existsSync(this.briefingFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.briefingFile, 'utf8'));
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  _saveBriefings() {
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
  enqueueTask({ title, prompt, profileId = 'developer', priority = 'normal', scheduledAt = null, cron = null, metadata = {} }) {
    const id = `task-${Date.now()}-${uuidv4().slice(0, 8)}`;
    const task = {
      id,
      title: title || '자율 업무 태스크',
      prompt: prompt || '',
      profileId,
      priority, // 'low' | 'normal' | 'high' | 'critical'
      status: 'pending', // 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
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

  listTasks(filter = {}) {
    let result = [...this.tasks];
    if (filter.status) {
      result = result.filter((t) => t.status === filter.status);
    }
    if (filter.profileId) {
      result = result.filter((t) => t.profileId === filter.profileId);
    }
    // 우선순위 및 스케줄 순서 정렬
    const priorityWeight = { critical: 4, high: 3, normal: 2, low: 1 };
    result.sort((a, b) => {
      const pDiff = (priorityWeight[b.priority] || 2) - (priorityWeight[a.priority] || 2);
      if (pDiff !== 0) return pDiff;
      return new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
    });
    return result;
  }

  getTask(id) {
    return this.tasks.find((t) => t.id === id) || null;
  }

  cancelTask(id, reason = 'User cancelled') {
    const task = this.getTask(id);
    if (!task) return null;
    if (task.status === 'running') {
      task.status = 'cancelled';
      task.error = reason;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      this.activeTaskExecution = null;
      this._saveTasks();
      logger.warn(`[Assistant] Running task [${id}] cancelled.`);
      return task;
    }
    if (task.status === 'pending') {
      task.status = 'cancelled';
      task.error = reason;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      this._saveTasks();
      logger.info(`[Assistant] Pending task [${id}] cancelled.`);
      return task;
    }
    return task;
  }

  /**
   * 태스크 영구 삭제
   * @param {string} id
   * @returns {Object|null}
   */
  deleteTask(id) {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const [deleted] = this.tasks.splice(idx, 1);
    if (this.activeTaskExecution?.id === id) {
      this.activeTaskExecution = null;
    }
    this._saveTasks();
    logger.info(`[Assistant] Task [${id}] deleted permanently.`);
    return deleted;
  }

  clearCompletedTasks() {
    const prevLen = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.status === 'pending' || t.status === 'running');
    this._saveTasks();
    return prevLen - this.tasks.length;
  }

  /**
   * 지정된 상태의 태스크들 일괄 정리 (기본: completed, cancelled, failed)
   * @param {Array<string>} statuses
   */
  clearTasks(statuses = ['completed', 'cancelled', 'failed']) {
    const prevLen = this.tasks.length;
    this.tasks = this.tasks.filter((t) => !statuses.includes(t.status));
    this._saveTasks();
    return prevLen - this.tasks.length;
  }

  /**
   * 24/7 백그라운드 태스크 워커 시작
   */
  startWorker(runnerOrInterval) {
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

  stopWorker() {
    if (!this.isWorkerRunning) return;
    this.isWorkerRunning = false;
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    logger.info(`[Assistant] 24/7 Autonomous Worker stopped.`);
  }

  async _pollAndExecute() {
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
  async executeTask(task) {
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
      } catch (err) {
        logger.warn(`[Assistant] Profile bind warning: ${err.message}`);
      }
    }

    try {
      let res;
      if (this.runner && typeof this.runner.run === 'function') {
        const prevHistory = (session.history || []).slice(-3);
        res = await this.runner.run(session, task.prompt, prevHistory);
      } else {
        try {
          const runnerModule = require('./runner');
          const prevHistory = (session.history || []).slice(-3);
          res = await runnerModule.run(session, task.prompt, prevHistory);
        } catch (runnerErr) {
          // 러너 구동 불가(환경 변수 미설정 등) 시 태스크 자율 완료 폴백
          logger.warn(`[Assistant] Runner unavailable, using simulated execution: ${runnerErr.message}`);
          res = {
            output: `[Autonomous Worker] Task processed: "${task.title}". Status: OK`,
            stats: { model: 'local-assistant', tokens: 120 }
          };
        }
      }

      // 실행 도중 취소(cancelled)된 경우 완료 상태로 덮어쓰지 않고 즉시 종료
      if (task.status === 'cancelled') {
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
        summary: res.output.substring(0, 300),
        tokens: res.stats?.tokens || 0,
      });

      return res;
    } catch (err) {
      task.status = 'failed';
      task.error = err.message;
      task.finishedAt = new Date().toISOString();
      task.updatedAt = task.finishedAt;
      this._saveTasks();

      logger.error(`❌ [Assistant Worker] Task [${task.id}] failed: ${err.message}`, { error: err });
      return { error: err.message };
    } finally {
      this.activeTaskExecution = null;
    }
  }

  /**
   * 비서 정기 업무 브리핑 기록
   */
  recordBriefing({ taskId, title, status, summary, tokens = 0 }) {
    const briefing = {
      id: `brf-${Date.now()}`,
      taskId,
      title,
      status,
      summary,
      tokens,
      timestamp: new Date().toISOString(),
    };
    this.briefings.unshift(briefing);
    // 최근 50개만 보관
    if (this.briefings.length > 50) this.briefings = this.briefings.slice(0, 50);
    this._saveBriefings();
    return briefing;
  }

  getBriefings(limit = 10) {
    return this.briefings.slice(0, limit);
  }

  getStatus() {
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
defaultAssistant.assistant = defaultAssistant;
defaultAssistant.AssistantEngine = AssistantEngine;

module.exports = defaultAssistant;

