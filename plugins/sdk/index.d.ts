export interface BrainToolFunction {
  name: string;
  description?: string;
  tier?: number;
  riskTier?: number;
  idempotent?: boolean;
  invocationMode?: 'positional' | 'object';
  parameters?: { type: string; description?: string; properties?: Record<string, unknown>; required?: string[]; [key: string]: unknown };
}
export interface BrainPluginTool {
  name: string;
  description: string;
  version?: string;
  category?: string;
  invocationMode?: 'positional' | 'object';
  functions: BrainToolFunction[];
  execute: Record<string, (...args: any[]) => unknown | Promise<unknown>>;
}
export interface BrainPluginManifest {
  name: string;
  version: string;
  description?: string;
  tools?: BrainPluginTool[];
  commands?: unknown[];
  middlewares?: unknown[];
  onLoad?: (context: unknown) => void | Promise<void>;
  onUnload?: (context: unknown) => void | Promise<void>;
}
export function definePlugin<T extends BrainPluginManifest>(manifest: T): T;
