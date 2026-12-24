// src/plugins/mcp/catalog.ts
// Curated catalog of official and widely-used MCP servers for one-click installation

import type { McpServerConfig } from './mcp-types.js';

export interface McpPresetEnvSpec {
  name: string;
  description: string;
  secret?: boolean;
  defaultValue?: string;
}

export interface McpPresetEntry {
  id: string;
  name: string;
  category: 'files' | 'coding' | 'web' | 'data' | 'knowledge' | 'productivity' | 'reasoning';
  transport: 'stdio' | 'http';
  description: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  requiredEnv?: McpPresetEnvSpec[];
  defaultArgsHint?: string;
  defaultTier?: number;
  docsUrl?: string;
}

export const OFFICIAL_MCP_CATALOG: McpPresetEntry[] = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    category: 'files',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
    description: 'Official sandboxed filesystem read/write/search MCP server (pass allowed directory paths as args)',
    defaultArgsHint: '<allowed-dir> [more-dirs...]',
    defaultTier: 2,
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem',
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'coding',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    requiredEnv: [
      {
        name: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        description: 'GitHub Personal Access Token (repo/issues/PR permissions)',
        secret: true,
      },
    ],
    description: 'Official GitHub MCP server for repos, issues, pull requests, code search, and branches',
    defaultTier: 2,
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'playwright',
    name: 'Playwright',
    category: 'web',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    description: 'Microsoft official Playwright browser automation MCP server (accessibility snapshots, clicks, forms)',
    defaultTier: 2,
    docsUrl: 'https://github.com/microsoft/playwright-mcp',
  },
  {
    id: 'fetch',
    name: 'Fetch',
    category: 'web',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    description: 'Official web content fetcher converting web pages into clean LLM-friendly Markdown (requires uvx)',
    defaultTier: 1,
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
  },
  {
    id: 'context7',
    name: 'Context7',
    category: 'coding',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp@latest'],
    description: 'Up-to-date library documentation & code example lookup directly from official docs',
    defaultTier: 1,
    docsUrl: 'https://github.com/upstash/context7',
  },
  {
    id: 'memory',
    name: 'Memory Graph',
    category: 'knowledge',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    description: 'Official knowledge-graph persistent memory MCP server (entities, relations, observations)',
    defaultTier: 2,
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking',
    category: 'reasoning',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    description: 'Official structured multi-step reasoning and hypothesis revision MCP server',
    defaultTier: 1,
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking',
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    category: 'data',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres'],
    description: 'Read-only PostgreSQL schema inspection and SQL query MCP server (pass connection URL as arg)',
    defaultArgsHint: 'postgresql://user:pass@localhost:5432/dbname',
    defaultTier: 1,
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    category: 'web',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-brave-search'],
    requiredEnv: [
      {
        name: 'BRAVE_API_KEY',
        description: 'Brave Search API subscription key',
        secret: true,
      },
    ],
    description: 'Web and local search via Brave Search API',
    defaultTier: 1,
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'productivity',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@notionhq/notion-mcp-server'],
    requiredEnv: [
      {
        name: 'NOTION_TOKEN',
        description: 'Notion Internal Integration Secret (ntn_...)',
        secret: true,
      },
    ],
    description: 'Official Notion MCP server for searching, reading, and updating Notion pages and databases',
    defaultTier: 2,
    docsUrl: 'https://github.com/makenotion/notion-mcp-server',
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'productivity',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-slack'],
    requiredEnv: [
      {
        name: 'SLACK_BOT_TOKEN',
        description: 'Slack Bot User OAuth Token (xoxb-...)',
        secret: true,
      },
      {
        name: 'SLACK_TEAM_ID',
        description: 'Slack Workspace Team ID (T...)',
        secret: false,
      },
    ],
    description: 'Slack workspace MCP server for listing channels, reading threads, and posting messages',
    defaultTier: 2,
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    category: 'productivity',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-gdrive'],
    requiredEnv: [
      {
        name: 'GDRIVE_CREDENTIALS_PATH',
        description: 'Path to Google Drive OAuth credentials JSON file',
        secret: false,
      },
    ],
    description: 'Google Drive search and read-only file access MCP server',
    defaultTier: 1,
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
];

export function findMcpPreset(id: string): McpPresetEntry | undefined {
  const normalized = String(id || '').trim().toLowerCase();
  if (!normalized) return undefined;
  return OFFICIAL_MCP_CATALOG.find(
    (entry) => entry.id === normalized || entry.name.toLowerCase() === normalized
  );
}

export interface BuildPresetConfigResult {
  preset: McpPresetEntry;
  config: McpServerConfig;
  missingEnv: string[];
}

export function buildServerConfigFromPreset(
  presetId: string,
  extraArgs: string[] = [],
  envOverrides: Record<string, string> = {},
  processEnv: NodeJS.ProcessEnv = process.env
): BuildPresetConfigResult | null {
  const preset = findMcpPreset(presetId);
  if (!preset) return null;

  let args = Array.isArray(preset.args) ? [...preset.args] : [];
  if (extraArgs.length > 0) {
    // For filesystem preset, replace default '.' when explicit paths are provided
    if (preset.id === 'filesystem' && args[args.length - 1] === '.') {
      args = [...args.slice(0, -1), ...extraArgs];
    } else {
      args = [...args, ...extraArgs];
    }
  }

  const env: Record<string, string> = {};
  const missingEnv: string[] = [];

  for (const spec of preset.requiredEnv || []) {
    if (envOverrides[spec.name] !== undefined && envOverrides[spec.name] !== '') {
      env[spec.name] = envOverrides[spec.name];
    } else if (processEnv[spec.name]) {
      // Store as ${VAR} reference so secrets are never written in plaintext to mcp.json
      env[spec.name] = `\${${spec.name}}`;
    } else if (spec.defaultValue !== undefined) {
      env[spec.name] = spec.defaultValue;
    } else {
      env[spec.name] = `\${${spec.name}}`;
      missingEnv.push(spec.name);
    }
  }

  // Merge any additional caller-supplied env overrides
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v !== undefined) env[k] = v;
  }

  const config: McpServerConfig = {
    transport: preset.transport,
    ...(preset.command ? { command: preset.command } : {}),
    ...(args.length > 0 ? { args } : {}),
    ...(preset.url ? { url: preset.url } : {}),
    ...(preset.headers ? { headers: { ...preset.headers } } : {}),
    ...(Object.keys(env).length > 0 ? { env } : {}),
    enabled: true,
    defaultTier: preset.defaultTier ?? 2,
    preset: preset.id,
    description: preset.description,
  };

  return { preset, config, missingEnv };
}

export interface McpCatalogStatusEntry extends McpPresetEntry {
  configured: boolean;
  connected: boolean;
  configuredAs?: string;
}

export function listMcpCatalogWithStatus(
  configuredServers: Record<string, McpServerConfig>,
  connectedNames: Set<string>
): McpCatalogStatusEntry[] {
  return OFFICIAL_MCP_CATALOG.map((preset) => {
    let configuredAs: string | undefined;
    if (configuredServers[preset.id]) {
      configuredAs = preset.id;
    } else {
      for (const [name, cfg] of Object.entries(configuredServers)) {
        if (cfg?.preset === preset.id) {
          configuredAs = name;
          break;
        }
      }
    }
    return {
      ...preset,
      configured: Boolean(configuredAs),
      connected: Boolean(configuredAs && connectedNames.has(configuredAs)),
      configuredAs,
    };
  });
}
