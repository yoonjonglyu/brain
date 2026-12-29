// src/server/server.ts
// Brain Agent Multi-Channel Gateway Server & Web Dashboard
// Supports: Web SPA Dashboard, REST API, SSE Streaming, HITL Approval Broker

import http from 'http';
import path from 'path';
import url from 'url';

import config from '../infra/config/index.js';
import { DEFAULT_SERVER_PORT } from '../infra/defaults.js';
import PATHS, { isMainModule, isTestEnvironment, resolveDefaultGlobalWorkspace } from '../infra/paths.js';
import pathGuard from '../guards/path-guard.js';
import logger from '../infra/log/index.js';
import runner from '../core/engine/runner.js';
import assistant from '../modules/tasks/index.js';
import agentBackend from './agent-backend/index.js';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from './middleware/auth.js';
import { sendJson, parseJsonBody, serveStaticFile, applyCorsHeaders } from './middleware/http-utils.js';
import { handleSystemRoutes } from './routes/system-routes.js';
import { handleAssistantRoutes } from './routes/assistant-routes.js';
import { handleSessionRoutes } from './routes/session-routes.js';
import { handleMemoryRoutes } from './routes/memory-routes.js';
import { handleDesktopRoutes } from './routes/desktop-routes.js';
import { handlePublicWebhookTrigger, handleWebhookAdminRoutes } from './routes/webhook-routes.js';
import { handleDashboardRoutes, closeDashboardStreams } from './routes/dashboard-routes.js';
import { handleRsiRoutes } from './routes/rsi-routes.js';
import { handleDollRoutes } from './routes/doll-routes.js';
import { handleOpenAiCompatRoutes } from './routes/openai-compat-routes.js';
import { handleLiveRoutes } from './routes/live-routes.js';
import liveStreamBridge from '../modules/live-control/live-bridge.js';
import { desktopDriver } from '../modules/desktop/index.js';
import stateManager from '../infra/state/index.js';
import { checkpointAllSqliteDatabases, closeAllSqliteDatabases } from '../infra/sqlite.js';
import { pluginLoader } from '../plugins/index.js';
import { mcpClientManager } from '../plugins/mcp/mcp-client.js';
import { ensureCompositionBootstrapped, getRuntimeLifecycle } from '../kernel/bootstrap.js';

export interface BrainServerOptions {
  enableApi?: boolean;
  enableCockpit?: boolean;
  skipRuntimeInit?: boolean;
}

function isExternalApiPath(pathname: string): boolean {
  return (
    pathname === '/v1/chat/completions' ||
    pathname === '/v1/images/generations' ||
    pathname === '/v1/openapi.json' ||
    pathname.startsWith('/v1/agent/') ||
    pathname.startsWith('/v1/hooks')
  );
}

export class BrainServer {
  public port: number;
  public host: string;
  public staticDir: string;
  public server: http.Server | null;
  public serverToken: string;
  public authRequired: boolean;
  public enableApi: boolean;
  public enableCockpit: boolean;
  public skipRuntimeInit: boolean;
  private _walCheckpointTimer: ReturnType<typeof setInterval> | null = null;

  constructor(port?: number, host?: string, options: BrainServerOptions = {}) {
    this.port = typeof port === 'number'
      ? port
      : Number(process.env.PORT) || config.get('server.port', DEFAULT_SERVER_PORT) || DEFAULT_SERVER_PORT;
    this.host = host || process.env.BRAIN_HOST || config.get('server.host', '127.0.0.1');
    this.staticDir = path.join(import.meta.dirname, 'web');
    this.server = null;
    this.authRequired = resolveAuthRequired();
    this.serverToken = resolveServerToken();
    this.enableApi = options.enableApi !== false;
    this.enableCockpit = options.enableCockpit !== false;
    this.skipRuntimeInit = Boolean(options.skipRuntimeInit);
  }

  public verifyAuth(req: http.IncomingMessage, parsedUrl: url.UrlWithParsedQuery): boolean {
    return verifyAuth(req, parsedUrl, this.serverToken, this.authRequired);
  }

