// src/commands/receipt.ts
// Execution Receipts & Retry-Chain Inspection Slash Command (/receipt)

import toolExecutionJournal from '../infra/tool-execution-journal.js';
import {
  buildExecutionReceipt,
  formatReceiptMarkdown,
  type TurnTokenMeter,
} from '../infra/execution-receipt.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const receiptHandler: SlashCommandHandler = {
  name: 'receipt',
  aliases: ['receipts'],
  description: 'Show verifiable execution receipts, boundary decisions, and retry chains (/receipt [last|session [n]|call <id>|--json])',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sessionId = session?.sessionId || 'default';
    const flags: Record<string, any> = (ctx as any)?.flags || {};
    const rawTokens = String(ctx?.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const wantJson =
      Boolean(flags.json) ||
      args.some((a) => a.toLowerCase() === '--json') ||
      rawTokens.some((t) => t.toLowerCase() === '--json');
    const cleanArgs = args.filter((a) => a.toLowerCase() !== '--json');
    const sub = (cleanArgs[0] || 'last').toLowerCase();

    if (sub === 'call') {
      const callId = String(cleanArgs[1] || '').trim();
      if (!callId) {
        return { output: 'Usage: /receipt call <toolCallId> [--json]', stats: { apiCalls: 0, tokens: 0 } };
      }
      const chain = toolExecutionJournal.listRetryChain(callId);
      if (chain.length === 0) {
        return { output: `❌ No tool execution found for ID '${callId}'.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (wantJson) {
        return { output: JSON.stringify({ toolCallId: callId, chain }, null, 2), stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [`=== 🧾 Tool Call Chain (${callId}) ===`];
      for (const r of chain) {
        const code = r.exitCode === null ? '-' : String(r.exitCode);
        lines.push(
          `• Attempt ${r.attempt}: ${r.toolCallId} | ${r.skill}.${r.skillName} | status=${r.status} | exit=${code}` +
            `${r.policyDecision ? ` | policy=${r.policyDecision}` : ''}` +
            `${r.interruptId ? ` | interrupt=${r.interruptId}` : ''}` +
            `${r.approvalScope ? ` | scope=${r.approvalScope}` : ''}` +
            `${r.actorId ? ` | actor=${r.actorId}` : ''}`
        );
        if (r.touchedFiles.length > 0) lines.push(`  files: ${r.touchedFiles.join(', ')}`);
        if (r.error) lines.push(`  error: ${r.error.slice(0, 200)}`);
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
