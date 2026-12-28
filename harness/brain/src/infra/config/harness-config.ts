// config/harness-config.ts
import fs from 'fs';
import { resolveLocale } from '../i18n/index.js';
import path from 'path';
import dotenv from 'dotenv';
import PATHS, { isTestEnvironment } from '../paths.js';
import { DEFAULT_SERVER_PORT } from '../defaults.js';

// During test sandbox runs, skip loading local/CI .env (including .env.example copies) so it does not overwrite NODE_ENV=test, etc.
// During non-test runs, prioritize loading global ~/.brain/.env.
if (!isTestEnvironment()) {
  const globalEnvPath = path.join(PATHS.userHome, '.env');
  if (fs.existsSync(globalEnvPath)) {
    dotenv.config({ path: globalEnvPath });
  }
}

const resolvedSttProvider = process.env.BRAIN_STT_PROVIDER || 'auto';
const resolvedSttLang = process.env.BRAIN_STT_LANG || 'ko-KR';
const resolvedSttCmd = process.env.BRAIN_STT_CMD || process.env.BRAIN_WHISPER_CMD || undefined;
const resolvedVideoProvider = process.env.BRAIN_VIDEO_PROVIDER || 'auto';
const resolvedTtsRate = Number.isFinite(Number(process.env.BRAIN_TTS_RATE))
  ? Number(process.env.BRAIN_TTS_RATE)
  : 0;

const config = {
  // Base system settings
  system: {
    env: process.env.NODE_ENV || 'development',
    logLevel: process.env.LOG_LEVEL || 'info',
    locale: resolveLocale(),
  },
  // Security credentials such as API keys
  keys: {
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    gemini: process.env.GEMINI_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    groq: process.env.GROQ_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    xai: process.env.XAI_API_KEY,
    mistral: process.env.MISTRAL_API_KEY,
    together: process.env.TOGETHER_API_KEY,
    fireworks: process.env.FIREWORKS_API_KEY,
    cerebras: process.env.CEREBRAS_API_KEY,
    perplexity: process.env.PERPLEXITY_API_KEY,
  },
  googleModels: {
    useVertex: process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true',
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION,
  },
  nvidiaModel: {
    apiKey: process.env.NVIDIA_API_KEY,
    baseURL: process.env.NVIDIA_BASE_URL,
  },
  // Other settings
  server: {
    port: Number(process.env.PORT) || DEFAULT_SERVER_PORT,
  },
  paths: {
    root: PATHS.root,
    workspace: process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT || PATHS.workspace,
    logs: process.env.LOG_PATH || PATHS.logs,
    data: process.env.DATA_PATH || PATHS.data,
    sessions: process.env.DATA_PATH ? `${process.env.DATA_PATH}/sessions` : PATHS.sessions,
  },
  default: {
    session: 'default-session',
    profile: 'developer',
    role: 'developer',
    template: 'code-edit',
    model: 'gemma-4-26b',
  },
  gateway: {
    telegram: {
      botToken: process.env.TELEGRAM_BOT_TOKEN,
      chatId: process.env.TELEGRAM_CHAT_ID,
      allowedChatIds: process.env.TELEGRAM_ALLOWED_CHATS,
    },
    slack: {
      botToken: process.env.SLACK_BOT_TOKEN,
      appToken: process.env.SLACK_APP_TOKEN,
      channelId: process.env.SLACK_CHANNEL_ID,
      allowedChannelIds: process.env.SLACK_ALLOWED_CHANNELS,
    },
    discord: {
      botToken: process.env.DISCORD_BOT_TOKEN,
      channelId: process.env.DISCORD_CHANNEL_ID,
      allowedChannelIds: process.env.DISCORD_ALLOWED_CHANNELS,
    },
  },
  media: {
    sttProvider: resolvedSttProvider,
    sttLanguage: resolvedSttLang,
    sttCmd: resolvedSttCmd,
    videoProvider: resolvedVideoProvider,
  },
  voice: {
    enabled: process.env.BRAIN_VOICE_ENABLED === 'true',
    language: process.env.BRAIN_VOICE_LANG || resolvedSttLang || 'ko-KR',
    stt: {
      provider: resolvedSttProvider,
      language: resolvedSttLang,
      cmd: resolvedSttCmd,
      timeoutSec: 10,
    },
    tts: {
      provider: process.env.BRAIN_TTS_PROVIDER || process.env.YONGYEON_TTS_PROVIDER || 'browser:local',
      voice: process.env.BRAIN_TTS_VOICE || process.env.YONGYEON_TTS_VOICE || 'default',
      rate: resolvedTtsRate,
      url: process.env.BRAIN_TTS_URL || process.env.YONGYEON_TTS_URL || undefined,
      protocol: process.env.BRAIN_TTS_PROTOCOL || process.env.YONGYEON_TTS_PROTOCOL || 'generic',
      model: process.env.BRAIN_TTS_MODEL || process.env.YONGYEON_TTS_MODEL || undefined,
      cmd: process.env.BRAIN_TTS_CMD || process.env.YONGYEON_TTS_CMD || undefined,
    },
    channels: {
      desktop: {
        speakerEnabled: true,
        allowLocalSpeak: true,
      },
      telegram: {
        inboundStt: true,
        outboundVoiceReply: process.env.BRAIN_TELEGRAM_VOICE_REPLY || 'disabled',
        outboundFormat: 'ogg-opus',
        blockLocalSpeakerFallback: true,
      },
      slack: {
        inboundStt: true,
        outboundVoiceReply: process.env.BRAIN_SLACK_VOICE_REPLY || 'disabled',
      },
      discord: {
        inboundStt: true,
        outboundVoiceReply: process.env.BRAIN_DISCORD_VOICE_REPLY || 'disabled',
      },
      webCockpit: {
        liveStudioEnabled: process.env.BRAIN_GATEWAY_COCKPIT === 'true',
        mode: 'ptt',
        inputSampleRate: 16000,
        outputSampleRate: 24000,
      },
      yongyeon: {
        voiceEnabled: false,
        idleMonologue: true,
        lipSyncEnabled: true,
      },
    },
    safety: {
      explicitOptInOnly: true,
      allowSilentCloudFallback: false,
      killSwitchEnabled: true,
      bargeInKeywords: ['stop', 'cancel', '멈춰'],
    },
  },
};

export default config;
