// src/server/agent-backend/tenant/auth-middleware.ts
// Tenant Authentication & Rate Limiting Middleware

import type http from 'http';
import url from 'url';
import { TenantStore } from './tenant-store.js';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from '../../middleware/auth.js';
import type { TenantContext } from '../types.js';

export class AuthMiddleware {
  private tenantStore: TenantStore;

  constructor(tenantStore?: TenantStore) {
    this.tenantStore = tenantStore || TenantStore.getInstance();
  }

  public async authenticate(req: http.IncomingMessage): Promise<{
    status: number;
    context?: TenantContext;
    error?: string;
    retryAfter?: number;
  }> {
    const parsedUrl = url.parse(req.url || '', true);
    const authRequired = resolveAuthRequired() || process.env.BRAIN_REQUIRE_AUTH === 'true';

    // 1. Extract token/API key from headers or query string
    let rawKey: string | null = null;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      rawKey = authHeader.slice(7).trim();
    } else if (req.headers['x-api-key']) {
      rawKey = String(req.headers['x-api-key']).trim();
    } else if (req.headers['x-brain-token']) {
      rawKey = String(req.headers['x-brain-token']).trim();
    } else if (parsedUrl.query && parsedUrl.query.token) {
      rawKey = String(parsedUrl.query.token).trim();
    }

    // 2. If credential is present, verify server admin token OR tenant API key
    if (rawKey) {
      const serverToken = resolveServerToken();
      if (verifyAuth(req, parsedUrl, serverToken, true)) {
        const requestedTenantId = req.headers['x-tenant-id'] ? String(req.headers['x-tenant-id']).trim() : 'tenant_default';
        const tenant = this.tenantStore.getTenant(requestedTenantId) || this.tenantStore.getTenant('tenant_default');
        if (!tenant) {
          return { status: 500, error: 'System default tenant not initialized.' };
        }
        return {
          status: 200,
          context: {
            tenant,
            isAdmin: true,
            isDevBypass: false,
          },
        };
      }

      const verified = this.tenantStore.verifyApiKey(rawKey);
      if (!verified) {
        return { status: 401, error: 'Unauthorized: Invalid server token or API Key' };
      }

      // Check Rate Limits
      const rateCheck = this.tenantStore.checkRateLimit(verified.tenant.tenantId);
      if (!rateCheck.allowed) {
        return {
          status: 429,
          error: 'Rate limit exceeded. Too many requests.',
          retryAfter: rateCheck.retryAfterSec,
        };
      }

      const scopes = Array.isArray(verified.apiKey.scopes) ? verified.apiKey.scopes : [];
      return {
        status: 200,
        context: {
          tenant: verified.tenant,
          apiKey: verified.apiKey,
          isAdmin: scopes.includes('admin') || verified.tenant.tenantId === 'tenant_default',
          isDevBypass: false,
        },
      };
    }

    // 3. No credentials provided: fail closed if authentication is enabled
    if (authRequired) {
      return { status: 401, error: 'Authentication required. Please provide a Bearer API token.' };
    }

    // Default local dev/test bypass
    const defaultTenant = this.tenantStore.getTenant('tenant_default');
    if (!defaultTenant) {
      return { status: 500, error: 'System default tenant not initialized.' };
    }

    return {
      status: 200,
      context: {
        tenant: defaultTenant,
        isAdmin: true,
        isDevBypass: true,
      },
    };
  }
}

export default AuthMiddleware;
