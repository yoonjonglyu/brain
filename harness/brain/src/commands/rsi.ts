// src/commands/rsi.ts
// RSI Diagnostics, Boundary Inspection & Isolated Proposal Review Slash Command: /rsi

import { t } from '../infra/i18n/index.js';
import selfBoundaryGuard from '../guards/rsi-boundary.js';
import rsiProposalEngine from '../modules/rsi/propose-engine.js';
import rsiPromotionEngine from '../modules/rsi/promoter.js';
import rsiUpdateReconciler from '../modules/rsi/update-reconciler.js';
import type { RsiDiagnosisStatus, RsiProposalRecord, RsiProposalStatus } from '../modules/rsi/proposal-store.js';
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

const ACTIONABLE_STATUSES = new Set<RsiProposalStatus>(['pending_review', 'needs_readapt']);

function getActionableProposals(limit: number = 25): RsiProposalRecord[] {
  return rsiProposalEngine
    .listProposals({ limit: 100 })
    .filter((p) => ACTIONABLE_STATUSES.has(p.status))
    .slice(0, limit);
}

function resolveProposalRef(
  rawRef: string
): { proposal?: RsiProposalRecord; error?: string } {
  const ref = rawRef.trim();
  if (!ref) return { error: 'Proposal number or ID is required.' };

  // 1. Numeric shortcut matching the numbering in `/rsi status` & `/rsi list`
  if (/^\d+$/.test(ref)) {
    const idx = parseInt(ref, 10) - 1;
    const actionable = getActionableProposals(50);
    if (idx >= 0 && idx < actionable.length) {
      return { proposal: actionable[idx] };
    }
    const all = rsiProposalEngine.listProposals({ limit: 50 });
    if (idx >= 0 && idx < all.length) {
      return { proposal: all[idx] };
    }
    return {
      error: `Proposal #${ref} not found (${actionable.length} actionable, ${all.length} total). Run /rsi list all.`,
    };
  }

  // 2. Exact ID match
  const exact = rsiProposalEngine.getProposal(ref);
  if (exact) return { proposal: exact };

  // 3. Unique prefix match (short ID convenience)
  const lower = ref.toLowerCase();
  const matches = rsiProposalEngine
    .listProposals({ limit: 100 })
    .filter((p) => p.id.toLowerCase().startsWith(lower));
  if (matches.length === 1) {
    return { proposal: matches[0] };
  }
  if (matches.length > 1) {
    return {
      error: `Ambiguous proposal prefix '${ref}' matches ${matches.length} items: ${matches
        .slice(0, 5)
        .map((m) => m.id)
        .join(', ')}`,
    };
  }

  return { error: `RSI proposal '${ref}' not found.` };
}

function formatProposalRow(p: RsiProposalRecord, index: number): string {
  const shortFiles = p.changedFiles.length;
  const branch = p.branchName || 'pruned';
  return `[${index + 1}] [${p.id}] (${p.status}) Tier ${p.effectiveTier} — "${p.title}"\n    └ Ref: ${p.diagnosisRef} | Files: ${shortFiles} | Branch: ${branch}`;
}

function truncateAtLineBoundary(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const slice = text.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  const clean = lastNewline > maxChars * 0.5 ? slice.slice(0, lastNewline) : slice;
  return { text: clean, truncated: true };
}

function buildRsiHelpText(): string {
  return (
    `${t('cmd.rsi.helpHeader')}\n` +
    `${t('cmd.rsi.helpTip')}\n\n` +
    `• /rsi [status|inspect]                 - Self-diagnostics + numbered actionable proposals\n` +
    `• /rsi list [all|<status>]              - Actionable proposals by default (or 'all' / specific status)\n` +
    `• /rsi diagnoses [open|all|<status>]    - Queued failure-cluster diagnoses awaiting review\n` +
    `• /rsi <no> | /rsi show <no|id> [--full]- Review card & diff preview (add --full for complete diff)\n` +
    `• /rsi promote <no|id>                  - Promote approved proposal through safety gates\n` +
    `• /rsi reject <no|id> [reason]          - Reject proposal with optional reason\n` +
    `• /rsi reconcile [ref] [--apply]        - Preview or apply upstream reconciliation (default: dry-run)\n` +
    `• /rsi boundary <path>                  - Classify RSI mutability tier for a file path\n` +
    `• /rsi help                             - Show this guide\n\n` +
    `Examples:\n` +
    `  /rsi show 1 --full\n` +
    `  /rsi promote 1\n` +
    `  /rsi reject 2 not needed right now\n` +
    `  /rsi list all`
  );
}

