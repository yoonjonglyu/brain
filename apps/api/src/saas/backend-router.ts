// apps/agent-backend/src/backend-router.ts
// REST API Router for Production AI Agent Backend Subsystem (/v1/agent/*)

import http from 'http';
import url from 'url';
import { TenantStore } from './tenant/tenant-store.js';
import { AuthMiddleware } from './tenant/auth-middleware.js';
import { JobQueue } from './queue/job-queue.js';
import { JobWorkerPool } from './queue/job-worker.js';
import { AgentTracer } from './telemetry/tracer.js';
import { sendJson, parseJsonBody as parseHttpJsonBody, resolveCorsOrigin } from '../middleware/http-utils.js';
import { normalizeInboundImages } from '../middleware/vision-input.js';
import type { JobEvent, JobStatus, TenantContext } from './types.js';
import { isTerminalJobStatus } from './queue/job-store.js';

export class AgentBackendRouter {
  private static instance: AgentBackendRouter | null = null;

  public static getInstance(
    tenantStore?: TenantStore,
    authMiddleware?: AuthMiddleware,
    jobQueue?: JobQueue,
    workerPool?: JobWorkerPool,
    tracer?: AgentTracer
  ): AgentBackendRouter {
    if (!AgentBackendRouter.instance) {
      AgentBackendRouter.instance = new AgentBackendRouter(
        tenantStore,
        authMiddleware,
        jobQueue,
        workerPool,
        tracer
      );
    }
    return AgentBackendRouter.instance;
  }

  public tenantStore: TenantStore;
  public authMiddleware: AuthMiddleware;
  public jobQueue: JobQueue;
  public workerPool: JobWorkerPool;
  public tracer: AgentTracer;

  constructor(
    tenantStore?: TenantStore,
    authMiddleware?: AuthMiddleware,
    jobQueue?: JobQueue,
    workerPool?: JobWorkerPool,
    tracer?: AgentTracer
  ) {
    this.tenantStore = tenantStore || TenantStore.getInstance();
    this.authMiddleware = authMiddleware || new AuthMiddleware(this.tenantStore);
    this.jobQueue = jobQueue || JobQueue.getInstance();
    this.workerPool = workerPool || JobWorkerPool.getInstance();
    this.tracer = tracer || AgentTracer.getInstance();
  }

