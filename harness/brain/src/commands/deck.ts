// src/commands/deck.ts
// Action Deck slash command & CLI subcommand (/deck, brain deck).

import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import { defaultActionDeck } from '../modules/action-deck/index.js';
import type { DeckPrincipal, DeckRole, DeckTransport } from '../kernel/contracts/action-deck.js';

function resolveDeckPrincipalFromSession(ctx: CommandContext): DeckPrincipal {
  const sessionId = String(ctx.session?.id || '');
  const meta: any = (ctx.session?.context as any) || {};

  // Remote messenger sessions must carry explicit transport/actor metadata; never fall back to local owner.
  if (/^(telegram|slack|discord)-/i.test(sessionId)) {
    const transport = sessionId.split('-')[0].toLowerCase() as DeckTransport;
    const channelId = sessionId.slice(transport.length + 1);
    const actorId = String(meta._senderId || meta.userId || '').trim();
    const rawRole = String(meta._senderRole || 'viewer').toLowerCase();
    const role: DeckRole =
      rawRole === 'owner' || rawRole === 'admin' || rawRole === 'operator' || rawRole === 'viewer'
        ? rawRole
        : 'viewer';
    return {
      actorId,
      role,
      transport,
      channelId,
      ...(meta._threadId ? { threadId: String(meta._threadId) } : {}),
    };
  }

  return {
    actorId: 'local-owner',
    ownerId: 'local-owner',
    role: 'owner',
    transport: 'cli',
  };
}

function parseFlagArgs(tokens: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith('--')) {
      const eqIdx = tok.indexOf('=');
      if (eqIdx > 2) {
        flags[tok.slice(2, eqIdx)] = tok.slice(eqIdx + 1);
      } else {
        const key = tok.slice(2);
        const next = tokens[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(tok);
    }
  }
  return { positional, flags };
}

function formatHelp(): string {
  return [
    '=== 🎛️ Brain Action Deck (Zero-LLM Direct Execution) ===',
    '• /deck list [--all]                     List registered actions',
    '• /deck handlers                         List installed built-in handlers',
    '• /deck show <id|slug>                   Inspect action definition & revision',
    '• /deck register <slug> <handlerId> [--label "..."] [--input \'{"..."}\'] [--approval always_confirm] [--resource <key>] [--enable]',
    '• /deck enable <id|slug>                 Enable a draft/disabled action',
    '• /deck disable <id|slug>                Temporarily disable an action',
    '• /deck unregister <id|slug>             Permanently revoke an action',
    '• /deck run <id|slug> [--rev N] [--key <idempotencyKey>] [--input \'{"..."}\']',
    '• /deck approve <invocationId>           Approve & execute a pending invocation',
    '• /deck reject <invocationId> [--reason "..."] Reject a pending invocation',
    '• /deck cancel <invocationId> [--reason "..."] Cancel a pending or running invocation',
    '• /deck reconcile <invocationId> <succeeded|failed|cancelled> [--note "..."] Reconcile an uncertain invocation',
    '• /deck bind <transport> <actorId> [--role operator] [--channel <id>] [--thread <id>]',
    '• /deck bindings                         List active remote actor bindings',
    '• /deck unbind <bindingId>               Revoke a remote actor binding & its tickets',
    '• /deck history [limit]                  Show recent invocation ledger',
    '• /deck status <invocationId>            Inspect a specific invocation',
  ].join('\n');
}

