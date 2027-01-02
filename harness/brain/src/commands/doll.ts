// src/commands/doll.ts
// Single-Harness Autonomous Identity Slash Command: /doll

import { t } from '../infra/i18n/index.js';
import dollManager from '../modules/dolls/index.js';
import type { BeliefCategory, DollInteractionDensity, DriveId } from '../modules/dolls/types.js';
import { DOLL_BOT_HELP_LINES, executeDollBotSubcommand } from './doll-bot-subcommands.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

const VALID_DRIVES = new Set<DriveId>(['curiosity', 'care', 'craft', 'order']);
const VALID_BELIEF_CATEGORIES = new Set<BeliefCategory>(['value', 'interest', 'habit', 'opinion']);
const VALID_DENSITIES = new Set<DollInteractionDensity>(['quiet', 'milestone', 'expressive']);

export function buildDollHelpText(): string {
  return [
    t('cmd.doll.helpHeader'),
    t('cmd.doll.helpIntro'),
    '',
    '[Lifecycle & Status]',
    '  • /doll | /doll status           - Show mounted Doll, activity, mood, energy, attachment & daily budget',
    '  • /doll init [name]              - Initialize & mount Doll (default: Aria · Azure Dragon preset)',
    '  • /doll on | /doll off           - Mount or unmount Doll globally (/doll off = 0 extra tokens)',
    '',
    '[Personality, Beliefs & Drives]',
    '  • /doll traits                   - Inspect 5-axis trait vector (warmth, directness, curiosity, playfulness, initiative)',
    '  • /doll beliefs                  - List active/candidate/pending_hitl beliefs',
    '  • /doll beliefs add <value|interest|habit|opinion> <text> - Record belief evidence (promotes after 3+)',
    '  • /doll drives                   - Inspect 4 autonomous drives (curiosity, care, craft, order)',
    '  • /doll drives <id> <on|off>     - Enable or disable a drive',
    '  • /doll drives <id> weight <0~1> - Tune drive selection weight (e.g. /doll drives curiosity weight 0.9)',
    '',
    '[Autonomy, Evolution & Channel]',
    '  /doll intentions                 - List persistent Doll goals and checkpoints',
    '  /doll intentions cancel <id>     - Cancel an open intention',
    '  • /doll journal [n]              - View recent autonomous journal entries (default: 10)',
    '  • /doll heartbeat [--dry-run]    - Run autonomous Life Loop once (--dry-run previews score & focus)',
    '  • /doll evolve [--force]         - Run bounded reflection cycle (+/-0.03 max) & snapshot',
    '  • /doll history                  - List evolution snapshots & version history',
    '  • /doll rollback <version>       - Restore traits & genome to a saved snapshot version',
    '  • /doll export                     - Export full identity, beliefs & journal as SOUL.md Markdown',
    '  • /doll channel [shared|dedicated] [ENV_KEY] - View or switch proactive channel mode',
    '  • /doll channel target <telegram|slack|discord|all|platform:id> - Route proactive heartbeat messages',
    '  • /doll density [telegram|slack|discord] [quiet|milestone|expressive] [stickers:on|off] [quiet:HH-HH] - Configure reaction density & quiet hours',
    ...DOLL_BOT_HELP_LINES,
    '  • /doll help                     - Display this command guide',
  ].join('\n');
}

