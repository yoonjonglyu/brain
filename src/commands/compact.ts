// src/commands/compact.ts

import budgetManager from '../core/context/budget';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const compactCommand: SlashCommandHandler = {
  name: 'compact',
  description: '컨텍스트 명시적 압축 및 슬라이딩 윈도우 정리 (/compact [keepTurns] [focusInstruction])',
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
      output: `🧹 [컨텍스트 압축 완료]\n` +
        `• 압축된 과거 대화 : ${compactRes.compressedTurns}턴 정리\n` +
        `• 유지된 최근 대화 : ${compactRes.remainingTurns}턴 보존\n` +
        `• 토큰 사용량 변화 : ${compactRes.beforeTokens} ➡️ ${compactRes.afterTokens} 토큰 (절감: ${compactRes.savedTokens} 토큰, -${percentSaved}%)\n` +
        (compactRes.summary ? `\n[압축 요약본]\n${compactRes.summary}\n` : '') +
        `\n💡 이후 대화는 압축된 핵심 요약본과 최근 ${compactRes.remainingTurns}턴을 기반으로 이어집니다.`,
      stats: { apiCalls: 0, tokens: compactRes.afterTokens },
    };
  },
};

export default compactCommand;

