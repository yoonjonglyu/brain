// src/commands/doll-bot-subcommands.ts
// CLI subcommands for Dolls R3–R7: BotRole, ChannelBinding, Dual Budget,
// Bounded Proactivity & Verified Experience management under /doll.

import { t } from '../infra/i18n/index.js';
import dollManager, {
  buildMemoryDrawerSnapshot,
  computeEffectiveRolePolicy,
  getCompanionConfig,
  resolveEffectiveIncognito,
  updateCompanionConfig,
} from '../modules/dolls/index.js';
import type {
  BotAudienceKind,
  BotRoleStatus,
  ChannelBindingPlatform,
} from '../modules/dolls/bot-role-types.js';
import type { BeliefCategory } from '../modules/dolls/types.js';
import type { CommandContext, CommandExecutionResult } from './types.js';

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
  'companion',
  'incognito',
  'drawer',
  'autonomy',
]);

export function buildDollBotHelpLines(): string[] {
  return [
    '',
    t('cmd.doll.helpSecCompanion'),
    t('cmd.doll.helpCompanion'),
    t('cmd.doll.helpIncognito'),
    t('cmd.doll.helpDrawer'),
    t('cmd.doll.helpAutonomy'),
    '',
    t('cmd.doll.helpSecBots'),
    t('cmd.doll.helpRoles'),
    t('cmd.doll.helpBindings'),
    t('cmd.doll.helpBudget'),
    t('cmd.doll.helpProactive'),
    t('cmd.doll.helpExp'),
  ];
}

export const DOLL_BOT_HELP_LINES: string[] = [
  '',
  '[Companion Mode & Memory Drawer (Phase 2)]',
  '  • /doll companion [show|on|off|style warm|concise|playful|set KEY VAL]',
  '  • /doll incognito [status|on|off]',
  '  • /doll drawer',
  '  • /doll autonomy [show|budget 0|TOKENS|runs 0|N|interval MIN|pings N|quiet on|off|HH-HH|tz IANA|auto]',
  '',
  '[Bot Roles, Bindings, Budgets, Proactivity & Experience (R3–R7)]',
  '  • /doll roles [list] | create BOT AUDIENCE ALIAS [PURPOSE] | status BOT STATE | preview BOT',
  '  • /doll bindings [list] [BOT] | add CONN BOT PLATFORM INSTALL ENV_KEY [TARGETS] | verify CONN INSTALL | disable CONN',
  '  • /doll budget [show] | set BOT [runs:N] [tokens:N] [usd:N]',
  '  • /doll proactive policy BOT on|off [targets:A,B] [cooldown:MS] [max:N] | outbox [BOT] | reconcile OP_KEY confirmed|reconciled_rejected [REASON] | audit',
  '  • /doll experience [list] | evidence CAT SRC_ID INDEP_KEY TEXT | approve ID [REASON] | correct ID TEXT | revoke ID [REASON]',
];

function ok(output: string): CommandExecutionResult {
  return { output, stats: { apiCalls: 0, tokens: 0 } };
}

function parseKvArg(args: string[], prefix: string): string | undefined {
  const found = args.find((a) => a.toLowerCase().startsWith(prefix.toLowerCase()));
  return found ? found.slice(prefix.length) : undefined;
}

function parseCompanionSettingValue(key: string, raw: string): boolean | string {
  if (key === 'openingStyle') return raw.trim().toLowerCase();
  const normalized = raw.trim().toLowerCase();
  if (['true', 'on', '1', 'yes'].includes(normalized)) return true;
  if (['false', 'off', '0', 'no'].includes(normalized)) return false;
  return raw;
}

