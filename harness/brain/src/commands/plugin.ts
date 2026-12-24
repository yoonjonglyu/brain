// src/commands/plugin.ts
// Runtime Plugin Management, Official Catalog Installer & Scaffolding Slash Command

import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths.js';
import pathGuard from '../guards/path-guard.js';
import pluginLoader, {
  OFFICIAL_PLUGIN_CATALOG,
  listOfficialPluginCatalog,
  installBundledPlugin,
  uninstallBundledPlugin,
} from '../plugins/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const pluginHandler: SlashCommandHandler = {
  name: 'plugin',
  aliases: ['plugins'],
  description: 'Manage, install official, and scaffold runtime plugins (/plugin [list|catalog|install|uninstall|create|load|reload|unload])',
  category: 'plugin',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();
    const pluginsRoot = path.join(PATHS.userHome, 'plugins');

    if (sub === 'catalog' || sub === 'available' || sub === 'store') {
      const loadedNames = new Set(pluginLoader.getPluginDetails().map((p) => p.name));
      const catalog = listOfficialPluginCatalog(pluginsRoot);
      const lines = [`=== 📦 Official Brain Plugin Catalog (${catalog.length} plugins) ===`];
      for (const item of catalog) {
        const badge = loadedNames.has(item.name) ? '🟢 loaded' : item.installed ? '🟡 installed' : item.available ? '⚪ available' : '🔴 missing-src';
        lines.push(`  • ${item.name} [${item.category}] (${badge}) — ${item.description}`);
      }
      lines.push('\n💡 Install one: /plugin install <name>  |  Install all: /plugin install all');
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'install' || sub === 'add') {
      const target = (args[1] || '').trim().toLowerCase();
      const force = args.includes('--force') || args.includes('-f');
      if (!target) {
        return {
          output: 'Usage: /plugin install <plugin-name | all> [--force]\nRun /plugin catalog to view official plugins.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const targets = target === 'all' ? OFFICIAL_PLUGIN_CATALOG.map((p) => p.name) : [target];
      const lines: string[] = [];
      let okCount = 0;
      for (const name of targets) {
        const res = installBundledPlugin(name, { targetRoot: pluginsRoot, force });
        if (!res.success || !res.installDir) {
          lines.push(`  • ❌ ${name}: ${res.error}`);
          continue;
        }
        const loaded = await pluginLoader.loadFromDirectory(res.installDir);
        if (loaded) {
          okCount++;
          const statusNote = res.alreadyInstalled ? 'already installed, reloaded' : 'installed & loaded';
          lines.push(`  • ✅ ${loaded.name} (v${loaded.version}) — ${statusNote} (tools: [${(loaded.tools || []).map((t) => t.name).join(', ')}])`);
        } else {
          const err = pluginLoader.getLastErrors().slice(-1)[0]?.error || 'Load failed';
          lines.push(`  • ⚠️ ${name}: installed at ${res.installDir} but failed to load (${err})`);
        }
      }
      return {
        output: `📦 [Plugin Installer] ${okCount}/${targets.length} plugin(s) ready:\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'uninstall' || sub === 'delete') {
      const target = (args[1] || '').trim();
      if (!target) {
        return { output: 'Usage: /plugin uninstall <plugin-name>', stats: { apiCalls: 0, tokens: 0 } };
      }
      await pluginLoader.unloadPlugin(target);
      const removed = uninstallBundledPlugin(target, pluginsRoot);
      return {
        output: removed.removed
          ? `🗑️ [Plugin Uninstalled] '${target}' unloaded and removed from ${removed.dir}.`
          : `❌ Plugin directory '${target}' was not found under ${pluginsRoot}.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'create' || sub === 'scaffold' || sub === 'new') {
      const name = args[1];
      if (!name) {
        return {
          output: 'Usage: /plugin create <kebab-name> [description...]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const description = args.slice(2).join(' ').trim() || undefined;
      const res = pluginLoader.scaffoldPlugin(name, { description });
      if (!res.success || !res.pluginDir) {
        return {
          output: `❌ Failed to scaffold plugin '${name}': ${res.error}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const loaded = await pluginLoader.loadFromDirectory(res.pluginDir);
      return {
        output:
          `🎉 [Plugin Scaffolded] '${res.pluginName}' created at ${res.pluginDir}\n` +
          `• Files: ${(res.files || []).map((f) => path.basename(f)).join(', ')}\n` +
          `• Loaded Status: ${loaded ? `Active (v${loaded.version}, tools: [${(loaded.tools || []).map((t) => t.name).join(', ')}])` : 'Created on disk (load failed — check logs)'}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'load') {
      const target = args[1];
      if (!target) {
        return {
          output: 'Usage: /plugin load <plugin-name | directory-path>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      let targetDir = path.join(pluginsRoot, target);
      if (fs.existsSync(target) && (target.includes('/') || target.includes('\\') || target.startsWith('.'))) {
        targetDir = pathGuard.assertPathSafe(target);
      }
      if (!fs.existsSync(targetDir)) {
        return {
          output: `❌ Plugin directory not found: ${targetDir}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const loaded = await pluginLoader.loadFromDirectory(targetDir);
      if (!loaded) {
        const latestErr = pluginLoader.getLastErrors().slice(-1)[0]?.error || 'Unknown import/manifest error';
        return {
          output: `❌ Failed to load plugin from '${targetDir}': ${latestErr}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output:
          `✅ [Plugin Loaded] '${loaded.name}' (v${loaded.version})\n` +
          `• Tools: [${(loaded.tools || []).map((t) => t.name).join(', ') || 'none'}]\n` +
          `• Commands: [${(loaded.commands || []).map((c) => `/${c.name}`).join(', ') || 'none'}]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reload') {
      const target = args[1];
      if (target) {
        const reloaded = await pluginLoader.reloadPlugin(target, pluginsRoot);
        if (!reloaded) {
          const latestErr = pluginLoader.getLastErrors().slice(-1)[0]?.error || 'Plugin not found or failed to reload';
          return {
            output: `❌ Failed to reload plugin '${target}': ${latestErr}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        return {
          output: `🔄 [Plugin Reloaded] '${reloaded.name}' (v${reloaded.version})`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const res = await pluginLoader.reloadAllFromDirectory(pluginsRoot);
      const errDetails = res.failed.length > 0
        ? `\n⚠️ Failed: [${res.failed.join(', ')}]\n` +
          pluginLoader.getLastErrors().slice(-res.failed.length).map((e) => `  • ${e.source}: ${e.error}`).join('\n')
        : '';
      return {
        output: `🔄 [Plugins Reloaded] Loaded ${res.loaded.length} plugin(s) from ${pluginsRoot}${errDetails}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'unload' || sub === 'remove') {
      const target = args[1];
      if (!target) {
        return {
          output: 'Usage: /plugin unload <plugin-name>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const removed = await pluginLoader.unloadPlugin(target);
      return {
        output: removed
          ? `🗑️ [Plugin Unloaded] '${target}' unloaded cleanly (commands, tools, and middlewares removed).`
          : `❌ Plugin '${target}' is not currently loaded.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Default: list
    const details = pluginLoader.getPluginDetails();
    const diskDirs = fs.existsSync(pluginsRoot)
      ? fs.readdirSync(pluginsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
      : [];
    const unloadedDirs = diskDirs.filter((d) => !details.some((p) => p.name === d));
    const errors = pluginLoader.getLastErrors();

    const lines = [`=== 🔌 Brain Plugin System (loaded: ${details.length}) ===`, `Plugins directory: ${pluginsRoot}`];
    if (details.length === 0) {
      lines.push('⚪ No plugins currently loaded.');
    } else {
      for (const p of details) {
        lines.push(
          `  • 🟢 ${p.name} (v${p.version}) [${p.sourceType}] - ${p.description || 'No description'}\n` +
          `     └ Tools: [${p.toolNames.join(', ') || 'none'}] | Commands: [${p.commandNames.map((c) => `/${c}`).join(', ') || 'none'}] | Middlewares: ${p.middlewareCount}`
        );
      }
    }
    if (unloadedDirs.length > 0) {
      lines.push(`\n📁 Unloaded folders in plugins dir: [${unloadedDirs.join(', ')}] (run /plugin load <name>)`);
    }
    if (errors.length > 0) {
      lines.push(`\n⚠️ Recent Load Errors:`);
      for (const e of errors.slice(-5)) {
        lines.push(`  • ${e.source}: ${e.error}`);
      }
    }
    lines.push('\n💡 Usage: /plugin [list | catalog | install <name|all> | uninstall <name> | create <name> [desc] | load <name|dir> | reload [name] | unload <name>]');

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
export default pluginHandler;
