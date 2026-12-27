// src/server/middleware/http-utils.ts
// Standard HTTP Response & JSON Parsing Helpers

import http from 'http';
import fs from 'fs';
import path from 'path';

const LOCAL_ORIGIN_REGEX = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

export function resolveCorsOrigin(reqOrigin?: string): string | null {
  const configured = (process.env.BRAIN_CORS_ORIGIN || '').trim();
  if (configured === '*') return '*';
  if (configured) {
    const allowedList = configured.split(',').map((s) => s.trim()).filter(Boolean);
    if (reqOrigin && allowedList.includes(reqOrigin)) {
      return reqOrigin;
    }
    return null;
  }
  if (reqOrigin && LOCAL_ORIGIN_REGEX.test(reqOrigin)) {
    return reqOrigin;
  }
  return null;
}

export function applyCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const allowedOrigin = resolveCorsOrigin(originHeader);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    if (allowedOrigin !== '*') {
      res.setHeader('Vary', 'Origin');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-brain-token, x-api-key');
}

export function sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  res.end(JSON.stringify(data));
}

export interface ParseJsonBodyOptions {
  maxBytes?: number;
  requireContentType?: boolean;
}

export function parseJsonBody(
  req: http.IncomingMessage,
  maxBytesOrOptions: number | ParseJsonBodyOptions = 2 * 1024 * 1024
): Promise<any> {
  const opts = typeof maxBytesOrOptions === 'number'
    ? { maxBytes: maxBytesOrOptions, requireContentType: true }
    : maxBytesOrOptions;
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const requireContentType = opts.requireContentType !== false;

  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const method = (req.method || 'GET').toUpperCase();
    if (requireContentType && ['POST', 'PUT', 'PATCH'].includes(method)) {
      if (!contentType.toLowerCase().includes('application/json')) {
        return reject(new Error('Invalid Content-Type: application/json required'));
      }
    }

    let data = '';
    let bytes = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > maxBytes) {
        settled = true;
        req.pause();
        return reject(new Error('Payload Too Large'));
      }
      data += chunk.toString();
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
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

  // Path traversal & directory jail protection (block escaping to parent or sibling directories)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403);
    res.end('Access Denied');
    return;
  }

  let finalPath = resolved;
  if (!fs.existsSync(finalPath) || fs.statSync(finalPath).isDirectory()) {
    // Return explicit 404 for static resources with file extensions (js/css/png, etc.) instead of falling back to SPA index.html
    if (path.extname(cleaned)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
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
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  };

  const contentType = mimeTypes[ext] || 'text/plain';
  res.writeHead(200, { 'Content-Type': contentType });
  const stream = fs.createReadStream(finalPath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500);
    }
    if (!res.writableEnded) {
      res.end('Internal Server Error');
    }
  });
  stream.pipe(res);
}
