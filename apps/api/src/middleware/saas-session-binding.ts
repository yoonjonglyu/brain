import crypto from 'node:crypto';
import type http from 'node:http';
import type url from 'node:url';
import { resolveServerToken, verifyAuth } from './auth.js';

export const SAAS_BINDING_HEADER = 'x-brain-saas-binding';
export interface SaasSessionBinding {
  tenantId: string;
  logicalSessionId: string;
  jobId: string;
  claimGeneration: number;
}

function clean(value: unknown, name = 'binding'): string {
  if (typeof value !== 'string' || value !== value.trim() || !value || value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Invalid SaaS session ' + name);
  }
  return value;
}

export function buildScopedRuntimeSessionId(tenantId: string, logicalSessionId: string): string {
  const tenant = clean(tenantId, 'tenantId'), session = clean(logicalSessionId, 'sessionId');
  const digest = crypto.createHash('sha256').update(tenant + '\0' + session).digest('hex').slice(0, 24);
  return 'saas_' + tenant.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) + '_' + digest;
}

export function createSaasBindingHeader(binding: SaasSessionBinding): string {
  return Buffer.from(JSON.stringify(binding), 'utf8').toString('base64url');
}

/** An internal service credential is mandatory even when general API auth is disabled. */
export function parseTrustedSaasBinding(req: http.IncomingMessage, parsedUrl: url.UrlWithParsedQuery, runtimeId: string): SaasSessionBinding | null {
  try {
    const raw = req.headers[SAAS_BINDING_HEADER];
    const bearer = req.headers.authorization;
    if (typeof raw !== 'string' || raw.length > 4096 || typeof bearer !== 'string' || !bearer.toLowerCase().startsWith('bearer ')) return null;
    if (!verifyAuth(req, parsedUrl, resolveServerToken(), true)) return null;
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const tenantId = clean(parsed.tenantId);
    const logicalSessionId = clean(parsed.logicalSessionId);
    const jobId = clean(parsed.jobId);
    const claimGeneration = parsed.claimGeneration;
    if (!Number.isSafeInteger(claimGeneration) || claimGeneration < 1) return null;
    if (buildScopedRuntimeSessionId(tenantId, logicalSessionId) !== runtimeId) return null;
    return {tenantId, logicalSessionId, jobId, claimGeneration};
  } catch { return null; }
}

/** Bind the tenant before any prompt, model, memory, or runner work. */
export function bindSaasRuntimeContext(session: { context?: any }, binding: SaasSessionBinding): boolean {
  session.context ??= {};
  if (session.context.tenantId && session.context.tenantId !== binding.tenantId) return false;
  if (session.context.logicalSessionId && session.context.logicalSessionId !== binding.logicalSessionId) return false;
  session.context.tenantId = binding.tenantId;
  session.context.logicalSessionId = binding.logicalSessionId;
  session.context.channel = 'api';
  return true;
}