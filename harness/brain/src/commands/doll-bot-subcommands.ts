// src/commands/doll-bot-subcommands.ts
// CLI subcommands for Dolls R3–R7: BotRole, ChannelBinding, Dual Budget,
// Bounded Proactivity & Verified Experience management under /doll.

import { t } from '../infra/i18n/index.js';
import dollManager, { computeEffectiveRolePolicy } from '../modules/dolls/index.js';
import type {
  BotAudienceKind,
  BotRoleStatus,
  ChannelBindingPlatform,
} from '../modules/dolls/bot-role-types.js';
import type { BeliefCategory } from '../modules/dolls/types.js';
import type { CommandExecutionResult } from './types.js';

const VALID_AUDIENCES = new Set<BotAudienceKind>(['owner', 'private_dm', 'team', 'public_community']);
const VALID_ROLE_STATUSES = new Set<BotRoleStatus>(['draft', 'active', 'paused', 'archived']);
const VALID_PLATFORMS = new Set<ChannelBindingPlatform>(['telegram', 'slack', 'discord']);
const VALID_BELIEF_CATS = new Set<BeliefCategory>(['value', 'interest', 'habit', 'opinion', 'relationship', 'craft']);

export const DOLL_BOT_SUBCOMMANDS = new Set([
  'roles',
  'role',
  'bindings',
  'binding',
  'budget',
  'budgets',
  'proactive',
  'experience',
  'exp',
]);

export const DOLL_BOT_HELP_LINES: string[] = [
  '',
  '[Bot Roles, Bindings, Budgets, Proactivity & Experience (R3–R7)]',
  '  • /doll roles [list] | create <botId> <audience> <alias> [purpose] | status <botId> <state> | preview <botId>',
  '  • /doll bindings [list] [botId] | add <connId> <botId> <platform> <installRef> <ENV_KEY> [targets] | verify <connId> <installRef> | disable <connId>',
  '  • /doll budget [show] | set <botId> [runs:<n>] [tokens:<n>] [usd:<n>]',
  '  • /doll proactive policy <botId> <on|off> [targets:a,b] [cooldown:ms] [max:n] | outbox [botId] | reconcile <opKey> <confirmed|reconciled_rejected> [reason] | audit',
  '  • /doll experience [list] | evidence <category> <sourceId> <indepKey> <statement> | approve <id> [reason] | correct <id> <text> | revoke <id> [reason]',
];

function ok(output: string): CommandExecutionResult {
  return { output, stats: { apiCalls: 0, tokens: 0 } };
}

function parseKvArg(args: string[], prefix: string): string | undefined {
  const found = args.find((a) => a.toLowerCase().startsWith(prefix.toLowerCase()));
  return found ? found.slice(prefix.length) : undefined;
}

