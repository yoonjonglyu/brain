// src/plugins/loader.ts

import fs from 'fs';
import path from 'path';
import logger from '../infra/log';
import commandRegistry from '../commands';
import { defaultToolPipeline } from '../core/middleware';
import type { PluginManifest } from './manifest';

export class PluginLoader {
  private _loadedPlugins = new Map<string, PluginManifest>();

  async loadFromDirectory(pluginDir: string): Promise<PluginManifest | null> {
    if (!fs.existsSync(pluginDir)) return null;

    const manifestPath = path.join(pluginDir, 'plugin.json');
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

    let codeExport: any = {};
    if (fs.existsSync(entryPathTs) || fs.existsSync(entryPathJs)) {
      try {
        const mod = require(pluginDir);
        codeExport = mod.default || mod;
      } catch (err: any) {
        logger.error(`[PluginLoader] Failed to require plugin at ${pluginDir}: ${err.message}`);
      }
    }

    const plugin: PluginManifest = {
      name: manifestData.name || codeExport.name || path.basename(pluginDir),
      version: manifestData.version || codeExport.version || '1.0.0',
      description: manifestData.description || codeExport.description || '',
      commands: codeExport.commands || [],
      tools: codeExport.tools || [],
      middlewares: codeExport.middlewares || [],
      onLoad: codeExport.onLoad,
      onUnload: codeExport.onUnload,
    };

    return this.registerPlugin(plugin);
  }

  async loadFromNpmPackage(packageName: string): Promise<PluginManifest | null> {
    try {
      const mod = require(packageName);
      const plugin: PluginManifest = mod.default || mod;
      if (!plugin.name) plugin.name = packageName;
      return this.registerPlugin(plugin);
    } catch (err: any) {
      logger.error(`[PluginLoader] Failed to load npm plugin [${packageName}]: ${err.message}`);
      return null;
    }
  }

  async registerPlugin(plugin: PluginManifest): Promise<PluginManifest> {
    // 1. Slash Commands 등록
    if (Array.isArray(plugin.commands)) {
      for (const cmd of plugin.commands) {
        commandRegistry.register(cmd, true);
      }
    }

    // 2. Middleware 등록
    if (Array.isArray(plugin.middlewares)) {
      for (const mw of plugin.middlewares) {
        defaultToolPipeline.use(mw);
      }
    }

    // 3. Lifecycle hook
    if (typeof plugin.onLoad === 'function') {
      await plugin.onLoad({ commandRegistry, defaultToolPipeline });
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

    if (typeof plugin.onUnload === 'function') {
      await plugin.onUnload({ commandRegistry, defaultToolPipeline });
    }

    this._loadedPlugins.delete(pluginName);
    return true;
  }
}

export const pluginLoader = new PluginLoader();
export default pluginLoader;

