// apps/yongyeon/src/server/http-server.js
// Zero-dependency local HTTP + SSE server for Yongyeon Sanctuary (default 127.0.0.1:3299).
// Zone A entrypoint: loopback security, Content-Type guard, route dispatcher, and lifecycle wiring.

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServerContext } from './context.js';
import { createBridgeLifecycle } from './bridge-lifecycle.js';
import { sendJson } from './http-utils.js';
import { createModsRouter } from './routes/mods.js';
import { createWorldRouter } from './routes/world.js';
import { createLiveVoiceRouter } from './routes/live-voice.js';
import { createCompanyRouter } from './routes/company.js';
import { createHideoutCoopRouter } from './routes/hideout-coop.js';
import { createCollabRouter } from './routes/collab.js';
import { createHideoutMessagingRouter } from './routes/hideout-messaging.js';
import { createPeersRouter } from './routes/peers.js';
import { createAvatarsMetaverseRouter } from './routes/avatars-metaverse.js';
import { createStaticRouter } from './routes/static.js';

export function createYongyeonServer({
  dbPath,
  port = 3299,
  host = '127.0.0.1',
  enableBrainBridge = true,
  syncIntervalMs = 10_000,
  ambientIntervalMs = syncIntervalMs > 0 ? 55_000 : 0,
  enableEventStream = syncIntervalMs > 0,
  peerRateLimitPerMin = 20,
  peerMaxHops = 3,
  bridgeOptions = {},
  agentVrmCacheDir = path.join(os.homedir(), '.cache', 'yongyeon', 'agents'),
} = {}) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Yongyeon must bind to a loopback address; remote access is not supported.');
  }
  const bindHost = host === 'localhost' ? '127.0.0.1' : host;

  const ctx = createServerContext({
    dbPath,
    enableBrainBridge,
    peerRateLimitPerMin,
    peerMaxHops,
    bridgeOptions,
    agentVrmCacheDir,
  });

  // Route modules are evaluated in order; collab precedes peers so
  // /api/world/peers/runner/* matches before /api/world/peers/:botId.
  const routers = [
    createModsRouter(ctx),
    createWorldRouter(ctx),
    createLiveVoiceRouter(ctx),
    createCompanyRouter(ctx),
    createHideoutCoopRouter(ctx),
    createCollabRouter(ctx),
    createHideoutMessagingRouter(ctx),
    createPeersRouter(ctx),
    createAvatarsMetaverseRouter(ctx),
    createStaticRouter(),
  ];
  const binaryPostMatchers = routers.flatMap((r) => r.binaryPostMatchers || []);

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    try {
      const authority = String(req.headers.host || '').toLowerCase();
      const actualPort = server.address()?.port;
      const allowedHosts = (bindHost === '::1' ? ['[::1]', 'localhost'] : ['127.0.0.1', 'localhost'])
        .map((h) => (actualPort === 80 ? h : `${h}:${actualPort}`));
      if (!allowedHosts.includes(authority)
        || (req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`)
        || req.headers['sec-fetch-site'] === 'cross-site') {
        return sendJson(res, 403, { ok: false, error: 'Untrusted local HTTP request' });
      }
      const parsedUrl = new URL(req.url || '/', `http://${authority}`);
      if (parsedUrl.origin !== new URL(`http://${authority}`).origin) {
        return sendJson(res, 403, { ok: false, error: 'Invalid request target' });
      }
      const pathname = parsedUrl.pathname;

      if (method !== 'GET' && method !== 'HEAD') {
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const binaryRule = binaryPostMatchers.find((rule) => rule.match(pathname, method));
        const allowed = binaryRule ? binaryRule.allowedContentTypes : ['application/json'];
        if (!allowed.includes(contentType)) {
          return sendJson(res, 415, { ok: false, error: `Content-Type must be ${allowed.join(' or ')}` });
        }
      }

      const routeCtx = { pathname, method, parsedUrl };
      for (const handle of routers) {
        if (await handle(req, res, routeCtx)) return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'Internal error' });
    }
  });

  const bridgeLifecycle = createBridgeLifecycle(ctx, {
    enableBrainBridge,
    syncIntervalMs,
    ambientIntervalMs,
    enableEventStream,
  });

  const start = async () => {
    await bridgeLifecycle.start();
    await new Promise((resolve) => server.listen(port, bindHost, resolve));
    const addr = server.address();
    return { port: typeof addr === 'object' && addr ? addr.port : port, host };
  };

  const close = async () => {
    bridgeLifecycle.stop();
    ctx.peerRunner.pauseAll('server_shutdown');
    ctx.unsubKernel();
    for (const res of ctx.sseClients) {
      try { res.end(); } catch {}
    }
    ctx.sseClients.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    ctx.kernel.close();
  };

  return {
    server,
    kernel: ctx.kernel,
    bridge: ctx.bridge,
    peerGateway: ctx.peerGateway,
    peerRunner: ctx.peerRunner,
    collabRooms: ctx.collabRooms,
    collabDag: ctx.collabDag,
    companyService: ctx.companyService,
    modRegistry: ctx.modRegistry,
    modRuntime: ctx.modRuntime,
    modCatalog: ctx.modCatalog,
    coopGames: ctx.coopGames,
    ownerToken: ctx.ownerAuth.getToken(),
    start,
    close,
    _handleLiveBrainEvent: bridgeLifecycle.handleLiveBrainEvent,
  };
}
