// config/index.ts
import fs from 'fs';
import path from 'path';
import { AppConfigSchema, AppConfigData } from './schema.js';
import baseConfig from './harness-config.js';
import { DEFAULT_SERVER_PORT } from '../defaults.js';
import PATHS, { isTestEnvironment } from '../paths.js';
import {
  deleteOverlayValue,
  getNestedDotValue,
  getSettingsFilePath,
  loadSettingsOverlay,
  setOverlayValue,
} from './settings-store.js';
import {
  ENV_DEFINITIONS,
  deriveKeyRegistryEntries,
  type EnvVarDefinition,
  type EnvVarStatus,
  type KeyRegistryEntry,
} from './env-definitions.js';
import {
  buildEnvStatusAt,
  ensureEnvTemplateAt,
  maskEnvDisplayValue,
  parseEnvFileAt,
  unsetEnvFileKeyAt,
  updateEnvFileAt,
} from './env-store.js';

export {
  ENV_DEFINITIONS,
  type EnvVarDefinition,
  type EnvVarStatus,
  type KeyRegistryEntry,
};

export class ConfigManager {
  private static instance: ConfigManager | null = null;

  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  public config: Record<string, any>;
  public settingsOverlay: Record<string, any>;
  public runtimeOverrides: Record<string, any>;
  public policyWatchers: Array<(policy: any) => void>;
  private _reloadListeners: Array<() => void>;
  private _policyWatcher: fs.FSWatcher | null = null;
  public policyPath: string;

  constructor() {
    this.config = {};
    this.settingsOverlay = {};
    this.runtimeOverrides = {};
    this.policyWatchers = [];
    this._reloadListeners = [];
    this.policyPath = PATHS.policy;
    this.init();
  }

  onReload(listener: () => void): () => void {
    this._reloadListeners.push(listener);
    return () => {
      this._reloadListeners = this._reloadListeners.filter((fn) => fn !== listener);
    };
  }

  init(): void {
    // 1. Factory defaults & Base file
    this.config = JSON.parse(JSON.stringify(baseConfig));

    // Ensure sessions path exists in paths
    if (!this.config.paths) this.config.paths = {};
    if (!this.config.paths.sessions) {
      this.config.paths.sessions = PATHS.sessions;
    }

    // 2. Load persistent user settings overlay (~/.brain/config/settings.json)
    this.settingsOverlay = loadSettingsOverlay();

    // 3. Validate configuration via Zod
    this.validate();

    // 4. Setup policy file watcher (Hot-reloading)
    this._setupPolicyWatcher();
  }

  reloadSettings(): void {
    this.settingsOverlay = loadSettingsOverlay();
    this._notifyReloadListeners();
  }

  private _notifyReloadListeners(): void {
    for (const listener of this._reloadListeners) {
      try {
        listener();
      } catch (_) {}
    }
  }

  getSettingsFilePath(): string {
    return getSettingsFilePath();
  }

  getValueSource(key: string): 'paths' | 'runtime' | 'settings.json' | 'default' | 'unset' {
    if (
      key === 'paths.data' ||
      key === 'paths.sessions' ||
      key === 'paths.logs' ||
      key === 'paths.tasks' ||
      key === 'paths.domainLibrary' ||
      key === 'paths.gateway' ||
      key === 'paths.profileMemory'
    ) {
      return 'paths';
    }
    if (this._getNestedValue(this.runtimeOverrides, key) !== undefined) return 'runtime';
    if (getNestedDotValue(this.settingsOverlay, key) !== undefined) return 'settings.json';
    if (this._getNestedValue(this.config, key) !== undefined) return 'default';
    return 'unset';
  }

  setPersistent(key: string, value: any): { filePath: string } {
    const res = setOverlayValue(key, value);
    this.settingsOverlay = res.overlay;
    // Clear any stale runtime override so the newly persisted setting takes immediate effect.
    this.unsetRuntime(key);
    this._notifyReloadListeners();
    return { filePath: res.filePath };
  }

