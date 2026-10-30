// config/harness-config.ts
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(__dirname, '../../../.env') });

const config = {
  // 기본 시스템 설정
  system: {
    env: process.env.NODE_ENV || 'development',
    logLevel: process.env.LOG_LEVEL || 'info',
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
  paths: {
    root: path.join(__dirname, '../../../'),
    logs: process.env.LOG_PATH || path.join(__dirname, '../../../data/logs'),
    data: process.env.DATA_PATH || path.join(__dirname, '../../../data'),
    sessions: path.join(process.env.DATA_PATH || path.join(__dirname, '../../../data'), 'sessions'),
  },
  default: {
    session: 'default-session',
    role: 'coder',
    template: 'code-generation',
    model: 'gemma-4-26b',
  },
  gateway: {
    telegram: {
      botToken: process.env.TELEGRAM_BOT_TOKEN,
      chatId: process.env.TELEGRAM_CHAT_ID,
    },
  },
};

export default config;
module.exports = config;
