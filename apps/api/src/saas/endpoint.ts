// apps/api/src/saas/endpoint.ts
// Lazy composable endpoint group for Multi-Tenant SaaS (/v1/agent/* + RFC 6455 WebSocket).
// Never instantiates AgentBackend or opens tenants.db / agent_jobs.db / traces.db unless enabled.

import http from 'http';
import type { ApiEndpointGroup } from '../endpoint-registry.js';
import { AgentBackend, type AgentBackendOptions } from './index.js';

export interface SaasEndpointOptions extends AgentBackendOptions {
  /** Whether to start the background async job worker pool when the listener starts (default true). */
  startWorker?: boolean;
  /** Optional pre-built AgentBackend instance (e.g. for tests or custom wiring). */
  backend?: AgentBackend;
}

export function createSaasEndpointGroup(options: SaasEndpointOptions = {}): ApiEndpointGroup {
  let backend: AgentBackend | null = options.backend ?? null;
  let initialized = false;
  const attachedServers = new Set<http.Server>();

  const ensureBackend = (): AgentBackend => {
    if (!backend) {
      backend = new AgentBackend({
        dataDir: options.dataDir,
        executor: options.executor,
        maxConcurrent: options.maxConcurrent,
      });
    }
    initialized = true;
    return backend;
  };

  return {
    name: 'saas',
    description: 'Multi-tenant async job queue, API keys, traces & RFC 6455 WebSocket (/v1/agent/*)',
    prefixes: ['/v1/agent/'],
    order: 110,
    isCustomAuthPath: (pathname) => pathname.startsWith('/v1/agent/'),
    attachServer: (server: http.Server) => {
      const b = ensureBackend();
      if (!attachedServers.has(server)) {
        attachedServers.add(server);
        b.attachWebSocket(server);
      }
    },
    onStart: async (server: http.Server) => {
      const b = ensureBackend();
      if (!attachedServers.has(server)) {
        attachedServers.add(server);
        b.attachWebSocket(server);
      }
      if (options.startWorker !== false) {
        await b.start();
      } else {
        b.workerPool.stop();
      }
    },
    onStop: () => {
      if (initialized && backend) {
        backend.stop();
      }
      attachedServers.clear();
    },
    handle: async (ctx) => {
      if (!ctx.pathname.startsWith('/v1/agent/')) return false;
      const b = ensureBackend();
      if (options.startWorker === false) {
        b.workerPool.stop();
      }
      return b.handleHttp(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl);
    },
  };
}