export async function executeDollBotSubcommand(
  sub: string,
  args: string[],
  ctx?: CommandContext
): Promise<CommandExecutionResult | null> {
  if (!DOLL_BOT_SUBCOMMANDS.has(sub)) return null;

  // ── /doll companion (works even before a Doll is mounted) ──
  if (sub === 'companion') {
    const action = (args[1] || 'show').toLowerCase();
    if (action === 'show' || action === 'status') {
      const cfg = getCompanionConfig();
      const mounted = dollManager.getMountedDoll();
      return ok(
        [
          t('cmd.doll.companionHeader'),
          `• mountedDoll: \`${mounted ? `${mounted.anchor.name} (${mounted.id})` : 'none'}\``,
          `• enabled: \`${cfg.enabled}\``,
          `• incognitoDefault: \`${cfg.incognitoDefault}\``,
          `• recallCuesEnabled: \`${cfg.recallCuesEnabled}\``,
          `• conversationalHeartbeat: \`${cfg.conversationalHeartbeat}\``,
          `• cadenceAdaptive: \`${cfg.cadenceAdaptive}\``,
          `• openingStyle: \`${cfg.openingStyle}\``,
          `• liveBindDoll: \`${cfg.liveBindDoll}\``,
          `• collapseToolLogsInUi: \`${cfg.collapseToolLogsInUi}\``,
        ].join('\n')
      );
    }

    if (action === 'on' || action === 'off') {
      const enabled = action === 'on';
      updateCompanionConfig({ enabled }, { persist: true });
      return ok(t('cmd.doll.companionUpdated', { key: 'enabled', value: String(enabled) }));
    }

    if (action === 'style') {
      const style = (args[2] || '').trim().toLowerCase();
      if (!style) return ok(t('cmd.doll.companionUsage'));
      try {
        const updated = updateCompanionConfig({ openingStyle: style as any }, { persist: true });
        return ok(t('cmd.doll.companionUpdated', { key: 'openingStyle', value: updated.openingStyle }));
      } catch (err: any) {
        return ok(t('cmd.doll.companionError', { error: err?.message || String(err) }));
      }
    }

    if (action === 'set') {
      const key = (args[2] || '').trim();
      const rawVal = (args[3] || '').trim();
      if (!key || !rawVal) return ok(t('cmd.doll.companionUsage'));
      try {
        const parsed = parseCompanionSettingValue(key, rawVal);
        updateCompanionConfig({ [key]: parsed } as any, { persist: true });
        const after = getCompanionConfig() as unknown as Record<string, unknown>;
        return ok(t('cmd.doll.companionUpdated', { key, value: String(after[key]) }));
      } catch (err: any) {
        return ok(t('cmd.doll.companionError', { error: err?.message || String(err) }));
      }
    }

    return ok(t('cmd.doll.companionUsage'));
  }

  // ── /doll incognito (per-session zero-persistence toggle) ──
  if (sub === 'incognito') {
    const action = (args[1] || 'status').toLowerCase();
    const session = ctx?.session as any;
    const cfg = getCompanionConfig();
    if (action === 'status' || action === 'show') {
      const sessionFlag =
        typeof session?.context?.incognito === 'boolean' ? String(session.context.incognito) : 'inherit';
      const effective = resolveEffectiveIncognito(session?.context);
      return ok(
        t('cmd.doll.incognitoStatus', {
          session: sessionFlag,
          globalDefault: String(cfg.enabled && cfg.incognitoDefault),
          effective: String(effective),
        })
      );
    }
    if (action === 'on' || action === 'off') {
      if (!session) return ok(t('cmd.doll.incognitoNoSession'));
      if (!session.context) session.context = {};
      const next = action === 'on';
      session.context.incognito = next;
      return ok(t('cmd.doll.incognitoUpdated', { state: next ? 'on' : 'off' }));
    }
    return ok(t('cmd.doll.incognitoUsage'));
  }

  const snap = dollManager.getStatusSnapshot();
  if (!snap.genome) {
    return ok(t('cmd.doll.noDoll'));
  }
  const dollId = snap.genome.id;

  // ── /doll autonomy (budget 0=unlimited, runs 0=unlimited, quiet hours toggle) ──
  if (sub === 'autonomy') {
    const action = (args[1] || 'show').toLowerCase();
    const a = snap.genome.autonomy;
    const formatPolicy = (p: typeof a) => [
      t('cmd.doll.autonomyHeader', { name: snap.genome!.anchor.name }),
      `• dailyTokenBudget: \`${p.dailyTokenBudget === 0 ? '0 (unlimited)' : p.dailyTokenBudget}\``,
      `• maxDailyAutonomousRuns: \`${p.maxDailyAutonomousRuns === 0 ? '0 (unlimited)' : p.maxDailyAutonomousRuns}\``,
      `• heartbeatIntervalMinutes: \`${p.heartbeatIntervalMinutes}\``,
      `• maxUnansweredPings: \`${p.maxUnansweredPings}\``,
      `• quietHoursEnabled: \`${p.quietHoursEnabled === true}\``,
      `• quietHours: \`${String(p.quietHours.start).padStart(2, '0')}:00–${String(p.quietHours.end).padStart(2, '0')}:00\``,
      `• timezone: \`${p.timezone || 'auto'}\``,
    ].join('\n');

    if (action === 'show' || action === 'status') {
      return ok(formatPolicy(a));
    }

    const rawVal = (args[2] || '').trim();
    if (!rawVal) return ok(t('cmd.doll.autonomyUsage'));

    try {
      if (action === 'budget') {
        const n = Number(rawVal);
        const updated = dollManager.updateAutonomyPolicy({ dailyTokenBudget: n }, dollId);
        const label = updated.autonomy.dailyTokenBudget === 0 ? '0 (unlimited)' : String(updated.autonomy.dailyTokenBudget);
        return ok(t('cmd.doll.autonomyUpdated', { summary: `dailyTokenBudget=${label}` }));
      }
      if (action === 'runs') {
        const n = Number(rawVal);
        const updated = dollManager.updateAutonomyPolicy({ maxDailyAutonomousRuns: n }, dollId);
        const label = updated.autonomy.maxDailyAutonomousRuns === 0 ? '0 (unlimited)' : String(updated.autonomy.maxDailyAutonomousRuns);
        return ok(t('cmd.doll.autonomyUpdated', { summary: `maxDailyAutonomousRuns=${label}` }));
      }
      if (action === 'interval') {
        const updated = dollManager.updateAutonomyPolicy({ heartbeatIntervalMinutes: Number(rawVal) }, dollId);
        return ok(t('cmd.doll.autonomyUpdated', { summary: `heartbeatIntervalMinutes=${updated.autonomy.heartbeatIntervalMinutes}` }));
      }
      if (action === 'pings') {
        const updated = dollManager.updateAutonomyPolicy({ maxUnansweredPings: Number(rawVal) }, dollId);
        return ok(t('cmd.doll.autonomyUpdated', { summary: `maxUnansweredPings=${updated.autonomy.maxUnansweredPings}` }));
      }
      if (action === 'quiet') {
        const low = rawVal.toLowerCase();
        if (low === 'on' || low === 'true' || low === '1') {
          const updated = dollManager.updateAutonomyPolicy({ quietHoursEnabled: true }, dollId);
          return ok(t('cmd.doll.autonomyUpdated', { summary: `quietHoursEnabled=${updated.autonomy.quietHoursEnabled}` }));
        }
        if (low === 'off' || low === 'false' || low === '0') {
          const updated = dollManager.updateAutonomyPolicy({ quietHoursEnabled: false }, dollId);
          return ok(t('cmd.doll.autonomyUpdated', { summary: `quietHoursEnabled=${updated.autonomy.quietHoursEnabled}` }));
        }
        const m = rawVal.match(/^(\d{1,2})\s*[-:]\s*(\d{1,2})$/);
        if (!m) return ok(t('cmd.doll.autonomyUsage'));
        const updated = dollManager.updateAutonomyPolicy(
          { quietHours: { start: Number(m[1]), end: Number(m[2]) }, quietHoursEnabled: true },
          dollId
        );
        const q = updated.autonomy.quietHours;
        return ok(t('cmd.doll.autonomyUpdated', { summary: `quietHoursEnabled=true, quietHours=${q.start}-${q.end}` }));
      }
      if (action === 'tz' || action === 'timezone') {
        const tzVal = /^(?:auto|null|default|system)$/i.test(rawVal) ? null : rawVal;
        const updated = dollManager.updateAutonomyPolicy({ timezone: tzVal }, dollId);
        return ok(t('cmd.doll.autonomyUpdated', { summary: `timezone=${updated.autonomy.timezone || 'auto'}` }));
      }
      return ok(t('cmd.doll.autonomyUsage'));
    } catch (err: any) {
      return ok(t('cmd.doll.autonomyError', { error: err?.message || String(err) }));
    }
  }

  // ── /doll drawer (read-only view over existing beliefs/intentions/journal/experience) ──
  if (sub === 'drawer') {
    const drawer = buildMemoryDrawerSnapshot(dollManager, dollId);
    const activeBeliefs = drawer.beliefs.filter((b) => b.status === 'active').slice(0, 5);
    const openIntentions = drawer.intentions.filter((i) => i.status === 'active').slice(0, 5);
    const recentJournal = drawer.recentJournal.slice(0, 5);
    const candidates = drawer.experienceCandidates.slice(0, 5);

    if (
      activeBeliefs.length === 0 &&
      openIntentions.length === 0 &&
      recentJournal.length === 0 &&
      candidates.length === 0
    ) {
      return ok(`${t('cmd.doll.drawerHeader', { name: drawer.dollName || dollId })}\n${t('cmd.doll.drawerEmpty')}`);
    }

    const lines = [t('cmd.doll.drawerHeader', { name: drawer.dollName || dollId })];
    if (activeBeliefs.length > 0) {
      lines.push(`[Beliefs (${activeBeliefs.length})]`);
      for (const b of activeBeliefs) lines.push(`  • (${b.category}) ${b.statement}`);
    }
    if (openIntentions.length > 0) {
      lines.push(`[Open Intentions (${openIntentions.length})]`);
      for (const i of openIntentions) lines.push(`  • (${i.driveId}) ${i.focus}`);
    }
    if (recentJournal.length > 0) {
      lines.push(`[Recent Journal (${recentJournal.length})]`);
      for (const j of recentJournal) lines.push(`  • (${j.kind}) ${j.summary}`);
    }
    if (candidates.length > 0) {
      lines.push(`[Experience Candidates (${candidates.length})]`);
      for (const c of candidates) lines.push(`  • [${c.approvalStatus}/${c.supportStatus}] ${c.statement}`);
    }
    return ok(lines.join('\n'));
  }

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
