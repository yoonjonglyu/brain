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
  description: 'Explore standard skill ecosystem and install/uninstall remote skills (/skills [install|uninstall])',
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
          output: `=== 📥 Brain Standard Skill Download & Installation Guide ===\n` +
            `Usage: /skills install <URL or path> [options]\n` +
            `       /skill-install <URL or path> [-g|--global]\n\n` +
            `Options:\n` +
            `  -g, --global   Install globally to user home directory (~/.brain/skills/) (default)\n` +
            `  -p, --project  Install to project built-in directory (skills/)\n` +
            `  -l, --local    Install to current global runtime scope (~/.brain/skills/)\n` +
            `  --name <name>  Override skill name\n\n` +
            `Examples:\n` +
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
        const tools = res.metadata?.tools && res.metadata.tools.length > 0 ? `\n• Required Tools: [${res.metadata.tools.join(', ')}]` : '';
        return {
          output: `🎉 [Skill Installed] Skill '${res.skillName}' installed successfully!\n` +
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
          output: `🗑️ [Skill Removed] Skill '${targetName}' safely uninstalled.\n• Removed from: ${res.removed.join(', ')}`,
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
      const tools = s.tools?.length > 0 ? ` [Required Tools: ${s.tools.join(', ')}]` : '';
      return `  • 📦 ${s.name} (v${s.version}): ${s.description}${tools}`;
    }).join('\n');

    const coreTools = skillbook.listSkills ? skillbook.listSkills() : [];
    const activeSkills = session.context?.skills || [];
    const toolList = coreTools.map((s: any) => {
      const isActive = activeSkills.includes(s.name);
      const marker = isActive ? '🟢' : '⚪';
      const funcs = (s.functions || []).map((f: any) => f.name).join(', ');
      return `  ${marker} ${s.name}: ${s.description}\n     └ Functions: [${funcs}]`;
    }).join('\n');

    return {
      output: `=== 📦 Brain Standard Skill Ecosystem (Antigravity & Claude Code Compatible) ===\n` +
        `Standard skill directory: skills/<name>/SKILL.md\n\n` +
        `${standardSkillList}\n\n` +
        `=== 🛠️ Core Atomic Tools ===\n` +
        `Active profile [${session.profile?.profileId || 'developer'}] bound tools: [${activeSkills.join(', ')}]\n\n` +
        `${toolList}\n\n` +
        `💡 Tips:\n` +
        `  • Download/install skill: /skills install <url> (e.g., /skill-install <url> [-g])\n` +
        `  • Uninstall skill: /skills uninstall <name>\n` +
        `  • Invoke any skill via natural language or the [skill:name] tag with Zero-Turn activation.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
