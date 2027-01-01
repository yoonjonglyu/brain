// src/commands/receipt.ts
// Execution Receipts & Retry-Chain Inspection Slash Command (/receipt)

import { t } from '../infra/i18n/index.js';
import toolExecutionJournal from '../infra/tool-execution-journal.js';
import {
  buildExecutionReceipt,
  formatReceiptMarkdown,
  type TurnTokenMeter,
} from '../infra/execution-receipt.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const receiptHandler: SlashCommandHandler = {
  name: 'receipt',
  descriptionKo: "실행 영수증 및 경계 결정 조회",
  aliases: ['receipts'],
  description: 'Show verifiable execution receipts, boundary decisions, and retry chains (/receipt [last|session [n]|call <id>|--json])',
  category: 'system',
  usage: '[last|session [N]|call <id>|--json]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sessionId = session?.sessionId || 'default';
    const flags: Record<string, any> = (ctx as any)?.flags || {};
    const rawTokens = String(ctx?.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const wantJson =
      Boolean(flags.json) ||
      args.some((a) => a.toLowerCase() === '--json') ||
      rawTokens.some((tok) => tok.toLowerCase() === '--json');
    const cleanArgs = args.filter((a) => a.toLowerCase() !== '--json');
    const sub = (cleanArgs[0] || 'last').toLowerCase();

    if (sub === 'call') {
      const callId = String(cleanArgs[1] || '').trim();
      if (!callId) {
        return { output: t('cmd.receipt.callUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const chain = toolExecutionJournal.listRetryChain(callId);
      if (chain.length === 0) {
        return { output: t('cmd.receipt.callNotFound', { id: callId }), stats: { apiCalls: 0, tokens: 0 } };
      }
      if (wantJson) {
        return { output: JSON.stringify({ toolCallId: callId, chain }, null, 2), stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [t('cmd.receipt.callHeader', { id: callId })];
      for (const r of chain) {
        const code = r.exitCode === null ? '-' : String(r.exitCode);
        lines.push(
          t('cmd.receipt.attempt', { attempt: r.attempt, callId: r.toolCallId, skill: r.skill, name: r.skillName, status: r.status, code }) +
            `${r.policyDecision ? ` | policy=${r.policyDecision}` : ''}` +
            `${r.interruptId ? ` | interrupt=${r.interruptId}` : ''}` +
            `${r.approvalScope ? ` | scope=${r.approvalScope}` : ''}` +
            `${r.actorId ? ` | actor=${r.actorId}` : ''}`
        );
        if (r.touchedFiles.length > 0) lines.push(t('cmd.receipt.files', { files: r.touchedFiles.join(', ') }));
        if (r.error) lines.push(t('cmd.receipt.error', { error: r.error.slice(0, 200) }));
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    const limit = sub === 'session' ? Math.min(200, Math.max(1, parseInt(cleanArgs[1] || '100', 10) || 100)) : 25;
    const tokenMeter = ((session?.context?.runtime as any)?.lastTurnMeter || null) as TurnTokenMeter | null;
    const methodology = ((session?.context?.runtime as any)?.methodology || null) as any;
    const receipt = buildExecutionReceipt({ sessionId, limit, tokenMeter, methodology });

    if (wantJson) {
      return { output: JSON.stringify(receipt, null, 2), stats: { apiCalls: 0, tokens: 0 } };
    }
    return { output: formatReceiptMarkdown(receipt), stats: { apiCalls: 0, tokens: 0 } };
  },
};
