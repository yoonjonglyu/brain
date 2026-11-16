// src/server/server.ts
// Brain Agent Multi-Channel Gateway Server & Web Dashboard
// 지원: Web SPA Dashboard, REST API, SSE Streaming, HITL Approval Broker

import http from 'http';
import path from 'path';
import url from 'url';

import config from '../infra/config';
import logger from '../infra/log';
import runner from '../core/engine/runner';
import assistant from '../modules/tasks';
import agentBackend from './agent-backend';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from './middleware/auth';
import { sendJson, parseJsonBody, serveStaticFile, applyCorsHeaders } from './middleware/http-utils';
import { handleSystemRoutes } from './routes/system-routes';
import { handleAssistantRoutes } from './routes/assistant-routes';
import { handleSessionRoutes } from './routes/session-routes';
import { handlePublicWebhookTrigger, handleWebhookAdminRoutes } from './routes/webhook-routes';

export class BrainServer {
  public port: number;
  public host: string;
  public staticDir: string;
  public server: http.Server | null;
  public serverToken: string;
  public authRequired: boolean;

  constructor(port?: number, host?: string) {
    this.port = typeof port === 'number'
      ? port
      : Number(process.env.PORT) || config.get('server.port', 3199) || 3000;
    this.host = host || process.env.BRAIN_HOST || config.get('server.host', '0.0.0.0');
    this.staticDir = path.join(__dirname, 'web');
    this.server = null;
    this.authRequired = resolveAuthRequired();
    this.serverToken = resolveServerToken();
  }

  public verifyAuth(req: http.IncomingMessage, parsedUrl: url.UrlWithParsedQuery): boolean {
    return verifyAuth(req, parsedUrl, this.serverToken, this.authRequired);
  }

  async start(): Promise<http.Server> {
    await runner.initialize();
    logger.info(`[BrainServer] Runtime initialized.`);

    // 24/7 자율 비서 태스크 워커 기동 (BRAIN_DISABLE_WORKER=true 시 게이트웨이에 위임)
    const disableWorker = process.env.BRAIN_DISABLE_WORKER === 'true' || process.env.BRAIN_DISABLE_WORKER === '1';
    if (!disableWorker) {
      assistant.startWorker(runner);
    } else {
      logger.info(`[BrainServer] Background assistant worker disabled (BRAIN_DISABLE_WORKER=${process.env.BRAIN_DISABLE_WORKER}).`);
    }

    // AI 에이전트 백엔드 서브시스템 기동 (비동기 큐 워커 풀)
    await agentBackend.start();

    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    agentBackend.attachWebSocket(this.server);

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
          console.log(`🔑 Server Auth Token:        ${this.serverToken}`);
          console.log(`🔗 Remote Auth URL:          http://${displayHost}:${this.port}/?token=${this.serverToken}`);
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
    assistant.stopWorker();
    agentBackend.stop();
    if (this.server) {
      this.server.close();
      logger.info(`[BrainServer] Server stopped.`);
    }
  }

  async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = url.parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method || 'GET').toUpperCase();

    // CORS Headers (로컬호스트 기본 허용 + BRAIN_CORS_ORIGIN 화이트리스트)
    applyCorsHeaders(req, res);

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // ── 1. API 라우트 ──────────────────────────────────────────────────────
      if (pathname.startsWith('/v1/')) {
        // 인바운드 웹훅 트리거(POST /v1/hooks/:id)는 웹훅별 HMAC/Secret 서명으로 인증
        if (method === 'POST' && /^\/v1\/hooks\/[^/]+$/.test(pathname)) {
          if (await handlePublicWebhookTrigger(req, res, pathname, method)) {
            return;
          }
        }

        // GET /v1/health 는 public 모니터링 허용, 그 외 /v1/* 은 원격 토큰 인증 적용
        if (pathname !== '/v1/health' && !this.verifyAuth(req, parsedUrl)) {
          this.sendJson(res, 401, {
            error: 'Unauthorized: Valid server token required for remote API access',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        await this.handleApi(req, res, pathname, method, parsedUrl);
        return;
      }

      // ── 2. 정적 Web Dashboard 라우트 ───────────────────────────────────────
      serveStaticFile(res, this.staticDir, pathname);
    } catch (err: any) {
      logger.error(`[BrainServer] Request error: ${err.message}`, { error: err });
      this.sendJson(res, 500, { error: err.message });
    }
  }

  async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<void> {
    // 1. AI Agent Backend Modular Subsystem (/v1/agent/*)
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

    // 4. System, Model, Config, Env, Profile, Skills, Gateway Routes
    if (await handleSystemRoutes(req, res, pathname, method, parsedUrl)) {
      return;
    }

    // 5. Inbound Webhook Management Routes (/v1/hooks)
    if (await handleWebhookAdminRoutes(req, res, pathname, method, parsedUrl)) {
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

if (require.main === module) {
  const server = new BrainServer();
  server.start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default BrainServer;
module.exports = BrainServer;
module.exports.BrainServer = BrainServer;
module.exports.default = BrainServer;
