// src/plugins/manifest.ts

import type { SlashCommandHandler } from '../commands/types';
import type { ToolContract } from '../kernel/contracts/tool';
import type { ToolMiddleware } from '../kernel/contracts/middleware';

export interface PluginManifest {
  name: string;
  version: string;
  description?: string;
  author?: string;
  commands?: SlashCommandHandler[];
  tools?: ToolContract[];
  middlewares?: ToolMiddleware[];
  onLoad?(context: any): void | Promise<void>;
  onUnload?(context: any): void | Promise<void>;
}

