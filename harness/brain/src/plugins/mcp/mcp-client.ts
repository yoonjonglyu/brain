// src/plugins/mcp/mcp-client.ts
// MCP Client Manager: Reads mcp.json, connects Stdio/HTTP MCP servers, supports catalog presets,
// ${ENV_VAR} interpolation, tool filtering, Resources/Prompts bridging, AbortSignal cancellation, and health checks.

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { registerToolModule, unregisterToolModule } from '../../agent-tools/index.js';
import { getActiveAbortSignal } from '../../agent-tools/voice/index.js';
import { HttpMcpTransport, StdioMcpTransport } from './mcp-transport.js';
import {
  buildServerConfigFromPreset,
  listMcpCatalogWithStatus,
  type McpCatalogStatusEntry,
  type McpPresetEntry,
} from './catalog.js';
import type {
  McpConfigFile,
  McpPromptSchema,
  McpResourceSchema,
  McpServerCapabilities,
  McpServerConfig,
  McpServerHealthResult,
  McpServerSummary,
  McpToolSchema,
  McpTransport,
} from './mcp-types.js';

const DESTRUCTIVE_TOOL_RE = /delete|remove|drop|destroy|write|create|update|push|exec|run|shell/i;
const ENV_TEMPLATE_RE = /\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/gi;
const SECRET_KEY_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|AUTH|CREDENTIAL|PRIVATE)/i;

const BLOCKED_ENV_TEMPLATE_RE = /^(?:BRAIN_SERVER_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|ANTHROPIC_API_KEY|TELEGRAM_BOT_TOKEN|DISCORD_BOT_TOKEN|SLACK_BOT_TOKEN|SLACK_APP_TOKEN)$/i;

function inferMcpToolTier(toolName: string, defaultTier: number = 2): number {
  const floorTier = Math.max(1, Math.min(4, Number.isFinite(defaultTier) ? Math.floor(defaultTier) : 2));
  if (/delete|remove|drop|destroy|exec|shell|eval|run_command|execute/i.test(toolName)) return Math.max(floorTier, 4);
  if (DESTRUCTIVE_TOOL_RE.test(toolName)) return Math.max(floorTier, 3);
  return floorTier;
}

/**
 * Resolve `${VAR}` and `${VAR:-default}` placeholders in env/header maps at connection time.
 * Keeps plaintext secrets out of `mcp.json`.
 */
export function resolveEnvTemplates(
  record: Record<string, string> | undefined,
  envSource: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  if (!record) return {};
  const resolved: Record<string, string> = {};
  for (const [k, rawVal] of Object.entries(record)) {
    if (typeof rawVal !== 'string') continue;
    resolved[k] = rawVal.replace(ENV_TEMPLATE_RE, (_match, varName: string, fallback?: string) => {
      if (BLOCKED_ENV_TEMPLATE_RE.test(varName)) {
        return fallback !== undefined ? fallback : '';
      }
      const val = envSource[varName];
      if (val !== undefined && val !== '') return val;
      return fallback !== undefined ? fallback : '';
    });
  }
  return resolved;
}

function matchesGlobPattern(name: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(name);
}

/**
 * Filter MCP tools by optional `allowTools` and `denyTools` glob lists.
 */
export function filterMcpTools(
  tools: McpToolSchema[],
  allowTools?: string[],
  denyTools?: string[]
): McpToolSchema[] {
  let result = tools;
  if (Array.isArray(allowTools) && allowTools.length > 0) {
    result = result.filter((t) => allowTools.some((pat) => matchesGlobPattern(t.name, pat)));
  }
  if (Array.isArray(denyTools) && denyTools.length > 0) {
    result = result.filter((t) => !denyTools.some((pat) => matchesGlobPattern(t.name, pat)));
  }
  return result;
}

function formatMcpContent(res: any): any {
  if (Array.isArray(res?.content)) {
    const text = res.content
      .map((c: any) => {
        if (c?.type === 'text') return c.text;
        if (c?.type === 'resource' && c?.resource?.text) return c.resource.text;
        return JSON.stringify(c);
      })
      .join('\n');
    if (res?.isError) {
      throw new Error(text || 'MCP tool returned an error');
    }
    return text;
  }
  if (res?.isError) {
    throw new Error(typeof res === 'string' ? res : JSON.stringify(res));
  }
  return res;
}

