// src/plugins/mcp/mcp-types.ts
// Standard Model Context Protocol (MCP) JSON-RPC 2.0 Types

export interface McpServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  transport?: 'stdio' | 'http';
  enabled?: boolean;
  defaultTier?: number;
}

export interface McpConfigFile {
  mcpServers: Record<string, McpServerConfig>;
}

export interface McpToolSchema {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, any>;
    required?: string[];
  };
}

export interface McpTransport {
  request(method: string, params?: Record<string, any>): Promise<any>;
  notify(method: string, params?: Record<string, any>): Promise<void>;
  close(): Promise<void>;
}
