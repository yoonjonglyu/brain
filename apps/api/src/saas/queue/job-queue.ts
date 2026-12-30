// apps/agent-backend/src/queue/job-queue.ts
// Durable Asynchronous Agent Job Queue with Pub/Sub Event Broadcasting

import { EventEmitter } from 'events';
import crypto from 'crypto';
import { JobStore } from './job-store.js';
import type { AgentJob, JobStatus, JobEvent } from '../types.js';

export class JobQueue extends EventEmitter {
  private static instance: JobQueue | null = null;

  public static getInstance(store?: JobStore): JobQueue {
    if (!JobQueue.instance) {
      JobQueue.instance = new JobQueue(store);
    }
    return JobQueue.instance;
  }

  private store: JobStore;

  constructor(store?: JobStore) {
    super();
    this.store = store || JobStore.getInstance();
    this.setMaxListeners(100);
  }

  public enqueueJob(options: {
    tenantId: string;
    sessionId?: string;
    profileId?: string;
    prompt: string;
    metadata?: Record<string, any>;
  }): AgentJob {
    const id = `job_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date().toISOString();

    const job: AgentJob = {
      id,
      tenantId: options.tenantId,
      sessionId: options.sessionId || `sess_${crypto.randomBytes(6).toString('hex')}`,
      profileId: options.profileId || 'developer',
      prompt: options.prompt,
      status: 'queued',
      progress: {
        iteration: 0,
        phase: 'queued',
        lastUpdate: now,
      },
      result: null,
      interrupt: null,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      metadata: options.metadata || {},
    };

    this.store.saveJob(job);
    this.emitEvent(job.id, 'job:queued', { job });
    this.emit('job:enqueued', job);
    return job;
  }

  public getJob(id: string): AgentJob | null {
    return this.store.getJob(id);
  }

  public listJobs(filter?: {
    tenantId?: string;
    sessionId?: string;
    status?: JobStatus;
    limit?: number;
  }): AgentJob[] {
    return this.store.listJobs(filter);
  }

  public updateJob(job: AgentJob): AgentJob {
    return this.store.saveJob(job);
  }

  public claimNextQueuedJob(workerId: string): AgentJob | null {
    return this.store.claimNextQueuedJob(workerId);
  }

  public cancelJob(id: string, reason: string = 'User cancelled'): AgentJob | null {
    const job = this.store.getJob(id);
    if (!job) return null;

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }

    const now = new Date().toISOString();
    const wasRunning = job.status === 'running';
    job.status = 'cancelled';
    job.finishedAt = now;
    job.metadata = {
      ...(job.metadata || {}),
      cancelRequestedAt: now,
    };
    job.result = {
      output: `Job cancelled: ${reason}`,
      error: reason,
    };

    this.store.saveJob(job);

    // Abort the exact tenant-scoped runtime session when cancelling an active job (R07)
    if (wasRunning && job.tenantId && job.sessionId) {
      Promise.all([import('./job-executor.js'), import('ryuis-brain/runtime')])
        .then(([{ buildScopedRuntimeSessionId }, { runner }]) => {
          const runtimeSessionId = buildScopedRuntimeSessionId(job.tenantId, job.sessionId);
          (runner as any)?.abortSession?.(runtimeSessionId, `Job ${job.id} cancelled: ${reason}`);
        })
        .catch(() => {});
    }

    this.emitEvent(job.id, 'job:cancelled', { reason });
    return job;
  }

  public emitEvent(jobId: string, type: JobEvent['type'], payload: any): void {
    const event: JobEvent = {
      jobId,
      type,
      payload,
      timestamp: new Date().toISOString(),
    };
    this.emit(`job:${jobId}`, event);
    this.emit('job:event', event);
  }

  public subscribe(jobId: string, listener: (event: JobEvent) => void): () => void {
    const eventKey = `job:${jobId}`;
    this.on(eventKey, listener);
    return () => {
      this.off(eventKey, listener);
    };
  }
}

export default JobQueue;
