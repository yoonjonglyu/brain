// apps/agent-backend/src/server.ts
// Standalone HTTP + RFC 6455 WebSocket Server for @ryuis-brain/agent-backend

import http from 'http';
import path from 'path';
import url from 'url';
import { fileURLToPath } from 'url';
import { AgentBackend, type AgentBackendOptions } from './index.js';
import { applyCorsHeaders, sendJson } from './http/utils.js';
import { closeAllBackendDatabases } from './infra/storage.js';

export const SERVICE_VERSION = '2.1.1';

export interface AgentBackendServerOptions extends AgentBackendOptions {
  port?: number;
  host?: string;
  startWorker?: boolean;
  backend?: AgentBackend;
}

export class AgentBackendServer {
  public port: number;
  public host: string;
  public backend: AgentBackend;
  public server: http.Server | null = null;
  private startWorker: boolean;

  constructor(options: AgentBackendServerOptions = {}) {
    this.port =
      typeof options.port === 'number'
        ? options.port
        : Number(process.env.AGENT_BACKEND_PORT || process.env.PORT) || 3100;
    this.host = options.host || process.env.AGENT_BACKEND_HOST || '127.0.0.1';
    this.startWorker = options.startWorker !== false;
    this.backend = options.backend || new AgentBackend(options);
  }

  public async start(): Promise<http.Server> {
    if (this.startWorker) {
      await this.backend.start();
    } else {
      this.backend.workerPool.stop();
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.backend.attachWebSocket(this.server);

    await new Promise<void>((resolve, reject) => {
      const srv = this.server!;
      srv.once('error', reject);
      srv.listen(this.port, this.host, () => {
        srv.removeListener('error', reject);
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.server;
  }

  public stop(): void {
    this.backend.stop();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  public async stopAsync(): Promise<void> {
    this.backend.stop();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  public async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = url.parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method || 'GET').toUpperCase();

    applyCorsHeaders(req, res);

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (pathname === '/v1/health' && method === 'GET') {
        sendJson(res, 200, {
          status: 'healthy',
          service: 'agent-backend',
          version: SERVICE_VERSION,
          agentBackend: 'ready',
        });
        return;
      }

      if (pathname.startsWith('/v1/agent/')) {
        const handled = await this.backend.handleHttp(req, res, pathname, method, parsedUrl);
        if (handled) return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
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
      sendJson(res, status, { error: msg });
    }
  }
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  const server = new AgentBackendServer();
  const shutdown = () => {
    try {
      server.stop();
    } finally {
      closeAllBackendDatabases();
      process.exit(0);
    }
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.start().then(() => {
    const displayHost = server.host === '0.0.0.0' ? 'localhost' : server.host;
    console.log(`⚡ Brain Agent Backend live at http://${displayHost}:${server.port} (WS: /v1/agent/ws)`);
  }).catch((err) => {
    console.error('Failed to start Agent Backend server:', err);
    closeAllBackendDatabases();
    process.exit(1);
  });
}

export default AgentBackendServer;
