// app/engine.js
// XML-Native Engine Loop for Brain Agent Protocol v2.0.0
// Uses guards/agent-schema.js directly for all parsing/building

const logger = require('../log');
const harnessCore = require('../harness');
const skillbookManager = require('../skillbook');
const {
  // Parsing
  parseAgentXml,
  parseToolCall,
  parseToolResult,
  parseErrorResponse,
  parseContextLayer,
  safeCDATA,
  // Validation
  safeValidateAgentResponse,
} = require('../guards/agent-schema');

class BrainHarnessEngine {
  constructor() {
    this.MAX_ITERATIONS = 20;
  }

  async executeLoop(session, userInput, history = []) {
    logger.info(
      `[Engine] Starting XML-Native execution loop for Role: ${session.context.currentRole}`,
      { userInput },
    );

    let currentHistory = [...history];
    let stats = { apiCalls: 0, tokens: 0 };

    try {
      // Check plan mode
      if (session.context.activeTask === true) {
        return await this._runPlanMode(
          session,
          userInput,
          currentHistory,
          stats,
        );
      }

      return await this._runStep(session, userInput, currentHistory, stats);
    } catch (error) {
      logger.error(`[Engine Execution Failure] ${error.message}`, { error });
      throw error;
    }
  }

  /**
   * Plan mode: generate plan then execute each step
   */
  async _runPlanMode(session, userInput, history, stats) {
    const summarized = this._summarizeHistory(history);
    const planOutput = await harnessCore.execute(
      session.context.currentRole,
      'make-plan',
      userInput,
      summarized,
    );
    stats.apiCalls++;

    const plan = this._parsePlan(planOutput);
    let currentHistory = [...history];
    currentHistory.push(`User: ${userInput}`);
    currentHistory.push(`AI (Plan): ${planOutput}`);

    let stepResult = null;
    for (const step of plan.steps) {
      const stepInput = `Execute task step: ${step.description}. Goal: ${step.goal}`;
      const cleanHistory = this._prepareCleanHistory(currentHistory);
      stepResult = await this._runStep(session, stepInput, cleanHistory, stats);
      logger.info(`[Engine] Step result: ${stepResult.result.output}`);
      currentHistory = stepResult.history;
    }

    return this._formatResponse(stepResult.result.output, stats);
  }

  /**
   * Single step execution (Reasoning -> Action -> Observation loop)
   */
  async _runStep(session, input, history, stats) {
    let iteration = 0;
    let currentInput = input;
    const currentHistory = [...history];

    while (true) {
      if (
        session.context.activeTask === false &&
        iteration >= this.MAX_ITERATIONS
      ) {
        throw new Error(
          `Maximum tool execution iterations (${this.MAX_ITERATIONS}) reached.`,
        );
      }

      // Step 1: Harness Core 실행 (Reasoning)
      const output = await harnessCore.execute(
        session.context.currentRole,
        session.context.currentTemplate,
        currentInput,
        currentHistory,
      );
      stats.apiCalls++;

      // Step 2: XML 파싱 및 검증
      const validation = safeValidateAgentResponse(output);

      if (!validation.success) {
        // Validation failed - feed error back to model
        logger.warn(
          `[Engine] XML Validation failed: ${validation.error?.message}`,
        );
        currentInput = this._buildCorrectionPrompt(validation.error);
        iteration++;
        continue;
      }

      const parsed = validation.data;
      const actionType = this._detectActionType(output);

      // Step 3: Handle action based on type
      if (output.includes('<thinking') && parsed.thinking) {
        // Streaming: emit to UI but continue loop
        logger.info(`${parsed.thinking}`);
      }
      if (actionType === 'tool_call' && parsed.tool_call) {
        logger.info(
          `[Engine] Tool Call Intercepted - Iteration ${iteration + 1}`,
        );

        // Execute tool
        const toolResult = await this._executeToolCall(parsed.tool_call);
        // Update history (Observation)
        currentHistory.push({
          input: currentInput,
          result: { output: output },
        });
        currentHistory.push(`System: ${toolResult.output ?? toolResult.error}`);

        // Build next input with tool result
        currentInput = this._buildToolFeedback(toolResult);
        iteration++;
        continue;
      }
      if (actionType === 'partial_response' && parsed.partial_response) {
        // Streaming: emit to UI but continue loop
        logger.info(`[Engine] Partial response: ${parsed.partial_response}`);
        currentInput = `partial complete`;
        iteration++;
        continue;
      }
      if (actionType === 'final_response' && parsed.final_response) {
        return this._formatResponse(parsed.final_response, stats);
      }

      if (actionType === 'error_response' && parsed.error_response) {
        // Model returned error - retry with hint
        logger.warn(
          `[Engine] Model error response: ${parsed.error_response.message}`,
        );
        currentInput = this._buildErrorRetryPrompt(parsed.error_response);
        iteration++;
        continue;
      }

      // No recognized action - ask model to continue
      currentInput =
        '[SYSTEM] No valid action detected. You must include one of: <tool_call>, <final_response>, <partial_response>, or <error_response>.';
      iteration++;
    }
  }

