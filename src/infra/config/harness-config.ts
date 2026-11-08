// config/harness-config.ts
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import PATHS from '../paths';

// 1. 전역 사용자 환경변수 (~/.brain/.env) 우선 로드
const globalEnvPath = path.join(PATHS.userHome, '.env');
if (fs.existsSync(globalEnvPath)) {
  dotenv.config({ path: globalEnvPath });
}

// 2. 프로젝트 및 작업 디렉터리 .env 로드 (프로젝트 설정이 전역을 오버라이드)
if (fs.existsSync(PATHS.env)) {
  dotenv.config({ path: PATHS.env, override: true });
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
    },
  },
};

export default config;
module.exports = config;
