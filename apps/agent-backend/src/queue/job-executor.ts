// apps/agent-backend/src/queue/job-executor.ts
// Pluggable job execution adapter decoupling @ryuis-brain/agent-backend from harness/brain internals

import { resolveServerToken } from '../http/utils.js';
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
 * Default executor delegating async agent jobs to a running harness/brain REST server.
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