  /**
   * Build feedback prompt after tool execution
   */
  _buildToolFeedback(toolResult) {
    const status = toolResult.success ? 'SUCCESS' : 'FAILED';
    return (
      `[TOOL RESULT: ${status}]\n` +
      `Request ID: ${toolResult.request_id}\n` +
      `Skill: ${toolResult.skill}.${toolResult.skillName}\n` +
      `Summary: ${toolResult.summary}\n` +
      (toolResult.output ? `Output: ${toolResult.output}\n` : '') +
      (toolResult.error ? `Error: ${toolResult.error}\n` : '') +
      '\nReview these results and proceed to the next step or provide final answer.'
    );
  }

  /**
   * Build correction prompt for validation failures
   */
  _buildCorrectionPrompt(error) {
    return (
      `[SYSTEM CORRECTION]\nYour previous response failed XML validation.\n` +
      `Error: ${error?.message || 'Unknown validation error'}\n\n` +
      `You MUST respond with a valid <agent_response> containing exactly one of:\n` +
      `- <tool_call> for tool execution\n` +
      `- <final_response> for completion\n` +
      `- <partial_response> for streaming progress\n` +
      `- <error_response> for errors\n\n` +
      `Fix the format and try again.`
    );
  }

  /**
   * Build retry prompt for model error responses
   */
  _buildErrorRetryPrompt(errorResponse) {
    return (
      `[SYSTEM RETRY]\nThe system suggests a retry:\n` +
      `Code: ${errorResponse.code}\n` +
      `Message: ${errorResponse.message}\n` +
      (errorResponse.retry_with
        ? `Suggested action: <tool_call> with skill="${errorResponse.retry_with.skill}", skillName="${errorResponse.retry_with.skillName}"\n`
        : '') +
      '\nPlease correct and continue.'
    );
  }

  /**
   * Prepare clean history for context window management
   */
  _prepareCleanHistory(history) {
    return history.filter((msg, index) => {
      if (
        index > 0 &&
        history[index - 1].includes('Tool Results') &&
        msg.includes('[TOOL EXECUTION RESULTS]')
      ) {
        return false;
      }
      return true;
    });
  }

  /**
   * Parse plan output from make-plan template
   */
  _parsePlan(planText) {
    const steps = [];
    const stepRegex = /<step>([\s\S]*?)<\/step>/g;
    let match;
    while ((match = stepRegex.exec(planText)) !== null) {
      steps.push(JSON.parse(match[1]));
    }
    return { steps };
  }

  /**
   * Summarize history for plan mode
   */
  _summarizeHistory(history) {
    if (!history.length) return '';
    const recent = history.slice(-6);
    return recent.map((h, i) => `${i + 1}. ${h.substring(0, 200)}`).join('\n');
  }

  _formatResponse(output, stats) {
    const footer = `\n\n---\nAPI Calls: ${stats.apiCalls} | Tokens: ${stats.tokens}`;
    return { result: { status: 'completed', output: output + footer } };
  }
  _detectActionType(output) {
    if (output.includes('<final_response>')) return 'final_response';
    if (output.includes('<tool_call>')) return 'tool_call';
    if (output.includes('<error_response>')) return 'error_response';
    if (output.includes('<partial_response>'))return 'partial_response';
    return null;
  }

  async _executeToolCall(skill) {
    let results = '';
    try {
      const result = await skillbookManager.run(
        skill.skill,
        skill.skillName,
        JSON.parse(skill.args),
      );
      results = {
        request_id: skill.request_id,
        skill: skill.skill,
        skillName: skill.skillName,
        success: true,
        output: safeCDATA(result),
        summary: skill.request_id,
        tokens_used: result.length,
      };
    } catch (err) {
      results = {
        request_id: skill.request_id,
        skill: skill.skill,
        skillName: skill.skillName,
        success: false,
        summary: skill.request_id,
        error: err,
        tokens_used: err.length,
      };
    }

    return results;
  }
}

module.exports = new BrainHarnessEngine();
