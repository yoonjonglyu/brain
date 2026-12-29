// apps/api/src/api-server.ts
// Unified composable HTTP/SSE/WS Server for Brain (@ryuis-brain/api).
// Supports: presets, -exclusions, separate port listeners ("따로 열기"), and dynamic extra endpoints ("추가로 열기").

import fs from 'fs';
import http from 'http';
import path from 'path';
import url from 'url';
import {
  DEFAULT_SERVER_PORT,
  PATHS,
  assistant as defaultAssistant,
  checkpointAllSqliteDatabases as defaultCheckpointAll,
  config as defaultConfig,
  desktopDriver as defaultDesktopDriver,
  ensureCompositionBootstrapped as defaultEnsureBootstrapped,
  getRuntimeLifecycle as defaultGetLifecycle,
  isTestEnvironment as defaultIsTestEnv,
  logger as defaultLogger,
  mcpClientManager as defaultMcpClientManager,
  pathGuard as defaultPathGuard,
  pluginLoader as defaultPluginLoader,
  resolveDefaultGlobalWorkspace as defaultResolveWorkspace,
  runner as defaultRunner,
  stateManager as defaultStateManager,
  type BrainApiRuntime,
} from 'ryuis-brain/runtime';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from './middleware/auth.js';
import {
  applyCorsHeaders,
  parseJsonBody,
  sendJson,
  serveStaticFile,
} from './middleware/http-utils.js';
import {
  EndpointRegistry,
  loadExtraEndpointModules,
  parseMountSpecs,
  resolveEndpointSelection,
  type ApiEndpointGroup,
  type EndpointDescriptor,
  type SeparateMountSpec,
} from './endpoint-registry.js';
import { createBuiltinEndpoints } from './builtin-endpoints.js';
import type { SaasEndpointOptions } from './saas/endpoint.js';

export interface BrainApiServerOptions {
  port?: number;
  host?: string;
  enableApi?: boolean;
  enableCockpit?: boolean;
  skipRuntimeInit?: boolean;
  staticDir?: string;
  /** Preset or comma-separated endpoint names (supports `-name` exclusions). Default: 'local'. */
  endpoints?: string | string[];
  /** Convenience shorthand to enable the lazy SaaS endpoint group alongside `endpoints`. */
  enableSaas?: boolean;
  /** Optional SaaS configuration (dataDir, executor, startWorker, maxConcurrent, backend). */
  saas?: SaasEndpointOptions;
  /** Additional endpoint groups registered inline at construction time. */
  extraEndpoints?: ApiEndpointGroup[];
  /** Paths to ESM modules exporting extra endpoint groups to load at startup. */
  extraEndpointPaths?: string[];
  /** Separate port mounts opened automatically on `start()` (e.g. [{ target: 'saas', port: 3100 }]). */
  separateMounts?: SeparateMountSpec[];
  /** Optional injected runtime facade (used when embedded inside harness/brain gateway). */
  runtime?: BrainApiRuntime;
  /** Internal flag marking a child listener spawned by `openSeparateEndpoint`. */
  isChildListener?: boolean;
}

export type BrainServerOptions = BrainApiServerOptions;

export interface SeparateListenerInfo {
  target: string;
  host: string;
  port: number;
  enableCockpit: boolean;
  endpoints: string[];
}

