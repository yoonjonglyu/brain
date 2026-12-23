// src/plugins/mcp/mcp-client.ts
// MCP Client Manager: Reads mcp.json, connects Stdio/HTTP MCP servers & registers into kernelToolRegistry

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { registerToolModule, unregisterToolModule } from '../../agent-tools/index.js';
import { HttpMcpTransport, StdioMcpTransport } from './mcp-transport.js';
import type { McpConfigFile, McpServerConfig, McpToolSchema, McpTransport } from './mcp-types.js';

const DESTRUCTIVE_TOOL_RE = /delete|remove|drop|destroy|write|create|update|push|exec|run|shell/i;

function inferMcpToolTier(toolName: string, defaultTier: number = 2): number {
  if (/delete|remove|drop|destroy|exec|shell/i.test(toolName)) return Math.max(defaultTier, 3);
  if (DESTRUCTIVE_TOOL_RE.test(toolName)) return Math.max(defaultTier, 2);
  return 1;
}

export class McpClientManager {
  private static instance: McpClientManager | null = null;

  public static getInstance(): McpClientManager {
    if (!McpClientManager.instance) {
      McpClientManager.instance = new McpClientManager();
    }
    return McpClientManager.instance;
  }

  private connections = new Map<string, { config: McpServerConfig; transport: McpTransport; tools: McpToolSchema[] }>();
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
    if (cfg.transport === 'http' || (!cfg.command && cfg.url)) {
      if (!cfg.url) throw new Error('MCP HTTP transport requires "url"');
      return new HttpMcpTransport(cfg.url, cfg.headers || {});
    }
    if (!cfg.command) throw new Error('MCP Stdio transport requires "command"');
    return new StdioMcpTransport(cfg.command, cfg.args || [], cfg.env || {});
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
    await transport.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ryuis-brain', version: PACKAGE_VERSION },
    });
    await transport.notify('notifications/initialized', {});

    const listRes = await transport.request('tools/list', {});
    const tools: McpToolSchema[] = Array.isArray(listRes?.tools) ? listRes.tools : [];

    this.connections.set(name, { config: cfg, transport, tools });
    this.registerToolsForServer(name, cfg, transport, tools);
    logger.info(`[McpClientManager] Connected MCP server [${name}] (${tools.length} tool(s))`);
    return tools;
  }

  private registerToolsForServer(
    serverName: string,
    cfg: McpServerConfig,
    transport: McpTransport,
    tools: McpToolSchema[]
  ): void {
    const moduleName = `mcp_${serverName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    const executeMap: Record<string, (args: Record<string, any>) => Promise<any>> = {};

    const manifestFunctions = tools.map((t) => {
      executeMap[t.name] = async (args: Record<string, any> = {}) => {
        const res = await transport.request('tools/call', {
          name: t.name,
          arguments: args,
        });
        if (Array.isArray(res?.content)) {
          return res.content
            .map((c: any) => (c.type === 'text' ? c.text : JSON.stringify(c)))
            .join('\n');
        }
        return res;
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

    registerToolModule({
      name: moduleName,
      manifest: {
        name: moduleName,
        version: '1.0.0',
        category: 'mcp',
        description: `Connected MCP server: ${serverName}`,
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
    if (autoConnect) {
      return this.connectServer(name, serverCfg);
    }
    return [];
  }

  public async removeServer(name: string): Promise<boolean> {
    await this.disconnectServer(name);
    const cfg = this.loadConfig();
    if (!cfg.mcpServers[name]) return false;
    delete cfg.mcpServers[name];
    this.saveConfig(cfg);
    return true;
  }

  public listServers(): Array<{ name: string; transport: string; connected: boolean; toolCount: number }> {
    const cfg = this.loadConfig();
    const names = new Set([...Object.keys(cfg.mcpServers || {}), ...this.connections.keys()]);
    return Array.from(names).map((name) => {
      const conn = this.connections.get(name);
      const sCfg = conn?.config || cfg.mcpServers[name] || {};
      return {
        name,
        transport: sCfg.url ? 'http' : 'stdio',
        connected: Boolean(conn),
        toolCount: conn ? conn.tools.length : 0,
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

export const mcpClientManager = McpClientManager.getInstance();
export default mcpClientManager;
