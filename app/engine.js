const logger = require('../log');
const skillbookManager = require('../skillbook');
const harnessCore = require('../harness');

/**
 * BrainHarnessEngine는 에이전트의 자율 구동 루프(Reasoning-Action-Observation)를 담당합니다.
 * UI나 Application 레이어와 분리되어 순수하게 실행 로직만 관리합니다.
 */
class BrainHarnessEngine {
  constructor() {
    this.MAX_ITERATIONS = 10;
  }

  /**
   * 메인 실행 루프
   */
  async executeLoop(roleId, templateId, userInput, history = []) {
    console.log(userInput)
    logger.info(`[Engine] Starting execution loop for Role: ${roleId}`, { userInput });

    let currentInput = userInput;
    let currentHistory = [...history];
    let iteration = 0;

    try {
      while (iteration < this.MAX_ITERATIONS) {
        // Step 1. 하네스 코어 실행 (Reasoning)
        const output = await harnessCore.execute(
          roleId,
          templateId,
          currentInput,
          currentHistory,
        );

        // Step 2. 도구 호출 여부 확인 (Action Check)
        if (this._hasToolCall(output)) {
          logger.info(`[Engine] Tool Call Intercepted - Iteration ${iteration + 1}`);

          const toolResults = await this._handleXmlToolExecution(output);

          // 히스토리 업데이트 (Observation)
          currentHistory.push(`User: ${currentInput}`);
          currentHistory.push(`AI: ${output}`);
          currentHistory.push(`System: Tool Results: ${JSON.stringify(toolResults)}`);

          // 다음 루프를 위한 입력 생성 (Feedback Loop)
          currentInput = `[TOOL EXECUTION RESULTS]\n${JSON.stringify(toolResults, null, 2)}\n\nReview these results and proceed to the next step or provide final answer.`;

          iteration++;
          continue;
        }

        // 도구 호출이 없으면 최종 결과 반환
        return {
          result: {
            status: 'completed',
            output: output,
            toolResult: null,
          },
          history: [
            ...currentHistory,
            `User: ${currentInput}`,
            `AI: ${output}`,
          ],
        };
      }

      throw new Error(`Maximum tool execution iterations (${this.MAX_ITERATIONS}) reached.`);
    } catch (error) {
      logger.error(`[Engine Execution Failure] ${error.message}`, { error });
      throw error;
    }
  }

  /**
   * 모델 출력에 도구 호출 태그가 포함되어 있는지 확인
   */
  _hasToolCall(text) {
    return text.includes('<execute_skill>') && text.includes('</execute_skill>');
  }

  /**
   * XML 포맷의 툴 호출을 파싱하고 실행합니다.
   */
  async _handleXmlToolExecution(modelOutput) {
    const results = [];
    const toolCallRegex = /<execute_skill>([\s\S]*?)<\/execute_skill>\s*<skillName>([\s\S]*?)<\/skillName>\s*<args>([\s\S]*?)<\/args>/g;

    let match;
    while ((match = toolCallRegex.exec(modelOutput)) !== null) {
      const [, skill, func, argsJson] = match;
      const sName = skill.trim();
      const fName = func.trim();

      try {
        const args = JSON.parse(argsJson.trim());
        logger.info(`[Tool Execution] ${sName} -> ${fName}`);

        const result = await skillbookManager.run(sName, fName, args);
        results.push({ skill: sName, function: fName, success: true, result });
      } catch (err) {
        logger.error(`[Tool Execution Error] ${sName}: ${err.message}`);
        results.push({ skill: sName, success: false, error: err.message });
      }
    }
    return results;
  }
}

module.exports = new BrainHarnessEngine();