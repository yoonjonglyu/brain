// src/commands/compact.ts

import budgetManager from '../core/context/budget.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const compactCommand: SlashCommandHandler = {
  name: 'compact',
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
      output: `🧹 Context Compaction Completed\n` +
        `• Compressed turns : ${compactRes.compressedTurns} turns\n` +
        `• Retained turns   : ${compactRes.remainingTurns} turns\n` +
        `• Token budget delta : ${compactRes.beforeTokens} ➡️ ${compactRes.afterTokens} tokens (Saved: ${compactRes.savedTokens} tokens, -${percentSaved}%)\n` +
        (compactRes.summary ? `\n[Compaction Summary]\n${compactRes.summary}\n` : '') +
        `\n💡 Dialogue continues grounded in the summarized context and the latest ${compactRes.remainingTurns} turns.`,
      stats: { apiCalls: 0, tokens: compactRes.afterTokens },
    };
  },
};

export default compactCommand;
