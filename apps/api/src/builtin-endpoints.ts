// apps/api/src/builtin-endpoints.ts
// Wraps all 11 built-in route groups (10 local + lazy SaaS) as composable ApiEndpointGroup entries.

import type { ApiEndpointGroup } from './endpoint-registry.js';
import { handleOpenAiCompatRoutes } from './routes/openai-compat-routes.js';
import { handleAssistantRoutes } from './routes/assistant-routes.js';
import { handleSessionRoutes } from './routes/session-routes.js';
import { handleMemoryRoutes } from './routes/memory-routes.js';
import { handleSystemRoutes, type SystemHealthExtraProvider } from './routes/system-routes.js';
import { handlePublicWebhookTrigger, handleWebhookAdminRoutes } from './routes/webhook-routes.js';
import { handleDesktopRoutes } from './routes/desktop-routes.js';
import { handleDashboardRoutes, closeDashboardStreams } from './routes/dashboard-routes.js';
import { handleRsiRoutes } from './routes/rsi-routes.js';
import { handleDollRoutes } from './routes/doll-routes.js';
import { handleDeckRoutes } from './routes/deck-routes.js';
import { createSaasEndpointGroup, type SaasEndpointOptions } from './saas/endpoint.js';

export interface BuiltinEndpointFactoryOptions {
  getHealthExtra?: SystemHealthExtraProvider;
  saas?: SaasEndpointOptions;
}

export function createBuiltinEndpoints(options: BuiltinEndpointFactoryOptions = {}): ApiEndpointGroup[] {
  return [
    {
      name: 'openai',
      description: 'OpenAI-compatible /v1/chat/completions, /v1/images/generations & /v1/openapi.json',
      prefixes: ['/v1/chat/completions', '/v1/images/generations', '/v1/openapi.json'],
      order: 10,
      isPublicPath: (pathname) => pathname === '/v1/openapi.json',
      isCustomAuthPath: (pathname) =>
        pathname === '/v1/chat/completions' || pathname === '/v1/images/generations',
      handle: (ctx) => handleOpenAiCompatRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'assistant',
      description: '24/7 autonomous secretary, council roundtable & worktree routes',
      prefixes: ['/v1/assistant/', '/v1/worktrees', '/v1/council'],
      order: 20,
      handle: (ctx) => handleAssistantRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'sessions',
      description: 'Interactive chat sessions, streaming, approvals & checkpoints',
      prefixes: ['/v1/sessions'],
      order: 30,
      handle: (ctx) => handleSessionRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'memory',
      description: 'Unified memory, domains, chronicle, timeline & inbox ingestor',
      prefixes: ['/v1/memory'],
      order: 40,
      handle: (ctx) => handleMemoryRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'system',
      description: 'Health, config, models, profiles, skills, plugins, backups & self-registry',
      prefixes: [
        '/v1/health',
        '/v1/config',
        '/v1/env',
        '/v1/models',
        '/v1/profiles',
        '/v1/skills',
        '/v1/plugins',
        '/v1/approvals',
        '/v1/backup',
        '/v1/self',
        '/v1/gateway',
        '/v1/data',
        '/v1/cache',
      ],
      order: 50,
      isPublicPath: (pathname, method) => pathname === '/v1/health' && method === 'GET',
      handle: (ctx) =>
        handleSystemRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl, {
          getHealthExtra: options.getHealthExtra,
        }),
    },
    {
      name: 'webhooks',
      description: 'Inbound HMAC webhook trigger (/v1/hooks/:id) and admin CRUD',
      prefixes: ['/v1/hooks'],
      order: 60,
      isCustomAuthPath: (pathname, method) => method === 'POST' && /^\/v1\/hooks\/[^/]+$/.test(pathname),
      handle: async (ctx) => {
        if (ctx.method === 'POST' && /^\/v1\/hooks\/[^/]+$/.test(ctx.pathname)) {
          if (await handlePublicWebhookTrigger(ctx.req, ctx.res, ctx.pathname, ctx.method)) {
            return true;
          }
        }
        return handleWebhookAdminRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl);
      },
    },
    {
      name: 'desktop',
      description: 'App-agnostic remote desktop control & host telemetry',
      prefixes: ['/v1/desktop'],
      order: 70,
      handle: (ctx) =>
        handleDesktopRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl, ctx.port),
    },
    {
      name: 'dashboard',
      description: 'Mission Control overview telemetry & SSE event stream',
      prefixes: ['/v1/dashboard', '/v1/events'],
      order: 80,
      onStop: () => closeDashboardStreams(),
      handle: (ctx) => handleDashboardRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'rsi',
      description: 'Self-improvement proposal inspection, promotion & reconciliation',
      prefixes: ['/v1/rsi'],
      order: 90,
      handle: (ctx) => handleRsiRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'deck',
      description: 'Zero-LLM Action Deck direct execution, approval, cancel, reconcile & bindings',
      prefixes: ['/v1/deck'],
      order: 95,
      handle: (ctx) => handleDeckRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    {
      name: 'dolls',
      description: 'Autonomous Doll identity, drives, heartbeat & sanctuary interactions',
      prefixes: ['/v1/dolls'],
      order: 100,
      handle: (ctx) => handleDollRoutes(ctx.req, ctx.res, ctx.pathname, ctx.method, ctx.parsedUrl),
    },
    createSaasEndpointGroup(options.saas),
  ];
}
