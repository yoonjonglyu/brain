// src/commands/session.ts
// Session, Profile & Context Slash Commands: /profile, /switch, /status, /plan, /scene, /persona

import orchestrator from '../core/skills/orchestrator';
import modelManager from '../models';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const profileHandler: SlashCommandHandler = {
  name: 'profile',
  aliases: ['switch'],
  description: '에이전트 작업 모드/프로파일 조회 및 변경 (/profile [list|<id>|<no>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    let target = args[0];
    if (target && target.startsWith('profile=')) {
      target = target.replace('profile=', '');
    }

    const profiles = orchestrator.listProfiles();
    const active = session.profile?.profileId || 'developer';

    if (!target || target === 'list') {
      const summary = profiles.map((p, idx) => {
        const marker = p.profileId === active ? ' ⭐ [현재 활성]' : '';
        return `[${idx + 1}] ${p.profileId.padEnd(16)} - ${p.name}${marker}`;
      }).join('\n');
      return {
        output: `=== 👤 에이전트 작업 모드 선택 (Agent Profile Selection) ===\n${summary}\n\n` +
          `👉 Switch by number or name: /profile <number|name> (e.g. /profile 2 or /switch chat)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (/^\d+$/.test(target)) {
      const idx = parseInt(target, 10) - 1;
      if (idx >= 0 && idx < profiles.length) {
        target = profiles[idx].profileId;
      } else {
        return { output: `❌ 유효하지 않은 프로파일 번호입니다: ${target} (1..${profiles.length} 중 선택)`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    try {
      orchestrator.switchProfile(session, target);
      const stdSkills = session.context.standardSkills || [];
      const rawTools = session.context.tools || session.context.skills || [];
      const standardSkills = stdSkills.length > 0 ? `\n- Standard Skills: [${stdSkills.join(', ')}]` : '';
      const coreTools = rawTools.length > 0 ? `\n- Core Tools: [${rawTools.join(', ')}]` : '';
      return {
        output: `🔄 에이전트 작업 모드가 '${target}'(으)로 전환되었습니다.\n- Role: ${session.context.role}\n- Default Skill: ${session.context.defaultSkill || session.context.template || 'auto'}${standardSkills}${coreTools}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: `❌ 프로파일 전환 실패: ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const statusHandler: SlashCommandHandler = {
  name: 'status',
  description: '현재 세션 상태, 3단계 파이프라인, 활성 모델 및 메모리 현황 요약',
  category: 'session',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const role = session.context?.role || 'Not set';
    const defaultSkill = session.context?.defaultSkill || session.context?.template || 'auto';
    const stdSkills = session.context?.standardSkills || [];
    const rawTools = session.context?.tools || session.context?.skills || [];
    const standardSkills = stdSkills.length > 0 ? stdSkills.join(', ') : '생태계 전체 JIT 매칭';
    const tools = rawTools.length > 0 ? rawTools.join(', ') : '전체';
    const model = session.context?.model || modelManager.activeModelId;
    const profile = session.profile?.profileId || 'developer';
    const historyLen = session.history ? session.history.length : 0;
    const memItems = session.context?.layer?.working_memory?.item || [];
    const planMode = session.context?.activeTask ? '🟢 활성 (Plan Mode)' : '⚪ 비활성';
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    const pipelineSummary = stages.planner
      ? `[Plan] ${stages.planner} ➡️ [Work] ${stages.worker} ➡️ [Verify] ${stages.verifier}`
      : '단일 모델';

    return {
      output: `=== 📊 Session & Agent Runtime Status (현재 세션 및 에이전트 상태) ===\n` +
        `• Session ID: ${session.sessionId || 'default'}\n` +
        `• Profile: ${profile}\n` +
        `• Role: ${role}\n` +
        `• Default Skill: ${defaultSkill}\n` +
        `• Standard Skills: [${standardSkills}]\n` +
        `• Core Tools: [${tools}]\n` +
        `• Active Model: ${model}\n` +
        `• 3-Stage Pipeline: ${pipelineSummary}\n` +
        `• Plan Mode: ${planMode}\n` +
        `• History Length: ${historyLen} turns\n` +
        `• Working Memory Items: ${memItems.length} items recorded`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const planHandler: SlashCommandHandler = {
  name: 'plan',
  aliases: ['planner'],
  description: 'Autonomous planning mode guide & persistent toggle (/plan [on|off|<objective>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sub = (args[0] || '').toLowerCase();
    if (!session.context) session.context = {};
    if (sub === 'on' || sub === 'enable') {
      session.context.activeTask = true;
      return {
        output: `📋 [Plan Mode / 활성화(ON)] Multi-stage autonomous planning flag is now ON.\n(💡 Single-turn planning can also be invoked on demand with '/plan <task>' or '[Plan] <task>' without setting flags.)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    if (sub === 'off' || sub === 'disable') {
      session.context.activeTask = false;
      return {
        output: `📋 [Plan Mode / 비활성화(OFF)] Multi-stage autonomous planning flag is now OFF.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    return {
      output: `=== 📋 Plan 모드 키워드 실행 안내 (Autonomous Planning Guide) ===\n` +
        `Initiate multi-stage autonomous planning and execution using keywords or slash commands.\n\n` +
        `[Usage Options]\n` +
        `• Slash Command: /plan <task description>\n` +
        `  Example: /plan Build high-performance caching layer and unit tests\n\n` +
        `• Natural Keyword: [Plan] <task> or plan: <task>\n` +
        `  Example: [플랜] Implement user auth API and write unit tests\n\n` +
        `• Persistent Flag Toggle: /plan on | /plan off`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const sceneHandler: SlashCommandHandler = {
  name: 'scene',
  description: '현재 프로파일 동적 씬 상태 확인 및 갱신 (/scene <상황설명>)',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const activeProfileId = session.profile?.profileId || session.context?.role || 'developer';
    const profileMemory = require('../core/memory/profile-memory').default || require('../core/memory/profile-memory');
    const newScene = args.join(' ').trim();
    if (!newScene || newScene === 'get' || newScene === 'status') {
      const current = profileMemory.getCurrentScene(activeProfileId) || '(설정된 동적 씬 없음 - 기본 프로파일 시나리오 적용 중)';
      return {
        output: `🎬 [현재 씬 상태 (${activeProfileId})]\n${current}\n\n👉 씬 변경: /scene <새로운 상황 설명>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    profileMemory.updateCurrentScene(activeProfileId, newScene);
    return {
      output: `🎬 [${activeProfileId}]의 현재 씬 상황이 업데이트되었습니다:\n"${newScene}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const personaHandler: SlashCommandHandler = {
  name: 'persona',
  description: '프로파일 및 플랜 레거시 브릿지 (/persona [plan|list|<id>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || '').toLowerCase();
    const runner = ctx.runner;
    const session = ctx.session;

    if (sub === 'plan') {
      return runner.handleSlashCommand(session, '/plan');
    }
    if (sub === 'list') {
      return runner.handleSlashCommand(session, '/profile list');
    }
    if (args.length > 0) {
      return runner.handleSlashCommand(session, `/profile ${args[0]}`);
    }
    return {
      output: `ℹ️ '/persona'는 최신 v2 아키텍처에서 '/profile' 및 '/plan'으로 통합되었습니다.\n• 프로파일 목록: /profile list\n• 프로파일 전환: /profile <id>\n• 계획 모드 토글: /plan`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

