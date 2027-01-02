// apps/live-control/src/server.ts
// Standalone HTTP + SSE server for @ryuis-brain/live-control and Live Studio UI

import http from 'http';
import path from 'path';
import url from 'url';
import { fileURLToPath } from 'url';
import { applyCorsHeaders, resolveCorsOrigin, sendJson, serveStaticAsset } from './http-utils.js';
import liveStreamBridge, { type LiveStreamBridge } from './live-bridge.js';
import { handleLiveRoutes } from './live-routes.js';

export const SERVICE_VERSION = '2.2.2';

export interface LiveControlServerOptions {
  port?: number;
  host?: string;
  bridge?: LiveStreamBridge;
  staticDir?: string;
}

export class LiveControlServer {
  public port: number;
  public host: string;
  public bridge: LiveStreamBridge;
  public staticDir: string;
  public server: http.Server | null = null;

  constructor(options: LiveControlServerOptions = {}) {
    this.port =
      typeof options.port === 'number'
        ? options.port
        : Number(process.env.LIVE_CONTROL_PORT || process.env.PORT) || 3200;
    this.host = options.host || process.env.LIVE_CONTROL_HOST || '127.0.0.1';
    this.bridge = options.bridge || liveStreamBridge;
    this.staticDir = options.staticDir || path.resolve(import.meta.dirname, '..', 'web');
  }

  public async start(): Promise<http.Server> {
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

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
    this.bridge.stopAll();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  public async stopAsync(): Promise<void> {
    this.bridge.stopAll();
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

    // Browser CORS response headers alone do not prevent a state-changing POST.
    if (pathname.startsWith('/v1/live') && req.headers.origin !== undefined &&
        !resolveCorsOrigin(req.headers.origin)) {
      sendJson(res, 403, { error: 'Live origin not allowed' });
      return;
    }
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
          service: 'live-control',
          version: SERVICE_VERSION,
          geminiConfigured: this.bridge.isGeminiConfigured(),
          activeSessions: this.bridge.listSessions().length,
        });
        return;
      }

      if (pathname.startsWith('/v1/live')) {
        const handled = await handleLiveRoutes(req, res, pathname, method, parsedUrl, this.bridge);
        if (handled) return;
      }

      if (pathname.startsWith('/v1/')) {
        sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
        return;
      }

      serveStaticAsset(res, this.staticDir, pathname);
    } catch (err: any) {
      const msg = String(err?.message || 'Internal Server Error');
      const status = msg.includes('Payload Too Large') ? 413 : msg.includes('Invalid JSON') ? 400 : 500;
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
  const server = new LiveControlServer();
  const shutdown = () => {
    server.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.start().then(() => {
    const displayHost = server.host === '0.0.0.0' ? 'localhost' : server.host;
    console.log(`🎙️ Brain Live Control Studio live at http://${displayHost}:${server.port}`);
  }).catch((err) => {
    console.error('Failed to start Live Control server:', err);
    process.exit(1);
  });
}

export default LiveControlServer;
