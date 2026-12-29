// apps/yongyeon/src/server/http-utils.js
// Shared HTTP response, body-parsing, and error-status helpers for the Yongyeon server.

import { MOD_ERROR_CODES } from '../mods/errors.js';

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
};

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
  });
  res.end(payload);
}

export function modErrorStatus(err) {
  const code = err?.code;
  if (code === MOD_ERROR_CODES.ERR_MOD_SEQ_CONFLICT) return 409;
  if (code === MOD_ERROR_CODES.ERR_MOD_ENTITLEMENT_LOCKED) return 402;
  if (code === MOD_ERROR_CODES.ERR_MOD_TICKET_EXPIRED || code === MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID) return 401;
  if (code === MOD_ERROR_CODES.ERR_MOD_OFFLINE_UNAVAILABLE) return 503;
  if (code === MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED || code === MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE) return 403;
  if (code === MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED) return 413;
  return 400;
}

export async function readJsonBody(req, maxBytes = 256 * 1024) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export async function readBinaryBody(req, maxBytes = 60 * 1024 * 1024) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Avatar file exceeds 60 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
