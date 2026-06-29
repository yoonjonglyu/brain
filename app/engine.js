// app/engine.js
const logger = require('../log');
const skillbookManager = require('../skillbook');
const harnessCore = require('../harness');

class BrainHarnessEngine {
  constructor() {
    this.MAX_ITERATIONS = 10;
    this.HISTORY_LIMIT = 5;
  }

  _summarizeHistory(history) {
    if (history.length <= this.HISTORY_LIMIT) return history;
    return [
      `[System: History truncated. Last ${this.HISTORY_LIMIT} entries shown.]`,
      ...history.slice(-this.HISTORY_LIMIT)
    ];
  }

  async executeLoop(session, userInput, history = []) {
    logger.info(`[Engine] Starting execution loop for Role: ${session.context.currentRole}`, { userInput });

    let currentHistory = [...history];
    let stats = { apiCalls: 0, tokens: 0 };

    try {
      let currentInput = userInput;

      if (session.context.activeTask === true) {
        const summarized = this._summarizeHistory(currentHistory);
        const planOutput = await harnessCore.execute(session.context.currentRole, 'make-plan', userInput, summarized);
        stats.apiCalls++;
        const plan = this._parsePlan(planOutput);

        currentHistory.push(`User: ${userInput}`);
        currentHistory.push(`AI (Plan): ${planOutput}`);

        let stepResult = null;
        for (const step of plan.steps) {
          currentInput = `Execute task step: ${step.description}. Goal: ${step.goal}`;
          // 슬라이딩 윈도우나 요약본 상태로 정제하여 주입합니다.
          const cleanHistory = this._prepareCleanHistory(currentHistory);
          stepResult = await this._runStep(session, currentInput, cleanHistory, stats);
          logger.info(`[Engine] Step result: ${stepResult.result.output}`);
          currentHistory = stepResult.history;
        }

        return this._formatResponse(stepResult.result.output, currentHistory, stats);
      }

      const finalResult = await this._runStep(session, currentInput, currentHistory, stats);
      return this._formatResponse(finalResult.result.output, finalResult.history, stats);
    } catch (error) {
      logger.error(`[Engine Execution Failure] ${error.message}`, { error });
      throw error;
    }
  }
  /**
   * 하네스 컨텍스트 토큰 방어를 위한 이력 정제 헬퍼 함수
   */
  _prepareCleanHistory(history) {
    // 중복된 [TOOL EXECUTION RESULTS] 또는 불필요하게 밀려 들어온
    // User/System 간의 로우 데이터(Raw text) 쌍을 검사하여 하나로 병합하거나 생략합니다.
    return history.filter((msg, index) => {
      // 예: 바로 직전 메시지와 완전히 똑같은 툴 응답 텍스트라면 컨텍스트 윈도우에서 제외
      if (index > 0 && history[index - 1].includes('Tool Results') && msg.includes('[TOOL EXECUTION RESULTS]')) {
        return false;
      }
      return true;
    });
  }
  _formatResponse(output, history, stats) {
    const footer = `\n\n---\nAPI Calls: ${stats.apiCalls} | Tokens: ${stats.tokens}`;
    return { result: { status: 'completed', output: output + footer }, history };
  }

  async _runStep(session, input, history, stats) {
    let iteration = 0;
    let currentInput = input;
    let currentHistory = [...history];

    while (iteration < this.MAX_ITERATIONS) {
      const summarized = this._summarizeHistory(currentHistory);
      const output = await harnessCore.execute(
        session.context.currentRole,
        session.context.currentTemplate,
        currentInput,
        summarized,
      );
      stats.apiCalls++;

      if (this._hasToolCall(output)) {
        const toolResults = await this._handleXmlToolExecution(output);
        currentHistory.push(`User: ${currentInput}`);
        currentHistory.push(`AI: ${output}`);
        currentHistory.push(`System: Tool Results: ${JSON.stringify(toolResults)}`);
        currentInput = `[TOOL EXECUTION RESULTS]\n${JSON.stringify(toolResults, null, 2)}\n\nReview these results and proceed.`;
        iteration++;
        continue;
      }

      return {
        result: { status: 'completed', output: output, toolResult: null },
        history: [...currentHistory, `User: ${currentInput}`, `AI: ${output}`],
      };
    }
    throw new Error(`Maximum tool execution iterations (${this.MAX_ITERATIONS}) reached.`);
  }

  _parsePlan(planText) {
    const getTag = (text, tag) => {
      const regex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`);
      const res = regex.exec(text);
      return res ? res[1].trim() : '';
    };

    const steps = [];
    const stepRegex = /<step>([\s\S]*?)<\/step>/g;
    let match;
    while ((match = stepRegex.exec(planText)) !== null) {
      const stepContent = match[1];
      steps.push({
        description: getTag(stepContent, 'description'),
        goal: getTag(stepContent, 'goal')
      });
    }
    return { steps };
  }

  _hasToolCall(text) {
    return text.includes('<execute_skill>') && text.includes('</execute_skill>');
  }

  async _handleXmlToolExecution(modelOutput) {
    const results = [];
    const toolCallRegex = /<execute_skill>([\s\S]*?)<\/execute_skill>\s*<skillName>([\s\S]*?)<\/skillName>\s*<args>([\s\S]*?)<\/args>/g;
    let match;
    while ((match = toolCallRegex.exec(modelOutput)) !== null) {
      const [, skill, func, argsJson] = match;
      try {
        const result = await skillbookManager.run(skill.trim(), func.trim(), JSON.parse(argsJson.trim()));
        results.push({ skill: skill.trim(), function: func.trim(), success: true, result });
      } catch (err) {
        results.push({ skill: skill.trim(), function: func.trim(), success: false, error: err.message });
      }
    }
    return results;
  }
}

module.exports = new BrainHarnessEngine();