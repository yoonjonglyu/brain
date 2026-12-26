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
  timeoutMs?: number;
  initTimeoutMs?: number;
  allowTools?: string[];
  denyTools?: string[];
  preset?: string;
  description?: string;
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

export interface McpResourceSchema {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface McpPromptSchema {
  name: string;
  description?: string;
  arguments?: McpPromptArgument[];
}

export interface McpServerCapabilities {
  tools?: Record<string, any>;
  resources?: Record<string, any>;
  prompts?: Record<string, any>;
  logging?: Record<string, any>;
}

export interface McpRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface McpServerSummary {
  name: string;
  transport: string;
  connected: boolean;
  enabled: boolean;
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  preset?: string;
  lastError?: string;
}

export interface McpServerHealthResult {
  name: string;
  ok: boolean;
  latencyMs: number;
  alive: boolean;
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  sessionId?: string | null;
  stderrTail?: string[];
  error?: string;
}

export interface McpTransport {
  request(method: string, params?: Record<string, any>, options?: McpRequestOptions): Promise<any>;
  notify(method: string, params?: Record<string, any>): Promise<void>;
  close(): Promise<void>;
  getRecentStderr?(): string[];
  isAlive?(): boolean;
  getSessionId?(): string | null;
  onNotification?(handler: (method: string, params: any) => void): void;
}
