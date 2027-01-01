// src/commands/approval.ts
// HITL Approval, Policy Mode & /yolo Slash Commands

import { t } from '../infra/i18n/index.js';
import approvalGrantManager from '../guards/approval-grants.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const approveHandler: SlashCommandHandler = {
  name: 'approve',
  descriptionKo: "HITL 승인 모드 및 권한 관리",
  menu: {"description": "Manage HITL approval modes and grants", "args": {"description": "Approval subcommand", "required": false}},
  aliases: ['reject'],
  description: 'Approve/reject Tier 4 HITL actions or manage approval mode & grants (/approve [once|session|always|mode <manual|auto|turbo>|list|clear|revoke <id>] | /reject [reason])',
  category: 'task',
  usage: '[once|session|always|mode|list|clear|revoke]',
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
            `${t('cmd.approval.modeHeader')}\n` +
            `${t('cmd.approval.currentMode', { mode: current.toUpperCase() })}\n\n` +
            `${t('cmd.approval.descManual')}\n` +
            `${t('cmd.approval.descAuto')}\n` +
            `${t('cmd.approval.descTurbo')}\n\n` +
            t('cmd.approval.switchTip'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const normalized = approvalGrantManager.normalizeMode(target);
      if (!normalized) {
        return {
          output: t('cmd.approval.unknownMode', { mode: target }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      approvalGrantManager.setMode(normalized, session, true);
      return {
        output: t('cmd.approval.switched', { mode: normalized.toUpperCase() }),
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
        : t('cmd.approval.noPersistent');
      const sessionGrantLines = sessionGrants.length > 0
        ? sessionGrants.map((g) => `  • ${g}`).join('\n')
        : t('cmd.approval.noSession');
      return {
        output:
          `${t('cmd.approval.listHeader')}\n` +
          `${t('cmd.approval.approvalMode', { mode: mode.toUpperCase() })}\n` +
          `${t('cmd.approval.persistent', { count: persistent.length })}\n${lines}\n` +
          `${t('cmd.approval.sessionGrants', { count: sessionGrants.length })}\n${sessionGrantLines}\n\n` +
          `${t('cmd.approval.scopes')}\n` +
          t('cmd.approval.commands'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'clear' || sub === 'reset')) {
      const removedCount = approvalGrantManager.clearGrants(session);
      return {
        output: t('cmd.approval.cleared', { count: removedCount }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/approve' && (sub === 'revoke' || sub === 'rm' || sub === 'delete')) {
      const target = args.slice(1).join(' ').trim();
      if (!target) {
        return {
          output: t('cmd.approval.revokeUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = approvalGrantManager.revokeGrant(target, session);
      return {
        output: res.removed
          ? t('cmd.approval.revoked', { grant: res.removed })
          : t('cmd.approval.revokeNotFound', { target }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!session.interrupted || !session.interrupted.interruptId) {
      const mode = approvalGrantManager.getMode(session);
      return {
        output:
          `${t('cmd.approval.noPending')}\n` +
          `${t('cmd.approval.currentMode', { mode: mode.toUpperCase() })}\n` +
          t('cmd.approval.manageTip'),
        stats: { apiCalls: 0, tokens: 0 },
      };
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
  descriptionKo: "자동 승인 정책 제어",
  aliases: ['turbo'],
  description: 'Toggle Turbo/YOLO auto-approval mode (Hardline Blocklist still enforced) (/yolo [on|off])',
  category: 'task',
  usage: '[on|off]',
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
      output: next === 'turbo' ? t('cmd.yolo.on') : t('cmd.yolo.off'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
