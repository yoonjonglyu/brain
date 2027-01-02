// src/commands/update.ts
// Self-Update & ~/.brain Config/Profile Sync Slash Command: /update [check|apply|sync]

import { t } from '../infra/i18n/index.js';
import brainUpdater, {
  type ApplyUpdateResult,
  type CleanUpdateResult,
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
  lines.push(t('cmd.update.statusHeader'));
  lines.push(t('cmd.update.currentVer', { ver: res.currentVersion }));
  lines.push(
    t('cmd.update.latestVer', {
      ver: res.latestVersion ? `v${res.latestVersion}` : t('common.unknown'),
      detail: res.remoteCommit && res.localCommit ? ` (local ${res.localCommit} vs remote ${res.remoteCommit})` : '',
    })
  );
  lines.push(t('cmd.update.installMode', { mode: res.installMode }));
  lines.push(t('cmd.update.source', { source: res.source, cache: res.fromCache ? ' (12h cache)' : '' }));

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
    lines.push(t('cmd.update.available'));
    lines.push(t('cmd.update.applyTip'));
    if (res.dirtyWorkingTree) {
      lines.push(t('cmd.update.stashTip'));
    }
  } else {
    lines.push(t('cmd.update.upToDate'));
    lines.push(t('cmd.update.syncTip'));
  }

  return lines.join('\n');
}

