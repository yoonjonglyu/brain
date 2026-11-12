// src/server/middleware/http-utils.ts
// Standard HTTP Response & JSON Parsing Helpers

import http from 'http';
import fs from 'fs';
import path from 'path';

export function sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

export function parseJsonBody(
  req: http.IncomingMessage,
  maxBytes: number = 2 * 1024 * 1024
): Promise<any> {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const method = (req.method || 'GET').toUpperCase();
    if (['POST', 'PUT', 'PATCH'].includes(method)) {
      if (!contentType.toLowerCase().includes('application/json')) {
        return reject(new Error('Invalid Content-Type: application/json required'));
      }
    }

    let data = '';
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        req.destroy();
        return reject(new Error('Payload Too Large'));
      }
      data += chunk.toString();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

export function serveStaticFile(
  res: http.ServerResponse,
  staticDir: string,
  pathname: string
): void {
  let cleaned = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch (_) {}
  cleaned = cleaned.replace(/\0/g, '');

  const resolved = path.resolve(staticDir, cleaned);
  const rel = path.relative(staticDir, resolved);

  // Path traversal & directory jail 보호 (상위 디렉토리 및 인접 디렉토리 탈출 차단)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403);
    res.end('Access Denied');
    return;
  }

  let finalPath = resolved;
  if (!fs.existsSync(finalPath) || fs.statSync(finalPath).isDirectory()) {
    finalPath = path.join(staticDir, 'index.html');
  }

  if (!fs.existsSync(finalPath)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(finalPath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json',
    '.obj': 'text/plain; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };

  const contentType = mimeTypes[ext] || 'text/plain';
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(finalPath).pipe(res);
}

