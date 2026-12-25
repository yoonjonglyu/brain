// src/server/agent-backend/queue/job-worker.ts
// Worker Pool for Executing Asynchronous Agent Jobs with Streaming & HITL Handling

import { JobQueue } from './job-queue.js';
import { TenantStore } from '../tenant/tenant-store.js';
import runner from '../../../core/engine/runner.js';
import { withExplicitModelOverride } from '../../../core/engine/adaptive-execution.js';
import stateManager from '../../../infra/state/index.js';
import budgetManager from '../../../core/context/budget.js';
import config from '../../../infra/config/index.js';
import logger from '../../../infra/log/index.js';
import modelManager from '../../../models/index.js';
import { resolveHistoryLimit } from '../../../modules/character/index.js';
import type { AgentJob } from '../types.js';

export class JobWorkerPool {
  private static instance: JobWorkerPool | null = null;

  public static getInstance(queue?: JobQueue, tenantStore?: TenantStore): JobWorkerPool {
    if (!JobWorkerPool.instance) {
      JobWorkerPool.instance = new JobWorkerPool(queue, tenantStore);
    }
    return JobWorkerPool.instance;
  }

  private queue: JobQueue;
  private tenantStore: TenantStore;
  private maxConcurrent: number;
  private pollIntervalMs: number;
  private runningJobs: Set<string> = new Set();
  private pendingResumes: Map<string, { interruptId: string; approved: boolean; feedback?: string; scope?: 'once' | 'session' | 'always' }> = new Map();
  private isProcessing: boolean = false;
  private isStopped: boolean = false;
  private pollInterval: NodeJS.Timeout | null = null;

  constructor(queue?: JobQueue, tenantStore?: TenantStore, maxConcurrent?: number) {
    this.queue = queue || JobQueue.getInstance();
    this.tenantStore = tenantStore || TenantStore.getInstance();
    this.maxConcurrent = maxConcurrent ?? config.get('agentBackend.maxConcurrentJobs', 5);
    this.pollIntervalMs = config.get('agentBackend.pollIntervalMs', 2000);

    this.queue.on('job:enqueued', () => {
      this.triggerProcessing();
    });
  }

  public start(): void {
    this.isStopped = false;
    this.pollInterval = setInterval(() => {
      this.triggerProcessing();
    }, this.pollIntervalMs);
    this.pollInterval.unref?.();
    this.triggerProcessing();
  }

