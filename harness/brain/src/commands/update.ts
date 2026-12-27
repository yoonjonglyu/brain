// src/commands/update.ts
// Self-Update & ~/.brain Config/Profile Sync Slash Command: /update [check|apply|sync]

import brainUpdater, {
  type ApplyUpdateResult,
  type HomeSyncResult,
  type UpdateCheckResult,
} from '../infra/updater.js';
import modelManager from '../models/index.js';
import orchestrator from '../core/skills/orchestrator.js';
import { buildUpdatePlan, formatUpdatePlan } from '../infra/build-stamp.js';
import { formatRuntimeDependenciesLines } from '../infra/runtime-deps.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

function formatCheckResult(res: UpdateCheckResult): string {
  const lines: string[] = [];
  lines.push('🔄 [Brain Update Status]');
  lines.push(`• Current Version : v${res.currentVersion}`);
  lines.push(
    `• Latest Version  : ${res.latestVersion ? `v${res.latestVersion}` : 'Unknown'}${
      res.remoteCommit && res.localCommit
        ? ` (local ${res.localCommit} vs remote ${res.remoteCommit})`
        : ''
    }`
  );
  lines.push(`• Install Mode    : ${res.installMode}`);
  lines.push(`• Check Source    : ${res.source}${res.fromCache ? ' (12h cache)' : ''}`);

  if (res.gitBranch) {
    lines.push(
      `• Git Branch      : ${res.gitBranch} (${res.dirtyWorkingTree ? '⚠️ uncommitted changes' : 'clean'}${
        typeof res.behindCount === 'number' ? `, behind ${res.behindCount}, ahead ${res.aheadCount || 0}` : ''
      })`
    );
  }
  if (res.releaseUrl) {
    lines.push(`• Release URL     : ${res.releaseUrl}`);
  }
  if (res.error) {
    lines.push(`• ⚠️ Notice       : ${res.error}`);
  }

  lines.push('');
  if (res.updateAvailable) {
    lines.push('⬆️  A new Brain update is available!');
    lines.push('👉 Run `/update apply` (or `brain update apply`) to upgrade runtime + sync `~/.brain`.');
    if (res.dirtyWorkingTree) {
      lines.push('💡 Uncommitted git changes detected — pass `/update apply --stash` to stash/pop automatically.');
    }
  } else {
    lines.push('✅ Brain is up to date.');
    lines.push('👉 Run `/update sync` anytime to merge built-in models/policies/profiles into `~/.brain` without upgrading runtime.');
  }

  return lines.join('\n');
}

function formatSyncResult(sync: HomeSyncResult): string {
  const lines: string[] = [];
  lines.push('🗂️  [Brain Home Config & Profile Sync]');
  lines.push(`• User Home         : ${sync.userHome}`);
  lines.push(`• Models Added      : ${sync.modelsAdded.length > 0 ? sync.modelsAdded.join(', ') : 'None'}`);
  lines.push(`• Endpoints Added   : ${sync.endpointsAdded.length > 0 ? sync.endpointsAdded.join(', ') : 'None'}`);
  lines.push(`• Presets Added     : ${sync.presetsUpdated.length > 0 ? sync.presetsUpdated.join(', ') : 'None'}`);
  lines.push(
    `• Policy Fields     : ${sync.policyFieldsAdded.length > 0 ? sync.policyFieldsAdded.join(', ') : 'Up to date'}`
  );
  lines.push(
    `• Profiles Added    : ${sync.profilesAdded.length > 0 ? sync.profilesAdded.join(', ') : 'None'}`
  );
  lines.push(
    `• Profiles Updated  : ${sync.profilesUpdated.length > 0 ? sync.profilesUpdated.join(', ') : 'None'}`
  );
  lines.push(
    `• Custom Preserved  : ${sync.profilesSkippedCustom.length > 0 ? sync.profilesSkippedCustom.join(', ') : 'None'}`
  );
  if (sync.settingsPreserved) {
    lines.push('• Settings Overlay  : settings.json preserved');
  }
  if (sync.backups.length > 0) {
    lines.push(`• Backups (.bak)    : ${sync.backups.length} created`);
  }
  lines.push(`\n✅ ${sync.summary}`);
  return lines.join('\n');
}

