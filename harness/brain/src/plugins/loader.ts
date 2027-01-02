// src/plugins/loader.ts

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import logger from '../infra/log/index.js';
import PATHS from '../infra/paths.js';
import config from '../infra/config/index.js';
import { verifyPluginDirIntegrity } from '../guards/integrity-lock.js';
import { ensureDir, writeTextAtomic } from '../infra/fs-utils.js';
import { kernelCommandRegistry as commandRegistry } from '../kernel/command-registry.js';
import { defaultToolPipeline } from '../core/middleware/index.js';
import agentTools, {
  kernelToolRegistry,
  registerToolModule,
  unregisterToolModule,
} from '../agent-tools/index.js';
import type { PluginManifest } from './manifest.js';

export interface PluginRuntimeMeta {
  sourceType: 'directory' | 'npm' | 'memory';
  sourceDir?: string;
  packageName?: string;
  loadedAt: string;
}

export interface PluginLoadError {
  source: string;
  error: string;
  timestamp: string;
}

export interface ScaffoldPluginOptions {
  description?: string;
  baseDir?: string;
  overwrite?: boolean;
}

export interface ScaffoldPluginResult {
  success: boolean;
  pluginName?: string;
  pluginDir?: string;
  files?: string[];
  error?: string;
}

export class PluginLoader {
  private _loadedPlugins = new Map<string, PluginManifest>();
  private _pluginMeta = new Map<string, PluginRuntimeMeta>();
  private _pluginHandles = new Map<
    string,
    {
      generation: number;
      ownerId: string;
      registeredCommands: string[];
      registeredTools: string[];
      registeredMiddlewares: any[];
    }
  >();
  private _generationSeq = 0;
  private _lastErrors: PluginLoadError[] = [];
  private _importSeq = 0;

  private _recordError(source: string, error: string): void {
    this._lastErrors.push({
      source,
      error,
      timestamp: new Date().toISOString(),
    });
    if (this._lastErrors.length > 20) {
      this._lastErrors.shift();
    }
  }

  getLastErrors(): PluginLoadError[] {
    return [...this._lastErrors];
  }

  clearErrors(): void {
    this._lastErrors = [];
  }