export const deckHandler: SlashCommandHandler = {
  name: 'deck',
  description: 'Manage and deterministically run registered Action Deck actions without LLM (/deck [list|handlers|show|register|enable|disable|unregister|run|history|status])',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const principal = resolveDeckPrincipalFromSession(ctx);
    const sub = (args[0] || 'list').toLowerCase();
    const rest = args.slice(1);
    const { positional, flags } = parseFlagArgs(rest);

    if (sub === 'help' || sub === '-h' || sub === '--help') {
      return { output: formatHelp(), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'handlers') {
      const handlers = defaultActionDeck.listHandlers();
      if (handlers.length === 0) {
        return { output: 'No Action Deck handlers registered.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = ['=== 🔌 Installed Action Deck Handlers ==='];
      for (const h of handlers) {
        lines.push(`• ${h.id} (v${h.version}, ${h.category}, tier=${h.riskTier}) — ${h.description}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'list') {
      const res = defaultActionDeck.listActions(principal, { includeRevoked: Boolean(flags.all) });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return {
          output: 'No Action Deck actions registered yet.\nRun `/deck handlers` and `/deck register <slug> <handlerId> --enable` to create one.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = ['=== 🎛️ Action Deck ==='];
      for (const a of res.data) {
        const badge = a.state === 'enabled' ? '✅' : a.state === 'draft' ? '📝' : a.state === 'disabled' ? '⏸️' : '🚫';
        lines.push(`${badge} ${a.slug} (${a.id} · rev ${a.revision} · ${a.state}) [${a.executionKind}] → ${a.handlerId}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'show') {
      const target = positional[0];
      if (!target) {
        return { output: 'Usage: /deck show <id|slug>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.getAction(principal, target);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const a = res.data;
      return {
        output: [
          `=== 🎛️ Action: ${a.display.label} (${a.slug}) ===`,
          `• ID / Revision  : ${a.id} (rev ${a.revision}, uiRev ${a.presentationRevision})`,
          `• State / Kind   : ${a.state} / ${a.executionKind}`,
          `• Handler        : ${a.handlerId} (v${a.handlerVersion})`,
          `• Policy / Mode  : ${a.accessPolicyId} / ${a.approvalMode}`,
          `• Timeout        : ${a.timeoutMs}ms`,
          `• Definition Hash: ${a.definitionHash.slice(0, 16)}...`,
          `• Input          : ${JSON.stringify(a.input)}`,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'register') {
      const [slug, handlerId] = positional;
      if (!slug || !handlerId) {
        return {
          output: 'Usage: /deck register <slug> <handlerId> [--label "..."] [--input \'{"..."}\'] [--enable]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      let parsedInput: Record<string, unknown> | undefined;
      if (typeof flags.input === 'string') {
        try {
          parsedInput = JSON.parse(flags.input);
        } catch {
          return { output: '❌ [INVALID_INPUT] --input must be valid JSON.', stats: { apiCalls: 0, tokens: 0 } };
        }
      }
      const approvalMode =
        typeof flags.approval === 'string' && flags.approval.toLowerCase() === 'always_confirm'
          ? ('always_confirm' as const)
          : ('policy' as const);
      const resourceKeys =
        typeof flags.resource === 'string' && flags.resource.trim()
          ? flags.resource.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;
      const res = defaultActionDeck.registerAction(principal, {
        slug,
        handlerId,
        display: {
          label: typeof flags.label === 'string' ? flags.label : slug,
          ...(typeof flags.description === 'string' ? { description: flags.description } : {}),
        },
        input: parsedInput,
        approvalMode,
        ...(resourceKeys ? { resourceKeys } : {}),
        enableImmediately: Boolean(flags.enable),
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const a = res.data;
      return {
        output: `✅ Registered action '${a.slug}' (${a.id}, rev ${a.revision}, state=${a.state}) → ${a.handlerId}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'enable' || sub === 'disable' || sub === 'unregister' || sub === 'revoke') {
      const target = positional[0];
      if (!target) {
        return { output: `Usage: /deck ${sub} <id|slug>`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const nextState = sub === 'enable' ? 'enabled' : sub === 'disable' ? 'disabled' : 'revoked';
      const res = defaultActionDeck.setActionState(principal, target, nextState);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `✅ Action '${res.data.slug}' state updated → ${res.data.state}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'run') {
      const target = positional[0];
      if (!target) {
        return { output: 'Usage: /deck run <id|slug> [--rev N] [--key <idempotencyKey>] [--input \'{"..."}\']', stats: { apiCalls: 0, tokens: 0 } };
      }
      let parsedInput: Record<string, unknown> | undefined;
      if (typeof flags.input === 'string') {
        try {
          parsedInput = JSON.parse(flags.input);
        } catch {
          return { output: '❌ [INVALID_INPUT] --input must be valid JSON.', stats: { apiCalls: 0, tokens: 0 } };
        }
      }
      const rev = typeof flags.rev === 'string' && /^\d+$/.test(flags.rev) ? Number(flags.rev) : undefined;
      const key = typeof flags.key === 'string' ? flags.key : undefined;

      const res = await defaultActionDeck.invoke(principal, {
        actionId: target,
        revision: rev,
        clientIdempotencyKey: key,
        input: parsedInput,
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      const icon = inv.status === 'succeeded' ? '✅' : inv.status === 'awaiting_approval' ? '⏳' : '❌';
      const dedupeTag = inv.deduped ? ' (deduped)' : '';
      return {
        output: `${icon} [${inv.actionSlug}@r${inv.actionRevision}] ${inv.status}${dedupeTag} (${inv.invocationId}${inv.durationMs != null ? `, ${inv.durationMs}ms` : ''})\n${inv.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'history') {
      const limit = positional[0] && /^\d+$/.test(positional[0]) ? Number(positional[0]) : 15;
      const res = defaultActionDeck.listInvocations(principal, { limit });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return { output: 'No Action Deck invocations recorded yet.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = ['=== 📜 Action Deck Invocation History ==='];
      for (const inv of res.data) {
        lines.push(
          `• ${inv.invocationId} | ${inv.actionSlug}@r${inv.actionRevision} | ${inv.status}${inv.errorCode ? ` (${inv.errorCode})` : ''} | ${inv.durationMs ?? '-'}ms | ${inv.createdAt}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'status') {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: 'Usage: /deck status <invocationId>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.getInvocation(principal, invocationId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      return {
        output: [
          `=== 📋 Invocation ${inv.invocationId} ===`,
          `• Action   : ${inv.actionSlug} (${inv.actionId} @ rev ${inv.actionRevision})`,
          `• Status   : ${inv.status}${inv.errorCode ? ` [${inv.errorCode}]` : ''}`,
          `• Actor    : ${inv.actorId} (${inv.transport})`,
          `• Duration : ${inv.durationMs ?? '-'}ms`,
          `• Summary  : ${inv.summary || '-'}`,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'bind') {
      const [rawTransport, actorId] = positional;
      const validTransports = new Set<DeckTransport>(['telegram', 'slack', 'discord', 'cockpit', 'yongyeon']);
      if (!rawTransport || !actorId || !validTransports.has(rawTransport as DeckTransport)) {
        return {
          output: 'Usage: /deck bind <telegram|slack|discord|cockpit|yongyeon> <actorId> [--role viewer|operator|admin] [--channel <id>] [--thread <id>] [--action <id>]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rawRole = typeof flags.role === 'string' ? flags.role.toLowerCase() : 'operator';
      const allowedRole: DeckRole =
        rawRole === 'viewer' || rawRole === 'operator' || rawRole === 'admin' ? rawRole : 'operator';
      const res = defaultActionDeck.bindActor(principal, {
        actorId,
        transport: rawTransport as DeckTransport,
        allowedRole,
        ...(typeof flags.channel === 'string' ? { channelId: flags.channel } : {}),
        ...(typeof flags.thread === 'string' ? { threadId: flags.thread } : {}),
        ...(typeof flags.action === 'string' ? { actionId: flags.action } : {}),
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const b = res.data;
      return {
        output: `✅ Bound ${b.transport}:${b.actorId} (id=${b.id}, role=${b.allowedRole}${b.channelId ? `, channel=${b.channelId}` : ''}${b.threadId ? `, thread=${b.threadId}` : ''})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'bindings') {
      const res = defaultActionDeck.listBindings(principal, { includeDisabled: Boolean(flags.all) });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return { output: 'No Action Deck remote bindings registered.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = ['=== 🔐 Action Deck Bindings ==='];
      for (const b of res.data) {
        lines.push(
          `• ${b.enabled ? '✅' : '🚫'} ${b.id} | ${b.transport}:${b.actorId} | role=${b.allowedRole}${b.channelId ? ` | ch=${b.channelId}` : ''}${b.threadId ? ` | thread=${b.threadId}` : ''}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'unbind') {
      const bindingId = positional[0];
      if (!bindingId) {
        return { output: 'Usage: /deck unbind <bindingId>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.revokeBinding(principal, bindingId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: res.data.revoked ? `✅ Revoked binding '${bindingId}' and invalidated its tickets.` : `ℹ️ Binding '${bindingId}' was not active or not found.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'approve') {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: 'Usage: /deck approve <invocationId>', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await defaultActionDeck.approveInvocation(principal, invocationId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      return {
        output: `✅ Approved & settled [${inv.actionSlug}@r${inv.actionRevision}] → ${inv.status} (${inv.invocationId})\n${inv.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reject') {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: 'Usage: /deck reject <invocationId> [--reason "..."]', stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = typeof flags.reason === 'string' ? flags.reason : undefined;
      const res = defaultActionDeck.rejectInvocation(principal, invocationId, reason);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `🚫 Rejected invocation ${res.data.invocationId} (${res.data.actionSlug}): ${res.data.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'cancel') {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: 'Usage: /deck cancel <invocationId> [--reason "..."]', stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = typeof flags.reason === 'string' ? flags.reason : undefined;
      const res = defaultActionDeck.cancelInvocation(principal, invocationId, reason);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `🛑 Invocation ${res.data.invocationId} → ${res.data.status}: ${res.data.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reconcile') {
      const [invocationId, rawStatus] = positional;
      if (!invocationId || (rawStatus !== 'succeeded' && rawStatus !== 'failed' && rawStatus !== 'cancelled')) {
        return {
          output: 'Usage: /deck reconcile <invocationId> <succeeded|failed|cancelled> [--note "..."]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const note = typeof flags.note === 'string' ? flags.note : undefined;
      const res = defaultActionDeck.reconcileInvocation(principal, invocationId, rawStatus, note);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `✅ Reconciled uncertain invocation ${res.data.invocationId} → ${res.data.status}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return { output: `Unknown /deck subcommand '${sub}'.\n\n${formatHelp()}`, stats: { apiCalls: 0, tokens: 0 } };
  },
};

export default deckHandler;
