// config/harness-config.ts
import fs from 'fs';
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

const config = {
  // Base system settings
  system: {
    env: process.env.NODE_ENV || 'development',
    logLevel: process.env.LOG_LEVEL || 'info',
    locale: (process.env.BRAIN_LOCALE || (process.env.LANG?.startsWith('ko') ? 'ko' : 'en')) as 'en' | 'ko',
  },
  // Security credentials such as API keys
  keys: {
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    gemini: process.env.GEMINI_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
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
};

export default config;
