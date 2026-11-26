// src/commands/workspace.ts

import fs from 'fs';
import path from 'path';
import pathGuard from '../guards/path-guard.js';
import config from '../infra/config/index.js';
import { resolveDefaultGlobalWorkspace } from '../infra/paths.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const workspaceCommand: SlashCommandHandler = {
  name: 'workspace',
  aliases: ['cd', 'pwd'],
  description: 'Inspect or change workspace working directory (/cd <dir>, /pwd, /workspace <dir|reset|default <dir>>)',
  usage: '[dirPath | reset | default <dirPath>]',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = ctx.rawInput.trim().split(/\s+/)[0]?.toLowerCase();
    const subArg = args[0];
    const currentWs =
      ctx.session?.context?.workspaceRoot && fs.existsSync(ctx.session.context.workspaceRoot)
        ? path.resolve(ctx.session.context.workspaceRoot)
        : pathGuard.getWorkspaceRoot();
    const globalDefaultWs = resolveDefaultGlobalWorkspace();

    if (!subArg || rawCmd === '/pwd') {
      return {
        output:
          `📂 [Workspace Root]: ${currentWs}\n` +
          `🌐 [Global Default]: ${globalDefaultWs}\n` +
          `💡 Tips: /cd <dir> (session workspace) | /workspace reset | /workspace default <dir>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const lowerSub = subArg.toLowerCase();
    if (lowerSub === 'reset' || (rawCmd === '/cd' && (subArg === '~' || lowerSub === 'home'))) {
      if (ctx.session?.context) {
        delete ctx.session.context.workspaceRoot;
      }
      if (process.env.BRAIN_GATEWAY_MODE === 'true') {
        pathGuard.setWorkspaceRoot(globalDefaultWs);
      } else {
        pathGuard.setWorkspaceRoot(null);
      }
      return {
        output: `🔄 Session workspace reset to default:\n📂 [Workspace Root]: ${pathGuard.getWorkspaceRoot()}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (lowerSub === 'default') {
      const nextDefaultRaw = args.slice(1).join(' ').trim();
      if (!nextDefaultRaw) {
        return {
          output: `🌐 [Global Default Workspace]: ${globalDefaultWs}\nUsage: /workspace default <dirPath>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resolvedDefault = path.isAbsolute(nextDefaultRaw)
        ? path.resolve(nextDefaultRaw)
        : path.resolve(currentWs, nextDefaultRaw);
      if (!fs.existsSync(resolvedDefault) || !fs.statSync(resolvedDefault).isDirectory()) {
        return {
          output: `❌ Error: Directory does not exist or is not a folder: ${resolvedDefault}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      config.setEnvVariable('BRAIN_WORKSPACE', resolvedDefault);
      pathGuard.setWorkspaceRoot(resolvedDefault);
      if (ctx.session?.context) {
        ctx.session.context.workspaceRoot = resolvedDefault;
      }
      return {
        output: `✅ Global default workspace saved to .env (BRAIN_WORKSPACE):\n🌐 [New Global Default]: ${resolvedDefault}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const targetDir = args.join(' ').trim();
    try {
      const resolved = path.isAbsolute(targetDir)
        ? path.resolve(targetDir)
        : path.resolve(currentWs, targetDir);

      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return {
          output: `❌ Error: Directory does not exist or is not a folder: ${resolved}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (ctx.session) {
        if (!ctx.session.context) ctx.session.context = {};
        ctx.session.context.workspaceRoot = resolved;
      }
      if (process.env.BRAIN_GATEWAY_MODE !== 'true') {
        pathGuard.setWorkspaceRoot(resolved);
      }
      return {
        output: `✅ Workspace updated:\n📂 [New Workspace Root]: ${resolved}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: `❌ Failed to update workspace: ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export default workspaceCommand;
