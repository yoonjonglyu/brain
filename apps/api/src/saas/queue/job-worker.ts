import crypto from 'crypto';
import { JobQueue } from './job-queue.js';
import { TenantStore } from '../tenant/tenant-store.js';
import { InProcessBrainJobExecutor, RemoteOutcomeUnknown, RemoteRejectedBeforeExecution, type JobExecutor, type JobResumeOptions } from './job-executor.js';
import type { AgentJob, JobEvent } from '../types.js';
import type { ApprovalIntent } from './job-store.js';

type ActiveClaim = { claim: AgentJob; controller: AbortController; heartbeat: NodeJS.Timeout | null };

export class JobWorkerPool {
  private static instance: JobWorkerPool | null = null;
  public static getInstance(queue?: JobQueue, tenantStore?: TenantStore, maxConcurrent?: number, executor?: JobExecutor): JobWorkerPool {
    if (!JobWorkerPool.instance) JobWorkerPool.instance = new JobWorkerPool(queue, tenantStore, maxConcurrent, executor);
    return JobWorkerPool.instance;
  }

  private queue: JobQueue;
  private tenantStore: TenantStore;
  private executor: JobExecutor;
  private maxConcurrent: number;
  private pollIntervalMs: number;
  private leaseMs: number;
  private runningJobs = new Map<string, ActiveClaim>();
  private isProcessing = false;
  private isStopped = false;
  private pollInterval: NodeJS.Timeout | null = null;
  private readonly workerId = `worker_${process.pid}_${crypto.randomUUID()}`;

  constructor(queue?: JobQueue, tenantStore?: TenantStore, maxConcurrent?: number, executor?: JobExecutor) {
    this.queue = queue || JobQueue.getInstance();
    this.tenantStore = tenantStore || TenantStore.getInstance();
    this.executor = executor || new InProcessBrainJobExecutor();
    this.maxConcurrent = maxConcurrent ?? (Number(process.env.AGENT_BACKEND_MAX_CONCURRENT) || 5);
    this.pollIntervalMs = Math.max(100, Number(process.env.AGENT_BACKEND_POLL_MS) || 2000);
    this.leaseMs = Math.max(5_000, Number(process.env.AGENT_BACKEND_LEASE_MS) || 60_000);
    this.queue.on('job:enqueued', () => this.triggerProcessing());
    this.queue.on('job:cancel-requested', ({ jobId, generation, reason }) => {
      const active = this.runningJobs.get(jobId);
      if (active && active.claim.metadata?.claimGeneration === generation) {
        active.controller.abort(new Error(String(reason || 'Job cancellation requested')));
      }
    });
  }

  public setExecutor(executor: JobExecutor): void { this.executor = executor; }

  public start(): void {
    if (this.pollInterval) return;
    this.isStopped = false;
    this.pollInterval = setInterval(() => this.triggerProcessing(), this.pollIntervalMs);
    this.pollInterval.unref?.();
    this.triggerProcessing();
  }

  public stop(): void {
    this.isStopped = true;
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    for (const active of this.runningJobs.values()) {
      if (active.heartbeat) clearInterval(active.heartbeat);
      active.heartbeat = null;
      // Stopping a worker cannot prove tool execution was rolled back.
      try { this.queue.abandonClaim(active.claim, 'Worker stopped; external execution outcome is unknown.'); }
      catch { /* Lease expiry will reconcile an unavailable DB. */ }
      active.controller.abort(new Error('Job worker stopped'));
    }
  }

  public triggerProcessing(): void {
    if (this.isProcessing || this.isStopped) return;
    this.isProcessing = true;
    try {
      this.queue.recoverStaleJobs();
      while (this.runningJobs.size < this.maxConcurrent) {
        const next = this.queue.claimNextQueuedJob(this.workerId, this.leaseMs);
        if (!next) break;
        this.executeJob(next).catch(() => {
          // A DB exception cannot be treated as successful completion; lease recovery will
          // reconcile it without replaying the operation.
        }).finally(() => this.triggerProcessing());
      }
    } catch {
      // Transient SQLite busy/shutdown: wait for polling; never run a job without its claim.
    } finally {
      this.isProcessing = false;
    }
  }

