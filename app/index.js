// app/index.js
const path = require('path');
const config = require('../config');
const logger = require('../log');
const modelManager = require('../models');
const skillbookManager = require('../skillbook');
const stateManager = require('../state');
const engine = require('./engine');

class BrainHarnessApplication {
  constructor() {
    this.isInitialized = false;
  }

  /**
   * 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 초기화합니다.
   */
  async initialize() {
    if (this.isInitialized) return;

    try {
      // 1. 로거 초기화: 이제 파일 경로가 아닌 '로그 루트 디렉토리'를 설정합니다.
      const logDir = path.join(config.get('paths.logs'));
      logger.init(logDir);
      //2. session 초기화
      stateManager.setStateDir(path.join(config.get('paths.data'), 'sessions'));
      const session = stateManager.loadSession(config.get('default.session'));
      stateManager.saveSession(session);
      // 2. 모델 매니저 초기화
      await modelManager.init();
      modelManager.setActiveModel(session.context.activeModel);
      logger.info('[App Initialization] Initializing Configuration-Driven Model Managers...');

      // 3. 스킬북 로드 확인
      const registeredSkills = Object.keys(skillbookManager);
      logger.info(`[App Initialization] Loaded Agent Skills: [${registeredSkills.join(', ')}]`);


      this.isInitialized = true;
      logger.info('[App Initialization] Brain Harness MVP Core System Ready.');
      return session;
    } catch (error) {
      console.error('[Critical] Initialization failed:', error);
      throw error;
    }
  }

  /**
   * 사용자 쿼리를 입력받아 에이전트 엔진에 실행을 요청합니다.
   */
  async run(roleId, templateId, userInput, history = []) {
    if (!this.isInitialized) await this.initialize();

    try {
      // 분리된 엔진의 실행 루프를 호출하여 최종 결과 반환
      return await engine.executeLoop(roleId, templateId, userInput, history);
    } catch (error) {
      logger.error(`[App Execution Failure] ${error.message}`, { error });
      return {
        result: { status: 'failed', error: error.message },
        history: [...history, `Error: ${error.message}`],
      };
    }
  }
}

module.exports = new BrainHarnessApplication();