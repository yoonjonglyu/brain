// src/commands/memory.ts
// Memory & Reflection Slash Commands: /memory, /memories, /remember, /forget, /chronicle

import longTermMemory from '../core/memory/long-term-memory.js';
import profileMemory from '../core/memory/profile-memory.js';
import { agentChronicle } from '../modules/chronicle/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const memoryHandler: SlashCommandHandler = {
  name: 'memory',
  aliases: ['memories'],
  description: 'Inspect persistent LTM, MemoryAtoms (/memory atoms [q]), or export snapshots (/memory snapshot [profileId])',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || '').toLowerCase();
    const activeProfileId = ctx?.session?.profile?.profileId || 'developer';

    if (sub === 'atoms' || sub === 'atom') {
      const q = args.slice(1).join(' ').trim();
      const atoms = profileMemory.queryAtoms(activeProfileId, q, { limit: 15, status: 'active', touchRecall: false });
      const rows = atoms.length > 0
        ? atoms.map((a, idx) => `[${idx + 1}] (${a.kind}${a.slotKey ? `:${a.slotKey}` : ''} ★${a.importance}) ${a.content}${a.dueAt ? ` [due: ${a.dueAt.slice(0, 10)}]` : ''}`).join('\n')
        : '  (No structured MemoryAtoms matched in this profile scope.)';
      return {
        output: `=== 🧬 Structured MemoryAtoms [${activeProfileId}]${q ? ` (q="${q}")` : ''} ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'snapshot' || sub === 'export') {
      const targetId = args[1]?.trim() || activeProfileId;
      const snapshot = profileMemory.exportSnapshot(targetId);
      const factCount = Object.keys(snapshot.memoryRecord.userFacts || {}).length;
      return {
        output: `=== 📦 Self-State Memory Snapshot [${targetId}] ===\n` +
          `• Exported: ${snapshot.exportedAt}\n` +
          `• Episodes: ${snapshot.memoryRecord.episodes.length} | User Facts: ${factCount} | MemoryAtoms: ${snapshot.atoms.length}\n\n` +
          JSON.stringify(snapshot, null, 2).slice(0, 3500),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const memoryContent = longTermMemory.loadMemory();
    return {
      output: `=== 🧠 Brain Long-Term Memory (.brain/memories.md) ===\n\n` +
        (memoryContent || '(No long-term memories stored.)') +
        `\n\nSubcommands: /remember <rule> | /memory atoms [query] | /memory snapshot [profileId]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const rememberHandler: SlashCommandHandler = {
  name: 'remember',
  description: 'Register persistent user rules and knowledge across sessions (/remember <content>)',
  category: 'memory',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const text = args.join(' ').trim();
    if (!text) {
      return {
        output: `Usage: /remember <guideline or knowledge to remember>\nExample: /remember Always execute unit tests before deployment`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    longTermMemory.appendEntry('User Preferences & Guidelines', text);
    return {
      output: `✅ [Memory Saved] Persistent across future sessions.\n• Saved: "${text}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const forgetHandler: SlashCommandHandler = {
  name: 'forget',
  description: 'Delete matching persistent memories (/forget <keyword>)',
  category: 'memory',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const keyword = args.join(' ').trim();
    if (!keyword) {
      return {
        output: `Usage: /forget <keyword to remove>\nExample: /forget deployment script`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const res = longTermMemory.forget(keyword);
    if (res.removed > 0) {
      return {
        output: `🗑️ [Memory Deleted] ${res.removed} items removed permanently.\n` +
          res.removedEntries.map((e: string) => `  • ${e}`).join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    } else {
      return {
        output: `⚠️ No long-term memory entries found matching '${keyword}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const chronicleHandler: SlashCommandHandler = {
  name: 'chronicle',
  description: 'View or record autobiographical agent chronicle and event journal (/chronicle [list|add <event> | <outcome>])',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const profileId = session.profile?.profileId || 'developer';
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'add' || sub === 'reflect') {
      const text = args.slice(1).join(' ').trim();
      const parts = text.split('|');
      const ev = parts[0].trim();
      const out = parts.length > 1 ? parts.slice(1).join('|').trim() : undefined;
      if (!ev) {
        return {
          output: `Usage: /chronicle add <event/task> [| <outcome/deliverable>]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      agentChronicle.recordEntry({
        event: ev,
        outcome: out,
        roleUsed: profileId,
        significance: 'milestone',
      });
      return {
        output: `📖 [Agent Chronicle Recorded] Saved to the agent journey log.\n• Event: ${ev}\n• Outcome: ${out || 'Done'} (Mode: ${profileId})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const chronicle = agentChronicle.getChronicle();
    const recent = chronicle.episodes.slice(-5).reverse();
    const epRows = recent.length > 0
      ? recent.map((ep: any, idx: number) => {
          const roleTag = ep.roleUsed ? ` [${ep.roleUsed}]` : '';
          const sigTag = ep.significance === 'milestone' ? ' ⭐ [Milestone]' : '';
          return `[${idx + 1}]${sigTag}${roleTag} [${ep.timestamp.slice(0, 10)}] ${ep.event}\n   └ Outcome: ${ep.outcome || 'Done'}`;
        }).join('\n\n')
      : '  (No chronicle entries recorded yet.)';

    return {
      output: `=== 📖 Agent Chronicle ===\n` +
        `• Agent: ${chronicle.agentId}\n` +
        `• Active Profile Mode: ${profileId}\n` +
        `• Total Episodes: ${chronicle.episodes.length}\n\n` +
        `[Recent Key Entries]\n${epRows}\n\n` +
        `👉 Record event manually: /chronicle add [event] | [outcome]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
