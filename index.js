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
  async run(roleId, templateId, userInput, history = []) {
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
        history,
      );

      // Step 2. 모델 출력물 내에 도구(Skill) 호출 요구가 포함되어 있는지 인터셉트 파싱
      // 대표님의 아키텍처 규칙상 'developer'는 XML 태그 형식을 취합니다.
      if (
        securedOutput.includes('<execute_skill>') &&
        securedOutput.includes('</execute_skill>')
      ) {
        logger.info('[Tool Call Intercepted] Model requested action.');

        // 정교한 정규식을 사용해 스킬명과 인자(JSON)를 안전하게 파싱

        const actionResult = await this._handleXmlToolExecution(securedOutput);

        // 만약 액션 결과가 나왔다면, 시스템 아키텍처 고도화 시
        // 이 결과를 다시 promptBook에 주입하여 다음 턴(생각)을 이어가게 만듭니다.
        // 3. 실행 결과를 모델에게 다시 전달 (중요!)
        // 이전 요청(userInput) + 도구 호출(securedOutput) + 실행 결과(actionResults)를 조합
        const feedback = `[TOOL EXECUTION RESULTS]\n${JSON.stringify(actionResult, null, 2)}\n\nReview these results and next task.`;

        logger.info(
          '[Tool Execution] Feeding results back to model for next step.',
        );
        // 히스토리에 현재 턴 기록 추가 (모델이 내가 뭘 했는지 기억하게 함)
        const newHistory = [
          ...history,
          `User: ${userInput}`,
          `AI: ${securedOutput}`,
          `System: Tool Results: ${JSON.stringify(actionResult)}`,
        ];
        // 재귀 호출: 모델이 결과를 보고 다음 작업을 결정 (Self-Correction/Continuation)
        return await this.run(roleId, templateId, feedback, newHistory);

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
   * 내부 메서드: 모델의 XML 출력 포맷에서 툴 호출 정보를 안전하게 파싱하여
   * 여러 개의 스킬 호출을 순차적으로 처리합니다.
   */
  async _handleXmlToolExecution(modelOutput) {
    const results = [];

    // 정규식에 'g' (global) 플래그를 추가하여 모든 태그를 찾습니다.
    const toolCallRegex =
      /<execute_skill>([\s\S]*?)<\/execute_skill>\s*<skillName>([\s\S]*?)<\/skillName>\s*<args>([\s\S]*?)<\/args>/g;

    let match;
    // 모든 매칭 항목을 순회
    while ((match = toolCallRegex.exec(modelOutput)) !== null) {
      const [fullMatch, skillName, skillFunctionName, argsJson] = match;

      try {
        const args = JSON.parse(argsJson.trim());
        logger.info(
          `[Tool Execution] Executing Skill: ${skillName.trim()} -> ${skillFunctionName.trim()}`,
        );

        const executionResult = await skillbookManager.run(
          skillName.trim(),
          skillFunctionName.trim(),
          args,
        );

        results.push({
          skill: skillName.trim(),
          function: skillFunctionName.trim(),
          success: true,
          result: executionResult,
        });
      } catch (err) {
        logger.error(
          `[Tool Execution Error] Failed to execute ${skillName.trim()}`,
          { error: err.message },
        );
        results.push({
          skill: skillName.trim(),
          success: false,
          error: err.message,
        });
      }
    }

    return results; // 여러 스킬의 실행 결과 배열 반환
  }
}

// 런타임 구동: 사용자 입력을 직접 받는 대화형 인터페이스
if (require.main === module) {
  const readline = require('readline');

  (async () => {
    const app = new BrainHarnessApplication();
    await app.initialize();

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: 'Agent > '
    });

    console.log('Brain Harness Ready. Type "exit" to quit.');
    rl.prompt();

    rl.on('line', async (line) => {
      const input = line.trim();
      if (input.toLowerCase() === 'exit') process.exit(0);
      if (!input) {
        rl.prompt();
        return;
      }

      console.log('🤖 Thinking...');
      
      // 사용자 입력을 직접 전달 (role과 template은 기본값으로 고정하거나 상황에 맞게 확장 가능)
      const result = await app.run(
        'coder', 
        'code-generation', 
        input
      );

      console.log('\n--- Execution Result ---');
      console.log(JSON.stringify(result, null, 2));
      
      rl.prompt();
    });
  })();
}

module.exports = new BrainHarnessApplication();
