// src/server/agent-backend/tenant/auth-middleware.ts
// Tenant Authentication & Rate Limiting Middleware

import type http from 'http';
import url from 'url';
import { TenantStore } from './tenant-store.js';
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

    // 1. Extract API key from headers or query string
    let rawKey: string | null = null;

    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      rawKey = authHeader.substring(7).trim();
    } else if (req.headers['x-api-key']) {
      rawKey = String(req.headers['x-api-key']).trim();
    } else if (parsedUrl.query && parsedUrl.query.token) {
      rawKey = String(parsedUrl.query.token).trim();
    }

    // 2. If API key present, verify with TenantStore
    if (rawKey) {
      const verified = this.tenantStore.verifyApiKey(rawKey);
      if (!verified) {
        return { status: 401, error: 'Invalid or expired API Key' };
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

      return {
        status: 200,
        context: {
          tenant: verified.tenant,
          apiKey: verified.apiKey,
          isDevBypass: false,
        },
      };
    }

    // 3. Fallback: Optional X-Tenant-ID header (for internal trusted services)
    const tenantIdHeader = req.headers['x-tenant-id'];
    if (tenantIdHeader) {
      const tenant = this.tenantStore.getTenant(String(tenantIdHeader));
      if (tenant) {
        const rateCheck = this.tenantStore.checkRateLimit(tenant.tenantId);
        if (!rateCheck.allowed) {
          return { status: 429, error: 'Rate limit exceeded.', retryAfter: rateCheck.retryAfterSec };
        }
        return {
          status: 200,
          context: { tenant, isDevBypass: false },
        };
      }
    }

    // 4. No credentials provided:
    const requireAuth = process.env.BRAIN_REQUIRE_AUTH === 'true';
    if (requireAuth) {
      return { status: 401, error: 'Authentication required. Please provide a Bearer API token.' };
    }

    // Default development bypass
    const defaultTenant = this.tenantStore.getTenant('tenant_default');
    if (!defaultTenant) {
      return { status: 500, error: 'System default tenant not initialized.' };
    }

    return {
      status: 200,
      context: {
        tenant: defaultTenant,
        isDevBypass: true,
      },
    };
  }
}

export default AuthMiddleware;
