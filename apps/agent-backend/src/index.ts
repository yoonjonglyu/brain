// apps/agent-backend/src/index.ts
// Standalone Multi-Tenant AI Agent Backend Facade

import http from 'http';
import url from 'url';
import { TenantStore } from './tenant/tenant-store.js';
import { AuthMiddleware } from './tenant/auth-middleware.js';
import { JobStore } from './queue/job-store.js';
import { JobQueue } from './queue/job-queue.js';
import { HttpBrainJobExecutor, type JobExecutor } from './queue/job-executor.js';
import { JobWorkerPool } from './queue/job-worker.js';
import { AgentTracer } from './telemetry/tracer.js';
import { AgentWebSocketGateway } from './websocket/native-ws.js';
import { AgentBackendRouter } from './backend-router.js';
import { closeAllBackendDatabases } from './infra/storage.js';

export * from './types.js';
export * from './tenant/tenant-store.js';
export * from './tenant/auth-middleware.js';
export * from './queue/job-store.js';
export * from './queue/job-queue.js';
export * from './queue/job-executor.js';
export * from './queue/job-worker.js';
export * from './telemetry/tracer.js';
export * from './websocket/native-ws.js';
export * from './backend-router.js';
export { closeAllBackendDatabases } from './infra/storage.js';

export interface AgentBackendOptions {
  dataDir?: string;
  executor?: JobExecutor;
  maxConcurrent?: number;
}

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
  public jobStore: JobStore;
  public jobQueue: JobQueue;
  public workerPool: JobWorkerPool;
  public tracer: AgentTracer;
  public wsGateway: AgentWebSocketGateway;
  public router: AgentBackendRouter;
  private isStarted: boolean = false;

  constructor(options: AgentBackendOptions = {}) {
    if (options.dataDir || options.executor || options.maxConcurrent !== undefined) {
      this.tenantStore = new TenantStore(options.dataDir);
      this.jobStore = new JobStore(options.dataDir);
      this.jobQueue = new JobQueue(this.jobStore);
      this.workerPool = new JobWorkerPool(
        this.jobQueue,
        this.tenantStore,
        options.maxConcurrent,
        options.executor || new HttpBrainJobExecutor()
      );
      this.tracer = new AgentTracer(options.dataDir);
      this.authMiddleware = new AuthMiddleware(this.tenantStore);
      this.wsGateway = new AgentWebSocketGateway(this.jobQueue, this.workerPool, this.tenantStore);
      this.router = new AgentBackendRouter(
        this.tenantStore,
        this.authMiddleware,
        this.jobQueue,
        this.workerPool,
        this.tracer
      );
    } else {
      this.tenantStore = TenantStore.getInstance();
      this.jobStore = JobStore.getInstance();
      this.authMiddleware = new AuthMiddleware(this.tenantStore);
      this.jobQueue = JobQueue.getInstance(this.jobStore);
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
  }

  public async start(): Promise<void> {
    if (this.isStarted) return;
    this.workerPool.start();
    this.isStarted = true;
  }

  public stop(): void {
    this.workerPool.stop();
    this.wsGateway.closeAll();
    this.isStarted = false;
  }

  public close(): void {
    this.stop();
    this.tenantStore.close();
    this.jobStore.close();
    this.tracer.close();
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