  public stop(): void {
    this.isStopped = true;
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  public triggerProcessing(): void {
    if (this.isProcessing || this.isStopped) return;
    this.isProcessing = true;

    try {
      while (this.runningJobs.size < this.maxConcurrent) {
        const queuedJobs = this.queue.listJobs({ status: 'queued', limit: 1 });
        if (!queuedJobs || queuedJobs.length === 0) break;

        const nextJob = queuedJobs[0];
        this.runningJobs.add(nextJob.id);
        this.executeJob(nextJob).finally(() => {
          this.runningJobs.delete(nextJob.id);
          this.triggerProcessing();
        });
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private _isCancelledInStore(jobId: string): boolean {
    const latest = this.queue.getJob(jobId);
    return !latest || latest.status === 'cancelled';
  }

  private async executeJob(job: AgentJob): Promise<void> {
    if (this._isCancelledInStore(job.id)) {
      return;
    }

    const now = new Date().toISOString();
    job.status = 'running';
    job.startedAt = now;
    job.progress = {
      iteration: 0,
      phase: 'starting',
      lastUpdate: now,
    };
    this.queue.updateJob(job);
    this.queue.emitEvent(job.id, 'job:started', { jobId: job.id, startedAt: now });

    try {
      const session = stateManager.loadSession(job.sessionId);
      if (!session.context) session.context = {};
      if (job.profileId && session.profile?.profileId !== job.profileId) {
        runner.switchProfile(session, job.profileId);
      }

      const prevModel = session.context.model;
      const prevActiveModel = session.context.activeModel;
      const prevMgrActive = modelManager.getActiveModelId();
      const jobModel = typeof job.metadata?.model === 'string' ? job.metadata.model.trim() : '';
      if (jobModel && modelManager.models.has(jobModel)) {
        modelManager.setActiveModel(jobModel);
        session.context.model = jobModel;
        session.context.activeModel = jobModel;
      }
      if (Array.isArray(job.metadata?.images) && job.metadata.images.length > 0) {
        session.context._pendingVisionImages = job.metadata.images;
      }

      // Compact context budget before turn
      const WINDOW_SIZE = resolveHistoryLimit(session.profile);
      budgetManager.compactSessionHistory(session, WINDOW_SIZE);
      const prevHistory = (session.history || []).slice(-WINDOW_SIZE);

      // Progress listener emitting fine-grained real-time events
      const onProgress = (event: any) => {
        if (!event || this._isCancelledInStore(job.id)) return;
        const ts = new Date().toISOString();

        if (event.type === 'thinking' || event.thought) {
          job.progress.thought = event.thought || event.delta || '';
          job.progress.phase = 'thinking';
          this.queue.emitEvent(job.id, 'job:thought', { thought: job.progress.thought });
        } else if (event.type === 'tool_call' || event.tool) {
          job.progress.toolCall = {
            tool: event.tool || event.name,
            args: event.args || {},
          };
          job.progress.phase = `tool:${event.tool || event.name}`;
          this.queue.emitEvent(job.id, 'job:tool_call', job.progress.toolCall);
        } else if (event.type === 'tool_result') {
          job.progress.toolResult = {
            tool: event.tool || event.name,
            summary: event.summary || (typeof event.result === 'string' ? event.result.slice(0, 200) : 'Done'),
            success: event.success !== false,
          };
          job.progress.phase = 'tool_result';
          this.queue.emitEvent(job.id, 'job:tool_result', job.progress.toolResult);
        }

        job.progress.iteration = event.iteration || job.progress.iteration || 1;
        job.progress.lastUpdate = ts;
        this.queue.updateJob(job);
      };

      const pendingResume = this.pendingResumes.get(job.id);
      if (pendingResume) {
        this.pendingResumes.delete(job.id);
      }

      // Execute or resume through standard BrainRunner
      let result: any;
      try {
        result = await withExplicitModelOverride(Boolean(jobModel && modelManager.models.has(jobModel)), () => pendingResume
          ? runner.resume(
              session,
              pendingResume.interruptId,
              pendingResume.approved,
              pendingResume.feedback || '',
              pendingResume.scope
            )
          : runner.run(session, job.prompt, prevHistory, onProgress));
      } finally {
        delete session.context._pendingVisionImages;
        if (jobModel && modelManager.models.has(jobModel)) {
          session.context.model = prevModel;
          session.context.activeModel = prevActiveModel;
          modelManager.setActiveModel(prevMgrActive);
        }
      }
      stateManager.saveSession(session);

      // Preserve cancelled state if cancelJob() was called during execution, preventing completion/interrupt overwrite races
      if (this._isCancelledInStore(job.id)) {
        logger.info(`[JobWorkerPool] Job ${job.id} was cancelled during execution; preserving cancelled state.`);
        return;
      }

      if (result.interrupted) {
        // HITL Tier 4 Approval requested
        job.status = 'awaiting_approval';
        job.interrupt = {
          interruptId: result.interruptId || session.interruptId || 'interrupt_pending',
          payload: (result as any).interruptPayload || (result as any).interrupt || {},
          output: result.output,
          requiresConfirmation: true,
          timestamp: new Date().toISOString(),
        };
        this.queue.updateJob(job);
        this.queue.emitEvent(job.id, 'job:approval_required', {
          jobId: job.id,
          interrupt: job.interrupt,
        });
        return;
      }

      // Completed successfully
      const finishedAt = new Date().toISOString();
      job.status = 'completed';
      job.finishedAt = finishedAt;
      job.result = {
        output: result.output || '',
        ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
        stats: {
          iterations: (result.stats as any)?.iterations || 1,
          apiCalls: result.stats?.apiCalls || 1,
          tokens: result.stats?.tokens || 0,
          durationMs: result.stats?.durationMs || (Date.now() - new Date(job.startedAt!).getTime()),
        },
      };

      // Record token consumption
      if (result.stats?.tokens) {
        this.tenantStore.updateTenantQuotas(job.tenantId, result.stats.tokens);
      }

      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:completed', {
        jobId: job.id,
        result: job.result,
        finishedAt,
      });
    } catch (err: any) {
      if (this._isCancelledInStore(job.id)) {
        logger.info(`[JobWorkerPool] Cancelled job ${job.id} exited with error ignored: ${err.message}`);
        return;
      }
      logger.error(`[JobWorkerPool] Error executing job ${job.id}: ${err.message}`, { error: err });
      const finishedAt = new Date().toISOString();
      job.status = 'failed';
      job.finishedAt = finishedAt;
      job.result = {
        output: '',
        error: err.message,
      };
      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:failed', {
        jobId: job.id,
        error: err.message,
        finishedAt,
      });
    }
  }

  public async approveJob(
    jobId: string,
    interruptId: string,
    scope?: 'once' | 'session' | 'always',
    feedback?: string
  ): Promise<boolean> {
    const job = this.queue.getJob(jobId);
    if (!job || job.status !== 'awaiting_approval') return false;
    if (interruptId && interruptId !== 'default' && job.interrupt?.interruptId && job.interrupt.interruptId !== interruptId) {
      return false;
    }

    try {
      const effectiveInterruptId = job.interrupt?.interruptId || interruptId;
      this.pendingResumes.set(jobId, {
        interruptId: effectiveInterruptId,
        approved: true,
        feedback,
        scope,
      });

      job.status = 'queued';
      job.interrupt = null;
      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:resumed', { jobId, interruptId: effectiveInterruptId, approved: true });
      this.triggerProcessing();
      return true;
    } catch (e) {
      return false;
    }
  }

  public async rejectJob(jobId: string, interruptId: string, reason: string = 'User rejected action'): Promise<boolean> {
    const job = this.queue.getJob(jobId);
    if (!job || job.status !== 'awaiting_approval') return false;
    if (interruptId && interruptId !== 'default' && job.interrupt?.interruptId && job.interrupt.interruptId !== interruptId) {
      return false;
    }

    try {
      this.pendingResumes.delete(jobId);
      const session = stateManager.loadSession(job.sessionId);
      const effectiveInterruptId = job.interrupt?.interruptId || interruptId;
      if (session.interrupted && typeof runner.resume === 'function') {
        await runner.resume(session, effectiveInterruptId, false, reason);
      } else {
        session.interrupted = false;
        session.interruptId = null;
        stateManager.saveSession(session);
      }

      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      job.result = {
        output: `Action rejected: ${reason}`,
        error: reason,
      };
      job.interrupt = null;
      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:cancelled', { jobId, interruptId, reason });
      return true;
    } catch (e) {
      return false;
    }
  }
}

export default JobWorkerPool;
