// apps/agent-backend/src/http/utils.ts
// Self-contained HTTP, auth, CORS, JSON body & inbound image helpers

import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import url from 'url';

export interface NormalizedImage {
  mimeType: string;
  base64: string;
  label?: string;
}

export interface ParseJsonBodyOptions {
  maxBytes?: number;
  requireContentType?: boolean;
}

let cachedGeneratedToken: string | null = null;

export function resolveAuthRequired(): boolean {
  if (
    (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') &&
    process.env.BRAIN_FORCE_AUTH !== 'true'
  ) {
    return false;
  }
  return true;
}

export function resolveServerToken(): string {
  if (process.env.BRAIN_SERVER_TOKEN && process.env.BRAIN_SERVER_TOKEN.trim()) {
    return process.env.BRAIN_SERVER_TOKEN.trim();
  }
  const brainHome = process.env.BRAIN_HOME ? path.resolve(process.env.BRAIN_HOME) : path.join(os.homedir(), '.brain');
  const candidates = [
    path.join(brainHome, 'server.token'),
    path.join(brainHome, 'data', 'server.token'),
  ];
  for (const tokenFile of candidates) {
    try {
      if (fs.existsSync(tokenFile)) {
        const existing = fs.readFileSync(tokenFile, 'utf8').trim();
        if (existing) return existing;
      }
    } catch {
      // Continue to next candidate
    }
  }
  if (!cachedGeneratedToken) {
    cachedGeneratedToken = crypto.randomBytes(24).toString('hex');
  }
  return cachedGeneratedToken;
}

export function verifyServerToken(
  req: http.IncomingMessage,
  parsedUrl: url.UrlWithParsedQuery,
  serverToken: string,
  authRequired: boolean
): boolean {
  if (!authRequired) return true;

  const authHeader = req.headers['authorization'];
  let bearerToken = '';
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    bearerToken = authHeader.slice(7).trim();
  }
  const headerToken = ((req.headers['x-brain-token'] as string) || '').trim();
  const queryToken = ((parsedUrl.query?.token as string) || '').trim();

  const candidate = bearerToken || headerToken || queryToken;
  if (!candidate) return false;

  try {
    const candidateBuf = Buffer.from(candidate);
    const expectedBuf = Buffer.from(serverToken);
    if (candidateBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function resolveCorsOrigin(originHeader?: string): string | null {
  if (!originHeader) return null;
  const trimmed = originHeader.trim();
  if (!trimmed) return null;

  const extraRaw = process.env.BRAIN_CORS_ORIGIN || '';
  const extraOrigins = extraRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extraOrigins.includes('*')) return '*';
  if (extraOrigins.includes(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
      return trimmed;
    }
  } catch {
    return null;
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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Brain-Token, X-Tenant-Id');
}

export function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

export function parseJsonBody(
  req: http.IncomingMessage,
  options: number | ParseJsonBodyOptions = 2 * 1024 * 1024
): Promise<any> {
  const maxBytes = typeof options === 'number' ? options : options.maxBytes ?? 2 * 1024 * 1024;
  const requireContentType = typeof options === 'number' ? true : options.requireContentType !== false;

  return new Promise((resolve, reject) => {
    if (requireContentType) {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct && !ct.includes('application/json')) {
        reject(new Error('Invalid Content-Type: application/json required'));
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        reject(new Error(`Payload Too Large: exceeded ${maxBytes} bytes`));
        req.resume();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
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

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export async function normalizeInboundImages(
  rawImages: unknown,
  options: { maxImages?: number; maxBytesPerImage?: number } = {}
): Promise<NormalizedImage[]> {
  if (!Array.isArray(rawImages) || rawImages.length === 0) return [];
  const maxImages = options.maxImages ?? 4;
  const maxBytes = options.maxBytesPerImage ?? 6 * 1024 * 1024;
  if (rawImages.length > maxImages) {
    throw new Error(`Too many images (max ${maxImages}).`);
  }

  const normalized: NormalizedImage[] = [];
  for (const item of rawImages) {
    let mimeType = 'image/png';
    let base64 = '';
    let label: string | undefined;

    if (typeof item === 'string') {
      const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(item.trim());
      if (!m) {
        throw new Error('Only base64 data URI images are accepted.');
      }
      mimeType = m[1].toLowerCase();
      base64 = m[2].replace(/\s+/g, '');
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      if (typeof obj.dataUrl === 'string') {
        const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(obj.dataUrl.trim());
        if (!m) throw new Error('Invalid image dataUrl.');
        mimeType = m[1].toLowerCase();
        base64 = m[2].replace(/\s+/g, '');
      } else {
        mimeType = String(obj.mimeType || 'image/png').toLowerCase().trim();
        base64 = String(obj.base64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      }
      if (typeof obj.label === 'string' && obj.label.trim()) {
        label = obj.label.trim();
      }
    } else {
      continue;
    }

    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
      throw new Error(`Unsupported image MIME type: ${mimeType}`);
    }
    if (!base64) {
      throw new Error('Empty image base64 payload.');
    }
    const decodedBytes = Buffer.from(base64, 'base64').length;
    if (decodedBytes > maxBytes) {
      throw new Error(`Image exceeds max size of ${maxBytes} bytes.`);
    }
    normalized.push(label ? { mimeType, base64, label } : { mimeType, base64 });
  }
  return normalized;
}
