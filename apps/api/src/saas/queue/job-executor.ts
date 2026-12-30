// apps/agent-backend/src/queue/job-executor.ts
// Pluggable job execution adapter decoupling @ryuis-brain/agent-backend from harness/brain internals

import crypto from 'crypto';
import { resolveServerToken } from '../../middleware/auth.js';
import { modelManager, orchestrator, runner, stateManager, withExplicitModelOverride } from 'ryuis-brain/runtime';
import type { AgentJob } from '../types.js';

/**
 * Derives an isolated, collision-resistant runtime session key scoped to (tenantId, logicalSessionId).
 * Prevents cross-tenant session collisions when different tenants supply the same logical sessionId.
 */
export function buildScopedRuntimeSessionId(tenantId: string, logicalSessionId: string): string {
  const cleanTenant = String(tenantId || '').trim();
  const cleanSession = String(logicalSessionId || '').trim();
  if (!cleanTenant) {
    throw new Error('SaaS job requires a non-empty tenantId for runtime session isolation');
  }
  if (!cleanSession) {
    throw new Error('SaaS job requires a non-empty sessionId for runtime session isolation');
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${cleanTenant}\0${cleanSession}`)
    .digest('hex')
    .slice(0, 24);
  const safeTenant = cleanTenant.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'tenant';
  return `saas_${safeTenant}_${digest}`;
}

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
  error?: string;
  isAborted?: boolean;
  isLoopBreaker?: boolean;
  limitReached?: boolean;
  isSafetyRefusal?: boolean;
  attachments?: any[];
  stats?: {
    iterations?: number;
    apiCalls?: number;
    tokens?: number;
    durationMs?: number;
  };
}

function extractOutcomeFlags(source: any): Pick<JobExecutionOutcome, 'error' | 'isAborted' | 'isLoopBreaker' | 'limitReached' | 'isSafetyRefusal'> {
  const errRaw = source?.error;
  const error = errRaw instanceof Error ? errRaw.message : errRaw ? String(errRaw) : undefined;
  return {
    ...(error ? { error } : {}),
    ...(source?.isAborted ? { isAborted: true } : {}),
    ...(source?.isLoopBreaker ? { isLoopBreaker: true } : {}),
    ...(source?.limitReached ? { limitReached: true } : {}),
    ...(source?.isSafetyRefusal ? { isSafetyRefusal: true } : {}),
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
    const runtimeSessionId = buildScopedRuntimeSessionId(job.tenantId, job.sessionId);
    const session = stateManager.loadSession(runtimeSessionId);
    if (!session.context) session.context = {};
    if (session.context.tenantId && session.context.tenantId !== job.tenantId) {
      throw new Error(`Runtime session ownership mismatch for tenant ${job.tenantId}`);
    }
    session.context.tenantId = job.tenantId;
    session.context.logicalSessionId = job.sessionId;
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
        ...extractOutcomeFlags(result),
        attachments: Array.isArray((result as any)?.attachments) ? (result as any).attachments : undefined,
        stats: result?.stats || undefined,
      };
    }

    const requestedProfile = typeof job.profileId === 'string' && job.profileId.trim() ? job.profileId.trim() : '';
    if (requestedProfile && session.profile?.profileId !== requestedProfile) {
      orchestrator.switchProfile(session, requestedProfile);
    }

    const overrideModel =
      typeof job.metadata?.model === 'string' && job.metadata.model.trim() ? job.metadata.model.trim() : '';
    const canOverrideModel = Boolean(overrideModel && modelManager.models.has(overrideModel));
    const prevModel = session.context.model;
    const prevActiveModel = session.context.activeModel;
    const prevMgrActive = modelManager.getActiveModelId();
    if (canOverrideModel) {
      modelManager.setActiveModel(overrideModel);
      session.context.model = overrideModel;
      session.context.activeModel = overrideModel;
    }

    if (Array.isArray(job.metadata?.images) && job.metadata.images.length > 0) {
      session.context._pendingVisionImages = job.metadata.images;
    }
    const prevHistory = Array.isArray(session.history) ? session.history.slice(-10) : [];
    try {
      const result = await withExplicitModelOverride(canOverrideModel, () =>
        runner.run(session, job.prompt, prevHistory, options.onProgress)
      );
      return {
        output: String(result?.output || ''),
        interrupted: Boolean(result?.interrupted),
        interruptId: result?.interruptId || null,
        interruptPayload: result?.interruptPayload || null,
        ...extractOutcomeFlags(result),
        attachments: Array.isArray((result as any)?.attachments) ? (result as any).attachments : undefined,
        stats: result?.stats || undefined,
      };
    } finally {
      delete session.context._pendingVisionImages;
      if (canOverrideModel) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
        modelManager.setActiveModel(prevMgrActive);
      }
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
    const runtimeSessionId = buildScopedRuntimeSessionId(job.tenantId, job.sessionId);
    const encodedSession = encodeURIComponent(runtimeSessionId);

    if (options.resume) {
      const approved = Boolean(options.resume.approved);
      const resp = await this.fetchFn(`${this.apiUrl}/v1/sessions/${encodedSession}/approve`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          interruptId: options.resume.interruptId,
          approved,
          feedback: options.resume.feedback || '',
          reason: options.resume.feedback || '',
          scope: options.resume.scope,
        }),
      });
      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Upstream Brain ${approved ? 'approve' : 'reject'} failed (HTTP ${resp.status})`);
      }
      return {
        output: String(data?.output || data?.response || ''),
        interrupted: Boolean(data?.interrupted),
        interruptId: data?.interruptId || null,
        interruptPayload: data?.interruptPayload || data?.interrupt || null,
        ...extractOutcomeFlags(data),
        attachments: Array.isArray(data?.attachments) ? data.attachments : undefined,
        stats: data?.stats || undefined,
      };
    }

    const resp = await this.fetchFn(`${this.apiUrl}/v1/sessions/${encodedSession}/chat`, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        message: job.prompt,
        ...(typeof job.profileId === 'string' && job.profileId.trim()
          ? { profile: job.profileId.trim(), profileId: job.profileId.trim() }
          : {}),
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
      ...extractOutcomeFlags(data),
      attachments: Array.isArray(data?.attachments) ? data.attachments : undefined,
      stats: data?.stats || undefined,
    };
  }
}
