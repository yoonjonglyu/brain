// src/commands/compact.ts

import { t } from '../infra/i18n/index.js';
import budgetManager from '../core/context/budget.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const compactCommand: SlashCommandHandler = {
  name: 'compact',
  descriptionKo: "이전 대화 압축 및 토큰 절약",
  menu: {"description": "Compact conversation history", "args": {"description": "Optional turns or instruction", "required": false}},
  description: 'Explicit context compaction and sliding window budget optimization (/compact [keepTurns] [focusInstruction])',
  usage: '[keepTurns] [focusInstruction]',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const keepArg = parseInt(args[0], 10);
    const keepTurns = !isNaN(keepArg) ? Math.max(0, keepArg) : 2;
    const focusInstruction = isNaN(keepArg) ? args.join(' ').trim() : args.slice(1).join(' ').trim();

    const compactRes = await budgetManager.compactSessionAsync(ctx.session, {
      keepTurns,
      focusInstruction: focusInstruction || undefined,
    });

    const percentSaved = compactRes.beforeTokens > 0
      ? Math.round((compactRes.savedTokens / compactRes.beforeTokens) * 100)
      : 0;

    return {
      output: `${t('cmd.compact.done')}\n` +
        `${t('cmd.compact.compressed', { count: compactRes.compressedTurns })}\n` +
        `${t('cmd.compact.retained', { count: compactRes.remainingTurns })}\n` +
        `${t('cmd.compact.delta', { before: compactRes.beforeTokens, after: compactRes.afterTokens, saved: compactRes.savedTokens, pct: percentSaved })}\n` +
        (compactRes.summary ? `\n${t('cmd.compact.summaryHeader')}\n${compactRes.summary}\n` : '') +
        `\n${t('cmd.compact.footer', { count: compactRes.remainingTurns })}`,
      stats: { apiCalls: 0, tokens: compactRes.afterTokens },
    };
  },
};

export default compactCommand;
