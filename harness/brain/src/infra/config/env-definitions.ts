// src/infra/config/env-definitions.ts
// Single Source of Truth for supported .env variables & dynamic provider/gateway key registry entries

import { DEFAULT_SERVER_PORT } from '../defaults.js';
import PATHS from '../paths.js';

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
    description: 'Whether to enforce Bearer token authentication on local REST API (/v1/chat/completions, /v1/images/generations) (true | false)',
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
    description: 'Custom HTTP TTS protocol format (generic | openai-compatible | openai)',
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


/**
 * Dynamically derive AI provider & gateway bot token registry entries from ENV_DEFINITIONS.
 * Single source of truth for /key, /doctor, brain init wizard, and setApiKey().
 */
export function deriveKeyRegistryEntries(kindFilter?: 'ai' | 'gateway'): KeyRegistryEntry[] {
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
