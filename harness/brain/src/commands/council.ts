// src/commands/council.ts
// Multi-Profile Collaboration & Worktree Handoff Slash Command: /council

import { t } from '../infra/i18n/index.js';
import councilOrchestrator from '../modules/council/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const councilHandler: SlashCommandHandler = {
  name: 'council',
  descriptionKo: "다중 프로필 협업 및 토론",
  aliases: ['roundtable', 'collab'],
  description: 'Run multi-profile engineering handoff or character roundtable (/council [--profiles=a,b,c] [--rounds=1..3] [--wt] <topic>)',
  category: 'task',
  usage: '[--profiles=a,b] [--rounds=N] [--wt] <topic>',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    let profiles: string[] | undefined =
      typeof ctx.flags?.profiles === 'string' && ctx.flags.profiles.trim()
        ? ctx.flags.profiles.split(',').map((s: string) => s.trim()).filter(Boolean)
        : Array.isArray(ctx.flags?.profiles)
          ? ctx.flags.profiles.map((s: any) => String(s).trim()).filter(Boolean)
          : undefined;
    let rounds =
      ctx.flags?.rounds !== undefined && Number.isFinite(Number(ctx.flags.rounds))
        ? Number(ctx.flags.rounds)
        : 1;
    let isolateWorktree = Boolean(ctx.flags?.worktree || ctx.flags?.wt);
    const topicTokens: string[] = [];

    for (let i = 0; i < args.length; i++) {
      const tok = args[i];
      if (tok.startsWith('--profiles=')) {
        profiles = tok.slice(11).split(',').map((s) => s.trim()).filter(Boolean);
      } else if (tok === '--profiles' && args[i + 1]) {
        profiles = args[++i].split(',').map((s) => s.trim()).filter(Boolean);
      } else if (tok.startsWith('--rounds=')) {
        const n = Number(tok.slice(9));
        if (Number.isFinite(n)) rounds = n;
      } else if (tok === '--rounds' && args[i + 1]) {
        const n = Number(args[++i]);
        if (Number.isFinite(n)) rounds = n;
      } else if (tok === '--worktree' || tok === '--wt') {
        isolateWorktree = true;
      } else {
        topicTokens.push(tok);
      }
    }

    const topic = topicTokens.join(' ').trim();
    if (!topic) {
      return {
        output:
          `${t('cmd.council.header')}\n` +
          `${t('cmd.council.aliases')}\n` +
          `${t('cmd.council.usage')}\n` +
          `  • Engineering Handoff (architect → developer → reviewer):\n` +
          `      /council Implement rate-limit backoff helper --worktree\n` +
          `  • Custom Roundtable Debate / Group Chat:\n` +
          `      /council --profiles=architect,reviewer,chat --rounds=2 Should we use SQLite or Redis here?\n` +
          `      /council --profiles=character-bori,character-elena --rounds=2 Rainy night at Moonlight Cafe`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const result = await councilOrchestrator.run(topic, {
      profiles,
      rounds,
      isolateWorktree,
    });

    const formattedTurns = result.turns
      .map(
        (turn) =>
          `### [${turn.stage.toUpperCase()}] ${turn.profileName} (${turn.profileId}) · ${(turn.durationMs / 1000).toFixed(1)}s\n${turn.output}`
      )
      .join('\n\n---\n\n');

    const wtFooter = result.worktreeBranch
      ? `\n\n${t('cmd.council.wtFooter', { branch: result.worktreeBranch })}`
      : '';

    return {
      output:
        `${t('cmd.council.runHeader', { mode: result.mode, profiles: result.profiles.join(' → ') })}\n` +
        `${t('cmd.council.topic', { topic: result.topic })}\n\n` +
        `${formattedTurns}${wtFooter}`,
      stats: { apiCalls: result.turns.length, tokens: 0 },
    };
  },
};

export default councilHandler;