export const rsiHandler: SlashCommandHandler = {
  renderHelp: buildRsiHelpText,
  name: 'rsi',
  descriptionKo: "자체 진단 및 RSI 제안 확인",
  menu: {"description": "Inspect self-diagnostics and RSI proposals", "args": {"description": "RSI subcommand", "required": false}},
  aliases: [],
  description: 'Inspect self-diagnostics, boundaries, diagnoses, and RSI proposals (/rsi [status|diagnoses|list|show|promote|reject|reconcile|boundary|help])',
  category: 'tools',
  usage: '[status|diagnoses|list|show|promote|reject|reconcile|boundary|help]',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const rawSub = (args[0] || 'status').trim();
    // Normalize numeric shorthand without recursively calling the required-context handler.
    if (/^\d+$/.test(rawSub)) {
      args = ['show', rawSub, ...args.slice(1)];
    }
    const sub = (args[0] || 'status').trim().toLowerCase();

    if (sub === 'help' || sub === '?' || sub === '-h' || sub === '--help' || Boolean(ctx?.flags?.help || ctx?.flags?.h)) {
      return {
        output: buildRsiHelpText(),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'status' || sub === 'inspect') {
      const report = await inspectSelfAsync('all', 72);
      const actionable = getActionableProposals(5);
      const pendingCount = rsiProposalEngine.listProposals({ status: 'pending_review', limit: 50 }).length;
      const findingsText =
        report.findings.length > 0
          ? report.findings.map((f) => `• [${f.severity.toUpperCase()}] ${f.code} (Tier ${f.suggestedTier}): ${f.summary}`).join('\n')
          : t('cmd.rsi.noAnomalies');

      const actionableBlock =
        actionable.length > 0
          ? `\n\n${t('cmd.rsi.actionableHeader', { count: actionable.length })}\n` +
            actionable.map((p, i) => formatProposalRow(p, i)).join('\n\n')
          : '';

      return {
        output:
          `${t('cmd.rsi.statusHeader', { status: report.status.toUpperCase() })}\n` +
          `${t('cmd.rsi.statusCounts', { findings: report.findingCount, pending: pendingCount })}\n\n` +
          `${findingsText}${actionableBlock}\n\n` +
          (actionable.length > 0
            ? `👉 Next: /rsi show 1 | /rsi promote 1 | /rsi reject 1 [reason] | /rsi list all | /rsi help`
            : `👉 Commands: /rsi list all | /rsi reconcile [ref] | /rsi boundary <path> | /rsi help`),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'diagnoses' || sub === 'diag' || sub === 'clusters') {
      const filterArg = (args[1] || 'open').toLowerCase();
      const allowed = new Set<RsiDiagnosisStatus>(['watching', 'open', 'proposed', 'dismissed']);
      const status = filterArg === 'all'
        ? undefined
        : allowed.has(filterArg as RsiDiagnosisStatus)
          ? (filterArg as RsiDiagnosisStatus)
          : 'open';
      const items = rsiProposalEngine.listDiagnoses({ status, limit: 25 });
      const label = status ? status : 'all';
      if (items.length === 0) {
        return {
          output: t('cmd.rsi.diagEmpty', { label }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = items.map(
        (d, i) =>
          `[${i + 1}] [${d.id}] (${d.status}) ${d.domain} ×${d.occurrences}\n` +
          `    └ Error: ${d.sampleError.replace(/\r?\n/g, ' ').slice(0, 120)}`
      );
      return {
        output: `${t('cmd.rsi.diagHeader', { label, count: items.length })}\n\n${rows.join('\n\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'list') {
      const filterArg = (args[1] || '').toLowerCase();
      let items: RsiProposalRecord[];
      let headerLabel: string;
      let footerHint = '';

      if (filterArg === 'all') {
        items = rsiProposalEngine.listProposals({ limit: 25 });
        headerLabel = `RSI Patch Proposals — All (${items.length})`;
      } else if (VALID_STATUSES.has(filterArg as RsiProposalStatus)) {
        const status = filterArg as RsiProposalStatus;
        items = rsiProposalEngine.listProposals({ status, limit: 25 });
        headerLabel = `RSI Patch Proposals — ${status} (${items.length})`;
      } else {
        const allRecent = rsiProposalEngine.listProposals({ limit: 100 });
        items = allRecent.filter((p) => ACTIONABLE_STATUSES.has(p.status)).slice(0, 25);
        const hiddenCount = allRecent.length - items.length;
        headerLabel = `RSI Actionable Proposals (${items.length})`;
        if (hiddenCount > 0) {
          footerHint = `\n${t('cmd.rsi.hiddenHint', { count: hiddenCount })}`;
        }
      }

      if (items.length === 0) {
        const emptySuffix =
          filterArg && filterArg !== 'all' && VALID_STATUSES.has(filterArg as RsiProposalStatus)
            ? ` with status '${filterArg}'`
            : filterArg === 'all'
            ? ''
            : ' requiring action';
        return {
          output: `=== 🧬 ${headerLabel} ===\n${t('cmd.rsi.listEmpty', { suffix: emptySuffix })}${footerHint}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const rows = items.map((p, i) => formatProposalRow(p, i)).join('\n\n');
      return {
        output:
          `=== 🧬 ${headerLabel} ===\n\n${rows}${footerHint}\n\n` +
          `👉 Inspect: /rsi show 1 | Promote: /rsi promote 1 | Reject: /rsi reject 1 [reason]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'show' || sub === 'info') {
      const rest = args.slice(1);
      const showFull = Boolean(rest.includes('--full') || ctx?.flags?.full);
      const ref = rest.find((a) => !a.startsWith('--')) || '';
      if (!ref) {
        return {
          output: t('cmd.rsi.showUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resolved = resolveProposalRef(ref);
      if (!resolved.proposal) {
        return {
          output: `❌ ${resolved.error}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const proposal = resolved.proposal;
      let diffBlock = '';
      if (proposal.diffPreview) {
        if (showFull) {
          diffBlock = `\n\n--- Diff Preview (full) ---\n${proposal.diffPreview}`;
        } else {
          const { text, truncated } = truncateAtLineBoundary(proposal.diffPreview, 2000);
          diffBlock =
            `\n\n--- Diff Preview ---\n${text}` +
            (truncated ? `\n... (truncated — run '/rsi show ${ref} --full' for complete diff)` : '');
        }
      }
      return {
        output:
          `${proposal.reviewCard}${diffBlock}\n\n` +
          `👉 Actions: /rsi promote ${ref} | /rsi reject ${ref} [reason]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'promote' || sub === 'apply') {
      const ref = (args[1] || '').trim();
      if (!ref) {
        return {
          output: t('cmd.rsi.promoteUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resolved = resolveProposalRef(ref);
      if (!resolved.proposal) {
        return {
          output: `❌ ${resolved.error}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = await rsiPromotionEngine.promoteProposal(resolved.proposal.id, { approvedByHuman: true });
      const icon = res.success ? '🚀' : res.rolledBack ? '⏪' : '❌';
      return {
        output: `${icon} ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reject' || sub === 'discard') {
      const ref = (args[1] || '').trim();
      if (!ref) {
        return {
          output: t('cmd.rsi.rejectUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resolved = resolveProposalRef(ref);
      if (!resolved.proposal) {
        return {
          output: `❌ ${resolved.error}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const reason = args.slice(2).join(' ').trim() || 'Rejected by user via /rsi reject';
      const res = await rsiProposalEngine.rejectProposal(resolved.proposal.id, reason);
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
        t('cmd.rsi.reconcileHeader', { icon, mode: res.mode }),
        `• Upstream Ref: ${upstreamRef}`,
        t('cmd.rsi.reconcileCounts', { reapplied: res.reapplied.length, superseded: res.superseded.length, needsReadapt: res.needsReadapt.length }),
        `• Summary: ${res.message}`,
      ];
      const totalChanges = res.reapplied.length + res.superseded.length + res.needsReadapt.length;
      if (!apply && totalChanges > 0) {
        lines.push(`👉 Apply: /rsi reconcile ${upstreamRef} --apply`);
      }
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'boundary' || sub === 'check') {
      const targetPath = (args[1] || '').trim();
      if (!targetPath) {
        return {
          output: t('cmd.rsi.boundaryUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const cls = selfBoundaryGuard.classifyPath(targetPath);
      return {
        output:
          `${t('cmd.rsi.boundaryHeader')}\n` +
          `• Path: ${cls.relativePath}\n` +
          `• Tier: Tier ${cls.tier} (${cls.tierLabel})\n` +
          `${t('cmd.rsi.boundaryMutable', { val: cls.mutableInRsi ? t('common.yes').toUpperCase() : t('cmd.rsi.immutableCore') })}\n` +
          `• Requires HITL: ${cls.requiresHitl ? 'YES' : 'NO'} | Requires Regression Test: ${cls.requiresRegressionTest ? 'YES' : 'NO'}\n` +
          `• Rule: ${cls.matchedRule}\n` +
          `• Reason: ${cls.reason}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: buildRsiHelpText(),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default rsiHandler;
