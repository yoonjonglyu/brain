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

export interface EnvVarDefinition {
  key: string;
  label: string;
  category: 'providers' | 'gateway' | 'voice' | 'server' | 'custom';
  description: string;
  secret: boolean;
  configPath?: string;
  defaultValue?: string;
}

export interface EnvVarStatus extends EnvVarDefinition {
  isSet: boolean;
  value: string;
}

export interface KeyRegistryEntry {
  no: number;
  id: string;
  aliases: string[];
  endpoint?: string;
  name: string;
  env: string;
  configPath: string;
  kind: 'ai' | 'gateway';
}

export const ENV_DEFINITIONS: EnvVarDefinition[] = [
  {
    key: 'GEMINI_API_KEY',
    label: 'Google Gemini / Gemma 4 API Key',
    category: 'providers',
    description: 'Gemini/Gemma API key issued from Google AI Studio (aistudio.google.com)',
    secret: true,
    configPath: 'keys.gemini',
  },
  {
    key: 'OPENROUTER_API_KEY',
    label: 'OpenRouter API Key',
    category: 'providers',
    description: 'Unified multi-model routing API key for Claude, DeepSeek, Llama, etc. (openrouter.ai)',
    secret: true,
    configPath: 'keys.openrouter',
  },
  {
    key: 'OPENAI_API_KEY',
    label: 'OpenAI API Key',
    category: 'providers',
    description: 'Official OpenAI GPT-4o / o3 API key (platform.openai.com)',
    secret: true,
    configPath: 'keys.openai',
  },
  {
    key: 'NVIDIA_API_KEY',
    label: 'NVIDIA NIM API Key',
    category: 'providers',
    description: 'NVIDIA NIM high-speed inference API key (build.nvidia.com)',
    secret: true,
    configPath: 'nvidiaModel.apiKey',
  },
  {
    key: 'ANTHROPIC_API_KEY',
    label: 'Anthropic Claude API Key',
    category: 'providers',
    description: 'Official Anthropic Claude API key (console.anthropic.com)',
    secret: true,
    configPath: 'keys.anthropic',
  },
  {
    key: 'GROQ_API_KEY',
    label: 'Groq LPU API Key',
    category: 'providers',
    description: 'Groq ultra-fast LPU inference & Whisper STT API key (console.groq.com)',
    secret: true,
    configPath: 'keys.groq',
  },
  {
    key: 'DEEPSEEK_API_KEY',
    label: 'DeepSeek Direct API Key',
    category: 'providers',
    description: 'Official DeepSeek Chat & Reasoner API key (platform.deepseek.com)',
    secret: true,
    configPath: 'keys.deepseek',
  },
  {
    key: 'XAI_API_KEY',
    label: 'xAI Grok API Key',
    category: 'providers',
    description: 'Official xAI Grok API key (console.x.ai)',
    secret: true,
    configPath: 'keys.xai',
  },
  {
    key: 'MISTRAL_API_KEY',
    label: 'Mistral AI API Key',
    category: 'providers',
    description: 'Official Mistral / Codestral / Embed API key (console.mistral.ai)',
    secret: true,
    configPath: 'keys.mistral',
  },
  {
    key: 'TOGETHER_API_KEY',
    label: 'Together AI API Key',
    category: 'providers',
    description: 'Together AI open-weight inference API key (api.together.xyz)',
    secret: true,
    configPath: 'keys.together',
  },
  {
    key: 'FIREWORKS_API_KEY',
    label: 'Fireworks AI API Key',
    category: 'providers',
    description: 'Fireworks AI fast serverless inference API key (fireworks.ai)',
    secret: true,
    configPath: 'keys.fireworks',
  },
  {
    key: 'CEREBRAS_API_KEY',
    label: 'Cerebras API Key',
    category: 'providers',
    description: 'Cerebras wafer-scale ultra-fast inference API key (cloud.cerebras.ai)',
    secret: true,
    configPath: 'keys.cerebras',
  },
  {
    key: 'PERPLEXITY_API_KEY',
    label: 'Perplexity Sonar API Key',
    category: 'providers',
    description: 'Perplexity Sonar web-grounded model API key (perplexity.ai)',
    secret: true,
    configPath: 'keys.perplexity',
  },
  {
    key: 'NVIDIA_BASE_URL',
    label: 'NVIDIA NIM Base URL',
    category: 'providers',
    description: 'NVIDIA NIM inference endpoint URL',
    secret: false,
    defaultValue: 'https://integrate.api.nvidia.com/v1',
  },
  {
    key: 'TELEGRAM_BOT_TOKEN',
    label: 'Telegram Bot Token',
    category: 'gateway',
    description: '24/7 autonomous assistant bot token issued via Telegram @BotFather',
    secret: true,
    configPath: 'gateway.telegram.botToken',
  },
  {
    key: 'TELEGRAM_CHAT_ID',
    label: 'Telegram Chat ID',
    category: 'gateway',
    description: 'Telegram chat ID to receive briefings and Tier 4 HITL approval requests',
    secret: false,
    configPath: 'gateway.telegram.chatId',
  },
  {
    key: 'SLACK_BOT_TOKEN',
    label: 'Slack Bot Token',
    category: 'gateway',
    description: 'Slack App Bot User OAuth token (xoxb-..., for sending messages/interactions)',
    secret: true,
    configPath: 'gateway.slack.botToken',
  },
  {
    key: 'SLACK_APP_TOKEN',
    label: 'Slack App Token (Socket Mode)',
    category: 'gateway',
    description: 'App-Level token for Slack Socket Mode reception (xapp-...)',
    secret: true,
    configPath: 'gateway.slack.appToken',
  },
  {
    key: 'SLACK_CHANNEL_ID',
    label: 'Slack Default Channel ID',
    category: 'gateway',
    description: 'Slack channel ID to receive briefings and Tier 4 HITL approval requests (e.g., C0123456)',
    secret: false,
    configPath: 'gateway.slack.channelId',
  },
  {
    key: 'SLACK_ALLOWED_CHANNELS',
    label: 'Slack Allowed Channel IDs',
    category: 'gateway',
    description: 'Whitelist of allowed Slack channel IDs (comma-separated; leave empty for default channel or all)',
    secret: false,
    configPath: 'gateway.slack.allowedChannelIds',
  },
  {
    key: 'DISCORD_BOT_TOKEN',
    label: 'Discord Bot Token',
    category: 'gateway',
    description: 'Bot token issued from Discord Developer Portal (Gateway + REST v10)',
    secret: true,
    configPath: 'gateway.discord.botToken',
  },
  {
    key: 'DISCORD_CHANNEL_ID',
    label: 'Discord Default Channel ID',
    category: 'gateway',
    description: 'Discord channel ID to receive briefings and Tier 4 HITL approval requests',
    secret: false,
    configPath: 'gateway.discord.channelId',
  },
  {
    key: 'DISCORD_ALLOWED_CHANNELS',
    label: 'Discord Allowed Channel IDs',
    category: 'gateway',
    description: 'Whitelist of allowed Discord channel IDs (comma-separated)',
    secret: false,
    configPath: 'gateway.discord.allowedChannelIds',
  },
  {
    key: 'BRAIN_GATEWAY_API',
    label: 'Gateway Embedded REST/OpenAI API',
    category: 'gateway',
    description: 'Enable embedded HTTP REST/OpenAI/Agent/Webhook API inside brain gateway (default: false, messenger bots only)',
    secret: false,
    defaultValue: 'false',
    configPath: 'gateway.web.enableApi',
  },
  {
    key: 'BRAIN_GATEWAY_COCKPIT',
    label: 'Gateway Embedded Web Cockpit',
    category: 'gateway',
    description: 'Enable embedded Web Cockpit UI & Live Studio inside brain gateway (default: false, messenger bots only)',
    secret: false,
    defaultValue: 'false',
    configPath: 'gateway.web.enableCockpit',
  },
  {
    key: 'PORT',
    label: 'Web Server Port',
    category: 'server',
    description: 'Web dashboard and REST/WebSocket API server port',
    secret: false,
    defaultValue: String(DEFAULT_SERVER_PORT),
    configPath: 'server.port',
  },
  {
    key: 'BRAIN_DAILY_BUDGET_USD',
    label: 'Daily Budget Cap (USD)',
    category: 'server',
    description: 'Daily API cost cap (USD, e.g., 2.5)',
    secret: false,
  },
  {
    key: 'BRAIN_MONTHLY_BUDGET_USD',
    label: 'Monthly Budget Cap (USD)',
    category: 'server',
    description: 'Monthly API cost cap (USD, e.g., 30)',
    secret: false,
  },
  {
    key: 'BRAIN_BUDGET_ACTION',
    label: 'Budget Exceeded Action',
    category: 'server',
    description: 'Action when budget is exceeded (warn | downgrade | pause)',
    secret: false,
    defaultValue: 'warn',
  },
  {
    key: 'LOG_LEVEL',
    label: 'System Log Level',
    category: 'server',
    description: 'System log verbosity level (debug | info | warn | error)',
    secret: false,
    defaultValue: 'info',
  },
  {
    key: 'BRAIN_WORKSPACE',
    label: 'Global Default Workspace',
    category: 'server',
    description: 'Global default workspace directory for Gateway/Server daemons (defaults to ~/.brain/workspace)',
    secret: false,
    defaultValue: PATHS.workspace,
    configPath: 'paths.workspace',
  },
  {
    key: 'BRAIN_DATA_DIR',
    label: 'Data Storage Directory',
    category: 'server',
    description: 'Relocate SQLite DBs, sessions, logs, and gateway state to another drive/path (defaults to ~/.brain/data)',
    secret: false,
    defaultValue: PATHS.data,
    configPath: 'paths.data',
  },
  {
    key: 'BRAIN_REQUIRE_AUTH',
    label: 'Require Backend API Auth',
    category: 'server',
    description: 'Whether to enforce Bearer token authentication on production backend (/v1/agent/*) (true | false)',
    secret: false,
    defaultValue: 'false',
  },
  {
    key: 'BRAIN_CLOUD_SANDBOX_URL',
    label: 'Cloud Sandbox URL',
    category: 'server',
    description: 'Remote isolated sandbox (E2B, Modal, Firecracker) execution endpoint URL',
    secret: false,
  },
  {
    key: 'BRAIN_CLOUD_SANDBOX_KEY',
    label: 'Cloud Sandbox API Key',
    category: 'server',
    description: 'Remote isolated sandbox authentication token',
    secret: true,
  },
  {
    key: 'BRAIN_VOICE_ENABLED',
    label: 'Voice Master Toggle',
    category: 'voice',
    description: 'Enable local/channel voice features by default (true | false; default: false, explicit opt-in)',
    secret: false,
    defaultValue: 'false',
    configPath: 'voice.enabled',
  },
  {
    key: 'BRAIN_STT_PROVIDER',
    label: 'STT Provider (Audio & Voice Notes)',
    category: 'voice',
    description: 'Inbound audio/voice transcription provider (auto | local | gemini | google | openai | groq | disabled)',
    secret: false,
    defaultValue: 'auto',
    configPath: 'media.sttProvider',
  },
  {
    key: 'BRAIN_STT_LANG',
    label: 'Default STT Language',
    category: 'voice',
    description: 'BCP-47 language tag for audio/mic transcription (e.g., ko-KR, en-US)',
    secret: false,
    defaultValue: 'ko-KR',
    configPath: 'media.sttLanguage',
  },
  {
    key: 'BRAIN_STT_CMD',
    label: 'Local STT CLI Command',
    category: 'voice',
    description: 'Local Whisper/STT CLI command for offline voice transcription',
    secret: false,
    configPath: 'media.sttCmd',
  },
  {
    key: 'BRAIN_VIDEO_PROVIDER',
    label: 'Video Analysis Provider',
    category: 'voice',
    description: 'Inbound video analysis provider (auto | gemini | google | disabled)',
    secret: false,
    defaultValue: 'auto',
    configPath: 'media.videoProvider',
  },
  {
    key: 'BRAIN_TTS_PROVIDER',
    label: 'Unified TTS Provider (All Channels)',
    category: 'voice',
    description: 'Shared TTS backend for Yongyeon, Telegram/Slack/Discord voice replies, and desktop (browser:local | os:local | edge-tts | custom | gemini | openai | disabled)',
    secret: false,
    defaultValue: 'browser:local',
    configPath: 'voice.tts.provider',
  },
  {
    key: 'BRAIN_TTS_VOICE',
    label: 'Unified TTS Voice',
    category: 'voice',
    description: 'Shared preferred voice ID across all channels (e.g., ko-KR-SunHiNeural, Kore, alloy)',
    secret: false,
    defaultValue: 'default',
    configPath: 'voice.tts.voice',
  },
  {
    key: 'BRAIN_TTS_RATE',
    label: 'Unified TTS Speech Rate',
    category: 'voice',
    description: 'Speech rate adjustment (-10 to 10; 0 = normal)',
    secret: false,
    defaultValue: '0',
    configPath: 'voice.tts.rate',
  },
  {
    key: 'BRAIN_TTS_URL',
    label: 'Custom HTTP TTS Endpoint URL',
    category: 'voice',
    description: 'Custom HTTP TTS endpoint URL when BRAIN_TTS_PROVIDER=custom',
    secret: false,
    configPath: 'voice.tts.url',
  },
  {
    key: 'BRAIN_TTS_PROTOCOL',
    label: 'Custom HTTP TTS Protocol',
    category: 'voice',
    description: 'Custom HTTP TTS protocol format (generic | openai)',
    secret: false,
    defaultValue: 'generic',
    configPath: 'voice.tts.protocol',
  },
  {
    key: 'BRAIN_TTS_MODEL',
    label: 'Custom HTTP TTS Model',
    category: 'voice',
    description: 'Model ID passed to custom OpenAI-compatible TTS endpoints',
    secret: false,
    configPath: 'voice.tts.model',
  },
  {
    key: 'BRAIN_TTS_CMD',
    label: 'Local TTS CLI Command',
    category: 'voice',
    description: 'Local CLI command template for custom TTS',
    secret: false,
    configPath: 'voice.tts.cmd',
  },
  {
    key: 'BRAIN_TTS_API_KEY',
    label: 'Custom TTS API Key',
    category: 'voice',
    description: 'Bearer API key for custom HTTP TTS endpoint (masked secret)',
    secret: true,
  },
  {
    key: 'BRAIN_TELEGRAM_VOICE_REPLY',
    label: 'Telegram Outbound Voice Reply Mode',
    category: 'voice',
    description: 'Telegram voice reply policy (disabled | on-request | mirror-voice)',
    secret: false,
    defaultValue: 'disabled',
    configPath: 'voice.channels.telegram.outboundVoiceReply',
  },
  {
    key: 'BRAIN_SLACK_VOICE_REPLY',
    label: 'Slack Outbound Voice Reply Mode',
    category: 'voice',
    description: 'Slack voice reply policy (disabled | on-request | mirror-voice)',
    secret: false,
    defaultValue: 'disabled',
    configPath: 'voice.channels.slack.outboundVoiceReply',
  },
  {
    key: 'BRAIN_DISCORD_VOICE_REPLY',
    label: 'Discord Outbound Voice Reply Mode',
    category: 'voice',
    description: 'Discord voice reply policy (disabled | on-request | mirror-voice)',
    secret: false,
    defaultValue: 'disabled',
    configPath: 'voice.channels.discord.outboundVoiceReply',
  },
];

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
    const envPath = this.getEnvFilePath();
    if (!fs.existsSync(envPath)) {
      const dir = path.dirname(envPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const providerLines = ENV_DEFINITIONS.filter((d) => d.category === 'providers')
        .map((d) => `${d.key}="${d.defaultValue ?? ''}"`)
        .join('\n');
      const template = `# Brain Agent Environment Configuration (${envPath})
# ── 1. AI Model Provider API Keys ─────────────────────────────────────────────
${providerLines}

# ── 2. 24/7 Autonomous Secretary (Telegram Gateway) ───────────────────────────
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""

# ── 3. Web Server & Agent Backend Settings ────────────────────────────────────
PORT="${DEFAULT_SERVER_PORT}"
LOG_LEVEL="info"
BRAIN_REQUIRE_AUTH="false"
`;
      fs.writeFileSync(envPath, template, 'utf8');
    }
    return envPath;
  }

  /**
   * Parse .env file contents and return a KEY -> VALUE object
   */
  parseEnvFile(): Record<string, string> {
    const envPath = this.getEnvFilePath();
    const result: Record<string, string> = {};
    if (!fs.existsSync(envPath)) return result;

    try {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        result[key] = val;
      }
    } catch (_) {}
    return result;
  }

  /**
   * Safely write/update an environment variable in .env (uses isolated sandbox .env in test environment)
   */
  updateEnvFile(envKey: string, envValue: string): boolean {
    const envPath = this.getEnvFilePath();
    let content = '';
    if (fs.existsSync(envPath)) {
      content = fs.readFileSync(envPath, 'utf8');
    }

    const escapedEnvVal = String(envValue ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, '\\n');

    const lines = content.split(/\r?\n/);
    let found = false;
    const newLines = lines.map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith(`${envKey}=`)) {
        found = true;
        return `${envKey}="${escapedEnvVal}"`;
      }
      return line;
    });

    if (!found) {
      if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
        newLines.push('');
      }
      newLines.push(`${envKey}="${escapedEnvVal}"`);
    }

    const dir = path.dirname(envPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpEnvPath = `${envPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpEnvPath, newLines.join('\n'), 'utf8');
    fs.renameSync(tmpEnvPath, envPath);
    process.env[envKey] = envValue;
    return true;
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
    const maskedValue = isSecret && cleanVal
      ? cleanVal.length > 7
        ? `${cleanVal.slice(0, 4)}***${cleanVal.slice(-2)}`
        : '***'
      : cleanVal;

    return {
      key: cleanKey,
      envPath: this.getEnvFilePath(),
      maskedValue,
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
    const envPath = this.getEnvFilePath();
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const lines = content.split(/\r?\n/).filter((line) => !line.trim().startsWith(`${cleanKey}=`));
      fs.writeFileSync(envPath, lines.join('\n'), 'utf8');
    }
    delete process.env[cleanKey];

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
    const envPath = this.getEnvFilePath();
    const exists = fs.existsSync(envPath);
    const fileVars = this.parseEnvFile();
    const seenKeys = new Set<string>();
    const variables: EnvVarStatus[] = [];

    const formatVal = (val: string, secret: boolean): string => {
      if (!val) return '';
      if (!secret || !maskSecrets) return val;
      return val.length > 7 ? `${val.slice(0, 4)}...${val.slice(-3)}` : '***';
    };

    for (const def of ENV_DEFINITIONS) {
      seenKeys.add(def.key);
      const rawVal = (fileVars[def.key] !== undefined ? fileVars[def.key] : process.env[def.key]) || '';
      const isSet = rawVal.trim().length > 0;
      variables.push({
        ...def,
        isSet,
        value: isSet ? formatVal(rawVal.trim(), def.secret) : '',
      });
    }

    // Also include custom user-defined environment variables present in the .env file
    for (const [k, v] of Object.entries(fileVars)) {
      if (seenKeys.has(k)) continue;
      const isSecret = /KEY|TOKEN|SECRET|PASSWORD/i.test(k);
      const isSet = v.trim().length > 0;
      variables.push({
        key: k,
        label: k,
        category: 'custom',
        description: 'Custom .env environment variable',
        secret: isSecret,
        isSet,
        value: isSet ? formatVal(v.trim(), isSecret) : '',
      });
    }

    const providerKeys = new Set(
      ENV_DEFINITIONS.filter((d) => d.category === 'providers' && d.secret).map((d) => d.key)
    );
    const hasAnyApiKey = variables.some((v) => providerKeys.has(v.key) && v.isSet);

    return {
      envPath,
      exists,
      hasAnyApiKey,
      needsOnboarding: !hasAnyApiKey,
      variables,
    };
  }

  /**
   * Dynamically derive AI provider & gateway bot token registry entries from ENV_DEFINITIONS.
   * Single source of truth for /key, /doctor, brain init wizard, and setApiKey().
   */
  getKeyRegistryEntries(kindFilter?: 'ai' | 'gateway'): KeyRegistryEntry[] {
    const entries: KeyRegistryEntry[] = [];
    let idx = 1;

    const pushFromDef = (def: EnvVarDefinition, kind: 'ai' | 'gateway') => {
      if (!def.configPath) return;
      let id = '';
      let endpoint: string | undefined;
      const aliases: string[] = [];

      if (kind === 'ai') {
        if (def.key === 'GEMINI_API_KEY') {
          id = 'gemini';
          endpoint = 'google';
          aliases.push('google');
        } else if (def.key === 'ANTHROPIC_API_KEY') {
          id = 'anthropic';
          endpoint = 'anthropic';
          aliases.push('claude');
        } else {
          id = def.key.replace(/_API_KEY$/i, '').toLowerCase();
          endpoint = id;
        }
      } else {
        id = def.key.replace(/_BOT_TOKEN$/i, '').toLowerCase();
      }

      const shortName = def.label.replace(/\s*(API Key|Bot Token)$/i, '').trim();
      entries.push({
        no: idx++,
        id,
        aliases,
        ...(endpoint ? { endpoint } : {}),
        name: shortName,
        env: def.key,
        configPath: def.configPath,
        kind,
      });
    };

    for (const def of ENV_DEFINITIONS) {
      if (def.category === 'providers' && def.secret && def.key.endsWith('_API_KEY')) {
        pushFromDef(def, 'ai');
      }
    }
    for (const def of ENV_DEFINITIONS) {
      if (def.category === 'gateway' && def.secret && def.key.endsWith('_BOT_TOKEN')) {
        pushFromDef(def, 'gateway');
      }
    }

    return kindFilter ? entries.filter((e) => e.kind === kindFilter) : entries;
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
