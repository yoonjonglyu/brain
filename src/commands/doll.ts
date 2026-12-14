// src/commands/doll.ts
// Single-Harness Autonomous Identity Slash Command: /doll

import dollManager from '../modules/dolls/index.js';
import type { BeliefCategory, DollInteractionDensity, DriveId } from '../modules/dolls/types.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

const VALID_DRIVES = new Set<DriveId>(['curiosity', 'care', 'craft', 'order']);
const VALID_BELIEF_CATEGORIES = new Set<BeliefCategory>(['value', 'interest', 'habit', 'opinion']);
const VALID_DENSITIES = new Set<DollInteractionDensity>(['quiet', 'milestone', 'expressive']);

export function buildDollHelpText(): string {
  return [
    '=== 🐉 Doll Autonomous Identity Commands (/doll) ===',
    'Single-harness autonomous identity plugin (Zero Core Coupling when unmounted).',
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
    '  • /doll journal [n]              - View recent autonomous journal entries (default: 10)',
    '  • /doll heartbeat [--dry-run]    - Run autonomous Life Loop once (--dry-run previews score & focus)',
    '  • /doll evolve [--force]         - Run bounded reflection cycle (+/-0.03 max) & snapshot',
    '  • /doll history                  - List evolution snapshots & version history',
    '  • /doll rollback <version>       - Restore traits & genome to a saved snapshot version',
    '  • /doll export [--md]            - Export full identity, beliefs & journal as SOUL.md Markdown',
    '  • /doll channel [shared|dedicated] [ENV_KEY] - View or switch proactive channel mode',
    '  • /doll density [quiet|milestone|expressive] [stickers:on|off] - Configure live SD sticker reaction density',
    '  • /doll help                     - Display this command guide',
  ].join('\n');
}

