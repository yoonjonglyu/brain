// src/commands/workspace.ts

import fs from 'fs';
import path from 'path';
import { t } from '../infra/i18n/index.js';
import pathGuard from '../guards/path-guard.js';
import config from '../infra/config/index.js';
import { resolveDefaultGlobalWorkspace } from '../infra/paths.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const workspaceCommand: SlashCommandHandler = {
  name: 'workspace',
  descriptionKo: "작업 영역 확인 및 전환",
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
          `${t('cmd.workspace.root', { dir: currentWs })}\n` +
          `${t('cmd.workspace.globalDefault', { dir: globalDefaultWs })}\n` +
          t('cmd.workspace.tips'),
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
        output: `${t('cmd.workspace.reset')}\n${t('cmd.workspace.root', { dir: pathGuard.getWorkspaceRoot() })}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (lowerSub === 'default') {
      const nextDefaultRaw = args.slice(1).join(' ').trim();
      if (!nextDefaultRaw) {
        return {
          output: `${t('cmd.workspace.defaultHeader', { dir: globalDefaultWs })}\n${t('cmd.workspace.defaultUsage')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resolvedDefault = path.isAbsolute(nextDefaultRaw)
        ? path.resolve(nextDefaultRaw)
        : path.resolve(currentWs, nextDefaultRaw);
      if (!fs.existsSync(resolvedDefault) || !fs.statSync(resolvedDefault).isDirectory()) {
        return {
          output: t('cmd.workspace.dirInvalid', { dir: resolvedDefault }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      config.setEnvVariable('BRAIN_WORKSPACE', resolvedDefault);
      pathGuard.setWorkspaceRoot(resolvedDefault);
      if (ctx.session?.context) {
        ctx.session.context.workspaceRoot = resolvedDefault;
      }
      return {
        output: `${t('cmd.workspace.defaultSaved')}\n${t('cmd.workspace.newGlobal', { dir: resolvedDefault })}`,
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
          output: t('cmd.workspace.dirInvalid', { dir: resolved }),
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
        output: `${t('cmd.workspace.updated')}\n${t('cmd.workspace.newRoot', { dir: resolved })}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: t('cmd.workspace.updateFail', { error: err.message }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export default workspaceCommand;
