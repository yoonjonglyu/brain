// src/commands/rsi.ts
// RSI Diagnostics, Boundary Inspection & Isolated Proposal Review Slash Command: /rsi

import selfBoundaryGuard from '../guards/rsi-boundary.js';
import rsiProposalEngine from '../modules/rsi/propose-engine.js';
import rsiPromotionEngine from '../modules/rsi/promoter.js';
import rsiUpdateReconciler from '../modules/rsi/update-reconciler.js';
import type { RsiProposalStatus } from '../modules/rsi/proposal-store.js';
import { inspectSelfAsync } from '../agent-tools/self/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

const VALID_STATUSES = new Set<RsiProposalStatus>([
  'pending_review',
  'rejected',
  'failed_gate',
  'promoted',
  'rolled_back',
  'superseded',
  'needs_readapt',
]);

export const rsiHandler: SlashCommandHandler = {
  name: 'rsi',
  aliases: [],
  description: 'Inspect self-diagnostics, boundaries, and RSI proposals (/rsi [status|list|show|promote|reject|reconcile|boundary])',
  category: 'tools',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'status' || sub === 'inspect') {
      const report = await inspectSelfAsync('all', 72);
      const pending = rsiProposalEngine.listProposals({ status: 'pending_review', limit: 10 });
      const findingsText =
        report.findings.length > 0
          ? report.findings.map((f) => `• [${f.severity.toUpperCase()}] ${f.code} (Tier ${f.suggestedTier}): ${f.summary}`).join('\n')
          : '• No active anomalies detected.';

      return {
        output:
          `=== 🧬 Brain RSI Self-Diagnostics (${report.status.toUpperCase()}) ===\n` +
          `• Findings: ${report.findingCount} | Pending Proposals: ${pending.length}\n\n` +
          `${findingsText}\n\n` +
          `👉 Commands: /rsi list | /rsi show <id> | /rsi promote <id> | /rsi reject <id> [reason] | /rsi reconcile [ref] | /rsi boundary <path>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'list') {
      const rawStatus = (args[1] || '').toLowerCase() as RsiProposalStatus;
      const status = VALID_STATUSES.has(rawStatus) ? rawStatus : undefined;
      const items = rsiProposalEngine.listProposals({ status, limit: 15 });
      if (items.length === 0) {
        return {
          output: `=== 🧬 RSI Patch Proposals ===\nNo proposals found${status ? ` with status '${status}'` : ''}.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const rows = items
        .map(
          (p) =>
            `• [${p.id}] (${p.status}) Tier ${p.effectiveTier} — "${p.title}"\n   └ Ref: ${p.diagnosisRef} | Files: ${p.changedFiles.length} | Branch: ${p.branchName || 'pruned'}`
        )
        .join('\n\n');
      return {
        output: `=== 🧬 RSI Patch Proposals (${items.length}) ===\n\n${rows}\n\n👉 Inspect: /rsi show <id> | Reject: /rsi reject <id> [reason]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'show' || sub === 'info') {
      const id = (args[1] || '').trim();
      if (!id) {
        return {
          output: 'Usage: /rsi show <proposalId>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const proposal = rsiProposalEngine.getProposal(id);
      if (!proposal) {
        return {
          output: `❌ RSI proposal '${id}' not found.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const diffBlock = proposal.diffPreview
        ? `\n\n--- Diff Preview ---\n${proposal.diffPreview.slice(0, 2000)}`
        : '';
      return {
        output: `${proposal.reviewCard}${diffBlock}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'promote' || sub === 'apply') {
      const id = (args[1] || '').trim();
      if (!id) {
        return {
          output: 'Usage: /rsi promote <proposalId>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = await rsiPromotionEngine.promoteProposal(id, { approvedByHuman: true });
      const icon = res.success ? '🚀' : res.rolledBack ? '⏪' : '❌';
      return {
        output: `${icon} ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reject' || sub === 'discard') {
      const id = (args[1] || '').trim();
      if (!id) {
        return {
          output: 'Usage: /rsi reject <proposalId> [reason]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const reason = args.slice(2).join(' ').trim() || 'Rejected by user via /rsi reject';
      const res = await rsiProposalEngine.rejectProposal(id, reason);
      return {
        output: res.success ? `🗑️ ${res.message}` : `❌ ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reconcile' || sub === 'sync') {
      const rest = args.slice(1);
      const apply = Boolean(rest.includes('--apply') || ctx?.flags?.apply);
      const upstreamRef = rest.find((a) => !a.startsWith('--')) || 'origin/main';
      const res = await rsiUpdateReconciler.reconcileWithUpstream({
        upstreamRef,
        dryRun: !apply,
      });
      const icon = res.success ? '🔄' : '⚠️';
      const lines = [
        `${icon} [RSI Update Reconciler] (${res.mode})`,
        `• Upstream Ref: ${upstreamRef}`,
        `• Reapplied: ${res.reapplied.length} | Superseded (Auto-Graduated): ${res.superseded.length} | Needs Re-Adapt: ${res.needsReadapt.length}`,
        `• Summary: ${res.message}`,
      ];
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'boundary' || sub === 'check') {
      const targetPath = (args[1] || '').trim();
      if (!targetPath) {
        return {
          output: 'Usage: /rsi boundary <repoRelativeOrAbsPath>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const cls = selfBoundaryGuard.classifyPath(targetPath);
      return {
        output:
          `🛡️ [RSI Boundary Classification]\n` +
          `• Path: ${cls.relativePath}\n` +
          `• Tier: Tier ${cls.tier} (${cls.tierLabel})\n` +
          `• Mutable in RSI: ${cls.mutableInRsi ? 'YES' : 'NO (Immutable Core)'}\n` +
          `• Requires HITL: ${cls.requiresHitl ? 'YES' : 'NO'} | Requires Regression Test: ${cls.requiresRegressionTest ? 'YES' : 'NO'}\n` +
          `• Rule: ${cls.matchedRule}\n` +
          `• Reason: ${cls.reason}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: 'Usage: /rsi [status|list [status]|show <id>|promote <id>|reject <id> [reason]|reconcile [ref] [--apply]|boundary <path>]',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default rsiHandler;
