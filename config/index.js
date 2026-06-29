const fs = require('fs');
const path = require('path');
require('dotenv').config(); // 환경 변수 로드 (.env 파일)

class ConfigManager {
  constructor() {
    this.config = {
      // 기본 시스템 설정
      system: {
        env: process.env.NODE_ENV || 'development',
        logLevel: process.env.LOG_LEVEL || 'info',
      },
      // API Key 등 보안 정보
      keys: {
        openai: process.env.OPENAI_API_KEY,
        anthropic: process.env.ANTHROPIC_API_KEY,
        gemini: process.env.GEMINI_API_KEY, // 추가
      },
      googleModels: {
        useVertex: process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true',
        project: process.env.GOOGLE_CLOUD_PROJECT,
        location: process.env.GOOGLE_CLOUD_LOCATION,
      },
      // 기타 설정
      paths: {
        logs: process.env.LOG_PATH || path.join(__dirname, '../data/logs'),
        data: process.env.DATA_PATH || path.join(__dirname, '../data'),
      },
      default: {
        session: 'default-session',
        role: 'coder',
        template: 'code-generation',
        model: 'gemma4-26b',
      }
    };
  }

  /**
   * 설정 값 조회
   * @param {string} key - 예: 'keys.openai'
   */
  get(key) {
    return key.split('.').reduce((obj, i) => obj[i], this.config);
  }
}

module.exports = new ConfigManager();
