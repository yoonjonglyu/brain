// src/commands/approval.ts
// HITL Approval, Policy Mode & /yolo Slash Commands

import approvalGrantManager from '../guards/approval-grants.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const approveHandler: SlashCommandHandler = {
  name: 'approve',
  aliases: ['reject'],
  description: 'Approve/reject Tier 4 HITL actions or manage approval mode & grants (/approve [once|session|always|mode <manual|auto|turbo>|list|clear|revoke <id>] | /reject [reason])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;
    const sub = (args[0] || '').toLowerCase();

    if (rawCmd === '/approve' && (sub === 'mode' || sub === 'policy')) {
      const target = args[1];
      if (!target) {
        const current = approvalGrantManager.getMode(session);
        return {
          output:
            `=== 🛡️ HITL Approval Policy Mode ===\n` +
            `• Current Mode: ${current.toUpperCase()}\n\n` +
            `• manual : Always prompt for Tier 4 actions not in Allowlist\n` +
            `• auto   : Read-only & Allowlist auto-approved; Tier 4 asks once (default)\n` +
            `• turbo  : Auto-approve all commands except Hardline Blocklist (alias: /yolo)\n\n` +
            `Switch: /approve mode <manual|auto|turbo>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const normalized = approvalGrantManager.normalizeMode(target);
      if (!normalized) {
        return {
          output: `❌ Unknown approval mode '${target}'. Choose: manual | auto | turbo`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      approvalGrantManager.setMode(normalized, session, true);
      return {
        output: `✅ HITL Approval Mode switched to '${normalized.toUpperCase()}' (Hardline Blocklist always active).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'list' || sub === 'grants')) {
      const mode = approvalGrantManager.getMode(session);
      const persistent = approvalGrantManager.listGrants();
      const sessionGrants: string[] = Array.isArray((session.context as any)?.approvedGrants)
        ? (session.context as any).approvedGrants
        : [];
      const lines = persistent.length > 0
        ? persistent.map((g, i) => `  ${i + 1}. ${g}`).join('\n')
        : '  (No persistent approval grants recorded.)';
      return {
        output:
          `=== 🛡️ HITL Approval Grants ===\n` +
          `• Approval Mode: ${mode.toUpperCase()}\n` +
          `• Persistent Grants (${persistent.length}):\n${lines}\n` +
          `• Session Grants: ${sessionGrants.length}\n\n` +
          `Commands: /approve mode <manual|auto|turbo> | /approve list | /approve revoke <index|pattern> | /approve clear`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'clear' || sub === 'reset')) {
      const removedCount = approvalGrantManager.clearGrants(session);
      return {
        output: `🧹 Cleared ${removedCount} persistent approval grant(s) and session grants.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'revoke' || sub === 'rm' || sub === 'delete')) {
      const target = args.slice(1).join(' ').trim();
      if (!target) {
        return {
          output: 'Usage: /approve revoke <index|pattern> (inspect with /approve list)',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = approvalGrantManager.revokeGrant(target, session);
      return {
        output: res.removed
          ? `🗑️ Revoked approval grant: ${res.removed}`
          : `❌ No matching approval grant found for '${target}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!session.interrupted || !session.interrupted.interruptId) {
      return { output: 'No pending Tier 4 approval requests.', stats: { apiCalls: 0, tokens: 0 } };
    }
    const isApproved = rawCmd === '/approve';
    let scope: 'once' | 'session' | 'always' | undefined;
    let feedbackArgs = args;
    if (isApproved && (sub === 'once' || sub === 'session' || sub === 'always')) {
      scope = sub;
      feedbackArgs = args.slice(1);
    }
    return runner.resume(session, session.interrupted.interruptId, isApproved, feedbackArgs.join(' '), scope);
  },
};

export const yoloHandler: SlashCommandHandler = {
  name: 'yolo',
  aliases: ['turbo'],
  description: 'Toggle Turbo/YOLO auto-approval mode (Hardline Blocklist still enforced) (/yolo [on|off])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sub = (args[0] || '').toLowerCase();
    const current = approvalGrantManager.getMode(session);
    let next: 'auto' | 'turbo';
    if (sub === 'on' || sub === 'enable' || sub === 'true') {
      next = 'turbo';
    } else if (sub === 'off' || sub === 'disable' || sub === 'false') {
      next = 'auto';
    } else {
      next = current === 'turbo' ? 'auto' : 'turbo';
    }
    approvalGrantManager.setMode(next, session, true);
    return {
      output: next === 'turbo'
        ? '⚡ [Turbo / YOLO Mode ON] Non-catastrophic tools auto-approve without HITL prompts. (Hardline Blocklist remains active.)'
        : '🛡️ [Turbo / YOLO Mode OFF] Restored default AUTO approval mode.',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
