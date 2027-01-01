// src/commands/budget.ts
// Token Cost Ledger & Hard Budget Cap Slash Command (/budget, /cost, /usage)

import { t } from '../infra/i18n/index.js';
import costLedger, { type BudgetAction } from '../core/budget/cost-ledger.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const budgetHandler: SlashCommandHandler = {
  name: 'budget',
  descriptionKo: "USD 토큰 예산 및 비용 관리",
  menu: {"description": "Inspect token budget and costs", "args": {"description": "Optional subcommand", "required": false}},
  aliases: ['cost', 'usage'],
  description: 'View token cost ledger and configure daily/monthly USD budget caps (/budget [status|limit|set <daily|monthly> <usd|off>|action <warn|downgrade|pause>])',
  category: 'system',
  usage: '[status]',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'limit' || sub === 'set') {
      const scope = (args[1] || '').toLowerCase();
      const rawVal = (args[2] || '').toLowerCase();
      if (scope !== 'daily' && scope !== 'monthly') {
        return {
          output: t('cmd.budget.limitUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (rawVal === 'off' || rawVal === 'none' || rawVal === '0') {
        costLedger.setLimit(scope, null);
        return {
          output: t('cmd.budget.limitRemoved', { scope }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num <= 0) {
        return {
          output: t('cmd.budget.invalidUsd', { val: args[2] || '' }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setLimit(scope, num);
      return {
        output: t('cmd.budget.limitSet', { scope, usd: num.toFixed(2) }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'action') {
      const act = (args[1] || '').toLowerCase() as BudgetAction;
      if (act !== 'warn' && act !== 'downgrade' && act !== 'pause') {
        return {
          output: t('cmd.budget.actionUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      costLedger.setAction(act);
      return {
        output: t('cmd.budget.actionSet', { action: act }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const s = costLedger.getSummary();
    const dailyCap = s.dailyLimitUsd !== null ? `$${s.dailyLimitUsd.toFixed(2)}` : t('common.unlimited');
    const monthlyCap = s.monthlyLimitUsd !== null ? `$${s.monthlyLimitUsd.toFixed(2)}` : t('common.unlimited');
    const lines = [
      t('cmd.budget.header'),
      t('cmd.budget.today', { usd: s.todayUsd.toFixed(4), tokens: s.todayTokens.toLocaleString(), cap: dailyCap }),
      t('cmd.budget.month', { usd: s.monthUsd.toFixed(4), tokens: s.monthTokens.toLocaleString(), cap: monthlyCap }),
      t('cmd.budget.policy', { action: s.action }),
    ];

    if (s.byModel.length > 0) {
      lines.push('', t('cmd.budget.topModels'));
      for (const m of s.byModel) {
        lines.push(`  • ${m.modelId}: $${Number(m.costUsd).toFixed(4)} (${m.tokens.toLocaleString()} tokens, ${m.calls} calls)`);
      }
    }

    lines.push(
      '',
      t('cmd.budget.actionsHeader'),
      t('cmd.budget.actWarn'),
      t('cmd.budget.actDowngrade'),
      t('cmd.budget.actPause'),
      '',
      t('cmd.budget.examples'),
      '  • /budget limit daily 2.0',
      '  • /budget limit monthly 30.0',
      '  • /budget limit daily off',
      '  • /budget action downgrade'
    );

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
