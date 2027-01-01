// src/commands/skill.ts
// Skill & Tool Ecosystem Slash Commands: /skills, /skill-install, /skill-uninstall

import { t } from '../infra/i18n/index.js';
import FlagParser from '../infra/flag-parser.js';
import skillLoader from '../core/skills/skill-loader.js';
import skillInstaller from '../core/skills/skill-installer.js';
import { listModifiedBundledSkills } from '../core/skills/skill-diff.js';
import skillbook from '../agent-tools/index.js';
import { createSkillAsync, validateSkillAsync } from '../agent-tools/skill/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const skillsHandler: SlashCommandHandler = {
  name: 'skills',
  descriptionKo: "스킬 탐색·작성·검증 및 설치",
  menu: {"description": "Explore, validate and install skills", "args": {"description": "Skills subcommand", "required": false}},
  aliases: ['skill-install', 'skill-uninstall'],
  description: 'Explore, create, validate, show, diff, and install/uninstall skills (/skills [show|create|validate|install|uninstall|list-modified])',
  category: 'tools',
  usage: '[show|create|validate|install|uninstall|list-modified]',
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
          output: `${t('cmd.skill.installHeader')}\n` +
            `Usage: /skills install <URL or path> [options]\n` +
            `       /skill-install <URL or path> [-g|--global]\n\n` +
            `Options:\n` +
            `  -g, --global   Install to user home (~/.brain/skills/) (default)\n` +
            `  -p, --project  Install to project built-in directory (skills/)\n` +
            `  -l, --local    Same as --global in normal runs (~/.brain/skills/; sandboxed in tests)\n` +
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
          output: `${t('cmd.skill.installed', { name: res.skillName })}\n` +
            `• Version: ${res.metadata.version || '1.0.0'}\n` +
            `• Description: ${res.metadata.description || 'None'}${tools}\n` +
            `• File Path: ${res.filePath}\n` +
            `• Scope: ${res.scope}\n\n` +
            t('cmd.skill.installTip', { name: res.skillName }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: t('cmd.skill.installFail', { error: err.message }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (rawCmd === '/skill-uninstall' || (rawCmd === '/skills' && (args[0]?.toLowerCase() === 'uninstall' || args[0]?.toLowerCase() === 'remove'))) {
      const rawArgs = rawCmd === '/skill-uninstall' ? args : args.slice(1);
      const targetName = rawArgs[0];
      if (!targetName) {
        return {
          output: t('cmd.skill.uninstallUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const res = skillInstaller.uninstall(targetName, { scope: 'all' });
      if (res.success) {
        return {
          output: t('cmd.skill.uninstalled', { name: targetName, paths: res.removed.join(', ') }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ ${res.message || 'Failed to uninstall skill.'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    const subCmd = args[0]?.toLowerCase();
    if (rawCmd === '/skills' && (subCmd === 'list-modified' || subCmd === 'modified' || subCmd === 'diff')) {
      const diffs = listModifiedBundledSkills();
      if (diffs.length === 0) {
        return {
          output: t('cmd.skill.noUserSkills'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const modified = diffs.filter((d) => d.status === 'modified');
      const userOnly = diffs.filter((d) => d.status === 'user-only');
      const identical = diffs.filter((d) => d.status === 'identical');
      const lines = [
        t('cmd.skill.diffHeader', { count: diffs.length }),
        `• Modified bundled : ${modified.length}`,
        `• User-only custom : ${userOnly.length}`,
        `• Identical bundled: ${identical.length}`,
      ];
      if (modified.length > 0) {
        lines.push('', 'Modified (preserved on update):');
        for (const d of modified) {
          lines.push(`  ~ ${d.name} (user ${d.userHash} vs bundled ${d.bundledHash})`);
        }
      }
      if (userOnly.length > 0) {
        lines.push('', 'User-only custom:');
        for (const d of userOnly) {
          lines.push(`  + ${d.name} (${d.userHash})`);
        }
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (rawCmd === '/skills' && subCmd === 'show') {
      const targetName = args[1];
      if (!targetName) {
        return { output: t('cmd.skill.showUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      skillLoader.ensureFresh();
      const skill = skillLoader.getSkill(targetName);
      if (!skill) {
        return { output: t('cmd.skill.notFound', { name: targetName }), stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output:
          `${t('cmd.skill.showHeader', { name: skill.name, ver: skill.version })}\n` +
          `• Description: ${skill.description}\n` +
          `• Tools: [${(skill.tools || []).join(', ')}]\n` +
          `• Tags: [${(skill.tags || []).join(', ')}]\n` +
          `• Scripts: [${(skill.scripts || []).join(', ') || 'none'}]\n` +
          `• References: [${(skill.references || []).join(', ') || 'none'}]\n` +
          `• File: ${skill.filePath}\n\n` +
          `${skill.instructions}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/skills' && subCmd === 'validate') {
      const targetName = args[1];
      if (targetName) {
        const vRes = await validateSkillAsync(targetName);
        if (!vRes.skillName) {
          return { output: `❌ ${vRes.error}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        return {
          output:
            `${vRes.success ? '✅' : '❌'} [Skill Validation] '${vRes.skillName}' (${vRes.filePath})\n` +
            `• Errors: ${vRes.errors?.length ? vRes.errors.join('; ') : 'None'}\n` +
            `• Warnings: ${vRes.warnings?.length ? vRes.warnings.join('; ') : 'None'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      skillLoader.ensureFresh();
      const all = skillLoader.listSkills();
      let passed = 0;
      const lines: string[] = [];
      for (const s of all) {
        const vRes = await validateSkillAsync(s.name);
        if (vRes.success) passed++;
        const warnText = vRes.warnings?.length ? ` (warnings: ${vRes.warnings.join('; ')})` : '';
        const errText = vRes.errors?.length ? ` (errors: ${vRes.errors.join('; ')})` : '';
        lines.push(`  ${vRes.success ? '✅' : '❌'} ${s.name} v${s.version}${errText}${warnText}`);
      }
      return {
        output: `${t('cmd.skill.valSummary', { passed, total: all.length })}\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (rawCmd === '/skills' && subCmd === 'create') {
      const rawSpec = ctx.rawInput.replace(/^\/skills\s+create\b/i, '').trim();
      const parts = rawSpec.split('|').map((p) => p.trim());
      if (parts.length < 3 || !parts[0] || !parts[2]) {
        return {
          output: t('cmd.skill.createUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const [name, description, ...instrParts] = parts;
      const created = await createSkillAsync(name, description, instrParts.join(' | '), ['file', 'shell', 'editor'], [name], 'local', false);
      return {
        output: created.success
          ? t('cmd.skill.created', { name: created.skillName, path: created.filePath })
          : t('cmd.skill.createFail', { error: created.error }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    skillLoader.ensureFresh();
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
      output: `${t('cmd.skill.catalogHeader')}\n` +
        `Standard skill directory: skills/<name>/SKILL.md\n\n` +
        `${standardSkillList}\n\n` +
        `${t('cmd.skill.toolsHeader')}\n` +
        `${t('cmd.skill.boundTools', { profile: session.profile?.profileId || 'developer', tools: activeSkills.join(', ') })}\n\n` +
        `${toolList}\n\n` +
        `${t('cmd.skill.tipsHeader')}\n` +
        `  • Inspect / validate / diff: /skills show <name> | /skills validate [name] | /skills list-modified\n` +
        `  • Create skill: /skills create <name> | <description> | <instructions>\n` +
        `  • Download/install skill: /skills install <url> (e.g., /skill-install <url> [-g])\n` +
        `  • Uninstall skill: /skills uninstall <name>\n` +
        `  • Invoke any skill on demand with [skill:name] or let the model load it via skill.getSkillAsync.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
