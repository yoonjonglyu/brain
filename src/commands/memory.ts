// src/commands/memory.ts
// Memory & Reflection Slash Commands: /memory, /memories, /remember, /forget, /chronicle

import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const memoryHandler: SlashCommandHandler = {
  name: 'memory',
  aliases: ['memories'],
  description: '영구 장기 기억(.brain/memories.md) 조회',
  category: 'memory',
  async execute(): Promise<CommandExecutionResult> {
    const longTermMemory = require('../core/memory/long-term-memory');
    const memoryContent = longTermMemory.loadMemory();
    return {
      output: `=== 🧠 Brain 영구 장기 기억 (.brain/memories.md) ===\n\n` +
        (memoryContent || '(저장된 장기 기억이 없습니다.)') +
        `\n\n기억 추가: /remember <기억할 원칙이나 규칙>`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const rememberHandler: SlashCommandHandler = {
  name: 'remember',
  description: '세션 간 영구 유지될 사용자 규칙 및 지식 등록 (/remember <내용>)',
  category: 'memory',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const longTermMemory = require('../core/memory/long-term-memory');
    const text = args.join(' ').trim();
    if (!text) {
      return {
        output: `Usage: /remember <guideline or knowledge to remember>\nExample: /remember Always execute unit tests before deployment`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    longTermMemory.appendEntry('User Preferences & Guidelines', text);
    return {
      output: `✅ [장기 기억 저장 완료 / Memory Saved] Persistent across future sessions.\n• Saved: "${text}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const forgetHandler: SlashCommandHandler = {
  name: 'forget',
  description: 'Delete matching persistent memories (/forget <keyword>)',
  category: 'memory',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const longTermMemory = require('../core/memory/long-term-memory');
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
        output: `🗑️ [장기 기억 삭제 완료 / Memory Deleted] ${res.removed} items removed permanently.\n` +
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
  description: '에이전트 자서전적 연대기 및 사건 저널 조회/기록 (/chronicle [list|add <사건> | <결과>])',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const { agentChronicle } = require('../core/memory/agent-chronicle');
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
          output: `사용법: /chronicle add <사건/작업> [| <결과/산출물>]`,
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
        output: `📖 [에이전트 연대기 기록 완료] 에이전트 여정 로그에 저장되었습니다.\n• 사건: ${ev}\n• 결과: ${out || '완료'} (모드: ${profileId})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const chronicle = agentChronicle.getChronicle();
    const recent = chronicle.episodes.slice(-5).reverse();
    const epRows = recent.length > 0
      ? recent.map((ep: any, idx: number) => {
          const roleTag = ep.roleUsed ? ` [${ep.roleUsed}]` : '';
          const sigTag = ep.significance === 'milestone' ? ' ⭐ [Milestone]' : '';
          return `[${idx + 1}]${sigTag}${roleTag} [${ep.timestamp.slice(0, 10)}] ${ep.event}\n   └ 결과: ${ep.outcome || '완료'}`;
        }).join('\n\n')
      : '  (아직 기록된 연대기 항목이 없습니다.)';

    return {
      output: `=== 📖 에이전트 연대기 (Agent Chronicle) ===\n` +
        `• 에이전트: ${chronicle.agentId}\n` +
        `• 현재 활성 작업 모드: ${profileId}\n` +
        `• 누적된 에피소드: 총 ${chronicle.episodes.length}건\n\n` +
        `[최근 주요 기록]\n${epRows}\n\n` +
        `👉 사건 수동 기록: /chronicle add [사건] | [결과]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

