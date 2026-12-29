// apps/yongyeon/src/server/routes/static.js
// Static web-play asset serving with automatic offline /vendor/* importmap rewriting.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIME_TYPES, sendJson } from '../http-utils.js';

const ROUTES_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(ROUTES_DIR, '..', '..', 'renderers', 'web-play');

export function createStaticRouter() {
  return async function handleStaticRoute(req, res, { pathname, method }) {
    if (pathname === '/favicon.ico' && (method === 'GET' || method === 'HEAD')) {
      res.writeHead(204);
      res.end();
      return true;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return false;
    }

    const rel = pathname === '/'
      ? 'index.html'
      : pathname === '/live' || pathname === '/live/'
      ? 'live.html'
      : pathname === '/mobile' || pathname === '/mobile/'
      ? 'mobile.html'
      : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(WEB_DIR, rel);

    if (resolved.startsWith(WEB_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      const cacheHeader = pathname.startsWith('/motions/') || pathname.startsWith('/models/') || pathname.startsWith('/vendor/')
        ? 'public, max-age=3600'
        : 'no-cache';
      const hasOfflineVendor = ext === '.html'
        && fs.existsSync(path.join(WEB_DIR, 'vendor', 'three.module.js'))
        && fs.existsSync(path.join(WEB_DIR, 'vendor', 'three-vrm.module.min.js'));
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': cacheHeader,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
      });
      if (method === 'HEAD') {
        res.end();
      } else if (hasOfflineVendor) {
        const html = fs.readFileSync(resolved, 'utf8')
          .replace('https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js', '/vendor/three.module.js')
          .replace('https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/', '/vendor/addons/')
          .replace('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.7.0/lib/three-vrm.module.min.js', '/vendor/three-vrm.module.min.js');
        res.end(html);
      } else {
        const stream = fs.createReadStream(resolved);
        stream.on('error', () => {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: 'Failed to read static asset' });
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
      }
      return true;
    }

    return false;
  };
}