function formatApplyResult(res: ApplyUpdateResult): string {
  const lines: string[] = [];
  const header = res.dryRun
    ? '🧪 [Brain Self-Update Dry Run]'
    : res.success
    ? '🎉 [Brain Self-Update Complete]'
    : '❌ [Brain Self-Update Failed]';
  lines.push(header);
  lines.push(`• Install Mode : ${res.installMode}`);
  lines.push(`• Version      : v${res.previousVersion} ➔ v${res.newVersion}`);

  if (res.steps.length > 0) {
    lines.push('');
    lines.push('Steps:');
    for (const s of res.steps) {
      const icon = s.status === 'ok' ? '✅' : s.status === 'skipped' ? '⏭️' : '❌';
      lines.push(`  ${icon} ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
    }
  }

  if (res.homeSync) {
    lines.push('');
    lines.push(`• ~/.brain Sync: ${res.homeSync.summary}`);
  }
  if (res.dependencyReport) {
    lines.push('');
    lines.push('• Runtime Dependencies (config/runtime-deps.json):');
    lines.push(...formatRuntimeDependenciesLines(res.dependencyReport, { compact: true }));
  }
  if (res.error) {
    lines.push(`\n❌ Error: ${res.error}`);
  }
  if (res.success && !res.dryRun && res.restartRequired) {
    lines.push('\n🔁 Note: Restart active CLI/Web/Gateway processes to load the newly built runtime.');
  }

  return lines.join('\n');
}

export const updateHandler: SlashCommandHandler = {
  name: 'update',
  aliases: ['upgrade'],
  description: 'Check updates, inspect stale gateway plan, upgrade runtime (apply), or merge ~/.brain configs only (sync) (/update [status|plan|check|apply|sync])',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const flags: Record<string, any> = (ctx as any).flags || {};
    const rawTokens = (ctx.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const bodyTokens = rawTokens[0]?.startsWith('/') ? rawTokens.slice(1) : rawTokens;
    const tokenSet = new Set([...args, ...bodyTokens].map((t) => t.toLowerCase()));
    const hasOpt = (...names: string[]) =>
      names.some(
        (n) =>
          Boolean(flags[n]) ||
          tokenSet.has(`--${n.toLowerCase()}`) ||
          (n.length === 1 && tokenSet.has(`-${n.toLowerCase()}`))
      );

    const positional = args.filter((a) => !a.startsWith('-'));
    const rawSub = (positional[0] || bodyTokens.find((t) => !t.startsWith('-')) || 'status').toLowerCase();
    const sub = rawSub;

    if (sub === 'help' || hasOpt('help', 'h')) {
      return {
        output:
          `=== 🔄 Brain Update & Sync Guide ===\n` +
          `  • /update [status]               - View cached update status\n` +
          `  • /update plan                   - Read-only plan showing running gateway & stale build check\n` +
          `  • /update check [--force]        - Force live check against git/npm/GitHub\n` +
          `  • /update sync [--overwrite-builtins] [--no-backup]\n` +
          `                                   - Config/asset merge ONLY: sync built-in models/policy/profiles into ~/.brain (no pull/build)\n` +
          `  • /update apply [--stash] [--no-sync] [--overwrite-builtins] [--restart-gateway] [--dry-run]\n` +
          `                                   - Full upgrade: pull/install latest Brain, rebuild runtime, then run sync`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'plan' || hasOpt('plan')) {
      const plan = buildUpdatePlan();
      return {
        output: formatUpdatePlan(plan),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'sync') {
      const overwriteBuiltins = hasOpt('overwrite-builtins', 'overwriteBuiltins');
      const createBackup = !hasOpt('no-backup', 'noBackup');
      const sync = brainUpdater.syncUserHomeAssets({ overwriteBuiltins, createBackup });
      try {
        orchestrator.reloadProfiles();
        modelManager.init();
      } catch (_) {}
      return {
        output: formatSyncResult(sync),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'apply' || sub === 'run' || sub === 'now') {
      const applyRes = await brainUpdater.applyUpdateAsync({
        stash: hasOpt('stash'),
        syncHome: !hasOpt('no-sync', 'noSync'),
        overwriteBuiltins: hasOpt('overwrite-builtins', 'overwriteBuiltins'),
        restartGateway: hasOpt('restart-gateway', 'restartGateway'),
        dryRun: hasOpt('dry-run', 'dryRun'),
      });
      return {
        output: formatApplyResult(applyRes),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const force = sub === 'check' || hasOpt('force', 'f');
    const checkRes = await brainUpdater.checkForUpdateAsync({ force });
    return {
      output: formatCheckResult(checkRes),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default updateHandler;