  private _resolveEntryFile(pluginDir: string): string | null {
    const entryTs = path.join(pluginDir, 'index.ts');
    const entryMjs = path.join(pluginDir, 'index.mjs');
    const entryJs = path.join(pluginDir, 'index.js');
    const isCompiledRuntime = import.meta.url.endsWith('.js');
    const candidates = isCompiledRuntime ? [entryMjs, entryJs, entryTs] : [entryTs, entryMjs, entryJs];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  private _evictRequireCache(pluginDir: string): void {
    try {
      const req = createRequire(import.meta.url || path.join(process.cwd(), 'package.json'));
      if (!req.cache) return;
      const prefix = path.resolve(pluginDir) + path.sep;
      for (const cachedKey of Object.keys(req.cache)) {
        if (cachedKey === pluginDir || cachedKey.startsWith(prefix)) {
          delete req.cache[cachedKey];
        }
      }
    } catch {}
  }

  async loadFromDirectory(pluginDir: string): Promise<PluginManifest | null> {
    if (!fs.existsSync(pluginDir)) return null;

    const resolvedDir = path.resolve(pluginDir);
    if (config.get('security.integrity.enforcePlugins', false) === true) {
      const check = verifyPluginDirIntegrity(resolvedDir);
      if (!check.ok) {
        const msg = `Integrity lock check blocked plugin ${resolvedDir}: ${check.reason}`;
        logger.error(`[PluginLoader] ${msg}`);
        this._recordError(resolvedDir, msg);
        return null;
      }
    }
    const manifestPath = path.join(resolvedDir, 'plugin.json');
    const skillManifestPath = path.join(resolvedDir, 'skill.json');

    let manifestData: Partial<PluginManifest> = {};
    if (fs.existsSync(manifestPath)) {
      try {
        manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch (err: any) {
        const msg = `Invalid plugin.json in ${resolvedDir}: ${err.message}`;
        logger.error(`[PluginLoader] ${msg}`);
        this._recordError(resolvedDir, msg);
        return null;
      }
    }

    let skillJsonData: any = null;
    if (fs.existsSync(skillManifestPath)) {
      try {
        skillJsonData = JSON.parse(fs.readFileSync(skillManifestPath, 'utf8'));
      } catch (err: any) {
        const msg = `Invalid skill.json in ${resolvedDir}: ${err.message}`;
        logger.error(`[PluginLoader] ${msg}`);
        this._recordError(resolvedDir, msg);
        return null;
      }
    }

    let codeExport: any = {};
    const entryFile = this._resolveEntryFile(resolvedDir);
    if (entryFile) {
      try {
        this._evictRequireCache(resolvedDir);
        const cacheBuster = `?t=${Date.now()}_${++this._importSeq}`;
        const mod = await import(`${pathToFileURL(entryFile).href}${cacheBuster}`);
        codeExport = mod.default || mod;
      } catch (err: any) {
        const msg = `Failed to import plugin at ${entryFile}: ${err.message}`;
        logger.error(`[PluginLoader] ${msg}`);
        this._recordError(resolvedDir, msg);
        return null;
      }
    }

    let tools = Array.isArray(codeExport.tools) ? codeExport.tools : [];
    if (tools.length === 0 && skillJsonData && Array.isArray(skillJsonData.functions)) {
      const execTarget = codeExport.execute || codeExport;
      tools = [
        {
          name: skillJsonData.name || manifestData.name || path.basename(resolvedDir),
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
      name: manifestData.name || codeExport.name || skillJsonData?.name || path.basename(resolvedDir),
      version: manifestData.version || codeExport.version || skillJsonData?.version || '1.0.0',
      description: manifestData.description || codeExport.description || skillJsonData?.description || '',
      commands: Array.isArray(codeExport.commands) ? codeExport.commands : [],
      tools,
      middlewares: Array.isArray(codeExport.middlewares) ? codeExport.middlewares : [],
      onLoad: codeExport.onLoad,
      onUnload: codeExport.onUnload,
    };

    return this.registerPlugin(plugin, {
      sourceType: 'directory',
      sourceDir: resolvedDir,
    });
  }

  async loadFromNpmPackage(packageName: string): Promise<PluginManifest | null> {
    try {
      const mod = await import(packageName);
      const plugin: PluginManifest = mod.default || mod;
      if (!plugin.name) plugin.name = packageName;
      return this.registerPlugin(plugin, {
        sourceType: 'npm',
        packageName,
      });
    } catch (err: any) {
      const msg = `Failed to load npm plugin [${packageName}]: ${err.message}`;
      logger.error(`[PluginLoader] ${msg}`);
      this._recordError(packageName, msg);
      return null;
    }
  }

  private _rollbackHandle(handle: {
    ownerId: string;
    registeredCommands: string[];
    registeredTools: string[];
    registeredMiddlewares: any[];
  }): void {
    for (let i = handle.registeredMiddlewares.length - 1; i >= 0; i--) {
      const mw = handle.registeredMiddlewares[i];
      try {
        defaultToolPipeline.remove(mw?.name || mw);
      } catch {}
    }
    for (let i = handle.registeredTools.length - 1; i >= 0; i--) {
      try {
        unregisterToolModule(handle.registeredTools[i]);
      } catch {}
    }
    for (let i = handle.registeredCommands.length - 1; i >= 0; i--) {
      try {
        commandRegistry.unregister(handle.registeredCommands[i], handle.ownerId);
      } catch {}
    }
  }

  async registerPlugin(
    plugin: PluginManifest,
    meta?: Partial<Omit<PluginRuntimeMeta, 'loadedAt'>>
  ): Promise<PluginManifest> {
    if (this._loadedPlugins.has(plugin.name)) {
      await this.unloadPlugin(plugin.name);
    }

    const generation = ++this._generationSeq;
    const handle = {
      generation,
      ownerId: `plugin:${plugin.name}@${generation}`,
      registeredCommands: [] as string[],
      registeredTools: [] as string[],
      registeredMiddlewares: [] as any[],
    };

    try {
      // 1. Register Slash Commands (forbid overwriting built-in or existing commands/aliases)
      if (Array.isArray(plugin.commands)) {
        for (const cmd of plugin.commands) {
          if (!cmd?.name) continue;
          const hasAliasCollision = Array.isArray(cmd.aliases)
            ? cmd.aliases.some((a) => typeof a === 'string' && a.trim() && commandRegistry.has(a))
            : false;
          if (commandRegistry.has(cmd.name) || hasAliasCollision) {
            logger.warn(`[PluginLoader] Refusing to overwrite existing command or alias '${cmd.name}' from plugin '${plugin.name}'.`);
            continue;
          }
          commandRegistry.register(cmd, false, handle.ownerId);
          handle.registeredCommands.push(cmd.name);
        }
      }

      // 2. Register Agent Tools (only track tools actually owned by this registration)
      if (Array.isArray(plugin.tools)) {
        for (const tool of plugin.tools) {
          if (!tool || !tool.name || !tool.execute) continue;
          if (kernelToolRegistry.has(tool.name)) {
            logger.warn(`[PluginLoader] Refusing to overwrite existing tool '${tool.name}' from plugin '${plugin.name}'.`);
            continue;
          }
          registerToolModule({
            name: tool.name,
            manifest: {
              name: tool.name,
              version: tool.version || plugin.version,
              description: tool.description || '',
              category: tool.category || 'plugin',
              invocationMode: tool.invocationMode || 'object',
              functions: (tool.functions || []).map((f: any) => ({
                ...f,
                riskTier: f.riskTier ?? f.tier ?? 3,
              })),
              ...(Array.isArray((tool as any).keywords) ? { keywords: (tool as any).keywords } : {}),
              ...(Array.isArray((tool as any).intentPatterns) ? { intentPatterns: (tool as any).intentPatterns } : {}),
              ...(Array.isArray((tool as any).relatedSkills) ? { relatedSkills: (tool as any).relatedSkills } : {}),
            },
            execute: tool.execute,
            aliases: tool.aliases,
            argAliases: tool.argAliases,
            invocationMode: tool.invocationMode || 'object',
            isDynamic: true,
            source: 'plugin',
          });
          handle.registeredTools.push(tool.name);
        }
      }

      // 3. Register Middleware
      if (Array.isArray(plugin.middlewares)) {
        for (const mw of plugin.middlewares) {
          defaultToolPipeline.use(mw);
          handle.registeredMiddlewares.push(mw);
        }
      }

      // 4. Lifecycle hook
      if (typeof plugin.onLoad === 'function') {
        await plugin.onLoad({ commandRegistry, defaultToolPipeline, agentTools, kernelToolRegistry });
      }
    } catch (err: any) {
      this._rollbackHandle(handle);
      throw err;
    }

    this._loadedPlugins.set(plugin.name, plugin);
    this._pluginHandles.set(plugin.name, handle);
    this._pluginMeta.set(plugin.name, {
      sourceType: meta?.sourceType || 'memory',
      ...(meta?.sourceDir ? { sourceDir: meta.sourceDir } : {}),
      ...(meta?.packageName ? { packageName: meta.packageName } : {}),
      loadedAt: new Date().toISOString(),
    });
    logger.info(`[PluginLoader] Plugin '${plugin.name}' (v${plugin.version}) loaded successfully.`);
    return plugin;
  }

  getLoadedPlugins(): PluginManifest[] {
    return Array.from(this._loadedPlugins.values());
  }

  getPluginDetails() {
    return Array.from(this._loadedPlugins.values()).map((plugin) => {
      const meta = this._pluginMeta.get(plugin.name);
      return {
        name: plugin.name,
        version: plugin.version,
        description: plugin.description || '',
        sourceType: meta?.sourceType || 'memory',
        sourceDir: meta?.sourceDir || null,
        loadedAt: meta?.loadedAt || null,
        commandNames: (plugin.commands || []).map((c) => c.name),
        toolNames: (plugin.tools || []).map((t) => t.name),
        middlewareCount: Array.isArray(plugin.middlewares) ? plugin.middlewares.length : 0,
      };
    });
  }

  async unloadPlugin(pluginName: string): Promise<boolean> {
    const plugin = this._loadedPlugins.get(pluginName);
    if (!plugin) return false;
    const handle = this._pluginHandles.get(pluginName);

    if (handle) {
      this._rollbackHandle(handle);
    } else {
      if (Array.isArray(plugin.middlewares)) {
        for (const mw of plugin.middlewares) {
          defaultToolPipeline.remove(mw?.name || mw);
        }
      }
      if (Array.isArray(plugin.tools)) {
        for (const tool of plugin.tools) {
          if (tool?.name) unregisterToolModule(tool.name);
        }
      }
      if (Array.isArray(plugin.commands)) {
        for (const cmd of plugin.commands) {
          if (cmd?.name) commandRegistry.unregister(cmd.name);
        }
      }
    }

    if (typeof plugin.onUnload === 'function') {
      try {
        await plugin.onUnload({ commandRegistry, defaultToolPipeline, agentTools, kernelToolRegistry });
      } catch (err: any) {
        logger.warn(`[PluginLoader] onUnload hook warning for '${pluginName}': ${err?.message || err}`);
      }
    }

    this._loadedPlugins.delete(pluginName);
    this._pluginHandles.delete(pluginName);
    this._pluginMeta.delete(pluginName);
    return true;
  }

  async unloadAll(): Promise<number> {
    const names = Array.from(this._loadedPlugins.keys());
    let count = 0;
    for (const name of names) {
      if (await this.unloadPlugin(name)) count++;
    }
    return count;
  }

  async reloadPlugin(pluginName: string, pluginsDir: string = path.join(PATHS.userHome, 'plugins')): Promise<PluginManifest | null> {
    const existing = this._loadedPlugins.get(pluginName);
    const meta = this._pluginMeta.get(pluginName);

    if (meta?.sourceType === 'directory' && meta.sourceDir) {
      await this.unloadPlugin(pluginName);
      return this.loadFromDirectory(meta.sourceDir);
    }

    if (meta?.sourceType === 'npm' && meta.packageName) {
      await this.unloadPlugin(pluginName);
      return this.loadFromNpmPackage(meta.packageName);
    }

    const candidateDir = path.join(path.resolve(pluginsDir), pluginName);
    if (fs.existsSync(candidateDir)) {
      if (existing) await this.unloadPlugin(pluginName);
      return this.loadFromDirectory(candidateDir);
    }

    if (existing) {
      return this.registerPlugin(existing, meta);
    }

    return null;
  }

  async reloadAllFromDirectory(pluginsDir: string = path.join(PATHS.userHome, 'plugins')): Promise<{
    loaded: PluginManifest[];
    failed: string[];
  }> {
    this.clearErrors();
    for (const [name, meta] of Array.from(this._pluginMeta.entries())) {
      if (meta.sourceType === 'directory') {
        await this.unloadPlugin(name);
      }
    }

    const loaded: PluginManifest[] = [];
    const failed: string[] = [];
    if (!fs.existsSync(pluginsDir)) {
      return { loaded, failed };
    }

    const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(pluginsDir, entry.name);
      const res = await this.loadFromDirectory(dirPath);
      if (res) loaded.push(res);
      else failed.push(entry.name);
    }
    return { loaded, failed };
  }

  scaffoldPlugin(name: string, options: ScaffoldPluginOptions = {}): ScaffoldPluginResult {
    const cleanName = String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);

    if (!cleanName || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleanName)) {
      return {
        success: false,
        error: 'Valid kebab-case plugin name (1-64 chars) is required.',
      };
    }

    const defaultPluginsDir = process.env.BRAIN_HOME
      ? path.join(path.resolve(process.env.BRAIN_HOME), 'plugins')
      : path.join(PATHS.userHome, 'plugins');
    const baseDir = path.resolve(options.baseDir || defaultPluginsDir);
    const pluginDir = path.resolve(baseDir, cleanName);
    const rel = path.relative(baseDir, pluginDir);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      return { success: false, error: 'Plugin directory escapes base plugins directory.' };
    }

    if (fs.existsSync(pluginDir) && !options.overwrite) {
      return {
        success: false,
        error: `Plugin directory '${pluginDir}' already exists.`,
      };
    }

    const toolNamespace = cleanName.replace(/-/g, '_');
    const desc = (options.description || `${cleanName} custom Brain plugin`).trim();

    ensureDir(pluginDir);

    const packageJsonPath = path.join(pluginDir, 'package.json');
    const pluginJsonPath = path.join(pluginDir, 'plugin.json');
    const skillJsonPath = path.join(pluginDir, 'skill.json');
    const indexJsPath = path.join(pluginDir, 'index.js');

    const packageJson = {
      name: `brain-plugin-${cleanName}`,
      version: '1.0.0',
      private: true,
      type: 'module',
    };

    const pluginJson = {
      name: cleanName,
      version: '1.0.0',
      description: desc,
    };

    const skillJson = {
      name: toolNamespace,
      version: '1.0.0',
      description: desc,
      category: 'plugin',
      invocationMode: 'object',
      functions: [
        {
          name: 'runAsync',
          description: `Execute ${cleanName} plugin action`,
          riskTier: 1,
          parameters: {
            type: 'object',
            properties: {
              input: { type: 'string', description: 'Input text or payload' },
            },
            required: ['input'],
          },
        },
      ],
    };

    const indexJs = `// Brain Plugin: ${cleanName}\n` +
      `export default {\n` +
      `  name: ${JSON.stringify(cleanName)},\n` +
      `  version: '1.0.0',\n` +
      `  description: ${JSON.stringify(desc)},\n` +
      `  execute: {\n` +
      `    async runAsync(params = {}) {\n` +
      `      const input = String(params.input ?? '');\n` +
      `      return { success: true, plugin: ${JSON.stringify(cleanName)}, echo: input };\n` +
      `    },\n` +
      `  },\n` +
      `  async onLoad() {},\n` +
      `  async onUnload() {},\n` +
      `};\n`;

    writeTextAtomic(packageJsonPath, JSON.stringify(packageJson, null, 2) + '\n');
    writeTextAtomic(pluginJsonPath, JSON.stringify(pluginJson, null, 2) + '\n');
    writeTextAtomic(skillJsonPath, JSON.stringify(skillJson, null, 2) + '\n');
    writeTextAtomic(indexJsPath, indexJs);

    return {
      success: true,
      pluginName: cleanName,
      pluginDir,
      files: [packageJsonPath, pluginJsonPath, skillJsonPath, indexJsPath],
    };
  }
}

export const pluginLoader = new PluginLoader();
export default pluginLoader;
