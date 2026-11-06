// src/commands/skill.ts
// Skill & Tool Ecosystem Slash Commands: /skills, /skill-install, /skill-uninstall

import FlagParser from '../core/utils/flag-parser';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const skillsHandler: SlashCommandHandler = {
  name: 'skills',
  aliases: ['skill-install', 'skill-uninstall'],
  description: '표준 스킬 생태계 조회 및 원격 스킬 다운로드/설치/삭제 (/skills [install|uninstall])',
  category: 'tools',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const skillLoader = require('../core/skills/skill-loader');
    const skillInstaller = require('../core/skills/skill-installer');
    const session = ctx.session;

    if (rawCmd === '/skill-install' || (rawCmd === '/skills' && args[0]?.toLowerCase() === 'install')) {
      const rawArgs = rawCmd === '/skill-install' ? args : args.slice(1);
      const parsed = FlagParser.parse(rawArgs.join(' '), {
        aliasMap: { g: 'global', p: 'project', l: 'local' },
        booleanFlags: ['global', 'project', 'local'],
      });

      const source = parsed.args[0];

      if (!source) {
        return {
          output: `=== 📥 Brain 표준 스킬 다운로드 및 설치 안내 ===\n` +
            `사용법: /skills install <URL또는경로> [options]\n` +
            `       /skill-install <URL또는경로> [-g|--global]\n\n` +
            `옵션:\n` +
            `  -g, --global   사용자 홈 디렉터리(~/.brain/skills/)에 글로벌 설치\n` +
            `  -p, --project  프로젝트 내장 디렉터리(skills/)에 설치\n` +
            `  -l, --local    현재 워크스페이스(.brain/skills/)에 설치 (기본값)\n` +
            `  --name <이름>  스킬 이름 강제 지정\n\n` +
            `예시:\n` +
            `  /skills install https://raw.githubusercontent.com/owner/repo/main/skills/docker/SKILL.md\n` +
            `  /skill-install https://github.com/owner/repo/blob/main/skills/docker/SKILL.md -g`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      let scope = 'local';
      if (parsed.flags.global) scope = 'global';
      else if (parsed.flags.project) scope = 'project';
      else if (parsed.flags.local) scope = 'local';
      else if (typeof parsed.flags.scope === 'string') scope = parsed.flags.scope;

      const customName = parsed.flags.name || null;

      try {
        const res = await skillInstaller.install(source, { scope: scope as any, name: customName });
        const tools = res.metadata.tools?.length > 0 ? `\n• 필요 도구: [${res.metadata.tools.join(', ')}]` : '';
        return {
          output: `🎉 [스킬 설치 완료] 표준 스킬 '${res.skillName}'이(가) 성공적으로 설치되었습니다!\n` +
            `• 버전: ${res.metadata.version || '1.0.0'}\n` +
            `• 설명: ${res.metadata.description || '(없음)'}${tools}\n` +
            `• 경로: ${res.filePath}\n` +
            `• 스코프: ${res.scope}\n\n` +
            `💡 팁: 재부팅 없이 즉시 가동 준비 완료되었습니다! [skill:${res.skillName}] 태그나 자연어로 바로 요청해보세요.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ 스킬 설치 실패: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (rawCmd === '/skill-uninstall' || (rawCmd === '/skills' && (args[0]?.toLowerCase() === 'uninstall' || args[0]?.toLowerCase() === 'remove'))) {
      const rawArgs = rawCmd === '/skill-uninstall' ? args : args.slice(1);
      const targetName = rawArgs[0];
      if (!targetName) {
        return {
          output: `사용법: /skills uninstall <스킬이름> (또는 /skill-uninstall <스킬이름>)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const res = skillInstaller.uninstall(targetName, { scope: 'all' });
      if (res.success) {
        return {
          output: `🗑️ [스킬 삭제 완료] 스킬 '${targetName}'이(가) 안전하게 제거되었습니다.\n• 삭제 위치: ${res.removed.join(', ')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ ${res.message || '스킬 삭제에 실패했습니다.'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    const standardSkills = skillLoader.listSkills();
    const standardSkillList = standardSkills.map((s: any) => {
      const tools = s.tools?.length > 0 ? ` [필요 도구: ${s.tools.join(', ')}]` : '';
      return `  • 📦 ${s.name} (v${s.version}): ${s.description}${tools}`;
    }).join('\n');

    const skillbook = require('../agent-tools');
    const coreTools = skillbook.listSkills ? skillbook.listSkills() : [];
    const activeSkills = session.context?.skills || [];
    const toolList = coreTools.map((s: any) => {
      const isActive = activeSkills.includes(s.name);
      const marker = isActive ? '🟢' : '⚪';
      const funcs = (s.functions || []).map((f: any) => f.name).join(', ');
      return `  ${marker} ${s.name}: ${s.description}\n     └ 함수: [${funcs}]`;
    }).join('\n');

    return {
      output: `=== 📦 Brain 표준 Skill 생태계 (Antigravity & Claude Code 호환) ===\n` +
        `표준 스킬 디렉터리: skills/<name>/SKILL.md\n\n` +
        `${standardSkillList}\n\n` +
        `=== 🛠️ Core Atomic Tools (원자적 손발 도구) ===\n` +
        `활성 프로파일 [${session.profile?.profileId || 'developer'}] 바인딩 도구: [${activeSkills.join(', ')}]\n\n` +
        `${toolList}\n\n` +
        `💡 팁:\n` +
        `  • 스킬 다운로드/설치: /skills install <url> (예: /skill-install <url> [-g])\n` +
        `  • 스킬 삭제: /skills uninstall <이름>\n` +
        `  • 자연어로 요청하거나 [skill:이름] 태그로 원하는 스킬을 즉시 Zero-Turn 가동할 수 있습니다.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

