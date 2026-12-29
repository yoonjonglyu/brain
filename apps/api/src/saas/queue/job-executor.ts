// apps/agent-backend/src/queue/job-executor.ts
// Pluggable job execution adapter decoupling @ryuis-brain/agent-backend from harness/brain internals

import { resolveServerToken } from '../../middleware/auth.js';
import { runner, stateManager } from 'ryuis-brain/runtime';
import type { AgentJob } from '../types.js';

export interface JobResumeOptions {
  interruptId: string;
  approved: boolean;
  feedback?: string;
  scope?: 'once' | 'session' | 'always';
}

export interface JobExecutionOutcome {
  output: string;
  interrupted?: boolean;
  interruptId?: string | null;
  interruptPayload?: any;
  attachments?: any[];
  stats?: {
    iterations?: number;
    apiCalls?: number;
    tokens?: number;
    durationMs?: number;
  };
}

export interface JobExecutor {
  execute(
    job: AgentJob,
    options?: {
      resume?: JobResumeOptions;
      onProgress?: (event: any) => void;
    }
  ): Promise<JobExecutionOutcome>;
}

export interface HttpBrainJobExecutorOptions {
  apiUrl?: string;
  token?: string;
  fetchFn?: typeof fetch;
}

/**
 * Default in-process executor inside unified @ryuis-brain/api (zero HTTP hop).
 * Calls `runner.run` / `runner.resume` directly against the shared Brain runtime.
 */
export class InProcessBrainJobExecutor implements JobExecutor {
  public async execute(
    job: AgentJob,
    options: { resume?: JobResumeOptions; onProgress?: (event: any) => void } = {}
  ): Promise<JobExecutionOutcome> {
    const session = stateManager.loadSession(job.sessionId);
    if (!session.context) session.context = {};
    if (!session.context.channel) session.context.channel = 'api';

    if (options.resume) {
      const result = await runner.resume(
        session,
        options.resume.interruptId,
        options.resume.approved,
        options.resume.feedback || '',
        options.resume.scope
      );
      return {
        output: String(result?.output || ''),
        interrupted: Boolean(result?.interrupted),
        interruptId: result?.interruptId || null,
        interruptPayload: result?.interruptPayload || null,
        attachments: Array.isArray((result as any)?.attachments) ? (result as any).attachments : undefined,
        stats: result?.stats || undefined,
      };
    }

    if (Array.isArray(job.metadata?.images) && job.metadata.images.length > 0) {
      session.context._pendingVisionImages = job.metadata.images;
    }
    const prevHistory = Array.isArray(session.history) ? session.history.slice(-10) : [];
    try {
      const result = await runner.run(session, job.prompt, prevHistory, options.onProgress);
      return {
        output: String(result?.output || ''),
        interrupted: Boolean(result?.interrupted),
        interruptId: result?.interruptId || null,
        interruptPayload: result?.interruptPayload || null,
        attachments: Array.isArray((result as any)?.attachments) ? (result as any).attachments : undefined,
        stats: result?.stats || undefined,
      };
    } finally {
      delete session.context._pendingVisionImages;
    }
  }
}

/**
 * Optional HTTP executor for delegating async agent jobs to a remote Brain API server.
 */
export class HttpBrainJobExecutor implements JobExecutor {
  private apiUrl: string;
  private token?: string;
  private fetchFn: typeof fetch;

  constructor(options: HttpBrainJobExecutorOptions = {}) {
    const rawUrl = options.apiUrl || process.env.BRAIN_API_URL || 'http://127.0.0.1:3000';
    this.apiUrl = rawUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.fetchFn = options.fetchFn || globalThis.fetch;
  }

  private buildHeaders(): Record<string, string> {
    const tok = this.token ?? resolveServerToken();
    return {
      'Content-Type': 'application/json',
      ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
    };
  }

  public async execute(
    job: AgentJob,
    options: { resume?: JobResumeOptions; onProgress?: (event: any) => void } = {}
  ): Promise<JobExecutionOutcome> {
    const encodedSession = encodeURIComponent(job.sessionId);

    if (options.resume) {
      const action = options.resume.approved ? 'approve' : 'reject';
      const resp = await this.fetchFn(`${this.apiUrl}/v1/sessions/${encodedSession}/${action}`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          interruptId: options.resume.interruptId,
          feedback: options.resume.feedback || '',
          reason: options.resume.feedback || '',
          scope: options.resume.scope,
        }),
      });
      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Upstream Brain ${action} failed (HTTP ${resp.status})`);
      }
      return {
        output: String(data?.output || data?.response || ''),
        interrupted: Boolean(data?.interrupted),
        interruptId: data?.interruptId || null,
        interruptPayload: data?.interruptPayload || data?.interrupt || null,
        attachments: Array.isArray(data?.attachments) ? data.attachments : undefined,
        stats: data?.stats || undefined,
      };
    }

    const resp = await this.fetchFn(`${this.apiUrl}/v1/sessions/${encodedSession}/chat`, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        message: job.prompt,
        profileId: job.profileId,
        ...(typeof job.metadata?.model === 'string' && job.metadata.model.trim()
          ? { model: job.metadata.model.trim() }
          : {}),
        ...(Array.isArray(job.metadata?.images) && job.metadata.images.length > 0
          ? { images: job.metadata.images }
          : {}),
      }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || `Upstream Brain chat failed (HTTP ${resp.status})`);
    }
    return {
      output: String(data?.output || data?.response || ''),
      interrupted: Boolean(data?.interrupted),
      interruptId: data?.interruptId || null,
      interruptPayload: data?.interruptPayload || data?.interrupt || null,
      attachments: Array.isArray(data?.attachments) ? data.attachments : undefined,
      stats: data?.stats || undefined,
    };
  }
}
