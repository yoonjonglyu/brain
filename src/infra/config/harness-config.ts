// config/harness-config.ts
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import PATHS, { isTestEnvironment } from '../paths';

// 테스트 샌드박스 실행 시에는 로컬/CI .env(.env.example 복사본 포함)가 NODE_ENV=test 등을 덮어쓰지 않도록 로드 생략.
// 비테스트 실행 시 우선순위: 명시적 process.env > 프로젝트/작업 디렉터리 .env > 전역 ~/.brain/.env
if (!isTestEnvironment()) {
  if (fs.existsSync(PATHS.env)) {
    dotenv.config({ path: PATHS.env });
  }

  const globalEnvPath = path.join(PATHS.userHome, '.env');
  if (fs.existsSync(globalEnvPath)) {
    dotenv.config({ path: globalEnvPath });
  }
}

const config = {
  // 기본 시스템 설정
  system: {
    env: process.env.NODE_ENV || 'development',
    logLevel: process.env.LOG_LEVEL || 'info',
    locale: (process.env.BRAIN_LOCALE || (process.env.LANG?.startsWith('ko') ? 'ko' : 'en')) as 'en' | 'ko',
  },
  // API Key 등 보안 정보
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
  // 기타 설정
  server: {
    port: Number(process.env.PORT) || 3199,
  },
  paths: {
    root: PATHS.root,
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
module.exports = config;
