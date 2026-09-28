// core/runner.js
// Brain Harness — 애플리케이션 초기화 + run() 진입점
// app/index.js를 대체합니다. result 중첩 구조를 완전히 제거합니다.

'use strict';
const path = require('path');
const config = require('../config');
const logger = require('../log');
const modelManager = require('../models');
const skillbookManager = require('../skillbook');
const stateManager = require('../state');
const contextManager = require('./context');
const engine = require('./engine');

class BrainRunner {
  /**
   * 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 초기화합니다.
   * @returns {Promise<Object>} 초기화된 세션 객체
   */
  async initialize() {
    try {
      // 1. 로거 초기화
      const logDir = config.get('paths.logs');
      logger.init(logDir);

      // 2. 세션 로드 + 컨텍스트 정규화 (레거시 마이그레이션)
      stateManager.setStateDir(path.join(config.get('paths.data'), 'sessions'));
      const session = stateManager.loadSession(config.get('default.session'));
      contextManager.normalize(session);
      stateManager.saveSession(session);

      // 3. 모델 매니저 초기화
      await modelManager.init();
      const activeModel = session.context.model || config.get('default.model');
      modelManager.setActiveModel(activeModel);
      logger.info('[Runner] Model manager initialized.', { activeModel });

      // 4. 스킬북 확인
      const skills = Object.keys(skillbookManager).filter((k) => k !== 'run');
      logger.info(`[Runner] Loaded skills: [${skills.join(', ')}]`);

      logger.info('[Runner] Brain Harness ready.');
      return session;
    } catch (error) {
      console.error('[Runner] Initialization failed:', error.message);
      throw error;
    }
  }

  /**
   * 사용자 입력을 에이전트 엔진에 전달하고 결과를 반환합니다.
   * 반환 형태: { output: string, stats: Object }
   * (이전 { result: { result: { output } } } 중첩 구조 제거)
   *
   * @param {Object} session
   * @param {string} userInput
   * @param {Array} history - 슬라이딩 윈도우 히스토리
   * @returns {Promise<{ output: string, stats: Object }>}
   */
  async run(session, userInput, history = []) {
    try {
      const result = await engine.run(session, userInput, history);
      // engine.run은 항상 { output, stats, history? } 를 반환합니다.
      return result;
    } catch (error) {
      logger.error(`[Runner] Execution failed: ${error.message}`, { error });
      return {
        output: `❌ 실행 오류: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }
}

module.exports = new BrainRunner();
