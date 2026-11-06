// src/kernel/contracts/tool.ts

export interface ToolParameterSchema {
  type: string;
  description?: string;
  properties?: Record<string, any>;
  required?: string[];
  [key: string]: any;
}

export interface ToolFunctionMetadata {
  name: string;
  description?: string;
  tier?: number;
  riskTier?: number;
  idempotent?: boolean;
  parameters?: ToolParameterSchema;
}

export interface ToolContract {
  name: string;
  version?: string;
  description: string;
  category?: string;
  functions: ToolFunctionMetadata[];
  execute: Record<string, (...args: any[]) => Promise<any> | any>;
  aliases?: Record<string, string>;
  argAliases?: Record<string, Record<string, string[]>>;
}

