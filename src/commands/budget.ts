// src/commands/budget.ts
// Token Cost Ledger & Hard Budget Cap Slash Command (/budget, /cost, /usage)

import costLedger, { type BudgetAction } from '../core/budget/cost-ledger.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const budgetHandler: SlashCommandHandler = {
  name: 'budget',
  aliases: ['cost', 'usage'],
  description: 'View token cost ledger and configure daily/monthly USD budget caps (/budget [status|limit|set <daily|monthly> <usd|off>|action <warn|downgrade|pause>])',
  category: 'system',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'limit' || sub === 'set') {
      const scope = (args[1] || '').toLowerCase();
      const rawVal = (args[2] || '').toLowerCase();
      if (scope !== 'daily' && scope !== 'monthly') {
        return {
          output: 'Usage: /budget limit <daily|monthly> <usd|off> (e.g., /budget limit daily 2.5)',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (rawVal === 'off' || rawVal === 'none' || rawVal === '0') {
        costLedger.setLimit(scope, null);
        return {
          output: `✅ [${scope}] budget cap has been removed.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num <= 0) {
        return {
          output: `❌ Please enter a valid amount (USD): ${args[2] || ''}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setLimit(scope, num);
      return {
        output: `✅ [${scope}] budget cap set to $${num.toFixed(2)}.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'action') {
      const act = (args[1] || '').toLowerCase() as BudgetAction;
      if (act !== 'warn' && act !== 'downgrade' && act !== 'pause') {
        return {
          output: 'Usage: /budget action <warn|downgrade|pause>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setAction(act);
      return {
        output: `✅ Over-budget policy set to '${act}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const s = costLedger.getSummary();
    const dailyCap = s.dailyLimitUsd !== null ? `$${s.dailyLimitUsd.toFixed(2)}` : 'Unlimited';
    const monthlyCap = s.monthlyLimitUsd !== null ? `$${s.monthlyLimitUsd.toFixed(2)}` : 'Unlimited';
    const lines = [
      '=== 💰 API Cost Ledger & Budget Guardrails ===',
      `• Today's Usage   : $${s.todayUsd.toFixed(4)} (${s.todayTokens.toLocaleString()} tokens) / Limit: ${dailyCap}`,
      `• Monthly Total   : $${s.monthUsd.toFixed(4)} (${s.monthTokens.toLocaleString()} tokens) / Limit: ${monthlyCap}`,
      `• Exceed Policy   : ${s.action} (warn | downgrade | pause)`,
    ];

    if (s.byModel.length > 0) {
      lines.push('', '📊 Top Models This Month:');
      for (const m of s.byModel) {
        lines.push(`  • ${m.modelId}: $${Number(m.costUsd).toFixed(4)} (${m.tokens.toLocaleString()} tokens, ${m.calls} calls)`);
      }
    }

    lines.push(
      '',
      'Over-budget actions:',
      '  • warn      : Log warning and continue normally',
      '  • downgrade : Auto-switch to low-cost/local model when cap is exceeded',
      '  • pause     : Block further paid LLM calls until next reset or cap raise',
      '',
      '👉 Examples:',
      '  • /budget limit daily 2.0        (Daily cap $2)',
      '  • /budget limit monthly 30.0     (Monthly cap $30)',
      '  • /budget limit daily off        (Remove daily cap)',
      '  • /budget action downgrade       (Set exceed policy)'
    );

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