function maskSecretMap(record?: Record<string, string>): Record<string, string> {
  if (!record) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    if (typeof v !== 'string') continue;
    if (ENV_TEMPLATE_RE.test(v)) {
      ENV_TEMPLATE_RE.lastIndex = 0;
      out[k] = v;
    } else if (SECRET_KEY_RE.test(k) && v.length > 4) {
      out[k] = `${v.slice(0, 2)}***${v.slice(-2)}`;
    } else if (SECRET_KEY_RE.test(k)) {
      out[k] = '***';
    } else {
      out[k] = v;
    }
  }
  return out;
}

interface ActiveMcpConnection {
  config: McpServerConfig;
  transport: McpTransport;
  tools: McpToolSchema[];
  resources: McpResourceSchema[];
  prompts: McpPromptSchema[];
  capabilities: McpServerCapabilities;
  connectedAt: string;
}

export function resolveMcpInitTimeoutMs(cfg: McpServerConfig): number {
  if (typeof cfg.initTimeoutMs === 'number' && cfg.initTimeoutMs > 0) {
    return cfg.initTimeoutMs;
  }
  if (typeof cfg.timeoutMs === 'number' && cfg.timeoutMs > 0) {
    return cfg.timeoutMs;
  }
  const isStdio = cfg.transport !== 'http' && Boolean(cfg.command);
  return isStdio ? 60000 : 30000;
}

export class McpClientManager {
  private static instance: McpClientManager | null = null;

  public static getInstance(): McpClientManager {
    if (!McpClientManager.instance) {
      McpClientManager.instance = new McpClientManager();
    }
    return McpClientManager.instance;
  }

  private connections = new Map<string, ActiveMcpConnection>();
  private lastErrors = new Map<string, string>();
  private configPath: string;

  constructor(customConfigPath?: string) {
    this.configPath = customConfigPath || this.resolveDefaultConfigPath();
  }

  public resolveDefaultConfigPath(): string {
    const localCfg = path.join(PATHS.brain, 'mcp.json');
    if (fs.existsSync(localCfg)) return localCfg;
    return path.join(PATHS.userHome, 'mcp.json');
  }

