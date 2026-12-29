// apps/cockpit/src/server.js
// Standalone static server + /v1/* reverse proxy (including SSE) for @ryuis-brain/cockpit

import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';

export const COCKPIT_PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

export function serveStaticAsset(res, staticDir, pathname) {
  const safeRoot = path.resolve(staticDir);
  let decoded = '/';
  try {
    decoded = decodeURIComponent(pathname || '/');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const cleaned = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(safeRoot, cleaned || 'index.html');
  const rel = path.relative(safeRoot, candidate);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let finalPath = candidate;
  if (!fs.existsSync(finalPath) || fs.statSync(finalPath).isDirectory()) {
    if (!path.extname(cleaned)) {
      finalPath = path.join(safeRoot, 'index.html');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }

  if (!fs.existsSync(finalPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(finalPath).toLowerCase();
  const data = fs.readFileSync(finalPath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': data.length,
  });
  res.end(data);
}

function proxyApiRequest(req, res, apiBaseUrl) {
  let targetUrl;
  try {
    targetUrl = new URL(req.url || '/', apiBaseUrl);
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid BRAIN_API_URL configuration.' }));
    return;
  }

  const transport = targetUrl.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: targetUrl.host };

  const proxyReq = transport.request(
    {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: `Upstream Brain API unreachable (${apiBaseUrl}): ${err.message}`,
          code: 'UPSTREAM_UNREACHABLE',
        })
      );
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  res.on('close', () => {
    if (!proxyReq.destroyed && !res.writableEnded) {
      proxyReq.destroy();
    }
  });

  req.pipe(proxyReq);
}

export function createCockpitServer(options = {}) {
  const staticDir = options.staticDir ? path.resolve(options.staticDir) : COCKPIT_PUBLIC_DIR;
  const apiUrl = String(options.apiUrl || process.env.BRAIN_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    if (pathname.startsWith('/v1/')) {
      proxyApiRequest(req, res, apiUrl);
      return;
    }

    serveStaticAsset(res, staticDir, pathname);
  });

  return server;
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  const port = Number(process.env.COCKPIT_PORT || process.env.PORT) || 3198;
  const host = process.env.COCKPIT_HOST || '127.0.0.1';
  const apiUrl = String(process.env.BRAIN_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const server = createCockpitServer({ apiUrl });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.listen(port, host, () => {
    const displayHost = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`🖥️  Brain Web Cockpit live at http://${displayHost}:${port} (proxying /v1/* -> ${apiUrl})`);
  });
}