export async function executeDollBotSubcommand(sub: string, args: string[]): Promise<CommandExecutionResult | null> {
  if (!DOLL_BOT_SUBCOMMANDS.has(sub)) return null;

  const snap = dollManager.getStatusSnapshot();
  if (!snap.genome) {
    return ok(t('cmd.doll.noDoll'));
  }
  const dollId = snap.genome.id;

  // ── /doll roles ──
  if (sub === 'roles' || sub === 'role') {
    const action = (args[1] || 'list').toLowerCase();
    if (action === 'list') {
      const roles = dollManager.botRoles.listRoles({ dollId });
      if (roles.length === 0) return ok(`No Bot roles registered for Doll '${dollId}'.`);
      return ok(
        roles
          .map(
            (r) =>
              `• [${r.status}] ${r.botId} (${r.audienceKind}) "${r.publicAlias}" rev=${r.roleRevision} tools=[${r.allowedTools.join(',') || 'none'}]`
          )
          .join('\n')
      );
    }

    if (action === 'create') {
      const botId = (args[2] || '').trim();
      const audienceKind = (args[3] || '').trim().toLowerCase() as BotAudienceKind;
      const publicAlias = (args[4] || '').trim();
      const purpose = args.slice(5).join(' ').trim() || `${publicAlias} role`;
      if (!botId || !VALID_AUDIENCES.has(audienceKind) || !publicAlias) {
        return ok('Usage: /doll roles create <botId> <owner|private_dm|team|public_community> <publicAlias> [purpose...]');
      }
      const res = dollManager.botRoles.createRole({
        botId,
        dollId,
        profileRef: audienceKind === 'team' ? 'developer' : 'chat',
        publicAlias,
        purpose,
        audienceKind,
        allowedTools: [],
      });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ Created BotRole '${res.data.botId}' (${res.data.audienceKind}, status=${res.data.status}, deny-all default).`);
    }

    if (action === 'status') {
      const botId = (args[2] || '').trim();
      const nextStatus = (args[3] || '').trim().toLowerCase() as BotRoleStatus;
      if (!botId || !VALID_ROLE_STATUSES.has(nextStatus)) {
        return ok('Usage: /doll roles status <botId> <draft|active|paused|archived>');
      }
      const res = dollManager.botRoles.setRoleStatus(botId, nextStatus);
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ BotRole '${res.data.botId}' status -> ${res.data.status}`);
    }

    if (action === 'preview') {
      const botId = (args[2] || '').trim();
      if (!botId) return ok('Usage: /doll roles preview <botId>');
      const res = dollManager.botRoles.projectRoleIdentity(botId, { preview: true });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      const p = res.data;
      const role = dollManager.botRoles.getRole(botId);
      const eff = role && snap.genome ? computeEffectiveRolePolicy(role, snap.genome, { preview: true }) : null;
      return ok(
        `🔎 Preview [${p.botId}] alias="${p.publicAlias}" audience=${p.audienceKind} scope=${p.memoryScopeId}\n` +
          `• Doll: ${p.dollId} (rev=${p.identityRevision}, epoch=${p.mountEpoch})\n` +
          `• Owner Private Memory: ${eff?.canAccessOwnerMemory ? 'YES' : 'NO'} | Stripped beliefs: ${p.strippedPrivateBeliefCount}\n` +
          `• Allowed tools: ${eff?.allowedTools.join(', ') || '(none)'}`
      );
    }

    return ok('Usage: /doll roles <list|create|status|preview>');
  }

  // ── /doll bindings ──
  if (sub === 'bindings' || sub === 'binding') {
    const action = (args[1] || 'list').toLowerCase();
    if (action === 'list') {
      const filterBot = args[2]?.trim();
      const list = dollManager.botRoles.listBindings(filterBot ? { botId: filterBot } : undefined);
      if (list.length === 0) return ok('No channel bindings registered.');
      return ok(
        list
          .map(
            (b) =>
              `• [${b.status}] ${b.connectionId} -> ${b.botId} (${b.platform}, install=${b.installationRef}, cred=${b.credentialRef}, targets=[${b.allowedTargetIds.join(',')}])`
          )
          .join('\n')
      );
    }

    if (action === 'add') {
      const connectionId = (args[2] || '').trim();
      const botId = (args[3] || '').trim();
      const platform = (args[4] || '').trim().toLowerCase() as ChannelBindingPlatform;
      const installationRef = (args[5] || '').trim();
      const credentialRef = (args[6] || '').trim();
      const targets = (args[7] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!connectionId || !botId || !VALID_PLATFORMS.has(platform) || !installationRef || !credentialRef) {
        return ok('Usage: /doll bindings add <connectionId> <botId> <telegram|slack|discord> <installationRef> <CRED_ENV_KEY> [target1,target2]');
      }
      const res = dollManager.botRoles.createBinding({
        connectionId,
        botId,
        platform,
        installationRef,
        credentialRef,
        allowedTargetIds: targets,
      });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ Created ChannelBinding '${res.data.connectionId}' (status=${res.data.status}, cred=${res.data.credentialRef}).`);
    }

    if (action === 'verify') {
      const connectionId = (args[2] || '').trim();
      const installationRef = (args[3] || '').trim() || undefined;
      if (!connectionId) return ok('Usage: /doll bindings verify <connectionId> [installationRef]');
      const res = dollManager.botRoles.verifyBinding(connectionId, installationRef);
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ ChannelBinding '${res.data.connectionId}' verified (install=${res.data.installationRef}).`);
    }

    if (action === 'disable') {
      const connectionId = (args[2] || '').trim();
      if (!connectionId) return ok('Usage: /doll bindings disable <connectionId>');
      const res = dollManager.botRoles.disableBinding(connectionId);
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ ChannelBinding '${res.data.connectionId}' disabled.`);
    }

    return ok('Usage: /doll bindings <list|add|verify|disable>');
  }

  // ── /doll budget ──
  if (sub === 'budget' || sub === 'budgets') {
    const action = (args[1] || 'show').toLowerCase();
    if (action === 'show') {
      const bSnap = dollManager.botBudgets.getSnapshot(dollId);
      const lines = [
        `💰 Budget [${dollId}] (${bSnap.usageDateKey})`,
        `• Global: runs ${bSnap.globalUsage.runsUsed}/${bSnap.globalLimit.dailyMaxRuns}, tokens ${bSnap.globalUsage.tokensUsed}/${bSnap.globalLimit.dailyMaxTokens}, usd $${bSnap.globalUsage.costUsdUsed}/$${bSnap.globalLimit.dailyMaxCostUsd} (unobserved=${bSnap.globalUsage.unobservedCostCount})`,
      ];
      for (const r of bSnap.roles) {
        lines.push(
          `• Role ${r.botId}: runs ${r.usage.runsUsed}/${r.limit.dailyMaxRuns}, tokens ${r.usage.tokensUsed}/${r.limit.dailyMaxTokens}, usd $${r.usage.costUsdUsed}/$${r.limit.dailyMaxCostUsd} (unobserved=${r.usage.unobservedCostCount})`
        );
      }
      return ok(lines.join('\n'));
    }

    if (action === 'set') {
      const botId = (args[2] || '').trim();
      if (!botId) return ok('Usage: /doll budget set <botId> [runs:<n>] [tokens:<n>] [usd:<n>]');
      const runs = parseKvArg(args.slice(3), 'runs:');
      const tokens = parseKvArg(args.slice(3), 'tokens:');
      const usd = parseKvArg(args.slice(3), 'usd:');
      const limit = dollManager.botBudgets.setRoleBudgetLimit(botId, dollId, {
        ...(runs !== undefined ? { dailyMaxRuns: Number(runs) } : {}),
        ...(tokens !== undefined ? { dailyMaxTokens: Number(tokens) } : {}),
        ...(usd !== undefined ? { dailyMaxCostUsd: Number(usd) } : {}),
      });
      return ok(
        `✅ Budget updated for '${limit.botId}': runs=${limit.dailyMaxRuns}, tokens=${limit.dailyMaxTokens}, usd=$${limit.dailyMaxCostUsd}`
      );
    }

    return ok('Usage: /doll budget <show|set>');
  }

  // ── /doll proactive ──
  if (sub === 'proactive') {
    const action = (args[1] || 'outbox').toLowerCase();
    if (action === 'policy') {
      const botId = (args[2] || '').trim();
      const toggle = (args[3] || '').trim().toLowerCase();
      if (!botId || (toggle !== 'on' && toggle !== 'off')) {
        return ok('Usage: /doll proactive policy <botId> <on|off> [targets:a,b] [cooldown:ms] [max:n]');
      }
      const targetsRaw = parseKvArg(args.slice(4), 'targets:');
      const cooldownRaw = parseKvArg(args.slice(4), 'cooldown:');
      const maxRaw = parseKvArg(args.slice(4), 'max:');
      try {
        const policy = dollManager.botProactive.setPolicy(botId, {
          enabled: toggle === 'on',
          ...(targetsRaw !== undefined
            ? { allowedProactiveTargets: targetsRaw.split(',').map((s) => s.trim()).filter(Boolean) }
            : {}),
          ...(cooldownRaw !== undefined ? { cooldownMs: Number(cooldownRaw) } : {}),
          ...(maxRaw !== undefined ? { maxDailyProactive: Number(maxRaw) } : {}),
        });
        return ok(
          `✅ Proactive policy [${policy.botId}]: enabled=${policy.enabled}, maxDaily=${policy.maxDailyProactive}, cooldownMs=${policy.cooldownMs}, targets=[${policy.allowedProactiveTargets.join(',')}]`
        );
      } catch (err: any) {
        return ok(`❌ ${err?.message || 'Failed updating proactive policy'}`);
      }
    }

    if (action === 'outbox') {
      const botId = args[2]?.trim() || undefined;
      const entries = dollManager.botProactive.listOutbox({ dollId, botId });
      if (entries.length === 0) return ok('Proactive outbox is empty.');
      return ok(
        entries
          .slice(0, 20)
          .map((e) => `• [${e.status}] ${e.operationKey} (${e.botId} -> ${e.connectionId}/${e.targetId})`)
          .join('\n')
      );
    }

    if (action === 'reconcile') {
      const opKey = (args[2] || '').trim();
      const status = (args[3] || '').trim();
      const reason = args.slice(4).join(' ').trim() || undefined;
      if (!opKey || (status !== 'confirmed' && status !== 'reconciled_rejected')) {
        return ok('Usage: /doll proactive reconcile <operationKey> <confirmed|reconciled_rejected> [reason...]');
      }
      const res = dollManager.botProactive.reconcileOutbox(opKey, status, { reason });
      if (!res.entry) return ok(`❌ Outbox entry '${opKey}' not found.`);
      return ok(`✅ Reconciled '${opKey}' -> ${res.entry.status} (updated=${res.updated}).`);
    }

    if (action === 'audit') {
      const rows = dollManager.botProactive.listAudit(dollId);
      if (rows.length === 0) return ok('Proactive audit log is empty.');
      return ok(
        rows
          .slice(0, 20)
          .map((r) => `• [${r.createdAt.slice(0, 19)}] ${r.action} bot=${r.botId} op=${r.operationKey} reason=${r.reasonCode || '-'}`)
          .join('\n')
      );
    }

    return ok('Usage: /doll proactive <policy|outbox|reconcile|audit>');
  }

  // ── /doll experience ──
  if (sub === 'experience' || sub === 'exp') {
    const action = (args[1] || 'list').toLowerCase();
    if (action === 'list') {
      const list = dollManager.experience.listCandidates({ dollId });
      if (list.length === 0) return ok('No experience candidates recorded yet.');
      return ok(
        list
          .slice(0, 20)
          .map(
            (c) =>
              `• [${c.approvalStatus}/${c.supportStatus}] ${c.candidateId} (${c.category}, indep=${c.independentSupportCount}/${c.independentConflictCount}) ${c.statement}`
          )
          .join('\n')
      );
    }

    if (action === 'evidence') {
      const category = (args[2] || '').trim().toLowerCase() as BeliefCategory;
      const sourceId = (args[3] || '').trim();
      const independenceKey = (args[4] || '').trim();
      const statement = args.slice(5).join(' ').trim();
      if (!VALID_BELIEF_CATS.has(category) || !sourceId || !independenceKey || !statement) {
        return ok('Usage: /doll experience evidence <value|interest|habit|opinion|relationship|craft> <sourceId> <independenceKey> <statement...>');
      }
      const res = dollManager.experience.recordTypedEvidence({
        dollId,
        category,
        statement,
        sourceKind: 'owner_interaction',
        sourceId,
        independenceKey,
        scopeId: `doll:${dollId}:owner:private`,
      });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(
        `✅ Evidence recorded (candidate=${res.candidate?.candidateId}, status=${res.candidate?.supportStatus}, indep=${res.candidate?.independentSupportCount}, dedup=${res.deduplicated}).`
      );
    }

    if (action === 'approve') {
      const candidateId = (args[2] || '').trim();
      const reason = args.slice(3).join(' ').trim() || undefined;
      if (!candidateId) return ok('Usage: /doll experience approve <candidateId> [reason...]');
      const res = dollManager.experience.approveCandidateEvolution(candidateId, { approvedBy: 'cli-owner', reason });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ Approved candidate '${candidateId}' -> belief '${res.belief?.id}' (active).`);
    }

    if (action === 'correct') {
      const candidateId = (args[2] || '').trim();
      const correctedStatement = args.slice(3).join(' ').trim();
      if (!candidateId || !correctedStatement) return ok('Usage: /doll experience correct <candidateId> <newStatement...>');
      const res = dollManager.experience.correctCandidate(candidateId, { correctedStatement, actorId: 'cli-owner' });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ Corrected '${candidateId}' -> new candidate '${res.correctedCandidate?.candidateId}' (supported).`);
    }

    if (action === 'revoke') {
      const candidateId = (args[2] || '').trim();
      const reason = args.slice(3).join(' ').trim() || undefined;
      if (!candidateId) return ok('Usage: /doll experience revoke <candidateId> [reason...]');
      const res = dollManager.experience.revokeCandidateApproval(candidateId, { revokedBy: 'cli-owner', reason });
      if (!res.ok) return ok(`❌ [${res.code}] ${res.error}`);
      return ok(`✅ Revoked candidate '${candidateId}' (history preserved).`);
    }

    return ok('Usage: /doll experience <list|evidence|approve|correct|revoke>');
  }

  return null;
}
