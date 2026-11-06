// src/server/agent-backend/index.ts
// Production AI Agent Backend Subsystem Facade

import http from 'http';
import url from 'url';
import { TenantStore } from './tenant/tenant-store';
import { AuthMiddleware } from './tenant/auth-middleware';
import { JobQueue } from './queue/job-queue';
import { JobWorkerPool } from './queue/job-worker';
import { AgentTracer } from './telemetry/tracer';
import { AgentWebSocketGateway } from './websocket/native-ws';
import { AgentBackendRouter } from './backend-router';

export * from './types';
export * from './tenant/tenant-store';
export * from './tenant/auth-middleware';
export * from './queue/job-queue';
export * from './queue/job-worker';
export * from './telemetry/tracer';
export * from './websocket/native-ws';
export * from './backend-router';

export class AgentBackend {
  private static instance: AgentBackend | null = null;

  public static getInstance(): AgentBackend {
    if (!AgentBackend.instance) {
      AgentBackend.instance = new AgentBackend();
    }
    return AgentBackend.instance;
  }

  public tenantStore: TenantStore;
  public authMiddleware: AuthMiddleware;
  public jobQueue: JobQueue;
  public workerPool: JobWorkerPool;
  public tracer: AgentTracer;
  public wsGateway: AgentWebSocketGateway;
  public router: AgentBackendRouter;
  private isStarted: boolean = false;

  constructor() {
    this.tenantStore = TenantStore.getInstance();
    this.authMiddleware = new AuthMiddleware(this.tenantStore);
    this.jobQueue = JobQueue.getInstance();
    this.workerPool = JobWorkerPool.getInstance(this.jobQueue, this.tenantStore);
    this.tracer = AgentTracer.getInstance();
    this.wsGateway = AgentWebSocketGateway.getInstance(this.jobQueue, this.workerPool, this.tenantStore);
    this.router = AgentBackendRouter.getInstance(
      this.tenantStore,
      this.authMiddleware,
      this.jobQueue,
      this.workerPool,
      this.tracer
    );
  }

  public async start(): Promise<void> {
    if (this.isStarted) return;
    this.workerPool.start();
    this.isStarted = true;
  }

  public stop(): void {
    if (!this.isStarted) return;
    this.workerPool.stop();
    this.wsGateway.closeAll();
    this.isStarted = false;
  }

  public attachWebSocket(server: http.Server): void {
    this.wsGateway.attach(server);
  }

  public async handleHttp(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<boolean> {
    return this.router.handle(req, res, pathname, method, parsedUrl);
  }
}

export const agentBackend = AgentBackend.getInstance();
export default agentBackend;