export function resolveCockpitStaticDir(explicitDir?: string, packageRoot?: string): string {
  if (explicitDir && explicitDir.trim()) {
    return path.resolve(explicitDir);
  }
  const envDir = process.env.BRAIN_COCKPIT_DIR;
  if (envDir && envDir.trim() && fs.existsSync(envDir.trim())) {
    return path.resolve(envDir.trim());
  }
  const baseRoot = packageRoot || PATHS.packageRoot;
  const workspaceCandidates = [
    path.resolve(baseRoot, '../../apps/cockpit/public'),
    path.resolve(process.cwd(), 'apps/cockpit/public'),
  ];
  const bundledDir = path.resolve(baseRoot, 'dist/bundled-apps/cockpit/public');
  const forceProd = process.env.BRAIN_DEV === '0' || process.env.NODE_ENV === 'production';

  if (!forceProd) {
    for (const candidate of workspaceCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  if (fs.existsSync(bundledDir)) return bundledDir;
  for (const candidate of workspaceCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return bundledDir;
}

function isExternalApiPath(pathname: string): boolean {
  return (
    pathname === '/v1/chat/completions' ||
    pathname === '/v1/images/generations' ||
    pathname === '/v1/openapi.json' ||
    pathname.startsWith('/v1/hooks') ||
    pathname.startsWith('/v1/agent/')
  );
}

export class BrainApiServer {
  public port: number;
  public host: string;
  public staticDir: string;
  public server: http.Server | null = null;
  public serverToken: string;
  public authRequired: boolean;
  public enableApi: boolean;
  public enableCockpit: boolean;
  public skipRuntimeInit: boolean;
  public readonly registry: EndpointRegistry;

  private readonly runtime: BrainApiRuntime;
  private readonly initialOptions: BrainApiServerOptions;
  private readonly extraEndpointPaths: string[];
  private readonly configuredMounts: SeparateMountSpec[];
  private readonly separateListeners: Array<{ spec: SeparateMountSpec; server: BrainApiServer }> = [];
  private readonly isChildListener: boolean;
  private _walCheckpointTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    portOrOptions?: number | BrainApiServerOptions,
    host?: string,
    legacyOptions?: BrainApiServerOptions
  ) {
    const opts: BrainApiServerOptions =
      portOrOptions && typeof portOrOptions === 'object'
        ? { ...portOrOptions }
        : {
            ...(legacyOptions || {}),
            ...(typeof portOrOptions === 'number' ? { port: portOrOptions } : {}),
            ...(host ? { host } : {}),
          };

    this.initialOptions = opts;
    this.runtime = opts.runtime || {
      config: defaultConfig,
      runner: defaultRunner,
      assistant: defaultAssistant,
      stateManager: defaultStateManager,
      logger: defaultLogger,
      desktopDriver: defaultDesktopDriver,
      pluginLoader: defaultPluginLoader,
      mcpClientManager: defaultMcpClientManager,
      PATHS,
      pathGuard: defaultPathGuard,
      ensureCompositionBootstrapped: defaultEnsureBootstrapped,
      getRuntimeLifecycle: defaultGetLifecycle,
      checkpointAllSqliteDatabases: defaultCheckpointAll,
      closeAllSqliteDatabases: () => 0,
      isTestEnvironment: defaultIsTestEnv,
      resolveDefaultGlobalWorkspace: defaultResolveWorkspace,
    };

    this.port =
      typeof opts.port === 'number'
        ? opts.port
        : Number(process.env.PORT) ||
          this.runtime.config.get('server.port', DEFAULT_SERVER_PORT) ||
          DEFAULT_SERVER_PORT;
    this.host =
      opts.host ||
      process.env.BRAIN_HOST ||
      this.runtime.config.get('server.host', '127.0.0.1');
    this.staticDir = resolveCockpitStaticDir(opts.staticDir, this.runtime.PATHS.packageRoot);
    this.authRequired = resolveAuthRequired();
    this.serverToken = resolveServerToken();
    this.enableApi = opts.enableApi !== false;
    this.enableCockpit = opts.enableCockpit !== false;
    this.skipRuntimeInit = Boolean(opts.skipRuntimeInit);
    this.isChildListener = Boolean(opts.isChildListener);

    const envExtra = (process.env.BRAIN_API_EXTRA_ENDPOINTS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.extraEndpointPaths = opts.extraEndpointPaths
      ? [...opts.extraEndpointPaths]
      : envExtra;

    const envMounts = process.env.BRAIN_API_MOUNTS
      ? parseMountSpecs(process.env.BRAIN_API_MOUNTS)
      : [];
    this.configuredMounts = opts.separateMounts
      ? [...opts.separateMounts]
      : envMounts;

    const builtins = createBuiltinEndpoints({
      getHealthExtra: () => ({
        enabledEndpoints: this.registry.listEnabledNames(),
        saasEnabled: this.registry.isEnabled('saas'),
        separateListeners: this.getSeparateListeners(),
      }),
      saas: opts.saas,
    });
    this.registry = new EndpointRegistry(builtins);

    const endpointSpec = opts.endpoints ?? process.env.BRAIN_API_ENDPOINTS ?? 'local';
    const enableSaas =
      Boolean(opts.enableSaas) ||
      process.env.BRAIN_ENABLE_SAAS === 'true' ||
      process.env.BRAIN_ENABLE_SAAS === '1';
    const selectedNames = resolveEndpointSelection(endpointSpec, { enableSaas });
    this.registry.applySelection(selectedNames);

    if (opts.extraEndpoints && opts.extraEndpoints.length > 0) {
      for (const group of opts.extraEndpoints) {
        this.registry.register(group, { enabled: true });
      }
    }
  }

  public registerEndpoint(group: ApiEndpointGroup, options: { enabled?: boolean } = {}): void {
    this.registry.register(group, options);
    if (this.server && options.enabled !== false) {
      group.attachServer?.(this.server);
    }
  }

  public unregisterEndpoint(name: string): boolean {
    return this.registry.unregister(name);
  }

  public enableEndpoint(name: string): boolean {
    return this.registry.enable(name);
  }

  public disableEndpoint(name: string): boolean {
    return this.registry.disable(name);
  }

  public listEndpoints(): EndpointDescriptor[] {
    return this.registry.list();
  }

  public getSeparateListeners(): SeparateListenerInfo[] {
    return this.separateListeners.map(({ spec, server }) => ({
      target: spec.target,
      host: server.host,
      port: server.port,
      enableCockpit: server.enableCockpit,
      endpoints: server.registry.listEnabledNames(),
    }));
  }

  /**
   * Open a separate HTTP listener serving a subset/preset of endpoints (e.g. `saas` on :3100).
   * Shares the same in-process Brain runtime without duplicating initialization or workers.
   */
  public async openSeparateEndpoint(
    target: string,
    options: {
      port: number;
      host?: string;
      enableCockpit?: boolean;
      saas?: SaasEndpointOptions;
      extraEndpoints?: ApiEndpointGroup[];
    }
  ): Promise<BrainApiServer> {
    const child = new BrainApiServer({
      port: options.port,
      host: options.host || this.host,
      enableApi: true,
      enableCockpit: options.enableCockpit === true,
      skipRuntimeInit: true,
      staticDir: this.staticDir,
      endpoints: target,
      saas: options.saas ?? this.initialOptions.saas,
      extraEndpoints: options.extraEndpoints,
      runtime: this.runtime,
      isChildListener: true,
    });
    child.serverToken = this.serverToken;
    child.authRequired = this.authRequired;
    await child.start();
    this.separateListeners.push({
      spec: {
        target,
        port: child.port,
        host: child.host,
        enableCockpit: child.enableCockpit,
      },
      server: child,
    });
    return child;
  }

  public verifyAuth(req: http.IncomingMessage, parsedUrl: url.UrlWithParsedQuery): boolean {
    return verifyAuth(req, parsedUrl, this.serverToken, this.authRequired);
  }

  async start(): Promise<http.Server> {
    this.runtime.ensureCompositionBootstrapped();
    process.env.BRAIN_SERVER_MODE = 'true';

    if (this.extraEndpointPaths.length > 0) {
      const loaded = await loadExtraEndpointModules(this.extraEndpointPaths, {
        cwd: process.cwd(),
      });
      for (const group of loaded) {
        this.registry.register(group, { enabled: true });
      }
    }

    if (!this.skipRuntimeInit) {
      if (!this.runtime.isTestEnvironment() && !this.runtime.pathGuard.getExplicitWorkspaceRoot()) {
        const explicitEnvWs = process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT;
        const inPackageRoot =
          path.resolve(process.cwd()) === path.resolve(this.runtime.PATHS.packageRoot);
        if (explicitEnvWs || inPackageRoot) {
          const ws = this.runtime.resolveDefaultGlobalWorkspace();
          this.runtime.pathGuard.setWorkspaceRoot(ws);
          this.runtime.logger.info(`[BrainApiServer] Global Workspace Root: ${ws}`);
        }
      }
      await this.runtime.runner.initialize();
      this.runtime.logger.info(`[BrainApiServer] Runtime initialized.`);

      const disableWorker =
        process.env.BRAIN_DISABLE_WORKER === 'true' ||
        process.env.BRAIN_DISABLE_WORKER === '1';
      if (!disableWorker) {
        this.runtime.assistant.startWorker(this.runtime.runner);
      } else {
        this.runtime.logger.info(
          `[BrainApiServer] Background assistant worker disabled (BRAIN_DISABLE_WORKER=${process.env.BRAIN_DISABLE_WORKER}).`
        );
      }
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await this.registry.startEnabled(this.server);

    if (!this.isChildListener) {
      if (this._walCheckpointTimer) {
        clearInterval(this._walCheckpointTimer);
      }
      this._walCheckpointTimer = setInterval(() => {
        try {
          this.runtime.checkpointAllSqliteDatabases('TRUNCATE');
        } catch {}
      }, 5 * 60 * 1000);
      if (typeof this._walCheckpointTimer.unref === 'function') {
        this._walCheckpointTimer.unref();
      }
    }

    await new Promise<void>((resolve, reject) => {
      const srv = this.server!;
      srv.once('error', reject);
      srv.listen(this.port, this.host, () => {
        srv.removeListener('error', reject);
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        const displayHost = this.host === '0.0.0.0' ? 'localhost' : this.host;
        const label = this.isChildListener ? 'Separate Listener' : 'Unified API Server';
        this.runtime.logger.info(
          `[BrainApiServer] ${label} live at http://${displayHost}:${this.port} [${this.registry.listEnabledNames().join(', ')}]`
        );
        resolve();
      });
    });

    if (!this.isChildListener && this.configuredMounts.length > 0) {
      for (const spec of this.configuredMounts) {
        await this.openSeparateEndpoint(spec.target, {
          port: spec.port,
          host: spec.host,
          enableCockpit: spec.enableCockpit,
        });
      }
    }

    return this.server;
  }

  sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
    sendJson(res, statusCode, data);
  }

  stop(): void {
    if (this._walCheckpointTimer) {
      clearInterval(this._walCheckpointTimer);
      this._walCheckpointTimer = null;
    }
    for (const entry of this.separateListeners.splice(0)) {
      entry.server.stop();
    }
    void this.registry.stopAll();
    if (!this.skipRuntimeInit) {
      try {
        this.runtime.stateManager.flushPending();
        this.runtime.checkpointAllSqliteDatabases();
      } catch {}
      this.runtime.assistant.stopWorker();
      void this.runtime.mcpClientManager.closeAll().catch(() => {});
      void this.runtime.pluginLoader.unloadAll().catch(() => {});
      void this.runtime.desktopDriver.dispose().catch(() => {});
    }
    if (this.server) {
      this.server.close();
      this.runtime.logger.info(`[BrainApiServer] Server stopped.`);
    }
  }

  async stopAsync(): Promise<void> {
    if (this._walCheckpointTimer) {
      clearInterval(this._walCheckpointTimer);
      this._walCheckpointTimer = null;
    }
    const children = this.separateListeners.splice(0);
    await Promise.allSettled(children.map((entry) => entry.server.stopAsync()));
    await this.registry.stopAll();
    if (!this.skipRuntimeInit) {
      try {
        this.runtime.stateManager.flushPending();
        this.runtime.checkpointAllSqliteDatabases();
      } catch (err: any) {
        this.runtime.logger.debug(`[BrainApiServer] stopAsync checkpoint skipped: ${err?.message || err}`);
      }
      this.runtime.assistant.stopWorker();
      const rt = this.runtime.getRuntimeLifecycle();
      const runtimeServices = rt ? rt.healthSnapshot().services : [];
      if (rt && runtimeServices.length > 0) {
        await rt.shutdown();
      } else {
        await Promise.allSettled([
          this.runtime.mcpClientManager.closeAll(),
          this.runtime.pluginLoader.unloadAll(),
          this.runtime.desktopDriver.dispose(),
        ]);
      }
    }
    if (this.server) {
      const srv = this.server;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      this.runtime.logger.info(`[BrainApiServer] Server stopped.`);
    }
  }

  async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = url.parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method || 'GET').toUpperCase();

    applyCorsHeaders(req, res);

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (pathname.startsWith('/v1/')) {
        if (!this.enableApi && (!this.enableCockpit || isExternalApiPath(pathname))) {
          this.sendJson(res, 404, {
            error: this.enableCockpit
              ? 'External REST API is disabled (Cockpit-only mode)'
              : 'REST API is disabled on this server instance',
            code: 'API_DISABLED',
          });
          return;
        }

        const ctx = {
          req,
          res,
          pathname,
          method,
          parsedUrl,
          port: this.port,
          host: this.host,
          serverToken: this.serverToken,
          authRequired: this.authRequired,
        };

        // Custom-auth endpoints (webhooks HMAC, OpenAI native token/bid_, SaaS tenant API key)
        if (this.registry.isCustomAuthPath(pathname, method)) {
          const handled = await this.registry.dispatch(ctx);
          if (handled) return;
        }

        // Public endpoints (GET /v1/health, /v1/openapi.json, or custom public endpoint groups)
        const isPublic = this.registry.isPublicPath(pathname, method);
        if (!isPublic && !this.verifyAuth(req, parsedUrl)) {
          this.sendJson(res, 401, {
            error: 'Unauthorized: Valid server token required for remote API access',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        // Built-in endpoint composition introspection route (token-protected)
        if (pathname === '/v1/endpoints' && method === 'GET') {
          this.sendJson(res, 200, {
            success: true,
            endpoints: this.registry.list(),
            enabled: this.registry.listEnabledNames(),
            separateListeners: this.getSeparateListeners(),
          });
          return;
        }

        await this.handleApi(req, res, pathname, method, parsedUrl);
        return;
      }

      if (!this.enableCockpit) {
        this.sendJson(res, 404, {
          error: 'Web Cockpit UI is disabled on this server instance',
          code: 'COCKPIT_DISABLED',
        });
        return;
      }
      serveStaticFile(res, this.staticDir, pathname);
    } catch (err: any) {
      const msg = String(err?.message || 'Internal Server Error');
      const status =
        msg.includes('Payload Too Large') || msg.includes('payload too large')
          ? 413
          : msg.includes('Invalid Content-Type')
            ? 415
            : msg.includes('Invalid JSON')
              ? 400
              : 500;
      if (status >= 500) {
        this.runtime.logger.error(`[BrainApiServer] Request error: ${msg}`, { error: err });
      }
      this.sendJson(res, status, { error: msg });
    }
  }

  async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    method: string,
    parsedUrl: url.UrlWithParsedQuery
  ): Promise<void> {
    const handled = await this.registry.dispatch({
      req,
      res,
      pathname,
      method,
      parsedUrl,
      port: this.port,
      host: this.host,
      serverToken: this.serverToken,
      authRequired: this.authRequired,
    });
    if (!handled) {
      this.sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    }
  }

  handleStatic(_req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
    serveStaticFile(res, this.staticDir, pathname);
  }

  _parseJsonBody(req: http.IncomingMessage, maxBytes: number = 2 * 1024 * 1024): Promise<any> {
    return parseJsonBody(req, maxBytes);
  }
}

export { BrainApiServer as BrainServer };
export default BrainApiServer;