function formatSyncResult(sync: HomeSyncResult): string {
  const lines: string[] = [];
  lines.push(t('cmd.update.syncHeader'));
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
    ? t('cmd.update.applyDry')
    : res.success
    ? t('cmd.update.applyOk')
    : t('cmd.update.applyFail');
  lines.push(header);
  lines.push(`• Install Mode : ${res.installMode}`);
  lines.push(`• Version      : v${res.previousVersion} ➔ v${res.newVersion}`);

  if (res.steps.length > 0) {
    lines.push('');
    lines.push(t('cmd.update.steps'));
    for (const s of res.steps) {
      const icon = s.status === 'ok' ? '✅' : s.status === 'skipped' ? '⏭️' : '❌';
      lines.push(`  ${icon} ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
    }
  }

  if (res.homeSync) {
    lines.push('');
    lines.push(t('cmd.update.syncSummary', { summary: res.homeSync.summary }));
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
    lines.push(`\n${t('cmd.update.restartNote')}`);
  }

  return lines.join('\n');
}

function formatCleanResult(res: CleanUpdateResult, opts: { awaitingConfirm?: boolean } = {}): string {
  const lines: string[] = [];
  const header = opts.awaitingConfirm
    ? t('cmd.update.cleanConfirmHeader')
    : res.dryRun
    ? t('cmd.update.cleanDry')
    : res.success
    ? t('cmd.update.cleanOk')
    : t('cmd.update.cleanFail');
  lines.push(header);
  if (opts.awaitingConfirm) {
    lines.push(t('cmd.update.cleanWarningBody'));
    lines.push('');
  }
  lines.push(`• Install Mode : ${res.installMode}`);
  lines.push(`• Version      : v${res.previousVersion} ➔ v${res.newVersion}`);
  lines.push(`• Target Code  : ${res.targetCodePath}`);
  lines.push(t('cmd.update.preservedNote'));
  lines.push(`  - BRAIN_HOME : ${res.preservedPaths.userHome}`);
  lines.push(`  - dataDir    : ${res.preservedPaths.dataDir}`);

  if (res.steps.length > 0) {
    lines.push('');
    lines.push(t('cmd.update.steps'));
    for (const s of res.steps) {
      const icon = s.status === 'ok' ? '✅' : s.status === 'skipped' ? '⏭️' : '❌';
      lines.push(`  ${icon} ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
    }
  }

  if (res.homeSync) {
    lines.push('');
    lines.push(t('cmd.update.syncSummary', { summary: res.homeSync.summary }));
  }
  if (res.dependencyReport) {
    lines.push('');
    lines.push('• Runtime Dependencies (config/runtime-deps.json):');
    lines.push(...formatRuntimeDependenciesLines(res.dependencyReport, { compact: true }));
  }
  if (res.error) {
    lines.push(`\n❌ Error: ${res.error}`);
  }
  if (opts.awaitingConfirm && res.success) {
    lines.push('');
    if (res.dirtyWorkingTree) {
      lines.push(t('cmd.update.cleanDirtyTip'));
    }
    const cmd = res.dirtyWorkingTree ? '/update clean --confirm --force' : '/update clean --confirm';
    lines.push(t('cmd.update.cleanConfirmTip', { cmd }));
  }
  if (res.success && !res.dryRun && res.restartRequired) {
    lines.push(`\n${t('cmd.update.restartNote')}`);
  }

  return lines.join('\n');
}

function buildUpdateHelpText(): string {
  return `${t('cmd.update.helpHeader')}\n` +
          `${t('cmd.update.helpStatus')}\n` +
          `${t('cmd.update.helpPlan')}\n` +
          `${t('cmd.update.helpCheck')}\n` +
          `${t('cmd.update.helpSync')}\n` +
          `${t('cmd.update.helpSyncDesc')}\n` +
          `${t('cmd.update.helpApply')}\n` +
          `${t('cmd.update.helpApplyDesc')}\n` +
          `${t('cmd.update.helpClean')}\n` +
          t('cmd.update.helpCleanDesc');
}

export const updateHandler: SlashCommandHandler = {
  renderHelp: buildUpdateHelpText,
  name: 'update',
  descriptionKo: "업데이트 확인·업그레이드·클린 재설치 및 설정 동기화",
  menu: {"description": "Check runtime updates", "args": {"description": "Update subcommand", "required": false}},
  aliases: ['upgrade'],
  description: 'Check updates, inspect stale gateway plan, upgrade runtime (apply), clean-reinstall code preserving user data (clean), or merge ~/.brain configs only (sync) (/update [status|plan|check|apply|clean|sync])',
  category: 'system',
  usage: '[status|plan|check|apply|clean|sync]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const flags: Record<string, any> = (ctx as any).flags || {};
    const rawTokens = (ctx.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const bodyTokens = rawTokens[0]?.startsWith('/') ? rawTokens.slice(1) : rawTokens;
    const allTokens = args.length > 0 ? args : bodyTokens;
    const tokenSet = new Set([...args, ...bodyTokens].map((t) => t.toLowerCase()));
    const hasOpt = (...names: string[]) =>
      names.some(
        (n) =>
          Boolean(flags[n]) ||
          tokenSet.has(`--${n.toLowerCase()}`) ||
          (n.length === 1 && tokenSet.has(`-${n.toLowerCase()}`))
      );
    const getOptValue = (...names: string[]): string | undefined => {
      for (const n of names) {
        if (typeof flags[n] === 'string' && flags[n].trim()) return flags[n].trim();
        const prefix = `--${n.toLowerCase()}=`;
        for (const tok of allTokens) {
          if (tok.toLowerCase().startsWith(prefix)) {
            const v = tok.slice(prefix.length).trim();
            if (v) return v;
          }
        }
        const exactFlag = `--${n.toLowerCase()}`;
        const idx = allTokens.findIndex((t) => t.toLowerCase() === exactFlag);
        if (idx !== -1 && allTokens[idx + 1] && !allTokens[idx + 1].startsWith('-')) {
          return allTokens[idx + 1].trim();
        }
      }
      return undefined;
    };

    const positional = args.filter((a) => !a.startsWith('-'));
    const rawSub = (positional[0] || bodyTokens.find((t) => !t.startsWith('-')) || 'status').toLowerCase();
    const sub = rawSub;

    if (sub === 'help' || hasOpt('help', 'h')) {
      return {
        output: buildUpdateHelpText(),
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

    if (sub === 'clean' || sub === 'reinstall' || sub === 'reset-code') {
      const confirmed = hasOpt('confirm', 'yes', 'y');
      const dryRun = hasOpt('dry-run', 'dryRun');
      const cleanOpts = {
        force: hasOpt('force', 'f'),
        branch: getOptValue('branch'),
        version: getOptValue('version'),
        syncHome: !hasOpt('no-sync', 'noSync'),
        overwriteBuiltins: hasOpt('overwrite-builtins', 'overwriteBuiltins'),
        restartGateway: hasOpt('restart-gateway', 'restartGateway'),
      };

      if (!confirmed && !dryRun) {
        const preview = await brainUpdater.cleanUpdateAsync({
          ...cleanOpts,
          dryRun: true,
        });
        return {
          output: formatCleanResult(preview, { awaitingConfirm: true }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const cleanRes = await brainUpdater.cleanUpdateAsync({
        ...cleanOpts,
        confirm: confirmed,
        dryRun,
      });
      return {
        output: formatCleanResult(cleanRes),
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
