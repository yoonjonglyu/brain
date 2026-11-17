// src/commands/skill.ts
// Skill & Tool Ecosystem Slash Commands: /skills, /skill-install, /skill-uninstall

import FlagParser from '../core/utils/flag-parser.js';
import skillLoader from '../core/skills/skill-loader.js';
import skillInstaller from '../core/skills/skill-installer.js';
import skillbook from '../agent-tools/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const skillsHandler: SlashCommandHandler = {
  name: 'skills',
  aliases: ['skill-install', 'skill-uninstall'],
  description: '표준 스킬 생태계 조회 및 원격 스킬 다운로드/설치/삭제 (/skills [install|uninstall])',
  category: 'tools',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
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
            `  -g, --global   사용자 홈 디렉터리(~/.brain/skills/)에 글로벌 설치 (기본값)\n` +
            `  -p, --project  프로젝트 내장 디렉터리(skills/)에 설치\n` +
            `  -l, --local    현재 전역 런타임 스코프(~/.brain/skills/)에 설치\n` +
            `  --name <이름>  스킬 이름 강제 지정\n\n` +
            `예시:\n` +
            `  /skills install https://raw.githubusercontent.com/owner/repo/main/skills/docker/SKILL.md\n` +
            `  /skill-install https://github.com/owner/repo/blob/main/skills/docker/SKILL.md -g`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      let scope = 'global';
      if (parsed.flags.global) scope = 'global';
      else if (parsed.flags.project) scope = 'project';
      else if (parsed.flags.local) scope = 'local';
      else if (typeof parsed.flags.scope === 'string') scope = parsed.flags.scope;

      const customName = parsed.flags.name || null;

      try {
        const res = await skillInstaller.install(source, { scope: scope as any, name: customName });
        const tools = res.metadata?.tools && res.metadata.tools.length > 0 ? `\n• 필요 도구: [${res.metadata.tools.join(', ')}]` : '';
        return {
          output: `🎉 [스킬 설치 완료 / Skill Installed] Skill '${res.skillName}' installed successfully!\n` +
            `• Version: ${res.metadata.version || '1.0.0'}\n` +
            `• Description: ${res.metadata.description || 'None'}${tools}\n` +
            `• File Path: ${res.filePath}\n` +
            `• Scope: ${res.scope}\n\n` +
            `💡 Tip: Ready to use immediately without restarting! Invoke with [skill:${res.skillName}] or natural language.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Skill installation failed: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (rawCmd === '/skill-uninstall' || (rawCmd === '/skills' && (args[0]?.toLowerCase() === 'uninstall' || args[0]?.toLowerCase() === 'remove'))) {
      const rawArgs = rawCmd === '/skill-uninstall' ? args : args.slice(1);
      const targetName = rawArgs[0];
      if (!targetName) {
        return {
          output: `Usage: /skills uninstall <skill-name> (or /skill-uninstall <skill-name>)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const res = skillInstaller.uninstall(targetName, { scope: 'all' });
      if (res.success) {
        return {
          output: `🗑️ [스킬 삭제 완료 / Skill Removed] Skill '${targetName}' safely uninstalled.\n• Removed from: ${res.removed.join(', ')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ ${res.message || 'Failed to uninstall skill.'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    const standardSkills = skillLoader.listSkills();
    const standardSkillList = standardSkills.map((s: any) => {
      const tools = s.tools?.length > 0 ? ` [필요 도구: ${s.tools.join(', ')}]` : '';
      return `  • 📦 ${s.name} (v${s.version}): ${s.description}${tools}`;
    }).join('\n');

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
