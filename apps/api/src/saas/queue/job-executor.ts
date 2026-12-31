// apps/agent-backend/src/queue/job-executor.ts
// Pluggable job execution adapter decoupling @ryuis-brain/agent-backend from harness/brain internals

import { buildScopedRuntimeSessionId, createSaasBindingHeader, SAAS_BINDING_HEADER, bindSaasRuntimeContext } from '../../middleware/saas-session-binding.js';
export { buildScopedRuntimeSessionId } from '../../middleware/saas-session-binding.js';
import { resolveServerToken } from '../../middleware/auth.js';
import { modelManager, orchestrator, runner, stateManager, withExplicitModelOverride } from 'ryuis-brain/runtime';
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

/** The upstream may already have committed effects. Never infer success from an empty response. */
export class RemoteOutcomeUnknown extends Error {}
export class RemoteRejectedBeforeExecution extends Error {
  constructor(message: string, public readonly pendingInterruptId?: string) { super(message); }
}
type RemoteExpectation = {jobId: string; sessionId: string; claimGeneration: number; operation: 'chat' | 'approve'; interruptId?: string};

async function readRemoteOutcome(request: () => Promise<Response>, expected: RemoteExpectation): Promise<any> {
  try {
    const response = await request();
    const data = await response.json() as any;
    if (!response.ok && [400, 401, 403, 404].includes(response.status) &&
        data?.success === false && data.acceptance === 'rejected_before_execution' && data.protocolVersion === 1 &&
        data.httpStatus === response.status && typeof data.error === 'string' &&
        data.jobId === expected.jobId && data.sessionId === expected.sessionId &&
        data.claimGeneration === expected.claimGeneration && data.operation === expected.operation &&
        (expected.operation === 'approve' ? typeof expected.interruptId === 'string' && expected.interruptId.length > 0 &&
          data.pendingInterruptId === expected.interruptId : data.pendingInterruptId === undefined)) {
      throw new RemoteRejectedBeforeExecution(data.error, data.pendingInterruptId);
    }
    if (!response.ok) {
      throw new Error(data?.error || 'Upstream HTTP ' + response.status);
    }
    const flags = ['isAborted', 'isLoopBreaker', 'limitReached', 'isSafetyRefusal'];
    const failed = Boolean(data?.error || flags.some(k => data?.[k] === true));
    if (typeof data?.success !== 'boolean' || typeof data.output !== 'string' ||
        typeof data.interrupted !== 'boolean' ||
        flags.some(k => data[k] !== undefined && typeof data[k] !== 'boolean') ||
        (data.error != null && typeof data.error !== 'string') ||
        (data.interrupted && (!data.success || typeof data.interruptId !== 'string' || !data.interruptId.trim())) ||
        (!data.interrupted && data.interruptId != null) ||
        data.success !== !failed) {
      throw new Error('Malformed or inconsistent upstream outcome');
    }
    return data;
  } catch (error) {
    if (error instanceof RemoteRejectedBeforeExecution) throw error;
    throw new RemoteOutcomeUnknown(error instanceof Error ? error.message : String(error));
  }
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
      signal?: AbortSignal;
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
    options: { resume?: JobResumeOptions; onProgress?: (event: any) => void; signal?: AbortSignal } = {}
  ): Promise<JobExecutionOutcome> {
    options.signal?.throwIfAborted();
    const runtimeSessionId = buildScopedRuntimeSessionId(job.tenantId, job.sessionId);
    const session = stateManager.loadSession(runtimeSessionId);
    if (!bindSaasRuntimeContext(session, {tenantId: job.tenantId, logicalSessionId: job.sessionId, jobId: job.id, claimGeneration: Number(job.metadata?.claimGeneration) || 1})) {
      throw new Error('Runtime session ownership mismatch');
    }

    if (options.resume) {
      const result = await runner.resume(
        session,
        options.resume.interruptId,
        options.resume.approved,
        options.resume.feedback || '',
        options.resume.scope,
        options.signal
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
    if (canOverrideModel) {
      session.context.model = overrideModel;
      session.context.activeModel = overrideModel;
    }

    if (Array.isArray(job.metadata?.images) && job.metadata.images.length > 0) {
      session.context._pendingVisionImages = job.metadata.images;
    }
    const prevHistory = Array.isArray(session.history) ? session.history.slice(-10) : [];
    try {
      const result = await withExplicitModelOverride(
        canOverrideModel,
        () => runner.run(session, job.prompt, prevHistory, options.onProgress, options.signal),
        canOverrideModel ? overrideModel : null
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

  private buildHeaders(job: AgentJob): Record<string, string> {
    const tok = this.token ?? resolveServerToken();
    if (!tok) throw new Error('SaaS HTTP execution requires an internal service token');
    const generation = job.metadata?.claimGeneration;
    if (!Number.isSafeInteger(generation) || generation < 1) throw new Error('SaaS HTTP execution requires a claim generation');
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tok}`,
      [SAAS_BINDING_HEADER]: createSaasBindingHeader({
        tenantId: job.tenantId, logicalSessionId: job.sessionId,
        jobId: job.id, claimGeneration: generation,
      }),
    };
  }

  public async execute(
    job: AgentJob,
    options: { resume?: JobResumeOptions; onProgress?: (event: any) => void; signal?: AbortSignal } = {}
  ): Promise<JobExecutionOutcome> {
    const runtimeSessionId = buildScopedRuntimeSessionId(job.tenantId, job.sessionId);
    const encodedSession = encodeURIComponent(runtimeSessionId);
    options.signal?.throwIfAborted();

    const headers = this.buildHeaders(job);
    const resume = options.resume;
    const data = await readRemoteOutcome(() => this.fetchFn(
      this.apiUrl + '/v1/sessions/' + encodedSession + (resume ? '/approve' : '/chat'), {
        method: 'POST', headers, signal: options.signal, redirect: 'error',
        body: JSON.stringify(resume ? {
          interruptId: resume.interruptId, approved: resume.approved,
          feedback: resume.feedback || '', reason: resume.feedback || '', scope: resume.scope,
        } : {
          message: job.prompt,
          ...(job.profileId?.trim() ? { profile: job.profileId.trim(), profileId: job.profileId.trim() } : {}),
          ...(typeof job.metadata?.model === 'string' && job.metadata.model.trim() ? { model: job.metadata.model.trim() } : {}),
          ...(Array.isArray(job.metadata?.images) && job.metadata.images.length ? { images: job.metadata.images } : {}),
        }),
      }), {jobId: job.id, sessionId: runtimeSessionId, claimGeneration: job.metadata!.claimGeneration,
        operation: resume ? 'approve' : 'chat', interruptId: resume?.interruptId});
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
