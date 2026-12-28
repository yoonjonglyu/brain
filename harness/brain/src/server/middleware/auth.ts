// src/server/middleware/auth.ts
// Remote Server Authentication, Token Resolution & Timing-Safe Verification

import http from 'http';
import fs from 'fs';
import path from 'path';
import url from 'url';
import crypto from 'crypto';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import { ensureDir } from '../../infra/fs-utils.js';

export function resolveAuthRequired(): boolean {
  if (config.get('server.authRequired') === false) return false;
  // Bypass authentication requirement by default in test environments to prevent regressions (force-enable with BRAIN_FORCE_AUTH=true)
  if (
    (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') &&
    process.env.BRAIN_FORCE_AUTH !== 'true'
  ) {
    return false;
  }
  return true;
}

export function resolveServerToken(): string {
  if (process.env.BRAIN_SERVER_TOKEN) {
    return process.env.BRAIN_SERVER_TOKEN.trim();
  }
  const tokenFile = path.join(PATHS.brain, 'server.token');
  try {
    if (fs.existsSync(tokenFile)) {
      const existing = fs.readFileSync(tokenFile, 'utf8').trim();
      if (existing) return existing;
    }
  } catch (_) {}

  // Generate 24-byte cryptographic random token (48-character hex string)
  const generated = crypto.randomBytes(24).toString('hex');
  try {
    ensureDir(PATHS.brain);
    fs.writeFileSync(tokenFile, generated, { encoding: 'utf8', mode: 0o600 });
  } catch (err: any) {
    logger.warn(`[Auth] Could not persist server token to disk: ${err.message}`);
  }
  return generated;
}

export function verifyAuth(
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

export function isLoopbackRequest(req: http.IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const firstHop = forwarded.split(',')[0].trim();
    if (firstHop !== '127.0.0.1' && firstHop !== '::1' && firstHop !== '::ffff:127.0.0.1') {
      return false;
    }
  }
  const remote = String(req.socket?.remoteAddress || '').trim();
  if (!remote) return false;
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}
