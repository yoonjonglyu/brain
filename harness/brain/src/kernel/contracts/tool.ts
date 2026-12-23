// src/kernel/contracts/tool.ts

export interface ToolParameterSchema {
  type: string;
  description?: string;
  properties?: Record<string, any>;
  required?: string[];
  [key: string]: any;
}

export type ToolInvocationMode = 'positional' | 'object';

export interface ToolFunctionMetadata {
  name: string;
  description?: string;
  tier?: number;
  riskTier?: number;
  idempotent?: boolean;
  invocationMode?: ToolInvocationMode;
  parameters?: ToolParameterSchema;
}

export interface ToolContract {
  name: string;
  version?: string;
  description: string;
  category?: string;
  invocationMode?: ToolInvocationMode;
  functions: ToolFunctionMetadata[];
  execute: Record<string, (...args: any[]) => Promise<any> | any>;
  aliases?: string[];
  argAliases?: Record<string, Record<string, string[]> | string[]>;
}
