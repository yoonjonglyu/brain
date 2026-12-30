// apps/agent-backend/src/queue/job-worker.ts
// Worker Pool for Executing Asynchronous Agent Jobs via injectable JobExecutor

import { JobQueue } from './job-queue.js';
import { TenantStore } from '../tenant/tenant-store.js';
import { InProcessBrainJobExecutor, type JobExecutor, type JobResumeOptions } from './job-executor.js';
import type { AgentJob } from '../types.js';

export class JobWorkerPool {
  private static instance: JobWorkerPool | null = null;

  public static getInstance(
    queue?: JobQueue,
    tenantStore?: TenantStore,
    maxConcurrent?: number,
    executor?: JobExecutor
  ): JobWorkerPool {
    if (!JobWorkerPool.instance) {
      JobWorkerPool.instance = new JobWorkerPool(queue, tenantStore, maxConcurrent, executor);
    }
    return JobWorkerPool.instance;
  }

  private queue: JobQueue;
  private tenantStore: TenantStore;
  private executor: JobExecutor;
  private maxConcurrent: number;
  private pollIntervalMs: number;
  private runningJobs: Set<string> = new Set();
  private pendingResumes: Map<string, JobResumeOptions> = new Map();
  private isProcessing: boolean = false;
  private isStopped: boolean = false;
  private pollInterval: NodeJS.Timeout | null = null;

  constructor(
    queue?: JobQueue,
    tenantStore?: TenantStore,
    maxConcurrent?: number,
    executor?: JobExecutor
  ) {
    this.queue = queue || JobQueue.getInstance();
    this.tenantStore = tenantStore || TenantStore.getInstance();
    this.executor = executor || new InProcessBrainJobExecutor();
    this.maxConcurrent = maxConcurrent ?? (Number(process.env.AGENT_BACKEND_MAX_CONCURRENT) || 5);
    this.pollIntervalMs = Number(process.env.AGENT_BACKEND_POLL_MS) || 2000;

    this.queue.on('job:enqueued', () => {
      this.triggerProcessing();
    });
  }

  public setExecutor(executor: JobExecutor): void {
    this.executor = executor;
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

  private workerId: string = `worker_${process.pid}_${Math.random().toString(36).slice(2, 10)}`;

  public triggerProcessing(): void {
    if (this.isProcessing || this.isStopped) return;
    this.isProcessing = true;

    try {
      while (this.runningJobs.size < this.maxConcurrent) {
        const nextJob =
          typeof (this.queue as any).claimNextQueuedJob === 'function'
            ? (this.queue as any).claimNextQueuedJob(this.workerId)
            : this.queue.listJobs({ status: 'queued', limit: 1 })?.[0] || null;
        if (!nextJob) break;
        if (this.runningJobs.has(nextJob.id)) break;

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

    const now = job.startedAt || new Date().toISOString();
    if (job.status !== 'running') {
      job.status = 'running';
      job.startedAt = now;
      job.progress = {
        iteration: 0,
        phase: 'starting',
        lastUpdate: now,
      };
      this.queue.updateJob(job);
    }
    this.queue.emitEvent(job.id, 'job:started', { jobId: job.id, startedAt: now });

    try {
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

      const inMemoryResume = this.pendingResumes.get(job.id);
      if (inMemoryResume) {
        this.pendingResumes.delete(job.id);
      }
      const persistedResume = job.metadata?.pendingResume as JobResumeOptions | undefined;
      const pendingResume: JobResumeOptions | undefined = inMemoryResume || persistedResume;
      if (persistedResume && job.metadata) {
        delete job.metadata.pendingResume;
        job.metadata.lastConsumedResumeInterruptId = persistedResume.interruptId;
        this.queue.updateJob(job);
      }

      const result = await this.executor.execute(job, {
        resume: pendingResume,
        onProgress,
      });

      if (this._isCancelledInStore(job.id)) {
        return;
      }

      if (result.interrupted) {
        job.status = 'awaiting_approval';
        job.interrupt = {
          interruptId: result.interruptId || 'interrupt_pending',
          payload: result.interruptPayload || {},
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

      const finishedAt = new Date().toISOString();
      const computedStats = {
        iterations: result.stats?.iterations ?? 0,
        apiCalls: result.stats?.apiCalls ?? 0,
        tokens: result.stats?.tokens ?? 0,
        durationMs: result.stats?.durationMs ?? (Date.now() - new Date(job.startedAt!).getTime()),
      };

      const hasFailure = Boolean(
        result.error ||
        result.isAborted ||
        result.isLoopBreaker ||
        result.limitReached ||
        result.isSafetyRefusal
      );

      if (result.stats?.tokens) {
        this.tenantStore.updateTenantQuotas(job.tenantId, result.stats.tokens);
      }

      if (hasFailure) {
        const failureReason =
          result.error ||
          (result.isAborted
            ? 'Execution aborted'
            : result.isLoopBreaker
              ? 'Execution stopped by loop breaker'
              : result.limitReached
                ? 'Execution reached maximum iteration limit'
                : 'Execution refused by safety policy');
        job.status = 'failed';
        job.finishedAt = finishedAt;
        job.result = {
          output: result.output || '',
          error: failureReason,
          ...(Array.isArray(result.attachments) ? { attachments: result.attachments } : {}),
          stats: computedStats,
        };
        this.queue.updateJob(job);
        this.queue.emitEvent(job.id, 'job:failed', {
          jobId: job.id,
          error: failureReason,
          result: job.result,
          finishedAt,
        });
        return;
      }

      job.status = 'completed';
      job.finishedAt = finishedAt;
      job.result = {
        output: result.output || '',
        ...(Array.isArray(result.attachments) ? { attachments: result.attachments } : {}),
        stats: computedStats,
      };

      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:completed', {
        jobId: job.id,
        result: job.result,
        finishedAt,
      });
    } catch (err: any) {
      if (this._isCancelledInStore(job.id)) {
        return;
      }
      const finishedAt = new Date().toISOString();
      job.status = 'failed';
      job.finishedAt = finishedAt;
      job.result = {
        output: '',
        error: err?.message || String(err),
      };
      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:failed', {
        jobId: job.id,
        error: err?.message || String(err),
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
      const resumePayload: JobResumeOptions = {
        interruptId: effectiveInterruptId,
        approved: true,
        feedback,
        scope,
      };
      this.pendingResumes.set(jobId, resumePayload);

      job.status = 'queued';
      job.interrupt = null;
      job.metadata = {
        ...(job.metadata || {}),
        pendingResume: {
          ...resumePayload,
          approvedAt: new Date().toISOString(),
        },
      };
      this.queue.updateJob(job);
      this.queue.emitEvent(job.id, 'job:resumed', { jobId, interruptId: effectiveInterruptId, approved: true });
      this.triggerProcessing();
      return true;
    } catch {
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
      if (job.metadata?.pendingResume) {
        delete job.metadata.pendingResume;
      }
      const effectiveInterruptId = job.interrupt?.interruptId || interruptId;
      try {
        await this.executor.execute(job, {
          resume: {
            interruptId: effectiveInterruptId,
            approved: false,
            feedback: reason,
          },
        });
      } catch (syncErr: any) {
        // Upstream session may already be unavailable; preserve sync error for auditability while cancelling locally
        job.metadata = {
          ...(job.metadata || {}),
          rejectSyncError: syncErr?.message || String(syncErr),
        };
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
    } catch {
      return false;
    }
  }
}

export default JobWorkerPool;