  private async executeJob(claim: AgentJob): Promise<void> {
    if (this.runningJobs.has(claim.id) || !this.queue.renewClaim(claim, this.leaseMs)) return;
    const controller = new AbortController();
    const active: ActiveClaim = { claim, controller, heartbeat: null };
    this.runningJobs.set(claim.id, active);
    const heartbeat = () => {
      if (controller.signal.aborted) return;
      try {
        if (this.queue.renewClaim(claim, this.leaseMs)) return;
      } catch { /* Fail closed if ownership cannot be renewed. */ }
      controller.abort(new Error('Job lease lost or cancelled'));
    };
    active.heartbeat = setInterval(heartbeat, Math.min(this.pollIntervalMs, this.leaseMs / 3));
    active.heartbeat.unref?.();

    const emit = (type: JobEvent['type'], payload: any) => this.queue.emitEvent(claim.id, type, payload);
    const mutate = (fn: (latest: AgentJob) => AgentJob | null): AgentJob | null => {
      if (controller.signal.aborted) return null;
      return this.queue.mutateClaim(claim, fn);
    };
    const failLease = () => controller.abort(new Error('Job state changed before persistence'));
    const onProgress = (event: any) => {
      if (!event || controller.signal.aborted) return;
      let type: JobEvent['type'] | undefined;
      let payload: any;
      const saved = mutate(latest => {
        const progress = { ...latest.progress, lastUpdate: new Date().toISOString(),
          iteration: event.iteration || latest.progress.iteration || 1 };
        if (event.type === 'thinking' || event.thought) {
          progress.thought = event.thought || event.delta || '';
          progress.phase = 'thinking';
          type = 'job:thought'; payload = { thought: progress.thought };
        } else if (event.type === 'tool_result') {
          progress.toolResult = { tool: event.tool || event.name,
            summary: event.summary || (typeof event.result === 'string' ? event.result.slice(0, 200) : 'Done'),
            success: event.success !== false };
          progress.phase = 'tool_result';
          type = 'job:tool_result'; payload = progress.toolResult;
        } else if (event.type === 'tool_call' || event.tool) {
          progress.toolCall = { tool: event.tool || event.name, args: event.args || {} };
          progress.phase = `tool:${event.tool || event.name}`;
          type = 'job:tool_call'; payload = progress.toolCall;
        }
        return { ...latest, progress };
      });
      if (!saved) { failLease(); return; }
      if (type) emit(type, payload);
    };

    const intent = claim.metadata?.approvalIntent as ApprovalIntent | undefined;
    const resume: JobResumeOptions | undefined = intent?.phase === 'claimed' ? {
      interruptId: intent.interruptId, approved: intent.approved, feedback: intent.feedback, scope: intent.scope,
    } : undefined;
    const settleIntent = (latest: AgentJob, outcome: string) => ({
      ...latest.metadata,
      ...(resume && latest.metadata?.approvalIntent ? {
        approvalIntent: { ...latest.metadata.approvalIntent, phase: 'settled', outcome },
      } : {}),
    });

    try {
      if (controller.signal.aborted) return;
      emit('job:started', { jobId: claim.id, startedAt: claim.startedAt, generation: claim.metadata?.claimGeneration });
      if (controller.signal.aborted) return;
      const result = await this.executor.execute(claim, { resume, onProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      const finishedAt = new Date().toISOString();
      const stats = {
        iterations: result.stats?.iterations ?? 0, apiCalls: result.stats?.apiCalls ?? 0,
        tokens: result.stats?.tokens ?? 0,
        durationMs: result.stats?.durationMs ?? (Date.now() - Date.parse(claim.startedAt || claim.createdAt)),
      };
      const failureReason = result.error || (result.isAborted ? 'Execution aborted'
        : result.isLoopBreaker ? 'Execution stopped by loop breaker'
        : result.limitReached ? 'Execution reached maximum iteration limit'
        : result.isSafetyRefusal ? 'Execution refused by safety policy' : undefined);

      if (result.interrupted && !result.interruptId?.trim()) {
        throw new RemoteOutcomeUnknown('Missing approval interrupt identity');
      }
      const rejected = resume?.approved === false;
      if (rejected && (failureReason || result.interrupted)) {
        const saved = mutate(latest => ({
          ...latest, status: 'uncertain', finishedAt,
          result: { output: result.output || '', error: failureReason || 'Rejection synchronization interrupted', stats },
          metadata: { ...settleIntent(latest, 'uncertain'), executionOutcome: 'uncertain',
            rejectSyncError: failureReason || 'Rejection synchronization interrupted' },
        }));
        if (saved) emit('job:failed', { jobId: claim.id, status: saved.status, uncertain: true,
          error: saved.result?.error, result: saved.result, finishedAt });
        return;
      }

      if (result.interrupted && !failureReason && !rejected) {
        const saved = mutate(latest => ({
          ...latest, status: 'awaiting_approval',
          interrupt: { interruptId: result.interruptId!, payload: result.interruptPayload || {},
            output: result.output, requiresConfirmation: true, timestamp: finishedAt },
          metadata: settleIntent(latest, 'interrupted'),
        }));
        if (saved) emit('job:approval_required', { jobId: claim.id, interrupt: saved.interrupt });
        return;
      }

      const status = rejected ? 'cancelled' : failureReason ? 'failed' : 'completed';
      const saved = mutate(latest => ({
        ...latest, status, finishedAt, interrupt: null,
        metadata: settleIntent(latest, status),
        result: {
          output: rejected ? `Action rejected: ${resume?.feedback || 'User rejected action'}` : result.output || '',
          ...(failureReason ? { error: failureReason } : {}),
          ...(Array.isArray(result.attachments) && !rejected ? { attachments: result.attachments } : {}),
          stats,
        },
      }));
      if (!saved) return;
      // Only the winning terminal CAS may bill or publish terminal events.
      if (stats.tokens > 0 && !rejected) {
        try { this.tenantStore.updateTenantQuotas(saved.tenantId, stats.tokens); }
        catch { /* Terminal outcome remains durable; separate quota DB may need reconciliation. */ }
      }
      if (status === 'cancelled') emit('job:cancelled', { jobId: claim.id, status, interruptId: resume?.interruptId,
        reason: resume?.feedback, result: saved.result, finishedAt });
      else emit(status === 'completed' ? 'job:completed' : 'job:failed', { jobId: claim.id, status,
        ...(failureReason ? { error: failureReason } : {}), result: saved.result, finishedAt });
    } catch (err: any) {
      if (controller.signal.aborted) return;
      const finishedAt = new Date().toISOString();
      const error = err?.message || String(err);
      if (resume && err instanceof RemoteRejectedBeforeExecution && err.pendingInterruptId === resume.interruptId) {
        // The remote receipt confirms that this generation did not enter the
        // runner and that the prior interrupt still owns the next decision.
        const saved = mutate(latest => latest.interrupt?.interruptId === resume.interruptId ? ({
          ...latest, status: 'awaiting_approval', finishedAt: null,
          result: { output: '', error }, progress: { ...latest.progress, phase: 'approval_pre_execution_rejected', lastUpdate: finishedAt },
          metadata: { ...settleIntent(latest, 'pre_execution_rejected'), approvalPreExecutionError: error },
        }) : null);
        if (saved) {
          emit('job:approval_required', { jobId: claim.id, interrupt: saved.interrupt, error });
          return;
        }
      }
      // An exception during the effectful resume leaves its delivery/execution unconfirmed.
      const status = resume || err instanceof RemoteOutcomeUnknown ? 'uncertain' : 'failed';
      const saved = mutate(latest => ({
        ...latest, status, finishedAt, result: { output: '', error },
        metadata: { ...settleIntent(latest, status), ...(status === 'uncertain' ? { executionOutcome: 'uncertain' } : {}) },
      }));
      if (saved) emit('job:failed', { jobId: claim.id, status, error, result: saved.result, finishedAt });
    } finally {
      if (active.heartbeat) clearInterval(active.heartbeat);
      if (this.runningJobs.get(claim.id) === active) this.runningJobs.delete(claim.id);
    }
  }

  public async approveJob(jobId: string, interruptId: string, scope?: 'once' | 'session' | 'always', feedback?: string): Promise<boolean> {
    if (scope !== undefined && scope !== 'once' && scope !== 'session') return false;
    try {
      const job = this.queue.decideApproval(jobId, interruptId, { approved: true, scope, feedback });
      if (!job) return false;
      this.queue.emitEvent(job.id, 'job:resumed', { jobId, interruptId: job.interrupt?.interruptId, approved: true, queued: true });
      this.triggerProcessing();
      return true;
    } catch { return false; }
  }

  public async rejectJob(jobId: string, interruptId: string, reason = 'User rejected action'): Promise<boolean> {
    try {
      const job = this.queue.decideApproval(jobId, interruptId, { approved: false, feedback: reason });
      if (!job) return false;
      this.queue.emitEvent(job.id, 'job:resumed', { jobId, interruptId: job.interrupt?.interruptId, approved: false, queued: true });
      this.triggerProcessing();
      return true;
    } catch { return false; }
  }
}

export default JobWorkerPool;