// src/commands/budget.ts
// Token Cost Ledger & Hard Budget Cap Slash Command (/budget, /cost, /usage)

import costLedger, { type BudgetAction } from '../core/budget/cost-ledger.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const budgetHandler: SlashCommandHandler = {
  name: 'budget',
  aliases: ['cost', 'usage'],
  description: '토큰 비용 원장 조회 및 일/월 예산 상한 설정 (/budget [status|limit <daily|monthly> <usd|off>|action <warn|downgrade|pause>])',
  category: 'system',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'limit' || sub === 'set') {
      const scope = (args[1] || '').toLowerCase();
      const rawVal = (args[2] || '').toLowerCase();
      if (scope !== 'daily' && scope !== 'monthly') {
        return {
          output: '사용법: /budget limit <daily|monthly> <usd|off> (예: /budget limit daily 2.5)',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (rawVal === 'off' || rawVal === 'none' || rawVal === '0') {
        costLedger.setLimit(scope, null);
        return {
          output: `✅ [${scope}] 예산 상한이 해제되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num <= 0) {
        return {
          output: `❌ 유효한 금액(USD)을 입력하세요: ${args[2] || ''}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setLimit(scope, num);
      return {
        output: `✅ [${scope}] 예산 상한이 $${num.toFixed(2)}로 설정되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'action') {
      const act = (args[1] || '').toLowerCase() as BudgetAction;
      if (act !== 'warn' && act !== 'downgrade' && act !== 'pause') {
        return {
          output: '사용법: /budget action <warn|downgrade|pause>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setAction(act);
      return {
        output: `✅ 예산 초과 시 동작 정책이 '${act}'(으)로 설정되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const s = costLedger.getSummary();
    const dailyCap = s.dailyLimitUsd !== null ? `$${s.dailyLimitUsd.toFixed(2)}` : '무제한';
    const monthlyCap = s.monthlyLimitUsd !== null ? `$${s.monthlyLimitUsd.toFixed(2)}` : '무제한';
    const lines = [
      '=== 💰 API 비용 원장 & 예산 가드레일 (Cost Ledger) ===',
      `• 오늘 사용량 : $${s.todayUsd.toFixed(4)} (${s.todayTokens.toLocaleString()} tokens) / 한도: ${dailyCap}`,
      `• 이번 달 누적: $${s.monthUsd.toFixed(4)} (${s.monthTokens.toLocaleString()} tokens) / 한도: ${monthlyCap}`,
      `• 초과 시 정책: ${s.action} (warn | downgrade | pause)`,
    ];

    if (s.byModel.length > 0) {
      lines.push('', '📊 이번 달 모델별 사용 Top:');
      for (const m of s.byModel) {
        lines.push(`  • ${m.modelId}: $${Number(m.costUsd).toFixed(4)} (${m.tokens.toLocaleString()} tokens, ${m.calls} calls)`);
      }
    }

    lines.push(
      '',
      '👉 설정 예시:',
      '  • /budget limit daily 2.0        (일일 상한 $2)',
      '  • /budget limit monthly 30.0     (월간 상한 $30)',
      '  • /budget action downgrade       (한도 초과 시 저비용/로컬 모델 자동 전환)'
    );

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
