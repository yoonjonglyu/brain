// src/index.js
const path = require('path');
const logger = require('./log'); // LOGGING.md 시스템
const modelManager = require('./models'); // MODELS.md 시스템
const promptBook = require('./prompts'); // PROMPTS.md 시스템
const skillbookManager = require('./skillbook'); // SKILLBOOK.md 시스템
const harnessCore = require('./harness'); // 하네스 코어 피드백 루프

class BrainHarnessApplication {
  constructor() {
    this.isInitialized = false;
  }

  /**
   * 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 초기화합니다.
   */
  async initialize() {
    if (this.isInitialized) return;
    // 1. 로거 초기화 (LOGGING.md 명세 준수: 저장 경로 지정)
    const logPath = path.join(process.cwd(), './test');
    logger.init(logPath);
    logger.info(
      '[App Initialization] Starting Brain Harness Application Engine...',
    );

    // 2. 모델 매니저 싱글톤 초기화 (MODELS.md 명세: registry.json 로드 및 프로바이더 준비)
    await modelManager.init();
    modelManager.setActiveModel('gemma4-31b'); // 기본 모델을 Google로 설정 (config 기반)
    logger.info(
      '[App Initialization] Initializing Configuration-Driven Model Managers...',
    );

    // 3. 동적 스킬북 스캔 완동 확인
    // skillbook/index.js가 로드되면서 주입 완료된 상태
    const registeredSkills = Object.keys(skillbookManager);
    logger.info(
      `[App Initialization] Loaded Agent Skills: [${registeredSkills.join(', ')}]`,
    );

    this.isInitialized = true;
    logger.info('[App Initialization] Brain Harness MVP Core System Ready.');
  }

  /**
   * 사용자 쿼리를 입력받아 에이전트를 자율 구동하는 메인 파이프라인
   * @param {string} roleId - 에이전트 신분 (e.g., 'developer')
   * @param {string} templateId - 태스크 지시서 템플릿 (e.g., 'code-generation')
   * @param {string} userInput - 유저가 터미널이나 UI에 친 날것의 입력문
   */
  async run(roleId, templateId, userInput) {
    if (!this.isInitialized) {
      await this.initialize();
    }

    logger.info(
      `[User Request Ingested] Swapping context to [Role: ${roleId}]`,
      { userInput },
    );

    try {
      // Step 1. 하네스 제어 파이프라인 작동 (가드레일 검사 및 무결성 실패 시 자가 교정 Retry 루프 진행)
      // 하네스 코어가 완벽히 필터링하고 통제한 최종 '안전한 모델 출력'을 획득함
      const securedOutput = await harnessCore.execute(
        roleId,
        templateId,
        userInput,
      );

      // Step 2. 모델 출력물 내에 도구(Skill) 호출 요구가 포함되어 있는지 인터셉트 파싱
      // 대표님의 아키텍처 규칙상 'developer'는 XML 태그 형식을 취합니다.
      if (
        securedOutput.includes('<execute_skill>') &&
        securedOutput.includes('</execute_skill>')
      ) {
        logger.info(
          '[Tool Call Intercepted] Model requested physical action execution.',
        );

        // 정교한 정규식을 사용해 스킬명과 인자(JSON)를 안전하게 파싱
        const actionResult = await this._handleXmlToolExecution(securedOutput);

        // 만약 액션 결과가 나왔다면, 시스템 아키텍처 고도화 시
        // 이 결과를 다시 promptBook에 주입하여 다음 턴(생각)을 이어가게 만듭니다.
        return {
          status: 'tool_executed',
          output: securedOutput,
          toolResult: actionResult,
        };
      }

      // 도구 호출 없이 일반 답변으로 끝난 경우 최종 결과 반환
      return {
        status: 'completed',
        output: securedOutput,
        toolResult: null,
      };
    } catch (error) {
      logger.error(
        `[App Execution Failure] Task collapsed. Critical error encountered.`,
        { error: error.message },
      );
      return {
        status: 'failed',
        error: error.message,
      };
    }
  }

  /**
   * 내부 메서드: 모델의 XML 출력 포맷에서 툴 호출 정보를 안전하게 파싱하여 skillbook에 전달 및 실행
   */
  async _handleXmlToolExecution(modelOutput) {
    try {
            // 1. 모델이 <file_write path="..."> 형태로 출력하는 경우를 고려한 정규식
      const fileWriteMatch = modelOutput.match(/<file_write path="([^"]+)">([\s\S]*?)<\/file_write>/);
      
      if (fileWriteMatch) {
        const filePath = fileWriteMatch[1];
        const content = fileWriteMatch[2];
        
        // 'file' 스킬을 호출하여 실행
        return await skillbookManager.runSkill('file', 'writeFileAsync', { 
            filePath: filePath, 
            data: content 
        });
      }
      // <execute_skill> 스킬폴더명 </execute_skill> 추출
      const skillNameMatch = modelOutput.match(
        /<execute_skill>([\s\S]*?)<\/execute_skill>/,
      );
      // 내부 파라미터 블록 <args> JSON </args> 또는 스키마 매칭 부분 파싱
      const argsMatch = modelOutput.match(/<args>([\s\S]*?)<\/args>/);

      if (!skillNameMatch) {
        throw new Error(
          'XML 구조 내에 유효한 execute_skill 타겟 폴더명이 존재하지 않습니다.',
        );
      }

      const skillName = skillNameMatch[1].trim();
      let args = {};

      if (argsMatch) {
        args = JSON.parse(argsMatch[1].trim());
      }

      // 스킬북 매니저의 물리적 실행 기능 호출
      const executionResult = await skillbookManager.runSkill(skillName, args);
      return executionResult;
    } catch (parseError) {
      logger.error(
        '[App Tool Parser Error] Failed to parse and trigger required skill attributes',
        { error: parseError.message },
      );
      return {
        success: false,
        error: `Tool execution format exploded: ${parseError.message}`,
      };
    }
  }
}

// 런타임 구동 테스트 시나리오 예시 실행 (CLI 가동 모듈)
if (require.main === module) {
  (async () => {
    const app = new BrainHarnessApplication();
    await app.initialize();

    // 가상의 구동 시나리오 트리거
    // 유저의 입력문: "src/main.js 파일을 만들고 콘솔 로그 찍어줘"
    // 하네스 파이프라인을 거치며 안전하게 코드가 작성되고 스킬북이 트리거되는 백엔드 완동 플로우
    const testResult = await app.run(
      'coder',
      'code-generation',
      './main.js 파일 생성하고 \'console.log("Harness Enabled");\' 코드를 작성해 줘.',
    );

    console.log(
      '\n=================== MVP RUNTIME EXECUTION TRACE ===================',
    );
    console.log(JSON.stringify(testResult, null, 2));
    console.log(
      '===================================================================\n',
    );
  })();
}

module.exports = new BrainHarnessApplication();