export const dollHandler: SlashCommandHandler = {
  renderHelp: buildDollHelpText,
  name: 'doll',
  descriptionKo: "Doll 정체성·자율성·상태 관리",
  menu: {"description": "Doll identity and autonomy", "args": {"description": "Subcommand, e.g. status", "required": false}},
  aliases: ['dolls'],
  description:
    'Manage mounted single-harness Doll identity (/doll [init|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel|density|companion|incognito|drawer|autonomy])',
  category: 'session',
  usage: '[help|init|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel|density|companion|incognito|drawer|autonomy]',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    if (Boolean(ctx?.flags?.help || ctx?.flags?.h) || sub === 'help' || sub === '?' || sub === '-h' || sub === '--help') {
      return {
        output: buildDollHelpText(),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'init') {
      const name = args.slice(1).join(' ').trim() || 'Aria';
      const genome = dollManager.initDefaultDoll({ name });
      return {
        output:
          `${t('cmd.doll.inited', { name: genome.anchor.name, id: genome.id, ver: genome.version })}\n` +
          `• Channel mode: \`${genome.channel.mode}\` | Drives: curiosity, care, craft, order\n` +
          `👉 Inspect: \`/doll status\` · \`/doll export --md\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'on' || sub === 'off' || sub === 'mount' || sub === 'unmount') {
      if (sub === 'off' || sub === 'unmount') {
        const snap = dollManager.getStatusSnapshot();
        const prevName = snap.genome?.anchor.name || 'Doll';
        const prevId = snap.genome?.id || '';
        const ms = dollManager.store.unmountDoll();
        if (!prevId && ms.mountEpoch === 0) {
          return {
            output: 'ℹ️ No Doll initialized yet. Run `/doll init [name]` first.',
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        return {
          output: `${t('cmd.doll.unmounted', { name: prevName, id: prevId || '-' })} (epoch=${ms.mountEpoch})`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const requestedId = args[1]?.trim() || dollManager.getStatusSnapshot().genome?.id;
      if (!requestedId) {
        return {
          output: 'ℹ️ No Doll initialized yet. Run `/doll init [name]` first.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const mountedRes = dollManager.store.mountDoll(requestedId);
      if (!mountedRes) {
        return {
          output: `ℹ️ Doll '${requestedId}' not found. Run \`/doll init [name]\` first.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `${t('cmd.doll.mounted', { name: mountedRes.genome.anchor.name, id: mountedRes.genome.id })} (epoch=${mountedRes.mountState.mountEpoch})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'status') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome || !snap.state) {
        return {
          output: t('cmd.doll.notMounted'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const g = snap.genome;
      const s = snap.state;
      const ms = snap.mountState;
      const activeBeliefs = snap.beliefs.filter((b) => b.status === 'active').length;
      const pendingHitl = snap.beliefs.filter((b) => b.status === 'pending_hitl').length;
      const ambiguousNotice = ms.ambiguous
        ? `\n• ⚠️ Ambiguous mount detected (candidates: ${ms.ambiguousCandidateIds.join(', ')}) — run \`/doll mount <id>\` to select one.`
        : '';
      const runsCapLabel = g.autonomy.maxDailyAutonomousRuns === 0 ? '∞' : String(g.autonomy.maxDailyAutonomousRuns);
      const tokCapLabel = g.autonomy.dailyTokenBudget === 0 ? '∞' : String(g.autonomy.dailyTokenBudget);
      const quietLabel = g.autonomy.quietHoursEnabled === true
        ? `${String(g.autonomy.quietHours.start).padStart(2, '0')}:00–${String(g.autonomy.quietHours.end).padStart(2, '0')}:00`
        : 'off';
      return {
        output:
          `${t('cmd.doll.statusHeader', { name: g.anchor.name, id: g.id, ver: g.version })}\n` +
          `• Mounted: ${snap.mounted ? '🟢 YES' : '⚪ NO'} | Epoch: ${ms.mountEpoch} | Channel: \`${g.channel.mode}\`${ambiguousNotice}\n` +
          `• Activity: \`${s.activity}\` | Mood: \`${s.mood}\` | Energy: ${s.energy.toFixed(2)} | Attachment: ${s.attachment}/100\n` +
          `• Autonomy Today: ${s.dailyRunsUsed}/${runsCapLabel} runs · ${s.dailyTokensUsed}/${tokCapLabel} tokens · quietHours: \`${quietLabel}\`\n` +
          `• Beliefs: ${activeBeliefs} active, ${pendingHitl} pending HITL | Journal entries: ${snap.recentJournal.length}\n` +
          `👉 Help: \`/doll help\` (or \`/help doll\`)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'intentions') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      if (args[1] === 'cancel') {
        const goal = snap.intentions.find(i => i.id === args[2] && (i.status === 'active' || i.status === 'blocked'));
        if (!goal) return { output: 'Open intention not found.', stats: { apiCalls: 0, tokens: 0 } };
        dollManager.store.saveIntention({ ...goal, status: 'cancelled', updatedAt: new Date().toISOString(), nextEligibleAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString() });
        return { output: 'Intention cancelled: ' + goal.focus, stats: { apiCalls: 0, tokens: 0 } };
      }
      return { output: snap.intentions.map(i => '[' + i.status + '] ' + i.id + ' / ' + i.focus + '\n  ' + i.checkpoint + (i.nextAction ? '\n  Next: ' + i.nextAction : '')).join('\n') || t('cmd.doll.intentionsEmpty'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'traits') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      const tr = snap.genome.traits;
      return {
        output:
          `${t('cmd.doll.traitsHeader', { name: snap.genome.anchor.name, ver: snap.genome.version })}\n` +
          `• warmth: ${tr.warmth.toFixed(2)}\n` +
          `• directness: ${tr.directness.toFixed(2)}\n` +
          `• curiosity: ${tr.curiosity.toFixed(2)}\n` +
          `• playfulness: ${tr.playfulness.toFixed(2)}\n` +
          `• initiative: ${tr.initiative.toFixed(2)}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'beliefs') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      if ((args[1] || '').toLowerCase() === 'add') {
        const cat = (args[2] || 'interest').toLowerCase() as BeliefCategory;
        const stmt = args.slice(3).join(' ').trim();
        if (!VALID_BELIEF_CATEGORIES.has(cat) || !stmt) {
          return {
            output: 'Usage: /doll beliefs add <value|interest|habit|opinion> <statement>',
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const atom = dollManager.recordBeliefEvidence(cat, stmt, snap.genome.id);
        return {
          output: `📝 Recorded belief evidence [${atom.id}] (${atom.category}, status=${atom.status}, evidence=${atom.evidenceCount}): ${atom.statement}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (snap.beliefs.length === 0) {
        return { output: t('cmd.doll.beliefsEmpty'), stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: snap.beliefs
          .map((b) => `• [${b.status}] (${b.category}, ev=${b.evidenceCount}) ${b.statement}`)
          .join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'drives') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      const targetDrive = (args[1] || '').toLowerCase() as DriveId;
      if (targetDrive && VALID_DRIVES.has(targetDrive)) {
        const action = (args[2] || '').toLowerCase();
        if (action === 'on' || action === 'off') {
          const updated = dollManager.updateDriveConfig(snap.genome.id, targetDrive, { enabled: action === 'on' });
          const cfg = updated.drives[targetDrive];
          return {
            output: `⚙️ Drive [${targetDrive}] -> enabled=${cfg.enabled}, weight=${cfg.weight.toFixed(2)}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        if (action === 'weight' && args[3] !== undefined) {
          const w = parseFloat(args[3]);
          const updated = dollManager.updateDriveConfig(snap.genome.id, targetDrive, { weight: w });
          const cfg = updated.drives[targetDrive];
          return {
            output: `⚙️ Drive [${targetDrive}] -> weight=${cfg.weight.toFixed(2)}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        return {
          output: `❌ Unknown action '${args[2] || ''}' for drive '${targetDrive}'.\nUsage: /doll drives <curiosity|care|craft|order> <on|off|weight <0~1>>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else if (args[1]) {
        return {
          output: `❌ Unknown drive '${args[1]}'. Valid drives: curiosity, care, craft, order.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output:
          `${t('cmd.doll.drivesHeader', { name: snap.genome.anchor.name })}\n` +
          Object.entries(snap.genome.drives)
            .map(([id, cfg]) => `• ${id}: ${cfg.enabled ? 'ON' : 'OFF'} (weight=${cfg.weight.toFixed(2)}, cooldown=${cfg.cooldownMinutes}m)`)
            .join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'journal') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      const limit = parseInt(args[1] || '10', 10) || 10;
      const entries = dollManager.store.listJournal(snap.genome.id, limit);
      if (entries.length === 0) return { output: t('cmd.doll.journalEmpty'), stats: { apiCalls: 0, tokens: 0 } };
      return {
        output: entries
          .map((e) => `• [${e.createdAt.slice(0, 16)}] (${e.driveId}/${e.kind}) ${e.summary}`)
          .join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'heartbeat') {
      const dryRun = Boolean(args.includes('--dry-run') || ctx?.flags?.['dry-run'] || ctx?.flags?.dryRun);
      const res = await dollManager.tickHeartbeatIfDueAsync({ force: true, dryRun });
      if (res.dryRun) {
        return {
          output: `${t('cmd.doll.hbDry')}\n• Drive: ${res.selectedDrive} (score=${res.score})\n• Focus: ${res.focus}\n• Workspace: ${res.workspaceDir}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!res.executed) {
        return {
          output: t('cmd.doll.hbSkipped', { reason: res.skippedReason || 'not_eligible' }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: t('cmd.doll.hbRan', { drive: res.selectedDrive, tokens: res.tokensUsed, shared: res.sharedWithUser, summary: res.journalEntry?.summary || '' }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'evolve') {
      const force = Boolean(args.includes('--force') || ctx?.flags?.force || ctx?.flags?.f);
      try {
        const res = dollManager.runEvolutionCycle(undefined, { force });
        if (!res.evolved) {
          return { output: t('cmd.doll.evolveSkip', { reason: res.skippedReason }), stats: { apiCalls: 0, tokens: 0 } };
        }
        return {
          output: t('cmd.doll.evolveDone', { id: res.dollId, from: res.fromVersion, to: res.toVersion, snap: res.snapshotId, promoted: res.promotedBeliefs.length }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'history') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: t('cmd.doll.noDoll'), stats: { apiCalls: 0, tokens: 0 } };
      if (snap.snapshots.length === 0) return { output: t('cmd.doll.snapshotsEmpty'), stats: { apiCalls: 0, tokens: 0 } };
      return {
        output: snap.snapshots
          .map((s) => `• v${s.version} [${s.id}] (${s.createdAt.slice(0, 19)}, by=${s.approvedBy}): ${s.reason}`)
          .join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'rollback') {
      const ver = parseInt(args[1] || '', 10);
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome || !Number.isFinite(ver)) {
        return { output: t('cmd.doll.rollbackUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const rb = dollManager.evolution.rollback(snap.genome.id, ver);
      return { output: rb.success ? `⏪ ${rb.message}` : `❌ ${rb.message}`, stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'export') {
      return { output: dollManager.exportMarkdown(), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'channel') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
      const mode = (args[1] || '').toLowerCase();
      if (mode === 'target') {
        const targetArg = (args[2] || '').trim();
        if (!targetArg) {
          return {
            output: `Current proactive heartbeat target: \`${snap.genome.channel.proactiveTarget || 'telegram (default)'}\`\nUsage: /doll channel target <telegram|slack|discord|all|platform:channelId|reset>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        try {
          const nextTarget = targetArg.toLowerCase() === 'reset' ? null : targetArg;
          const updated = dollManager.setProactiveTarget(nextTarget, snap.genome.id);
          return {
            output: `📡 Proactive heartbeat target updated -> \`${updated.channel.proactiveTarget || 'telegram (default)'}\``,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }
      if (mode !== 'shared' && mode !== 'dedicated') {
        return {
          output:
            `Current channel mode: \`${snap.genome.channel.mode}\`${snap.genome.channel.botTokenEnvKey ? ` (env=${snap.genome.channel.botTokenEnvKey})` : ''}\n` +
            `Proactive heartbeat target: \`${snap.genome.channel.proactiveTarget || 'telegram (default)'}\`\n` +
            `Usage: /doll channel <shared|dedicated> [ENV_KEY] | /doll channel target <telegram|slack|discord|all|platform:id>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const updated = dollManager.channelBridge.setChannelMode(snap.genome.id, mode, {
          botTokenEnvKey: args[2],
        });
        return {
          output: `📡 Channel mode updated -> \`${updated.channel.mode}\`${updated.channel.botTokenEnvKey ? ` (env=${updated.channel.botTokenEnvKey})` : ''}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'density' || sub === 'stickers') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };

      const platformArg = args.find((a) => /^(telegram|slack|discord)$/i.test(a) || /^platform:(telegram|slack|discord)$/i.test(a));
      const targetPlatform = platformArg
        ? (platformArg.replace(/^platform:/i, '').toLowerCase() as 'telegram' | 'slack' | 'discord')
        : undefined;
      const densityArg = args
        .slice(1)
        .find((a) => VALID_DENSITIES.has(a.toLowerCase() as DollInteractionDensity))
        ?.toLowerCase() as DollInteractionDensity | undefined;
      const stickerArg = (args.find((a) => /^stickers:(on|off)$/i.test(a)) || '').toLowerCase();
      const sendStickers = stickerArg ? stickerArg.endsWith(':on') : undefined;
      const quietArg = args.find((a) => /^quiet:(\d{1,2}-\d{1,2}|off)$/i.test(a));
      let quietHours: { start: number; end: number } | null | undefined = undefined;
      if (quietArg) {
        const val = quietArg.split(':')[1].toLowerCase();
        if (val === 'off') {
          quietHours = null;
        } else {
          const [s, e] = val.split('-').map((n) => parseInt(n, 10));
          if (Number.isFinite(s) && Number.isFinite(e) && s >= 0 && s <= 23 && e >= 0 && e <= 23) {
            quietHours = { start: s, end: e };
          }
        }
      }

      if (!densityArg && !targetPlatform && sendStickers === undefined && quietHours === undefined) {
        const curDensity = snap.genome.channel.interactionDensity || 'expressive';
        const curStickers = snap.genome.channel.sendStickers !== false;
        const manifest = dollManager.getStickerManifest(snap.genome.id);
        const overrides = snap.genome.channel.perPlatform || {};
        const overrideLines = Object.entries(overrides).map(([plat, pol]) => {
          const qh = pol?.quietHours ? `, quiet=${pol.quietHours.start}:00-${pol.quietHours.end}:00` : '';
          return `  • ${plat}: density=${pol?.density || 'inherit'}, stickers=${pol?.sendStickers === undefined ? 'inherit' : pol.sendStickers ? 'on' : 'off'}${qh}`;
        });
        return {
          output:
            `🎭 Doll Interaction Density: \`${curDensity}\` | Stickers/Cards: \`${curStickers ? 'on' : 'off'}\`\n` +
            `• Sticker Pack: \`${manifest.packId}\` (${Object.keys(manifest.stickers).length} states, ${manifest.transparent ? 'transparent' : 'opaque'} ${manifest.size}px)\n` +
            (overrideLines.length > 0 ? `• Per-Channel Overrides:\n${overrideLines.join('\n')}\n` : '') +
            `Usage: /doll density [telegram|slack|discord] <quiet|milestone|expressive> [stickers:on|off] [quiet:HH-HH|off]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (targetPlatform) {
        const updated = dollManager.setPlatformChannelPolicy(
          targetPlatform,
          {
            ...(densityArg ? { density: densityArg } : {}),
            ...(typeof sendStickers === 'boolean' ? { sendStickers } : {}),
            ...(quietHours !== undefined ? { quietHours } : {}),
          },
          snap.genome.id
        );
        const pol = dollManager.resolveChannelPolicy(updated, targetPlatform);
        return {
          output:
            `🎭 [${targetPlatform}] Doll policy updated -> density=\`${pol.density}\`, stickers/cards=\`${pol.sendStickers ? 'on' : 'off'}\`, ` +
            `quietHours=\`${pol.quietHours.start}:00-${pol.quietHours.end}:00\``,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (!densityArg) {
        return {
          output: `❌ Invalid density '${args[1] || ''}'. Choose one of: quiet, milestone, expressive.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const updated = dollManager.setInteractionDensity(densityArg, {
        dollId: snap.genome.id,
        ...(typeof sendStickers === 'boolean' ? { sendStickers } : {}),
      });
      return {
        output:
          `🎭 Interaction density updated -> \`${updated.channel.interactionDensity}\` ` +
          `(Stickers/Cards: \`${updated.channel.sendStickers !== false ? 'on' : 'off'}\`)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const botSubRes = await executeDollBotSubcommand(sub, args, ctx);
    if (botSubRes) {
      return botSubRes;
    }

    return {
      output: `❓ Unknown /doll subcommand: '${sub}'\n\n${buildDollHelpText()}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