export const dollHandler: SlashCommandHandler = {
  name: 'doll',
  aliases: ['dolls'],
  description:
    'Manage mounted single-harness Doll identity (/doll [init|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel|density])',
  category: 'session',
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
          `✅ Doll initialized & mounted: **${genome.anchor.name}** (\`${genome.id}\`, v${genome.version})\n` +
          `• Channel mode: \`${genome.channel.mode}\` | Drives: curiosity, care, craft, order\n` +
          `👉 Inspect: \`/doll status\` · \`/doll export --md\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'on' || sub === 'off') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) {
        return {
          output: 'ℹ️ No Doll initialized yet. Run `/doll init [name]` first.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const updated = dollManager.store.setEnabled(snap.genome.id, sub === 'on');
      return {
        output: updated?.enabled
          ? `🟢 Doll **${updated.anchor.name}** (\`${updated.id}\`) is now MOUNTED across the harness.`
          : `⚪ Doll **${snap.genome.anchor.name}** (\`${snap.genome.id}\`) is now UNMOUNTED (Zero Core Coupling active).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'status') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome || !snap.state) {
        return {
          output: '⚪ No Doll mounted (`Zero Core Coupling`). Initialize with `/doll init [name]`.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const g = snap.genome;
      const s = snap.state;
      const activeBeliefs = snap.beliefs.filter((b) => b.status === 'active').length;
      const pendingHitl = snap.beliefs.filter((b) => b.status === 'pending_hitl').length;
      return {
        output:
          `=== 🤖 Doll Identity Status: ${g.anchor.name} (\`${g.id}\` v${g.version}) ===\n` +
          `• Mounted: ${g.enabled ? '🟢 YES' : '⚪ NO'} | Channel: \`${g.channel.mode}\`\n` +
          `• Activity: \`${s.activity}\` | Mood: \`${s.mood}\` | Energy: ${s.energy.toFixed(2)} | Attachment: ${s.attachment}/100\n` +
          `• Autonomy Today: ${s.dailyRunsUsed}/${g.autonomy.maxDailyAutonomousRuns} runs · ${s.dailyTokensUsed}/${g.autonomy.dailyTokenBudget} tokens\n` +
          `• Beliefs: ${activeBeliefs} active, ${pendingHitl} pending HITL | Journal entries: ${snap.recentJournal.length}\n` +
          `👉 Help: \`/doll help\` (or \`/help doll\`)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'traits') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
      const t = snap.genome.traits;
      return {
        output:
          `=== 🧬 Trait Vector (${snap.genome.anchor.name} v${snap.genome.version}) ===\n` +
          `• warmth: ${t.warmth.toFixed(2)}\n` +
          `• directness: ${t.directness.toFixed(2)}\n` +
          `• curiosity: ${t.curiosity.toFixed(2)}\n` +
          `• playfulness: ${t.playfulness.toFixed(2)}\n` +
          `• initiative: ${t.initiative.toFixed(2)}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'beliefs') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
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
        return { output: 'No beliefs recorded yet.', stats: { apiCalls: 0, tokens: 0 } };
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
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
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
      }
      return {
        output:
          `=== ⚡ Pluggable Drives (${snap.genome.anchor.name}) ===\n` +
          Object.entries(snap.genome.drives)
            .map(([id, cfg]) => `• ${id}: ${cfg.enabled ? 'ON' : 'OFF'} (weight=${cfg.weight.toFixed(2)}, cooldown=${cfg.cooldownMinutes}m)`)
            .join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'journal') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
      const limit = parseInt(args[1] || '10', 10) || 10;
      const entries = dollManager.store.listJournal(snap.genome.id, limit);
      if (entries.length === 0) return { output: 'No journal entries yet.', stats: { apiCalls: 0, tokens: 0 } };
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
          output: `🔍 [Doll Heartbeat Dry-Run]\n• Drive: ${res.selectedDrive} (score=${res.score})\n• Focus: ${res.focus}\n• Workspace: ${res.workspaceDir}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!res.executed) {
        return {
          output: `⏸️ Heartbeat skipped: ${res.skippedReason || 'not_eligible'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `💓 Heartbeat executed (${res.selectedDrive}, tokens=${res.tokensUsed}, shared=${res.sharedWithUser}): ${res.journalEntry?.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'evolve') {
      const force = Boolean(args.includes('--force') || ctx?.flags?.force || ctx?.flags?.f);
      try {
        const res = dollManager.runEvolutionCycle(undefined, { force });
        if (!res.evolved) {
          return { output: `ℹ️ Evolution skipped: ${res.skippedReason}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        return {
          output: `🧬 Evolved '${res.dollId}' v${res.fromVersion} -> v${res.toVersion} (snapshot=${res.snapshotId}, promoted=${res.promotedBeliefs.length})`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'density' || sub === 'stickers') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
      const rawDensity = (args[1] || '').toLowerCase() as DollInteractionDensity;
      const stickerArg = (args.find((a) => /^stickers:(on|off)$/i.test(a)) || '').toLowerCase();
      const sendStickers = stickerArg ? stickerArg.endsWith(':on') : undefined;
      if (!rawDensity) {
        const curDensity = snap.genome.channel.interactionDensity || 'expressive';
        const curStickers = snap.genome.channel.sendStickers !== false;
        const manifest = dollManager.getStickerManifest(snap.genome.id);
        return {
          output:
            `🎭 Doll Interaction Density: \`${curDensity}\` | Telegram Stickers: \`${curStickers ? 'on' : 'off'}\`\n` +
            `• Sticker Pack: \`${manifest.packId}\` (${Object.keys(manifest.stickers).length} states, ${manifest.transparent ? 'transparent' : 'opaque'} ${manifest.size}px)\n` +
            `Usage: /doll density <quiet|milestone|expressive> [stickers:on|off]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!VALID_DENSITIES.has(rawDensity)) {
        return {
          output: `❌ Invalid density '${args[1]}'. Choose one of: quiet, milestone, expressive.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const updated = dollManager.setInteractionDensity(rawDensity, {
        dollId: snap.genome.id,
        ...(typeof sendStickers === 'boolean' ? { sendStickers } : {}),
      });
      return {
        output:
          `🎭 Interaction density updated -> \`${updated.channel.interactionDensity}\` ` +
          `(Telegram stickers: \`${updated.channel.sendStickers !== false ? 'on' : 'off'}\`)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'history') {
      const snap = dollManager.getStatusSnapshot();
      if (!snap.genome) return { output: 'No Doll initialized.', stats: { apiCalls: 0, tokens: 0 } };
      if (snap.snapshots.length === 0) return { output: 'No evolution snapshots recorded yet.', stats: { apiCalls: 0, tokens: 0 } };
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
        return { output: 'Usage: /doll rollback <version>', stats: { apiCalls: 0, tokens: 0 } };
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
      if (mode !== 'shared' && mode !== 'dedicated') {
        return {
          output: `Current channel mode: \`${snap.genome.channel.mode}\`${snap.genome.channel.botTokenEnvKey ? ` (env=${snap.genome.channel.botTokenEnvKey})` : ''}\nUsage: /doll channel <shared|dedicated> [ENV_KEY]`,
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
      const rawDensity = (args[1] || '').toLowerCase() as DollInteractionDensity;
      const stickerArg = (args.find((a) => /^stickers:(on|off)$/i.test(a)) || '').toLowerCase();
      const sendStickers = stickerArg ? stickerArg.endsWith(':on') : undefined;
      if (!rawDensity) {
        const curDensity = snap.genome.channel.interactionDensity || 'expressive';
        const curStickers = snap.genome.channel.sendStickers !== false;
        const manifest = dollManager.getStickerManifest(snap.genome.id);
        return {
          output:
            `🎭 Doll Interaction Density: \`${curDensity}\` | Telegram Stickers: \`${curStickers ? 'on' : 'off'}\`\n` +
            `• Sticker Pack: \`${manifest.packId}\` (${Object.keys(manifest.stickers).length} states, ${manifest.transparent ? 'transparent' : 'opaque'} ${manifest.size}px)\n` +
            `Usage: /doll density <quiet|milestone|expressive> [stickers:on|off]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!VALID_DENSITIES.has(rawDensity)) {
        return {
          output: `❌ Invalid density '${args[1]}'. Choose one of: quiet, milestone, expressive.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const updated = dollManager.setInteractionDensity(rawDensity, {
        dollId: snap.genome.id,
        ...(typeof sendStickers === 'boolean' ? { sendStickers } : {}),
      });
      return {
        output:
          `🎭 Interaction density updated -> \`${updated.channel.interactionDensity}\` ` +
          `(Telegram stickers: \`${updated.channel.sendStickers !== false ? 'on' : 'off'}\`)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: `❓ Unknown /doll subcommand: '${sub}'\n\n${buildDollHelpText()}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