  unsetPersistent(key: string): { filePath: string; deleted: boolean } {
    const res = deleteOverlayValue(key);
    this.settingsOverlay = res.overlay;
    this._notifyReloadListeners();
    return { filePath: res.filePath, deleted: res.deleted };
  }

  unsetRuntime(key: string): void {
    const keys = key.split('.');
    if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) return;
    let current: any = this.runtimeOverrides;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!current || typeof current !== 'object') return;
      current = current[keys[i]];
    }
    if (current && typeof current === 'object') {
      delete current[keys[keys.length - 1]];
    }
  }

  validate(): void {
    try {
      const parsed = AppConfigSchema.parse(this.config);
      this.config = { ...this.config, ...parsed };
    } catch (err: any) {
      console.warn('[ConfigManager] Configuration validation warnings:', err.errors || err.message);
    }
  }

  /**
   * Get configuration value (runtime override -> base config order)
   */
  get(key?: string, defaultValue: any = undefined): any {
    if (!key) return this.getAll(false);

    // 0. Dynamic paths delegation to respect PATHS & BRAIN_DATA_DIR in real time
    if (key === 'paths.data') return PATHS.data;
    if (key === 'paths.sessions') return PATHS.sessions;
    if (key === 'paths.logs') return PATHS.logs;
    if (key === 'paths.tasks') return PATHS.tasks;
    if (key === 'paths.domainLibrary') return PATHS.domainLibrary;
    if (key === 'paths.gateway') return PATHS.gateway;
    if (key === 'paths.profileMemory') return PATHS.profileMemory;

    // 1. Check runtime overrides (highest precedence)
    const overrideVal = this._getNestedValue(this.runtimeOverrides, key);
    if (overrideVal !== undefined) {
      return overrideVal;
    }

    // 2. Check persistent user settings overlay (~/.brain/config/settings.json)
    const overlayVal = getNestedDotValue(this.settingsOverlay, key);
    if (overlayVal !== undefined) {
      return overlayVal;
    }

    // 3. Check main config
    const mainVal = this._getNestedValue(this.config, key);
    if (mainVal !== undefined) {
      return mainVal;
    }

    return defaultValue;
  }

  /**
   * Set runtime configuration override
   */
  set(key: string, value: any): void {
    const keys = key.split('.');
    if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) {
      return;
    }
    let current = this.runtimeOverrides;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (!Object.prototype.hasOwnProperty.call(current, k) || typeof current[k] !== 'object' || current[k] === null) {
        current[k] = {};
      }
      current = current[k];
    }
    current[keys[keys.length - 1]] = value;
  }

  /**
   * Return active .env file path (uses isolated sandbox .env in test environment)
   */
  getEnvFilePath(): string {
    return isTestEnvironment() ? path.join(PATHS.data, '.env') : PATHS.env;
  }

  /**
   * Create default .env template if the file does not exist
   */
  ensureEnvTemplate(): string {
    return ensureEnvTemplateAt(this.getEnvFilePath());
  }

  /**
   * Parse .env file contents and return a KEY -> VALUE object
   */
  parseEnvFile(): Record<string, string> {
    return parseEnvFileAt(this.getEnvFilePath());
  }

  /**
   * Safely write/update an environment variable in .env (uses isolated sandbox .env in test environment)
   */
  updateEnvFile(envKey: string, envValue: string): boolean {
    return updateEnvFileAt(this.getEnvFilePath(), envKey, envValue);
  }

  /**
   * Set a single .env variable and hot-reload runtime/model state
   */
  setEnvVariable(envKey: string, envValue: string): { key: string; envPath: string; maskedValue: string } {
    const cleanKey = String(envKey || '').trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) {
      throw new Error(`Invalid environment variable key format: '${envKey}' (only uppercase letters, digits, and underscores are allowed)`);
    }

    const cleanVal = String(envValue ?? '').trim();
    this.updateEnvFile(cleanKey, cleanVal);

    const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
    if (def && def.configPath) {
      this.set(def.configPath, cleanKey === 'PORT' ? Number(cleanVal) || DEFAULT_SERVER_PORT : cleanVal);
    }

    if (cleanKey.endsWith('_API_KEY') || cleanKey === 'NVIDIA_BASE_URL') {
      this._reloadModelManager();
    }

    const isSecret = def ? def.secret : /KEY|TOKEN|SECRET|PASSWORD/i.test(cleanKey);
    return {
      key: cleanKey,
      envPath: this.getEnvFilePath(),
      maskedValue: maskEnvDisplayValue(cleanVal, isSecret),
    };
  }

  /**
   * Batch-update multiple .env variables (for Web UI and onboarding wizard)
   */
  setEnvVariablesBatch(variables: Record<string, string>): { updatedKeys: string[]; envPath: string } {
    const updatedKeys: string[] = [];
    let needsModelReload = false;

    for (const [rawKey, rawVal] of Object.entries(variables || {})) {
      const cleanKey = String(rawKey || '').trim().toUpperCase();
      if (!cleanKey || !/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) continue;
      if (rawVal === undefined || rawVal === null) continue;

      const cleanVal = String(rawVal).trim();
      this.updateEnvFile(cleanKey, cleanVal);
      updatedKeys.push(cleanKey);

      const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
      if (def && def.configPath) {
        this.set(def.configPath, cleanKey === 'PORT' ? Number(cleanVal) || DEFAULT_SERVER_PORT : cleanVal);
      }
      if (cleanKey.endsWith('_API_KEY') || cleanKey === 'NVIDIA_BASE_URL') {
        needsModelReload = true;
      }
    }

    if (needsModelReload) {
      this._reloadModelManager();
    }

    return {
      updatedKeys,
      envPath: this.getEnvFilePath(),
    };
  }

  /**
   * Remove/clear a specific environment variable from .env and runtime
   */
  unsetEnvVariable(envKey: string): boolean {
    const cleanKey = String(envKey || '').trim().toUpperCase();
    unsetEnvFileKeyAt(this.getEnvFilePath(), cleanKey);

    const def = ENV_DEFINITIONS.find((d) => d.key === cleanKey);
    if (def && def.configPath) {
      this.set(def.configPath, '');
    }
    if (cleanKey.endsWith('_API_KEY')) {
      this._reloadModelManager();
    }
    return true;
  }

  /**
   * Query full status of .env file and runtime environment variables (shared by CLI /env and Web /v1/env)
   */
  getEnvStatus(maskSecrets: boolean = true): {
    envPath: string;
    exists: boolean;
    hasAnyApiKey: boolean;
    needsOnboarding: boolean;
    variables: EnvVarStatus[];
  } {
    return buildEnvStatusAt(this.getEnvFilePath(), maskSecrets);
  }

  /**
   * Dynamically derive AI provider & gateway bot token registry entries from ENV_DEFINITIONS.
   * Single source of truth for /key, /doctor, brain init wizard, and setApiKey().
   */
  getKeyRegistryEntries(kindFilter?: 'ai' | 'gateway'): KeyRegistryEntry[] {
    return deriveKeyRegistryEntries(kindFilter);
  }

  private _reloadModelManager(): void {
    for (const listener of this._reloadListeners) {
      try {
        listener();
      } catch (_) {}
    }
  }

  /**
   * Persist API key per supported provider and apply at runtime (dynamically derived from ENV_DEFINITIONS)
   */
  setApiKey(provider: string, apiKey: string): { provider: string; envKey: string } {
    const raw = String(provider || '').trim().toLowerCase();
    const entries = this.getKeyRegistryEntries();
    const target = entries.find(
      (e) => String(e.no) === raw || e.id === raw || e.aliases.includes(raw) || e.env.toLowerCase() === raw
    );

    if (!target) {
      const supported = entries.map((e) => `${e.no}: ${e.id}`).join(', ');
      throw new Error(`Unsupported provider: '${provider}'. Supported: [${supported}]`);
    }

    this.updateEnvFile(target.env, apiKey);
    this.set(target.configPath, apiKey);

    // Re-initialize ModelManager
    this._reloadModelManager();

    return { provider: target.id, envKey: target.env };
  }

  /**
   * Query API key registration status dynamically for all AI providers
   */
  getApiKeyStatus(): Record<string, boolean> {
    const status: Record<string, boolean> = {};
    for (const entry of this.getKeyRegistryEntries('ai')) {
      const isSet = Boolean(process.env[entry.env] || this.get(entry.configPath));
      status[entry.id] = isSet;
      for (const alias of entry.aliases) {
        status[alias] = isSet;
      }
    }
    return status;
  }

  /**
   * Get full configuration (supports secret masking and deep merge)
   */
  getAll(maskSecrets: boolean = true): Record<string, any> {
    const baseCopy = JSON.parse(JSON.stringify(this.config));
    const withOverlay = this._deepMerge(baseCopy, this.settingsOverlay);
    const merged = this._deepMerge(withOverlay, this.runtimeOverrides);
    if (!merged.paths) merged.paths = {};
    merged.paths.root = PATHS.root;
    merged.paths.data = PATHS.data;
    merged.paths.logs = PATHS.logs;
    merged.paths.sessions = PATHS.sessions;
    if (!maskSecrets) return merged;
    return this._maskSecretValues(JSON.parse(JSON.stringify(merged)));
  }

  _deepMerge(target: Record<string, any>, source: Record<string, any>): Record<string, any> {
    if (!source || typeof source !== 'object') return target;
    for (const [key, val] of Object.entries(source)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if (!Object.prototype.hasOwnProperty.call(target, key) || typeof target[key] !== 'object' || target[key] === null || Array.isArray(target[key])) {
          target[key] = {};
        }
        this._deepMerge(target[key], val);
      } else if (val !== undefined) {
        target[key] = val;
      }
    }
    return target;
  }

  /**
   * Register watcher for security policy (harness-policy.json) changes (hot-reloading)
   */
  watchPolicy(callback: (policy: any) => void): void {
    if (typeof callback === 'function') {
      this.policyWatchers.push(callback);
    }
  }

  _setupPolicyWatcher(): void {
    if (this._policyWatcher) {
      try {
        this._policyWatcher.close();
      } catch (_) {}
      this._policyWatcher = null;
    }
    if (!fs.existsSync(this.policyPath)) return;
    try {
      const watcher = fs.watch(this.policyPath, { persistent: false }, (eventType) => {
        if (eventType === 'change' || eventType === 'rename') {
          try {
            if (!fs.existsSync(this.policyPath)) return;
            const raw = fs.readFileSync(this.policyPath, 'utf8');
            const parsed = JSON.parse(raw);
            this.policyWatchers.forEach((cb) => cb(parsed));
          } catch (_) {}
        }
      });
      if (watcher && typeof watcher.unref === 'function') {
        watcher.unref();
      }
      this._policyWatcher = watcher;
    } catch (_) {}
  }

  _getNestedValue(obj: any, pathStr: string): any {
    return pathStr.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
  }

  _maskSecretValues(obj: any): any {
    if (!obj || typeof obj !== 'object') return obj;
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (
        typeof value === 'string' &&
        value.length > 0 &&
        (lowerKey.includes('key') || lowerKey.includes('token') || lowerKey.includes('secret') || lowerKey.includes('password'))
      ) {
        obj[key] = value.substring(0, 4) + '***' + (value.length > 8 ? value.substring(value.length - 2) : '');
      } else if (typeof value === 'object' && value !== null) {
        this._maskSecretValues(value);
      }
    }
    return obj;
  }
}

const defaultConfigManager = ConfigManager.getInstance();
export default defaultConfigManager;
