// src/index.js
const path = require('path');
const logger = require('./log'); // LOGGING.md 시스템
const modelManager = require('./models'); // MODELS.md 시스템
const promptBook = require('./prompts'); // PROMPTS.md 시스템
const skillbookManager = require('./skillbook'); // SKILLBOOK.md 시스템
const harnessCore = require('./harness'); // 하네스 코어 피드백 루프
const stateManager = require('./state'); // STATE.md 시스템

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
    const logPath = path.join(process.cwd(), './test.log');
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
   * @param {Array} history - 대화 기록
   * @returns {Promise<{result: Object, history: Array}>} 최종 결과와 갱신된 히스토리 반환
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
      // Step 1. 하네스 제어 파이프라인 작동
      const securedOutput = await harnessCore.execute(
        roleId,
        templateId,
        userInput,
        history,
      );

      // Step 2. 모델 출력물 내에 도구(Skill) 호출 요구가 포함되어 있는지 인터셉트 파싱
      if (
        securedOutput.includes('<execute_skill>') &&
        securedOutput.includes('</execute_skill>')
      ) {
        logger.info('[Tool Call Intercepted] Model requested action.');

        const actionResult = await this._handleXmlToolExecution(securedOutput);

        // 3. 실행 결과를 모델에게 다시 전달 (재귀 호출)
        const feedback = `[TOOL EXECUTION RESULTS]\n${JSON.stringify(actionResult, null, 2)}\n\nReview these results and next task.`;

        logger.info(
          '[Tool Execution] Feeding results back to model for next step.',
        );

        const newHistory = [
          ...history,
          `User: ${userInput}`,
          `AI: ${securedOutput}`,
          `System: Tool Results: ${JSON.stringify(actionResult)}`,
        ];

        // 재귀 호출 결과에서 최종 결과와 히스토리를 받아옴
        return await this.run(roleId, templateId, feedback, newHistory);
      }

      // 도구 호출 없이 일반 답변으로 끝난 경우
      return {
        result: {
          status: 'completed',
          output: securedOutput,
          toolResult: null,
        },
        history: [
          ...history,
          `User: ${userInput}`,
          `AI: ${securedOutput}`,
        ],
      };
    } catch (error) {
      logger.error(
        `[App Execution Failure] Task collapsed. Critical error encountered.`,
        { error: error.message },
      );
      return {
        result: {
          status: 'failed',
          error: error.message,
        },
        history: [
          ...history,
          `User: ${userInput}`,
          `Error: ${error.message}`,
        ],
      };
    }
  }

  /**
   * 내부 메서드: 모델의 XML 출력 포맷에서 툴 호출 정보를 안전하게 파싱하여
   * 여러 개의 스킬 호출을 순차적으로 처리합니다.
   */
  async _handleXmlToolExecution(modelOutput) {
    const results = [];

    const toolCallRegex =
      /<execute_skill>([\s\S]*?)<\/execute_skill>\s*<skillName>([\s\S]*?)<\/skillName>\s*<args>([\s\S]*?)<\/args>/g;

    let match;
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

    return results;
  }
}

// 런타임 구동: 사용자 입력을 직접 받는 대화형 인터페이스
if (require.main === module) {
  const readline = require('readline');

  (async () => {
    const app = new BrainHarnessApplication();
    await app.initialize();

    // 세션 관리 설정
    let currentSessionId = 'default-session';
    let session = stateManager.loadSession(currentSessionId);

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: 'Agent > ',
    });

    console.log(
      'Brain Harness Ready. Commands: /clear, /list, /set [role|template] [value], /session [id], exit',
    );
    rl.prompt();

    rl.on('line', async (line) => {
      const input = line.trim();

      if (input.toLowerCase() === 'exit') process.exit(0);

      if (input === '/clear') {
        session.history = [];
        stateManager.saveSession(session);
        console.log('✅ Context cleared.');
      } else if (input === '/list') {
        const fs = require('fs');
        console.log(
          'Roles:',
          fs.readdirSync('./roles').map((f) => f.replace('.json', '')),
        );
        console.log(
          'Templates:',
          fs
            .readdirSync('./prompts/templates')
            .map((f) => f.replace('.txt', '')),
        );
        console.log(
          `Current Session: ${currentSessionId}`,
          `Role=${session.currentRole}, Template=${session.currentTemplate}`,
        );
      } else if (input.startsWith('/set ')) {
        const [, key, val] = input.split(' ');
        if (key === 'role') session.currentRole = val;
        else if (key === 'template') session.currentTemplate = val;
        stateManager.saveSession(session);
        console.log(`✅ Set ${key} to ${val}`);
      } else if (input.startsWith('/session ')) {
        const [, id] = input.split(' ');
        currentSessionId = id;
        session = stateManager.loadSession(currentSessionId);
        console.log(`✅ Switched to session: ${currentSessionId}`);
      } else if (input) {
        console.log('🤖 Thinking...');
        
        // 세션 상태를 기반으로 실행
        const { result, history: updatedHistory } = await app.run(
          session.currentRole,
          session.currentTemplate,
          input,
          session.history,
        );

        // 실행 후 히스토리 업데이트 및 세션 저장
        session.history = updatedHistory;
        stateManager.saveSession(session);

        // --- Visual Improvement Start ---
        console.log('\n\x1b[1m\x1b[34m%s\x1b[0m', '--- Execution Result ---');
        if (result.status === 'completed') {
          console.log('\x1b[32m%s\x1b[0m', '✅ Status: Completed');
          console.log('─'.repeat(50));
          console.log(result.output);
          console.log('─'.repeat(50));
        } else {
          console.log('\x1b[31m%s\x1b[0m', '❌ Status: Failed');
          console.log('─'.repeat(50));
          console.log(`\x1b[31m${result.error}\x1b[0m`);
          console.log('─'.repeat(50));
        }
        console.log('');
        // --- Visual Improvement End ---
      }

      rl.prompt();
    });
  })();
}

module.exports = new BrainHarnessApplication();
