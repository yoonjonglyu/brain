// src/commands/compact.ts

import budgetManager from '../core/context/budget.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const compactCommand: SlashCommandHandler = {
  name: 'compact',
  description: 'Explicit context compaction and sliding window budget optimization (컨텍스트 압축 및 슬라이딩 윈도우 정리) (/compact [keepTurns] [focusInstruction])',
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
      output: `🧹 [컨텍스트 압축 완료] • Context Compaction Completed\n` +
        `• Compressed turns (압축된 과거 대화) : ${compactRes.compressedTurns} turns\n` +
        `• Retained turns (유지된 최근 대화) : ${compactRes.remainingTurns} turns\n` +
        `• Token budget delta (토큰 사용량 변화) : ${compactRes.beforeTokens} ➡️ ${compactRes.afterTokens} tokens (Saved: ${compactRes.savedTokens} tokens, -${percentSaved}%)\n` +
        (compactRes.summary ? `\n[압축 요약본 / Compaction Summary]\n${compactRes.summary}\n` : '') +
        `\n💡 Dialogue continues grounded in the summarized context and the latest ${compactRes.remainingTurns} turns.`,
      stats: { apiCalls: 0, tokens: compactRes.afterTokens },
    };
  },
};

export default compactCommand;