  async start(): Promise<http.Server> {
    ensureCompositionBootstrapped();
    process.env.BRAIN_SERVER_MODE = 'true';
    if (!this.skipRuntimeInit) {
      if (!isTestEnvironment() && !pathGuard.getExplicitWorkspaceRoot()) {
        const explicitEnvWs = process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT;
        const inPackageRoot = path.resolve(process.cwd()) === path.resolve(PATHS.packageRoot);
        if (explicitEnvWs || inPackageRoot) {
          const ws = resolveDefaultGlobalWorkspace();
          pathGuard.setWorkspaceRoot(ws);
          logger.info(`[BrainServer] Global Workspace Root: ${ws}`);
        }
      }
      await runner.initialize();
      logger.info(`[BrainServer] Runtime initialized.`);

      // Start 24/7 autonomous assistant task worker (delegate to gateway when BRAIN_DISABLE_WORKER=true)
      const disableWorker = process.env.BRAIN_DISABLE_WORKER === 'true' || process.env.BRAIN_DISABLE_WORKER === '1';
      if (!disableWorker) {
        assistant.startWorker(runner);
      } else {
        logger.info(`[BrainServer] Background assistant worker disabled (BRAIN_DISABLE_WORKER=${process.env.BRAIN_DISABLE_WORKER}).`);
      }
    }

    // Start AI agent backend subsystem only when external API is enabled
    if (this.enableApi) {
      await agentBackend.start();
    }

    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    if (this.enableApi) {
      agentBackend.attachWebSocket(this.server);
    }

    if (this._walCheckpointTimer) {
      clearInterval(this._walCheckpointTimer);
    }
    this._walCheckpointTimer = setInterval(() => {
      try {
        checkpointAllSqliteDatabases('TRUNCATE');
      } catch {}
    }, 5 * 60 * 1000);
    if (typeof this._walCheckpointTimer.unref === 'function') {
      this._walCheckpointTimer.unref();
    }

    await new Promise<void>((resolve, reject) => {
      const srv = this.server!;
      srv.once('error', reject);
      srv.listen(this.port, this.host, () => {
        srv.removeListener('error', reject);
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        const displayHost = this.host === '0.0.0.0' ? 'localhost' : this.host;
        logger.info(`🚀 [BrainServer] Web Dashboard & API Server live at: http://${displayHost}:${this.port}`);
        console.log(`\n========================================================`);
        console.log(`🌐 Brain Agent Web Dashboard: http://${displayHost}:${this.port}`);
        if (this.host === '0.0.0.0') {
          console.log(`📡 Remote Access Binding:    0.0.0.0:${this.port} (All network interfaces)`);
        }
        if (this.authRequired) {
          const masked = this.serverToken && this.serverToken.length > 8
            ? `${this.serverToken.slice(0, 4)}***${this.serverToken.slice(-4)}`
            : '***';
          console.log(`🔑 Server Auth Token:        ${masked} (full token stored in ~/.brain/data/server.token)`);
          console.log(`🔗 Web Dashboard URL:        http://${displayHost}:${this.port}/ (authenticate with x-brain-token / Authorization Bearer header)`);
        }
        console.log(`📡 REST API & HITL Broker:    http://${displayHost}:${this.port}/v1/`);
        console.log(`⚡ Agent Async Queue & WS:     http://${displayHost}:${this.port}/v1/agent/`);
        console.log(`🤖 24/7 Secretary Worker:     Running in background`);
        console.log(`========================================================\n`);
        resolve();
      });
    });

    return this.server;
  }

  sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
    sendJson(res, statusCode, data);
  }

  stop(): void {
    if (this._walCheckpointTimer) {
      clearInterval(this._walCheckpointTimer);
      this._walCheckpointTimer = null;
    }
    closeDashboardStreams();
    liveStreamBridge.stopAll();
    if (this.enableApi) {
      agentBackend.stop();
    }
    if (!this.skipRuntimeInit) {
      try {
        stateManager.flushPending();
        checkpointAllSqliteDatabases();
      } catch {}
      assistant.stopWorker();
      void mcpClientManager.closeAll().catch(() => {});
      void pluginLoader.unloadAll().catch(() => {});
      void desktopDriver.dispose().catch(() => {});
    }
    if (this.server) {
      this.server.close();
      logger.info(`[BrainServer] Server stopped.`);
    }
  }

  async stopAsync(): Promise<void> {
    if (this._walCheckpointTimer) {
      clearInterval(this._walCheckpointTimer);
      this._walCheckpointTimer = null;
    }
    closeDashboardStreams();
    liveStreamBridge.stopAll();
    if (this.enableApi) {
      agentBackend.stop();
    }
    if (!this.skipRuntimeInit) {
      try {
        stateManager.flushPending();
        checkpointAllSqliteDatabases();
      } catch (err: any) {
        logger.debug(`[BrainServer] stopAsync checkpoint skipped: ${err?.message || err}`);
      }
      assistant.stopWorker();
      const rt = getRuntimeLifecycle();
      const runtimeServices = rt ? rt.healthSnapshot().services : [];
      if (rt && runtimeServices.length > 0) {
        await rt.shutdown();
      } else {
        await Promise.allSettled([
          mcpClientManager.closeAll(),
          pluginLoader.unloadAll(),
          desktopDriver.dispose(),
        ]);
      }
    }
    if (this.server) {
      const srv = this.server;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      logger.info(`[BrainServer] Server stopped.`);
    }
  }

  async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = url.parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method || 'GET').toUpperCase();

    // CORS Headers (allow localhost by default + BRAIN_CORS_ORIGIN whitelist)
    applyCorsHeaders(req, res);

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // ── 1. API Routes ──────────────────────────────────────────────────────
      if (pathname.startsWith('/v1/')) {
        if (!this.enableApi && (!this.enableCockpit || isExternalApiPath(pathname))) {
          this.sendJson(res, 404, {
            error: this.enableCockpit
              ? 'External REST API is disabled (Cockpit-only mode)'
              : 'REST API is disabled on this server instance',
            code: 'API_DISABLED',
          });
          return;
        }

        // Inbound webhook trigger (POST /v1/hooks/:id) authenticates via per-webhook HMAC/Secret signature
        if (method === 'POST' && /^\/v1\/hooks\/[^/]+$/.test(pathname)) {
          if (await handlePublicWebhookTrigger(req, res, pathname, method)) {
            return;
          }
        }

        // Agent backend & OpenAI-compatible AI service endpoints enforce unified tenant/server-token auth inside their routers
        if (
          pathname.startsWith('/v1/agent/') ||
          pathname === '/v1/chat/completions' ||
          pathname === '/v1/images/generations'
        ) {
          await this.handleApi(req, res, pathname, method, parsedUrl);
          return;
        }

        // Allow public monitoring/docs on GET /v1/health and /v1/openapi.json; require token auth for all other /v1/* routes
        if (pathname !== '/v1/health' && pathname !== '/v1/openapi.json' && !this.verifyAuth(req, parsedUrl)) {
          this.sendJson(res, 401, {
            error: 'Unauthorized: Valid server token required for remote API access',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        await this.handleApi(req, res, pathname, method, parsedUrl);
        return;
      }

      // ── 2. Static Web Dashboard Routes ─────────────────────────────────────
      if (!this.enableCockpit) {
        this.sendJson(res, 404, {
          error: 'Web Cockpit UI is disabled on this server instance',
          code: 'COCKPIT_DISABLED',
        });
        return;
      }
      serveStaticFile(res, this.staticDir, pathname);
    } catch (err: any) {
      const msg = String(err?.message || 'Internal Server Error');
      const status =
        msg.includes('Payload Too Large') || msg.includes('payload too large')
          ? 413
          : msg.includes('Invalid Content-Type')
            ? 415
            : msg.includes('Invalid JSON')
              ? 400
              : 500;
      if (status >= 500) {
        logger.error(`[BrainServer] Request error: ${msg}`, { error: err });
      }
      this.sendJson(res, status, { error: msg });
    }
  }

  async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<void> {
    // 1. AI Agent Backend & OpenAI-Compatible AI Service Gateway (/v1/agent/*, /v1/chat/completions, /v1/images/generations, /v1/openapi.json)
    if (await handleOpenAiCompatRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    if (pathname.startsWith('/v1/agent/')) {
      const handled = await agentBackend.handleHttp(req, res, pathname, method, parsedUrl);
      if (handled) return;
    }

    // 2. Assistant 24/7 Secretary API Routes (/v1/assistant/*)
    if (await handleAssistantRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 3. Interactive Sessions API Routes (/v1/sessions/*)
    if (await handleSessionRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 4. Unified Memory Management API Routes (/v1/memory/*)
    if (await handleMemoryRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 5. System, Model, Config, Env, Profile, Skills, Gateway Routes
    if (await handleSystemRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 6. Inbound Webhook Management Routes (/v1/hooks)
    if (await handleWebhookAdminRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 7. App-Agnostic Remote Desktop Control Routes (/v1/desktop/*)
    if (await handleDesktopRoutes(req, res, pathname, method, parsedUrl, this.port)) {
      return;
    }

    // 8. Mission Control Telemetry & SSE Events Stream (/v1/dashboard/overview, /v1/events/stream)
    if (await handleDashboardRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 9. RSI Inspection, Promotion, Rejection & Reconciliation (/v1/rsi/*)
    if (await handleRsiRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 10. Dolls Autonomous Identity Routes (/v1/dolls/*)
    if (await handleDollRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 11. Real-Time Multimodal Live Streaming Routes (/v1/live/*)
    if (await handleLiveRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // Fallback 404
    this.sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
  }

  handleStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
    serveStaticFile(res, this.staticDir, pathname);
  }

  _parseJsonBody(req: http.IncomingMessage, maxBytes: number = 2 * 1024 * 1024): Promise<any> {
    return parseJsonBody(req, maxBytes);
  }
}

if (isMainModule(import.meta.filename)) {
  const server = new BrainServer();
  const shutdownServer = () => {
    try {
      server.stop();
    } finally {
      closeAllSqliteDatabases();
      process.exit(0);
    }
  };
  process.once('SIGINT', shutdownServer);
  process.once('SIGTERM', shutdownServer);
  server.start().catch((err) => {
    console.error('Failed to start server:', err);
    closeAllSqliteDatabases();
    process.exit(1);
  });
}

export default BrainServer;