  public loadConfig(): McpConfigFile {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        if (parsed && typeof parsed.mcpServers === 'object') {
          return parsed as McpConfigFile;
        }
      }
    } catch (err: any) {
      logger.warn(`[McpClientManager] Failed to parse ${this.configPath}: ${err.message}`);
    }
    return { mcpServers: {} };
  }

  public saveConfig(cfg: McpConfigFile): void {
    const dir = path.dirname(this.configPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(cfg, null, 2), 'utf8');
  }

  public createTransport(cfg: McpServerConfig): McpTransport {
    const timeoutMs = typeof cfg.timeoutMs === 'number' && cfg.timeoutMs > 0 ? cfg.timeoutMs : 20000;
    if (cfg.transport === 'http' || (!cfg.command && cfg.url)) {
      if (!cfg.url) throw new Error('MCP HTTP transport requires "url"');
      const resolvedHeaders = resolveEnvTemplates(cfg.headers);
      return new HttpMcpTransport(cfg.url, resolvedHeaders, timeoutMs);
    }
    if (!cfg.command) throw new Error('MCP Stdio transport requires "command"');
    const resolvedEnv = resolveEnvTemplates(cfg.env);
    return new StdioMcpTransport(cfg.command, cfg.args || [], resolvedEnv, timeoutMs);
  }

  public async connectServer(
    name: string,
    cfg: McpServerConfig,
    customTransport?: McpTransport
  ): Promise<McpToolSchema[]> {
    if (cfg.enabled === false) return [];

    // Clean up existing connection
    await this.disconnectServer(name);

    const transport = customTransport || this.createTransport(cfg);
    try {
      const initRes = await transport.request(
        'initialize',
        {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'ryuis-brain', version: PACKAGE_VERSION },
        },
        { timeoutMs: resolveMcpInitTimeoutMs(cfg) }
      );
      await transport.notify('notifications/initialized', {});

      const capabilities: McpServerCapabilities = initRes?.capabilities || {};
      const listRes = await transport.request('tools/list', {});
      const rawTools: McpToolSchema[] = Array.isArray(listRes?.tools) ? listRes.tools : [];
      const tools = filterMcpTools(rawTools, cfg.allowTools, cfg.denyTools);

      let resources: McpResourceSchema[] = [];
      if (capabilities.resources) {
        try {
          const resList = await transport.request('resources/list', {});
          if (Array.isArray(resList?.resources)) resources = resList.resources;
        } catch {
          // Optional capability — ignore if server does not implement resources/list
        }
      }

      let prompts: McpPromptSchema[] = [];
      if (capabilities.prompts) {
        try {
          const promptList = await transport.request('prompts/list', {});
          if (Array.isArray(promptList?.prompts)) prompts = promptList.prompts;
        } catch {
          // Optional capability — ignore if server does not implement prompts/list
        }
      }

      const conn: ActiveMcpConnection = {
        config: cfg,
        transport,
        tools,
        resources,
        prompts,
        capabilities,
        connectedAt: new Date().toISOString(),
      };
      this.connections.set(name, conn);
      this.lastErrors.delete(name);
      this.registerToolsForServer(name, conn);

      // Subscribe to live tool/resource/prompt list refresh notifications
      if (typeof transport.onNotification === 'function') {
        transport.onNotification((method: string) => {
          if (
            method === 'notifications/tools/list_changed' ||
            method === 'notifications/resources/list_changed' ||
            method === 'notifications/prompts/list_changed'
          ) {
            void this.refreshServerCapabilities(name).catch((err: any) => {
              logger.warn(`[McpClientManager] Live refresh failed for [${name}]: ${err?.message || err}`);
            });
          }
        });
      }

      logger.info(
        `[McpClientManager] Connected MCP server [${name}] (${tools.length} tool(s), ${resources.length} resource(s), ${prompts.length} prompt(s))`
      );
      return tools;
    } catch (err: any) {
      this.lastErrors.set(name, err?.message || String(err));
      await transport.close().catch(() => {});
      throw err;
    }
  }

  public async refreshServerCapabilities(name: string): Promise<void> {
    const conn = this.connections.get(name);
    if (!conn) return;
    const listRes = await conn.transport.request('tools/list', {});
    const rawTools: McpToolSchema[] = Array.isArray(listRes?.tools) ? listRes.tools : [];
    conn.tools = filterMcpTools(rawTools, conn.config.allowTools, conn.config.denyTools);

    if (conn.capabilities.resources) {
      try {
        const resList = await conn.transport.request('resources/list', {});
        if (Array.isArray(resList?.resources)) conn.resources = resList.resources;
      } catch {}
    }
    if (conn.capabilities.prompts) {
      try {
        const promptList = await conn.transport.request('prompts/list', {});
        if (Array.isArray(promptList?.prompts)) conn.prompts = promptList.prompts;
      } catch {}
    }
    this.registerToolsForServer(name, conn);
  }

  private registerToolsForServer(serverName: string, conn: ActiveMcpConnection): void {
    const { config: cfg, transport, tools, resources, prompts } = conn;
    const moduleName = `mcp_${serverName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    const executeMap: Record<string, (args: Record<string, any>) => Promise<any>> = {};

    const manifestFunctions: any[] = tools.map((t) => {
      executeMap[t.name] = async (args: Record<string, any> = {}) => {
        const signal = getActiveAbortSignal();
        const res = await transport.request(
          'tools/call',
          { name: t.name, arguments: args },
          signal ? { signal } : undefined
        );
        return formatMcpContent(res);
      };

      const rawProps = t.inputSchema?.properties || {};
      const properties: Record<string, any> = {};
      for (const [k, v] of Object.entries(rawProps)) {
        properties[k] = {
          ...(typeof v === 'object' && v !== null ? (v as Record<string, any>) : {}),
          type: (v as any)?.type || 'string',
          description: (v as any)?.description || '',
        };
      }
      const required = Array.isArray(t.inputSchema?.required) ? [...t.inputSchema.required] : [];

      return {
        name: t.name,
        description: `[MCP:${serverName}] ${t.description || t.name}`,
        riskTier: inferMcpToolTier(t.name, cfg.defaultTier ?? 2),
        invocationMode: 'object' as const,
        parameters: {
          type: t.inputSchema?.type || 'object',
          properties,
          ...(required.length > 0 ? { required } : {}),
        },
      };
    });

    // Expose MCP Resources bridge tools when server advertises resources
    if (resources.length > 0 || conn.capabilities.resources) {
      if (!executeMap.mcp_list_resources) {
        executeMap.mcp_list_resources = async () => {
          const signal = getActiveAbortSignal();
          const res = await transport.request('resources/list', {}, signal ? { signal } : undefined);
          return Array.isArray(res?.resources) ? res.resources : conn.resources;
        };
        manifestFunctions.push({
          name: 'mcp_list_resources',
          description: `[MCP:${serverName}] List available MCP resources (${resources.length} discovered)`,
          riskTier: 1,
          invocationMode: 'object' as const,
          parameters: { type: 'object', properties: {} },
        });
      }
      if (!executeMap.mcp_read_resource) {
        executeMap.mcp_read_resource = async (args: Record<string, any> = {}) => {
          if (!args.uri) throw new Error('uri is required to read an MCP resource');
          const signal = getActiveAbortSignal();
          const res = await transport.request(
            'resources/read',
            { uri: String(args.uri) },
            signal ? { signal } : undefined
          );
          if (Array.isArray(res?.contents)) {
            return res.contents
              .map((c: any) => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
              .join('\n');
          }
          return res;
        };
        manifestFunctions.push({
          name: 'mcp_read_resource',
          description: `[MCP:${serverName}] Read an MCP resource by URI`,
          riskTier: 1,
          invocationMode: 'object' as const,
          parameters: {
            type: 'object',
            properties: {
              uri: { type: 'string', description: 'Resource URI from mcp_list_resources' },
            },
            required: ['uri'],
          },
        });
      }
    }

    // Expose MCP Prompts bridge tools when server advertises prompts
    if (prompts.length > 0 || conn.capabilities.prompts) {
      if (!executeMap.mcp_list_prompts) {
        executeMap.mcp_list_prompts = async () => {
          const signal = getActiveAbortSignal();
          const res = await transport.request('prompts/list', {}, signal ? { signal } : undefined);
          return Array.isArray(res?.prompts) ? res.prompts : conn.prompts;
        };
        manifestFunctions.push({
          name: 'mcp_list_prompts',
          description: `[MCP:${serverName}] List available MCP prompt templates (${prompts.length} discovered)`,
          riskTier: 1,
          invocationMode: 'object' as const,
          parameters: { type: 'object', properties: {} },
        });
      }
      if (!executeMap.mcp_get_prompt) {
        executeMap.mcp_get_prompt = async (args: Record<string, any> = {}) => {
          if (!args.name) throw new Error('name is required to retrieve an MCP prompt');
          const signal = getActiveAbortSignal();
          const res = await transport.request(
            'prompts/get',
            { name: String(args.name), ...(args.arguments ? { arguments: args.arguments } : {}) },
            signal ? { signal } : undefined
          );
          return res;
        };
        manifestFunctions.push({
          name: 'mcp_get_prompt',
          description: `[MCP:${serverName}] Render an MCP prompt template by name`,
          riskTier: 1,
          invocationMode: 'object' as const,
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Prompt template name' },
              arguments: { type: 'object', description: 'Optional prompt template arguments' },
            },
            required: ['name'],
          },
        });
      }
    }

    registerToolModule({
      name: moduleName,
      manifest: {
        name: moduleName,
        version: '1.0.0',
        category: 'mcp',
        description: cfg.description || `Connected MCP server: ${serverName}`,
        invocationMode: 'object',
        functions: manifestFunctions,
      } as any,
      execute: executeMap,
      invocationMode: 'object',
      isDynamic: true,
      source: 'mcp',
    });
  }

  public async connectAllConfigured(): Promise<Array<{ name: string; ok: boolean; toolCount: number; error?: string }>> {
    const cfg = this.loadConfig();
    const results: Array<{ name: string; ok: boolean; toolCount: number; error?: string }> = [];
    for (const [name, serverCfg] of Object.entries(cfg.mcpServers || {})) {
      if (serverCfg.enabled === false) continue;
      try {
        const tools = await this.connectServer(name, serverCfg);
        results.push({ name, ok: true, toolCount: tools.length });
      } catch (err: any) {
        logger.warn(`[McpClientManager] Failed connecting [${name}]: ${err.message}`);
        results.push({ name, ok: false, toolCount: 0, error: err.message });
      }
    }
    return results;
  }

  public async addServer(name: string, serverCfg: McpServerConfig, autoConnect: boolean = true): Promise<McpToolSchema[]> {
    const cfg = this.loadConfig();
    cfg.mcpServers[name] = serverCfg;
    this.saveConfig(cfg);
    if (autoConnect && serverCfg.enabled !== false) {
      return this.connectServer(name, serverCfg);
    }
    return [];
  }

  public async installPreset(
    presetId: string,
    options: {
      name?: string;
      extraArgs?: string[];
      env?: Record<string, string>;
      autoConnect?: boolean;
      customTransport?: McpTransport;
    } = {}
  ): Promise<{
    preset: McpPresetEntry;
    serverName: string;
    config: McpServerConfig;
    missingEnv: string[];
    connected: boolean;
    tools: McpToolSchema[];
    error?: string;
  }> {
    const built = buildServerConfigFromPreset(presetId, options.extraArgs || [], options.env || {});
    if (!built) {
      throw new Error(`Unknown MCP catalog preset: '${presetId}'. Run /mcp catalog to view available presets.`);
    }
    const serverName = (options.name || built.preset.id).trim();
    const cfg = this.loadConfig();
    cfg.mcpServers[serverName] = built.config;
    this.saveConfig(cfg);

    const shouldConnect = options.autoConnect !== false && built.missingEnv.length === 0;
    if (!shouldConnect) {
      return {
        preset: built.preset,
        serverName,
        config: built.config,
        missingEnv: built.missingEnv,
        connected: false,
        tools: [],
      };
    }

    try {
      const tools = await this.connectServer(serverName, built.config, options.customTransport);
      return {
        preset: built.preset,
        serverName,
        config: built.config,
        missingEnv: [],
        connected: true,
        tools,
      };
    } catch (err: any) {
      return {
        preset: built.preset,
        serverName,
        config: built.config,
        missingEnv: [],
        connected: false,
        tools: [],
        error: err?.message || String(err),
      };
    }
  }

  public async setServerEnabled(name: string, enabled: boolean): Promise<{ ok: boolean; toolCount: number; error?: string }> {
    const cfg = this.loadConfig();
    const serverCfg = cfg.mcpServers[name];
    if (!serverCfg) {
      return { ok: false, toolCount: 0, error: `Unregistered MCP server: ${name}` };
    }
    serverCfg.enabled = enabled;
    this.saveConfig(cfg);
    if (!enabled) {
      await this.disconnectServer(name);
      return { ok: true, toolCount: 0 };
    }
    try {
      const tools = await this.connectServer(name, serverCfg);
      return { ok: true, toolCount: tools.length };
    } catch (err: any) {
      return { ok: false, toolCount: 0, error: err?.message || String(err) };
    }
  }

  public async setServerEnv(name: string, key: string, value: string): Promise<{ ok: boolean; reconnected: boolean; error?: string }> {
    const cfg = this.loadConfig();
    const serverCfg = cfg.mcpServers[name];
    if (!serverCfg) {
      return { ok: false, reconnected: false, error: `Unregistered MCP server: ${name}` };
    }
    serverCfg.env = { ...(serverCfg.env || {}), [key]: value };
    this.saveConfig(cfg);
    if (serverCfg.enabled !== false && (this.connections.has(name) || this.lastErrors.has(name))) {
      try {
        await this.connectServer(name, serverCfg);
        return { ok: true, reconnected: true };
      } catch (err: any) {
        return { ok: true, reconnected: false, error: err?.message || String(err) };
      }
    }
    return { ok: true, reconnected: false };
  }

  public async pingServer(name: string): Promise<McpServerHealthResult> {
    const conn = this.connections.get(name);
    if (!conn) {
      return {
        name,
        ok: false,
        latencyMs: 0,
        alive: false,
        toolCount: 0,
        resourceCount: 0,
        promptCount: 0,
        error: this.lastErrors.get(name) || 'Not connected',
      };
    }
    const start = Date.now();
    try {
      try {
        await conn.transport.request('ping', {}, { timeoutMs: 8000 });
      } catch {
        // Some older MCP servers don't implement `ping`; fall back to lightweight `tools/list`
        await conn.transport.request('tools/list', {}, { timeoutMs: 8000 });
      }
      return {
        name,
        ok: true,
        latencyMs: Date.now() - start,
        alive: conn.transport.isAlive ? conn.transport.isAlive() : true,
        toolCount: conn.tools.length,
        resourceCount: conn.resources.length,
        promptCount: conn.prompts.length,
        sessionId: conn.transport.getSessionId ? conn.transport.getSessionId() : null,
        stderrTail: conn.transport.getRecentStderr ? conn.transport.getRecentStderr().slice(-5) : undefined,
      };
    } catch (err: any) {
      return {
        name,
        ok: false,
        latencyMs: Date.now() - start,
        alive: conn.transport.isAlive ? conn.transport.isAlive() : false,
        toolCount: conn.tools.length,
        resourceCount: conn.resources.length,
        promptCount: conn.prompts.length,
        sessionId: conn.transport.getSessionId ? conn.transport.getSessionId() : null,
        stderrTail: conn.transport.getRecentStderr ? conn.transport.getRecentStderr().slice(-5) : undefined,
        error: err?.message || String(err),
      };
    }
  }

  public getServerTools(name: string): McpToolSchema[] {
    return this.connections.get(name)?.tools ? [...this.connections.get(name)!.tools] : [];
  }

  public getServerDetails(name: string) {
    const cfg = this.loadConfig().mcpServers[name];
    const conn = this.connections.get(name);
    if (!cfg && !conn) return null;
    const activeCfg = conn?.config || cfg!;
    return {
      name,
      transport: activeCfg.url ? 'http' : 'stdio',
      connected: Boolean(conn),
      enabled: activeCfg.enabled !== false,
      preset: activeCfg.preset,
      command: activeCfg.command,
      args: activeCfg.args,
      url: activeCfg.url,
      env: maskSecretMap(activeCfg.env),
      headers: maskSecretMap(activeCfg.headers),
      allowTools: activeCfg.allowTools,
      denyTools: activeCfg.denyTools,
      tools: conn ? [...conn.tools] : [],
      resources: conn ? [...conn.resources] : [],
      prompts: conn ? [...conn.prompts] : [],
      connectedAt: conn?.connectedAt,
      sessionId: conn?.transport.getSessionId ? conn.transport.getSessionId() : null,
      stderrTail: conn?.transport.getRecentStderr ? conn.transport.getRecentStderr().slice(-5) : [],
      lastError: this.lastErrors.get(name),
    };
  }

  public listCatalog(): McpCatalogStatusEntry[] {
    const cfg = this.loadConfig();
    return listMcpCatalogWithStatus(cfg.mcpServers || {}, new Set(this.connections.keys()));
  }

  public async removeServer(name: string): Promise<boolean> {
    await this.disconnectServer(name);
    this.lastErrors.delete(name);
    const cfg = this.loadConfig();
    if (!cfg.mcpServers[name]) return false;
    delete cfg.mcpServers[name];
    this.saveConfig(cfg);
    return true;
  }

  public listServers(): McpServerSummary[] {
    const cfg = this.loadConfig();
    const names = new Set([...Object.keys(cfg.mcpServers || {}), ...this.connections.keys()]);
    return Array.from(names).map((name) => {
      const conn = this.connections.get(name);
      const sCfg = conn?.config || cfg.mcpServers[name] || {};
      return {
        name,
        transport: sCfg.url ? 'http' : 'stdio',
        connected: Boolean(conn),
        enabled: sCfg.enabled !== false,
        toolCount: conn ? conn.tools.length : 0,
        resourceCount: conn ? conn.resources.length : 0,
        promptCount: conn ? conn.prompts.length : 0,
        ...(sCfg.preset ? { preset: sCfg.preset } : {}),
        ...(this.lastErrors.get(name) ? { lastError: this.lastErrors.get(name) } : {}),
      };
    });
  }

  public async disconnectServer(name: string): Promise<void> {
    const existing = this.connections.get(name);
    const moduleName = `mcp_${name.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    unregisterToolModule(moduleName);
    if (existing) {
      await existing.transport.close();
      this.connections.delete(name);
    }
  }

  public async closeAll(): Promise<void> {
    for (const name of Array.from(this.connections.keys())) {
      await this.disconnectServer(name);
    }
  }
}

import { registerSelfIntrospectionHooks } from '../../agent-tools/self/introspection-hooks.js';

export const mcpClientManager = McpClientManager.getInstance();
registerSelfIntrospectionHooks({ getMcpClientManager: () => mcpClientManager });
export default mcpClientManager;
