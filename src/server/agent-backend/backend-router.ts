// src/server/agent-backend/backend-router.ts
// REST API Router for Production AI Agent Backend Subsystem (/v1/agent/*)

import http from 'http';
import url from 'url';
import { TenantStore } from './tenant/tenant-store';
import { AuthMiddleware } from './tenant/auth-middleware';
import { JobQueue } from './queue/job-queue';
import { JobWorkerPool } from './queue/job-worker';
import { AgentTracer } from './telemetry/tracer';
import { resolveCorsOrigin } from '../middleware/http-utils';
import type { JobEvent, JobStatus } from './types';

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
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }

  public async parseJsonBody(req: http.IncomingMessage): Promise<any> {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch (e) {
          reject(new Error('Invalid JSON payload'));
        }
      });
      req.on('error', reject);
    });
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

    // 1. Authenticate Request
    const authResult = await this.authMiddleware.authenticate(req);
    if (authResult.status !== 200 || !authResult.context) {
      if (authResult.retryAfter) {
        res.setHeader('Retry-After', String(authResult.retryAfter));
      }
      this.sendJson(res, authResult.status, { error: authResult.error });
      return true;
    }

    const { tenant } = authResult.context;

    // ── GET /v1/agent/status ────────────────────────────────────────────────
    if (pathname === '/v1/agent/status' && method === 'GET') {
      const queuedJobs = this.jobQueue.listJobs({ status: 'queued' });
      const runningJobs = this.jobQueue.listJobs({ status: 'running' });
      const awaitingJobs = this.jobQueue.listJobs({ status: 'awaiting_approval' });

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
        },
      });
      return true;
    }

    // ── POST /v1/agent/jobs (비동기 에이전트 작업 제출) ──────────────────────
    if (pathname === '/v1/agent/jobs' && method === 'POST') {
      const body = await this.parseJsonBody(req);
      const prompt = body.prompt || body.message || body.input;
      if (!prompt) {
        this.sendJson(res, 400, { error: 'Prompt is required' });
        return true;
      }

      const job = this.jobQueue.enqueueJob({
        tenantId: tenant.tenantId,
        sessionId: body.sessionId,
        profileId: body.profileId || 'developer',
        prompt,
        metadata: body.metadata || {},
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

    // ── GET /v1/agent/jobs (작업 목록 조회) ──────────────────────────────────
    if (pathname === '/v1/agent/jobs' && method === 'GET') {
      const status = parsedUrl.query.status as JobStatus | undefined;
      const limit = parsedUrl.query.limit ? parseInt(parsedUrl.query.limit as string, 10) : 50;

      const jobs = this.jobQueue.listJobs({
        tenantId: tenant.tenantId === 'tenant_default' ? undefined : tenant.tenantId,
        status,
        limit,
      });

      this.sendJson(res, 200, { success: true, jobs });
      return true;
    }

    // ── GET /v1/agent/jobs/:id/events (실시간 SSE 스트림) ────────────────────
    const eventsMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/events$/);
    if (eventsMatch && method === 'GET') {
      const jobId = eventsMatch[1];
      const job = this.jobQueue.getJob(jobId);
      if (!job) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }

      // Initialize SSE Headers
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

      // Send initial state snapshot
      res.write(`data: ${JSON.stringify({ type: 'snapshot', job })}\n\n`);

      // If job already finalized, close immediately
      if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
        res.write(`data: ${JSON.stringify({ type: 'done', status: job.status, result: job.result })}\n\n`);
        res.end();
        return true;
      }

      // Subscribe to real-time events
      const unsubscribe = this.jobQueue.subscribe(jobId, (event: JobEvent) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);

        if (event.type === 'job:completed' || event.type === 'job:failed' || event.type === 'job:cancelled') {
          res.write(`data: ${JSON.stringify({ type: 'done', status: event.type })}\n\n`);
          res.end();
          unsubscribe();
        }
      });

      req.on('close', () => {
        unsubscribe();
      });

      return true;
    }

    // ── GET /v1/agent/jobs/:id (단일 작업 상세 조회) ────────────────────────
    const jobDetailMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)$/);
    if (jobDetailMatch && method === 'GET') {
      const jobId = jobDetailMatch[1];
      const job = this.jobQueue.getJob(jobId);
      if (!job) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      this.sendJson(res, 200, { success: true, job });
      return true;
    }

    // ── POST /v1/agent/jobs/:id/cancel (작업 취소) ──────────────────────────
    const jobCancelMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/cancel$/);
    if (jobCancelMatch && method === 'POST') {
      const jobId = jobCancelMatch[1];
      const body = await this.parseJsonBody(req);
      const job = this.jobQueue.cancelJob(jobId, body.reason || 'User requested cancellation');
      if (!job) {
        this.sendJson(res, 404, { error: `Job [${jobId}] not found` });
        return true;
      }
      this.sendJson(res, 200, { success: true, job });
      return true;
    }

    // ── POST /v1/agent/jobs/:id/approve (HITL 승인) ─────────────────────────
    const jobApproveMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/approve$/);
    if (jobApproveMatch && method === 'POST') {
      const jobId = jobApproveMatch[1];
      const body = await this.parseJsonBody(req);
      const interruptId = body.interruptId || 'default';
      const approved = await this.workerPool.approveJob(jobId, interruptId);
      if (!approved) {
        this.sendJson(res, 400, { error: `Could not approve job [${jobId}]. Job is not awaiting approval.` });
        return true;
      }
      this.sendJson(res, 200, { success: true, message: 'Action approved. Job resumed.' });
      return true;
    }

    // ── POST /v1/agent/jobs/:id/reject (HITL 거절) ──────────────────────────
    const jobRejectMatch = pathname.match(/^\/v1\/agent\/jobs\/([^/]+)\/reject$/);
    if (jobRejectMatch && method === 'POST') {
      const jobId = jobRejectMatch[1];
      const body = await this.parseJsonBody(req);
      const interruptId = body.interruptId || 'default';
      const rejected = await this.workerPool.rejectJob(jobId, interruptId, body.reason);
      if (!rejected) {
        this.sendJson(res, 400, { error: `Could not reject job [${jobId}]. Job is not awaiting approval.` });
        return true;
      }
      this.sendJson(res, 200, { success: true, message: 'Action rejected. Job cancelled.' });
      return true;
    }

    // ── GET /v1/agent/tenants ───────────────────────────────────────────────
    if (pathname === '/v1/agent/tenants' && method === 'GET') {
      const tenants = this.tenantStore.listTenants();
      this.sendJson(res, 200, { success: true, tenants });
      return true;
    }

    // ── POST /v1/agent/tenants ──────────────────────────────────────────────
    if (pathname === '/v1/agent/tenants' && method === 'POST') {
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

    // ── POST /v1/agent/tenants/:id/keys (API 키 발급) ────────────────────────
    const keyMatch = pathname.match(/^\/v1\/agent\/tenants\/([^/]+)\/keys$/);
    if (keyMatch && method === 'POST') {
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

    // ── GET /v1/agent/traces ────────────────────────────────────────────────
    if (pathname === '/v1/agent/traces' && method === 'GET') {
      const limit = parsedUrl.query.limit ? parseInt(parsedUrl.query.limit as string, 10) : 50;
      const traces = this.tracer.listTraces({
        tenantId: tenant.tenantId === 'tenant_default' ? undefined : tenant.tenantId,
        limit,
      });
      this.sendJson(res, 200, { success: true, traces });
      return true;
    }

    // ── GET /v1/agent/traces/:id ────────────────────────────────────────────
    const traceMatch = pathname.match(/^\/v1\/agent\/traces\/([^/]+)$/);
    if (traceMatch && method === 'GET') {
      const traceId = traceMatch[1];
      if (parsedUrl.query.format === 'langfuse') {
        const lf = this.tracer.exportLangfuse(traceId);
        if (!lf) {
          this.sendJson(res, 404, { error: `Trace [${traceId}] not found` });
          return true;
        }
        this.sendJson(res, 200, lf);
        return true;
      }

      const trace = this.tracer.getTrace(traceId);
      if (!trace) {
        this.sendJson(res, 404, { error: `Trace [${traceId}] not found` });
        return true;
      }
      this.sendJson(res, 200, { success: true, trace });
      return true;
    }

    return false;
  }
}

export default AgentBackendRouter;

