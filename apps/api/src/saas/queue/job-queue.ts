import { EventEmitter } from 'events';
import crypto from 'crypto';
import { JobStore, sanitizeJobMetadata } from './job-store.js';
import type { AgentJob, JobStatus, JobEvent } from '../types.js';
import type { JobResumeOptions } from './job-executor.js';

export class JobQueue extends EventEmitter {
  private static instance: JobQueue | null = null;
  public static getInstance(store?: JobStore): JobQueue {
    if (!JobQueue.instance) JobQueue.instance = new JobQueue(store);
    return JobQueue.instance;
  }

  private store: JobStore;
  constructor(store?: JobStore) {
    super();
    this.store = store || JobStore.getInstance();
    this.setMaxListeners(100);
  }

  public enqueueJob(options: {
    tenantId: string; sessionId?: string; profileId?: string; prompt: string; metadata?: Record<string, any>;
  }): AgentJob {
    const now = new Date().toISOString();
    const job = this.store.saveJob({
      id: `job_${crypto.randomBytes(8).toString('hex')}`,
      tenantId: options.tenantId.trim(),
      sessionId: typeof options.sessionId === 'string' && options.sessionId.trim()
        ? options.sessionId.trim() : `sess_${crypto.randomBytes(6).toString('hex')}`,
      profileId: options.profileId || 'developer', prompt: options.prompt, status: 'queued',
      progress: { iteration: 0, phase: 'queued', lastUpdate: now }, result: null, interrupt: null,
      createdAt: now, startedAt: null, finishedAt: null, metadata: sanitizeJobMetadata(options.metadata),
    });
    this.emitEvent(job.id, 'job:queued', { job });
    this.emit('job:enqueued', job);
    return job;
  }

  public getJob(id: string): AgentJob | null { return this.store.getJob(id); }
  public listJobs(filter?: { tenantId?: string; sessionId?: string; status?: JobStatus; limit?: number }): AgentJob[] {
    return this.store.listJobs(filter);
  }

  public updateJob(job: AgentJob): AgentJob | null { return this.store.updateJob(job); }
  public claimNextQueuedJob(workerId: string, leaseMs?: number): AgentJob | null {
    return this.store.claimNextQueuedJob(workerId, leaseMs);
  }
  public mutateClaim(claim: AgentJob, fn: (latest: AgentJob) => AgentJob | null): AgentJob | null {
    return this.store.mutateClaim(claim, fn);
  }
  public renewClaim(claim: AgentJob, leaseMs: number): boolean { return this.store.renewClaim(claim, leaseMs); }
  public decideApproval(id: string, interruptId: string, decision: Omit<JobResumeOptions, 'interruptId'>): AgentJob | null {
    return this.store.decideApproval(id, interruptId, decision);
  }

  public recoverStaleJobs(): AgentJob[] {
    const jobs = this.store.recoverStaleJobs();
    for (const job of jobs) this.emitUncertain(job);
    return jobs;
  }

  public abandonClaim(claim: AgentJob, reason: string): AgentJob | null {
    const job = this.store.abandonClaim(claim, reason);
    if (job) this.emitUncertain(job);
    return job;
  }

  private emitUncertain(job: AgentJob): void {
    this.emitEvent(job.id, 'job:failed', { jobId: job.id, status: job.status, error: job.result?.error,
      result: job.result, finishedAt: job.finishedAt, uncertain: true });
  }

  public cancelJob(id: string, reason = 'User cancelled'): AgentJob | null {
    const job = this.store.cancelJob(id, reason);
    if (!job) return this.getJob(id);
    // Exact generation notification in this process. Other workers poll their own durable lease.
    this.emit('job:cancel-requested', { jobId: id, generation: job.metadata?.claimGeneration, reason });
    if (job.status === 'uncertain') this.emitUncertain(job);
    else this.emitEvent(job.id, 'job:cancelled', { reason, status: job.status });
    return job;
  }

  public emitEvent(jobId: string, type: JobEvent['type'], payload: any): void {
    const event: JobEvent = { jobId, type, payload, timestamp: new Date().toISOString() };
    this.emit(`job:${jobId}`, event);
    this.emit('job:event', event);
  }

  public subscribe(jobId: string, listener: (event: JobEvent) => void): () => void {
    const eventKey = `job:${jobId}`;
    this.on(eventKey, listener);
    return () => { this.off(eventKey, listener); };
  }
}

export default JobQueue;