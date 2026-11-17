// src/plugins/loader.ts

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import logger from '../infra/log/index.js';
import commandRegistry from '../commands/index.js';
import { defaultToolPipeline } from '../core/middleware/index.js';
import agentTools, {
  kernelToolRegistry,
  registerToolModule,
  unregisterToolModule,
} from '../agent-tools/index.js';
import type { PluginManifest } from './manifest.js';

export class PluginLoader {
  private _loadedPlugins = new Map<string, PluginManifest>();

  async loadFromDirectory(pluginDir: string): Promise<PluginManifest | null> {
    if (!fs.existsSync(pluginDir)) return null;

    const manifestPath = path.join(pluginDir, 'plugin.json');
    const skillManifestPath = path.join(pluginDir, 'skill.json');
    const entryPathTs = path.join(pluginDir, 'index.ts');
    const entryPathJs = path.join(pluginDir, 'index.js');

    let manifestData: Partial<PluginManifest> = {};
    if (fs.existsSync(manifestPath)) {
      try {
        manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch (err: any) {
        logger.error(`[PluginLoader] Invalid plugin.json in ${pluginDir}: ${err.message}`);
        return null;
      }
    }

    let skillJsonData: any = null;
    if (fs.existsSync(skillManifestPath)) {
      try {
        skillJsonData = JSON.parse(fs.readFileSync(skillManifestPath, 'utf8'));
      } catch (err: any) {
        logger.error(`[PluginLoader] Invalid skill.json in ${pluginDir}: ${err.message}`);
        return null;
      }
    }

    let codeExport: any = {};
    if (fs.existsSync(entryPathTs) || fs.existsSync(entryPathJs)) {
      try {
        const entryFile = fs.existsSync(entryPathTs) ? entryPathTs : entryPathJs;
        const mod = await import(pathToFileURL(entryFile).href);
        codeExport = mod.default || mod;
      } catch (err: any) {
        logger.error(`[PluginLoader] Failed to import plugin at ${pluginDir}: ${err.message}`);
      }
    }

    let tools = Array.isArray(codeExport.tools) ? codeExport.tools : [];
    if (tools.length === 0 && skillJsonData && Array.isArray(skillJsonData.functions)) {
      const execTarget = codeExport.execute || codeExport;
      tools = [
        {
          name: skillJsonData.name || manifestData.name || path.basename(pluginDir),
          version: skillJsonData.version || manifestData.version || '1.0.0',
          description: skillJsonData.description || manifestData.description || '',
          category: skillJsonData.category || 'plugin',
          invocationMode: skillJsonData.invocationMode || codeExport.invocationMode,
          functions: skillJsonData.functions,
          execute: execTarget,
        },
      ];
    }

    const plugin: PluginManifest = {
      name: manifestData.name || codeExport.name || skillJsonData?.name || path.basename(pluginDir),
      version: manifestData.version || codeExport.version || skillJsonData?.version || '1.0.0',
      description: manifestData.description || codeExport.description || skillJsonData?.description || '',
      commands: codeExport.commands || [],
      tools,
      middlewares: codeExport.middlewares || [],
      onLoad: codeExport.onLoad,
      onUnload: codeExport.onUnload,
    };

    return this.registerPlugin(plugin);
  }

  async loadFromNpmPackage(packageName: string): Promise<PluginManifest | null> {
    try {
      const mod = await import(packageName);
      const plugin: PluginManifest = mod.default || mod;
      if (!plugin.name) plugin.name = packageName;
      return this.registerPlugin(plugin);
    } catch (err: any) {
      logger.error(`[PluginLoader] Failed to load npm plugin [${packageName}]: ${err.message}`);
      return null;
    }
  }

  async registerPlugin(plugin: PluginManifest): Promise<PluginManifest> {
    // 1. Register Slash Commands
    if (Array.isArray(plugin.commands)) {
      for (const cmd of plugin.commands) {
        commandRegistry.register(cmd, true);
      }
    }

    // 2. Register Agent Tools (synchronize agentTools facade & kernelToolRegistry)
    if (Array.isArray(plugin.tools)) {
      for (const tool of plugin.tools) {
        if (!tool || !tool.name || !tool.execute) continue;
        registerToolModule({
          name: tool.name,
          manifest: {
            name: tool.name,
            version: tool.version || plugin.version,
            description: tool.description || '',
            category: tool.category || 'plugin',
            invocationMode: tool.invocationMode || 'object',
            functions: tool.functions || [],
          },
          execute: tool.execute,
          aliases: tool.aliases,
          argAliases: tool.argAliases,
          invocationMode: tool.invocationMode || 'object',
        });
      }
    }

    // 3. Register Middleware
    if (Array.isArray(plugin.middlewares)) {
      for (const mw of plugin.middlewares) {
        defaultToolPipeline.use(mw);
      }
    }

    // 4. Lifecycle hook
    if (typeof plugin.onLoad === 'function') {
      await plugin.onLoad({ commandRegistry, defaultToolPipeline, agentTools, kernelToolRegistry });
    }

    this._loadedPlugins.set(plugin.name, plugin);
    logger.info(`[PluginLoader] Plugin '${plugin.name}' (v${plugin.version}) loaded successfully.`);
    return plugin;
  }

  getLoadedPlugins(): PluginManifest[] {
    return Array.from(this._loadedPlugins.values());
  }

  async unloadPlugin(pluginName: string): Promise<boolean> {
    const plugin = this._loadedPlugins.get(pluginName);
    if (!plugin) return false;

    if (Array.isArray(plugin.commands)) {
      for (const cmd of plugin.commands) {
        commandRegistry.unregister(cmd.name);
      }
    }

    if (Array.isArray(plugin.tools)) {
      for (const tool of plugin.tools) {
        if (tool?.name) {
          unregisterToolModule(tool.name);
        }
      }
    }

    if (typeof plugin.onUnload === 'function') {
      await plugin.onUnload({ commandRegistry, defaultToolPipeline, agentTools, kernelToolRegistry });
    }

    this._loadedPlugins.delete(pluginName);
    return true;
  }
}

export const pluginLoader = new PluginLoader();
export default pluginLoader;
