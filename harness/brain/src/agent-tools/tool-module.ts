// src/agent-tools/tool-module.ts
// Enterprise Tool Module & Contract Definitions

import type { ToolContract, ToolInvocationMode } from '../kernel/contracts/tool.js';

export interface SkillManifest {
  name?: string;
  description?: string;
  category?: string;
  version?: string;
  invocationMode?: ToolInvocationMode;
  functions?: Array<{
    name: string;
    description?: string;
    tier?: number;
    riskTier?: number;
    invocationMode?: ToolInvocationMode;
    parameters?: Record<string, any>;
    [key: string]: any;
  }>;
  execute?: any;
  [key: string]: any;
}

export type ArgAliasMap = Record<string, string[]>;

export interface ToolModule {
  name: string;
  manifest: SkillManifest;
  execute: any;
  aliases?: string[];
  invocationMode?: ToolInvocationMode;
  isDynamic?: boolean;
  source?: 'builtin' | 'plugin' | 'mcp';
  /**
   * Tool-specific argument alias rules.
   * Per-function aliases: { fetchUrlContentAsync: { url: ['targetUrl', 'link'] } }
   * Or tool-global argument aliases: { url: ['targetUrl', 'link'] }
   */
  argAliases?: Record<string, ArgAliasMap | string[]>;
}

export interface RegisteredTool extends SkillManifest {
  execute: any;
  argAliases?: Record<string, ArgAliasMap | string[]>;
  invocationMode?: ToolInvocationMode;
  isDynamic?: boolean;
  source?: 'builtin' | 'plugin' | 'mcp';
  contract?: ToolContract;
}