  public sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
    sendJson(res, statusCode, data);
  }

  public async parseJsonBody(req: http.IncomingMessage, maxBytes: number = 2 * 1024 * 1024): Promise<any> {
    return parseHttpJsonBody(req, { maxBytes, requireContentType: false });
  }

  private canAccess(ctx: TenantContext, resourceTenantId: string): boolean {
    return Boolean(ctx.isAdmin || ctx.tenant.tenantId === resourceTenantId);
  }

  public async handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<boolean> {
    if (!pathname.startsWith('/v1/agent/')) {
      return false;
    }

    const authResult = await this.authMiddleware.authenticate(req);
    if (authResult.status !== 200 || !authResult.context) {
      if (authResult.retryAfter) {
        res.setHeader('Retry-After', String(authResult.retryAfter));
      }
      this.sendJson(res, authResult.status, {
        error: authResult.error,
        ...(authResult.status === 401 ? { code: 'UNAUTHORIZED' } : {}),
      });
      return true;
    }

    const authCtx = authResult.context;
    const { tenant } = authCtx;
    const scopedTenantId = authCtx.isAdmin ? undefined : tenant.tenantId;

    // GET /v1/agent/status
    if (pathname === '/v1/agent/status' && method === 'GET') {
      const queuedJobs = this.jobQueue.listJobs({ tenantId: scopedTenantId, status: 'queued' });
      const runningJobs = this.jobQueue.listJobs({ tenantId: scopedTenantId, status: 'running' });
      const awaitingJobs = this.jobQueue.listJobs({ tenantId: scopedTenantId, status: 'awaiting_approval' });
      const uncertainJobs = this.jobQueue.listJobs({ tenantId: scopedTenantId, status: 'uncertain' });

      this.sendJson(res, 200, {
        success: true,
        backend: 'production-agent-harness',
        tenant: {
          id: tenant.tenantId,
          name: tenant.name,
          tier: tenant.tier,
          usedTokens: tenant.quotas.usedTokens,
          monthlyBudget: tenant.quotas.monthlyTokens,
        },
        jobs: {
          queued: queuedJobs.length,
          running: runningJobs.length,
          awaitingApproval: awaitingJobs.length,
          uncertain: uncertainJobs.length,
        },
      });
      return true;
    }

    // POST /v1/agent/jobs
    if (pathname === '/v1/agent/jobs' && method === 'POST') {
      const body = await this.parseJsonBody(req);
      const normalizedImages = await normalizeInboundImages(body.images, { maxImages: 4, maxBytesPerImage: 6 * 1024 * 1024 });
      const rawPrompt = body.prompt || body.message || body.input;
      const prompt = rawPrompt || (normalizedImages.length > 0 ? 'Analyze the attached image(s).' : '');
      if (!prompt) {
        this.sendJson(res, 400, { error: 'Prompt is required' });
        return true;
      }

      const job = this.jobQueue.enqueueJob({
        tenantId: tenant.tenantId,
        sessionId: body.sessionId,
        profileId: body.profileId || 'developer',
        prompt,
        metadata: {
          ...(body.metadata || {}),
          ...(normalizedImages.length > 0 ? { images: normalizedImages } : {}),
          ...(typeof body.model === 'string' && body.model.trim() ? { model: body.model.trim() } : {}),
        },
      });

      this.sendJson(res, 202, {
        success: true,
        jobId: job.id,
        status: job.status,
        eventStreamUrl: `/v1/agent/jobs/${job.id}/events`,
        job,
      });
      return true;
    }

    // GET /v1/agent/jobs
    if (pathname === '/v1/agent/jobs' && method === 'GET') {
      const status = parsedUrl.query.status as JobStatus | undefined;
      const limit = parsedUrl.query.limit ? parseInt(parsedUrl.query.limit as string, 10) : 50;

      const jobs = this.jobQueue.listJobs({
        tenantId: scopedTenantId,
        status,
        limit,
      });

      this.sendJson(res, 200, { success: true, jobs });
      return true;
    }

    // GET /v1/agent/jobs/:id/events
    const eventsMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/events$/);
    if (eventsMatch && method === 'GET') {
      const jobId = eventsMatch[1];
      const job = this.jobQueue.getJob(jobId);
      if (!job) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, job.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Job [${jobId}] belongs to another tenant` });
        return true;
      }

      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const allowedOrigin = resolveCorsOrigin(originHeader);
      const sseHeaders: Record<string, string> = {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      };
      if (allowedOrigin) {
        sseHeaders['Access-Control-Allow-Origin'] = allowedOrigin;
        if (allowedOrigin !== '*') sseHeaders['Vary'] = 'Origin';
      }
      res.writeHead(200, sseHeaders);
      res.write(`data: ${JSON.stringify({ type: 'snapshot', job })}\n\n`);

      if (isTerminalJobStatus(job.status)) {
        res.write(`data: ${JSON.stringify({ type: 'done', status: job.status, result: job.result })}\n\n`);
        res.end();
        return true;
      }

      const unsubscribe = this.jobQueue.subscribe(jobId, (event: JobEvent) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
        if (event.type === 'job:completed' || event.type === 'job:failed' || event.type === 'job:cancelled') {
          res.write(`data: ${JSON.stringify({ type: 'done', status: event.payload?.status || event.type.replace('job:', '') })}\n\n`);
          res.end();
          unsubscribe();
        }
      });

      req.on('close', () => {
        unsubscribe();
      });

      return true;
    }

    // GET /v1/agent/jobs/:id
    const jobDetailMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)$/);
    if (jobDetailMatch && method === 'GET') {
      const jobId = jobDetailMatch[1];
      const job = this.jobQueue.getJob(jobId);
      if (!job) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, job.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Job [${jobId}] belongs to another tenant` });
        return true;
      }
      this.sendJson(res, 200, { success: true, job });
      return true;
    }

    // POST /v1/agent/jobs/:id/cancel
    const jobCancelMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/cancel$/);
    if (jobCancelMatch && method === 'POST') {
      const jobId = jobCancelMatch[1];
      const existingJob = this.jobQueue.getJob(jobId);
      if (!existingJob) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, existingJob.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Job [${jobId}] belongs to another tenant` });
        return true;
      }
      const body = await this.parseJsonBody(req);
      const job = this.jobQueue.cancelJob(jobId, body.reason || 'User requested cancellation');
      const accepted = job?.status === 'cancelled' || (job?.status === 'uncertain' && Boolean(job.metadata?.cancelRequestedAt));
      this.sendJson(res, accepted ? 200 : 409, { success: accepted, job,
        ...(job?.status === 'uncertain' ? { uncertain: true } : {}) });
      return true;
    }

    // POST /v1/agent/jobs/:id/approve
    const jobApproveMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/approve$/);
    if (jobApproveMatch && method === 'POST') {
      const jobId = jobApproveMatch[1];
      const existingJob = this.jobQueue.getJob(jobId);
      if (!existingJob) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, existingJob.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Job [${jobId}] belongs to another tenant` });
        return true;
      }
      const body = await this.parseJsonBody(req);
      const interruptId = typeof body.interruptId === 'string' ? body.interruptId : '';
      if (!interruptId) { this.sendJson(res, 400, { error: 'interruptId is required' }); return true; }
      if (body.scope !== undefined && body.scope !== 'once' && body.scope !== 'session') {
        this.sendJson(res, 400, {error: 'SaaS approvals support once or session scope only'}); return true;
      }
      const approved = await this.workerPool.approveJob(jobId, interruptId, body.scope, body.feedback);
      if (!approved) {
        this.sendJson(res, 400, { error: `Could not approve job [${jobId}]. Job is not awaiting approval.` });
        return true;
      }
      this.sendJson(res, 200, { success: true, message: 'Approval recorded. Job resume queued.' });
      return true;
    }

    // POST /v1/agent/jobs/:id/reject
    const jobRejectMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/reject$/);
    if (jobRejectMatch && method === 'POST') {
      const jobId = jobRejectMatch[1];
      const existingJob = this.jobQueue.getJob(jobId);
      if (!existingJob) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, existingJob.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Job [${jobId}] belongs to another tenant` });
        return true;
      }
      const body = await this.parseJsonBody(req);
      const interruptId = typeof body.interruptId === 'string' ? body.interruptId : '';
      if (!interruptId) { this.sendJson(res, 400, { error: 'interruptId is required' }); return true; }
      const rejected = await this.workerPool.rejectJob(jobId, interruptId, body.reason);
      if (!rejected) {
        this.sendJson(res, 400, { error: `Could not reject job [${jobId}]. Job is not awaiting approval.` });
        return true;
      }
      this.sendJson(res, 200, { success: true, message: 'Rejection recorded. Job synchronization queued.' });
      return true;
    }

    // GET /v1/agent/tenants
    if (pathname === '/v1/agent/tenants' && method === 'GET') {
      if (!authCtx.isAdmin) {
        this.sendJson(res, 403, { error: 'Forbidden: Admin privileges required for tenant management' });
        return true;
      }
      const tenants = this.tenantStore.listTenants();
      this.sendJson(res, 200, { success: true, tenants });
      return true;
    }

    // POST /v1/agent/tenants
    if (pathname === '/v1/agent/tenants' && method === 'POST') {
      if (!authCtx.isAdmin) {
        this.sendJson(res, 403, { error: 'Forbidden: Admin privileges required for tenant management' });
        return true;
      }
      const body = await this.parseJsonBody(req);
      if (!body.name) {
        this.sendJson(res, 400, { error: 'Tenant name is required' });
        return true;
      }
      const newTenant = this.tenantStore.createTenant({
        name: body.name,
        tier: body.tier || 'pro',
        rateLimits: body.rateLimits,
        quotas: body.quotas,
      });
      this.sendJson(res, 201, { success: true, tenant: newTenant });
      return true;
    }

    // POST /v1/agent/tenants/:id/keys
    const keyMatch = pathname.match(/^\/v1\/agent\/tenants\/([^/]+)\/keys$/);
    if (keyMatch && method === 'POST') {
      if (!authCtx.isAdmin) {
        this.sendJson(res, 403, { error: 'Forbidden: Admin privileges required for issuing API keys' });
        return true;
      }
      const targetTenantId = keyMatch[1];
      const body = await this.parseJsonBody(req);
      try {
        const { rawKey, record } = this.tenantStore.createApiKey({
          tenantId: targetTenantId,
          label: body.label || 'Default API Key',
          scopes: body.scopes || ['chat', 'jobs'],
          expiresInDays: body.expiresInDays,
        });
        this.sendJson(res, 201, {
          success: true,
          apiKey: rawKey,
          keyId: record.keyId,
          prefix: record.prefix,
          label: record.label,
          expiresAt: record.expiresAt,
        });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message });
      }
      return true;
    }

    // GET /v1/agent/traces
    if (pathname === '/v1/agent/traces' && method === 'GET') {
      const limit = parsedUrl.query.limit ? parseInt(parsedUrl.query.limit as string, 10) : 50;
      const traces = this.tracer.listTraces({
        tenantId: scopedTenantId,
        limit,
      });
      this.sendJson(res, 200, { success: true, traces });
      return true;
    }

    // GET /v1/agent/traces/:id
    const traceMatch = pathname.match(/^\/v1\/agent\/traces\/([^/]+)$/);
    if (traceMatch && method === 'GET') {
      const traceId = traceMatch[1];
      const trace = this.tracer.getTrace(traceId);
      if (!trace) {
        this.sendJson(res, 404, { error: `Trace [${traceId}] not found` });
        return true;
      }
      if (!this.canAccess(authCtx, trace.tenantId)) {
        this.sendJson(res, 403, { error: `Forbidden: Trace [${traceId}] belongs to another tenant` });
        return true;
      }
      if (parsedUrl.query.format === 'langfuse') {
        const lf = this.tracer.exportLangfuse(traceId);
        if (!lf) {
          this.sendJson(res, 404, { error: `Trace [${traceId}] not found` });
          return true;
        }
        this.sendJson(res, 200, lf);
        return true;
      }

      this.sendJson(res, 200, { success: true, trace });
      return true;
    }

    return false;
  }
}

export default AgentBackendRouter;
