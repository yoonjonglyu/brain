// app/engine.js
// XML-Native Engine Loop for Brain Agent Protocol v2.0.0

const logger = require('../log');
const harnessCore = require('../harness');
const cacheManager = require('../cache');
const {
  executeToolCall,
  buildAgentResponseXml,
  buildSystemFeedbackXml,
  safeValidateAgentResponse,
  escapeXml,
  safeCDATA,
} = require('./tool');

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
   * Plan mode: generate plan in XML then execute each step in XML
   */
  async _runPlanMode(session, userInput, history, stats) {
    const planOutput = await harnessCore.execute(
      session.context.currentRole,
      'make-plan',
      userInput,
      {
        history,
        contextLayer: session.context.context_layer,
        cacheXml: cacheManager.buildXmlContext(session),
      },
    );
    stats.apiCalls++;

    const plan = this._parsePlan(planOutput);
    let currentHistory = [...history];
    currentHistory.push({
      turn: currentHistory.length + 1,
      input: userInput,
      output: planOutput,
    });

    let stepResult = null;
    for (const step of plan.steps) {
      const stepInput = [
        '<step_execution>',
        `  <step id="${escapeXml(String(step.id))}">`,
        `    <description>${escapeXml(step.description)}</description>`,
        step.goal ? `    <goal>${escapeXml(step.goal)}</goal>` : '',
        '  </step>',
        '  <instruction>Execute this step using <tool_call> or report completion in <final_response>.</instruction>',
        '</step_execution>',
      ].filter(Boolean).join('\n');

      stepResult = await this._runStep(session, stepInput, currentHistory, stats);
      logger.info(`[Engine] Step result: ${stepResult.result?.output}`);
      if (stepResult.history) {
        currentHistory = stepResult.history;
      }
    }

    const finalOutput = stepResult?.result?.output || planOutput;
    return this._formatResponse(finalOutput, stats);
  }

  /**
   * Single step execution (Reasoning -> Action -> Observation loop in 100% XML)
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

      // Step 1: Harness Core 실행 (Reasoning) with options
      // Iteration 0에서는 사용자가 설정한 템플릿을 사용하고, 툴 피드백 루프(iteration > 0)에서는 템플릿 재주입 방지
      const currentTemplate = iteration === 0 ? session.context.currentTemplate : '';
      const output = await harnessCore.execute(
        session.context.currentRole,
        currentTemplate,
        currentInput,
        {
          history: currentHistory,
          contextLayer: session.context.context_layer,
          cacheXml: cacheManager.buildXmlContext(session),
        },
      );
      stats.apiCalls++;

      // 캐시 동기화
      cacheManager.updateCacheFromOutput(session, output);

      // Step 2: XML 파싱 및 검증
      const validation = safeValidateAgentResponse(output);

      if (!validation.success) {
        logger.warn(
          `[Engine] XML Validation failed: ${validation.error?.message}`,
        );
        currentInput = this._buildCorrectionPrompt(validation.error);
        iteration++;
        continue;
      }

      const parsed = validation.data;
      const actionType = this._detectActionType(output);

      // Context Layer 동기화 및 세션 보존
      if (parsed.context_layer) {
        session.context = session.context || {};
        session.context.context_layer = {
          ...(session.context.context_layer || {}),
          ...parsed.context_layer,
        };
        if (parsed.context_layer.chat_summary) {
          session.context.chatSummary = parsed.context_layer.chat_summary;
        }
        if (parsed.context_layer.working_memory) {
          session.context.workingMemory = parsed.context_layer.working_memory;
        }
        if (parsed.context_layer.active_plan) {
          session.context.activePlan = parsed.context_layer.active_plan;
        }
      }

      // Step 3: Handle action based on type
      if (output.includes('<thinking>') && parsed.thinking) {
        logger.info(`[Thinking] ${parsed.thinking}`);
      }

      if (actionType === 'tool_call' && parsed.tool_call) {
        logger.info(
          `[Engine] Tool Call Intercepted - Iteration ${iteration + 1}: ${parsed.tool_call.skill}.${parsed.tool_call.skillName}`,
        );

        // Execute tool
        const { toolResult, toolResultXml } = await executeToolCall(parsed.tool_call);

        // Update history (Observation) with compact summary to prevent token explosion
        const summaryText = toolResult.summary || (
          typeof toolResult.output === 'string' && toolResult.output.length > 250
            ? toolResult.output.substring(0, 250) + '... (truncated)'
            : (toolResult.output || toolResult.error || 'Execution done')
        );
        currentHistory.push({
          turn: currentHistory.length + 1,
          input: `<tool_call skill="${parsed.tool_call.skill}" skillName="${parsed.tool_call.skillName}" />`,
          output: `<tool_observation skill="${parsed.tool_call.skill}" status="${toolResult.status || 'success'}">${escapeXml(summaryText)}</tool_observation>`,
        });

        // Build next input strictly as <agent_response> XML
        currentInput = this._buildToolFeedback(toolResult, session.context.context_layer);
        iteration++;
        continue;
      }

      if (actionType === 'partial_response' && parsed.partial_response) {
        logger.info(`[Engine] Partial response: ${parsed.partial_response}`);
        currentInput = this._buildPartialFeedback();
        iteration++;
        continue;
      }

      if (actionType === 'final_response' && parsed.final_response) {
        // 작업 완료 시 active_plan 및 working_memory 정리하여 다음 턴에 잔여물이 전파되지 않도록 초기화
        if (session.context) {
          if (session.context.context_layer) {
            session.context.context_layer.active_plan = null;
            session.context.context_layer.working_memory = null;
          }
          session.context.activePlan = null;
          session.context.workingMemory = null;
        }

        return {
          ...this._formatResponse(parsed.final_response, stats),
          history: currentHistory,
        };
      }

      if (actionType === 'error_response' && parsed.error_response) {
        logger.warn(
          `[Engine] Model error response: ${parsed.error_response.message}`,
        );
        currentInput = this._buildErrorRetryPrompt(parsed.error_response);
        iteration++;
        continue;
      }

      // No recognized action - ask model to continue in XML
      currentInput = this._buildNoActionPrompt();
      iteration++;
    }
  }

  /**
   * Build feedback prompt after tool execution (Pure XML)
   */
  _buildToolFeedback(toolResult, contextLayer) {
    return buildAgentResponseXml({
      context_layer: contextLayer,
      tool_result: toolResult,
      instruction: 'Review the tool_result above and continue with the next <tool_call> or <final_response>.',
    });
  }

  /**
   * Build correction prompt for validation failures (Pure XML)
   */
  _buildCorrectionPrompt(error) {
    return [
      '<agent_response>',
      '  <error_response>',
      '    <code>SCHEMA_VIOLATION</code>',
      `    <message>${escapeXml(error?.message || 'XML Validation Failed')}</message>`,
      '  </error_response>',
      '  <system_guidance>',
      '    <instruction>You MUST respond with a valid <agent_response> containing exactly one of: <tool_call>, <final_response>, <partial_response>, or <error_response>.</instruction>',
      '  </system_guidance>',
      '</agent_response>',
    ].join('\n');
  }

  /**
   * Build retry prompt for model error responses (Pure XML)
   */
  _buildErrorRetryPrompt(errorResponse) {
    const parts = [
      '<agent_response>',
      '  <error_response>',
      `    <code>${escapeXml(errorResponse.code)}</code>`,
      `    <message>${escapeXml(errorResponse.message)}</message>`,
    ];
    if (errorResponse.retry_with) {
      parts.push('    <retry_with>');
      parts.push(`      <skill>${escapeXml(errorResponse.retry_with.skill)}</skill>`);
      parts.push(`      <skillName>${escapeXml(errorResponse.retry_with.skillName)}</skillName>`);
      parts.push(`      <args>${escapeXml(typeof errorResponse.retry_with.args === 'string' ? errorResponse.retry_with.args : JSON.stringify(errorResponse.retry_with.args))}</args>`);
      parts.push('    </retry_with>');
    }
    parts.push('  </error_response>');
    parts.push('  <system_guidance>');
    parts.push('    <instruction>Please correct the arguments or skill and continue.</instruction>');
    parts.push('  </system_guidance>');
    parts.push('</agent_response>');
    return parts.join('\n');
  }

  /**
   * Build partial response acknowledgement (Pure XML)
   */
  _buildPartialFeedback() {
    return [
      '<agent_response>',
      '  <system_guidance>',
      '    <status>partial_received</status>',
      '    <instruction>Partial response received and logged. Continue execution until you produce <final_response>.</instruction>',
      '  </system_guidance>',
      '</agent_response>',
    ].join('\n');
  }

  /**
   * Build unrecognized action prompt (Pure XML)
   */
  _buildNoActionPrompt() {
    return [
      '<agent_response>',
      '  <error_response>',
      '    <code>SCHEMA_VIOLATION</code>',
      '    <message>No valid action tag detected.</message>',
      '  </error_response>',
      '  <system_guidance>',
      '    <instruction>You must include one of: <tool_call>, <final_response>, <partial_response>, or <error_response>.</instruction>',
      '  </system_guidance>',
      '</agent_response>',
    ].join('\n');
  }

  /**
   * Parse plan output from make-plan XML template
   */
  _parsePlan(planText) {
    const steps = [];
    const stepRegex = /<step\b([^>]*)>([\s\S]*?)<\/step>/gi;
    let match;
    while ((match = stepRegex.exec(planText)) !== null) {
      const attrs = match[1];
      const body = match[2].trim();

      const idMatch = attrs.match(/id=['"]?([^'"\s>]+)['"]?/i);
      const id = idMatch ? idMatch[1] : String(steps.length + 1);

      const descMatch = body.match(/<description>([\s\S]*?)<\/description>/i);
      const goalMatch = body.match(/<goal>([\s\S]*?)<\/goal>/i);

      let description = descMatch ? descMatch[1].trim() : body;
      let goal = goalMatch ? goalMatch[1].trim() : '';

      // Fallback for legacy JSON in step
      if (!descMatch && (body.startsWith('{') || body.includes('description:'))) {
        try {
          const parsed = JSON.parse(body);
          description = parsed.description || description;
          goal = parsed.goal || goal;
        } catch {}
      }

      steps.push({ id, description, goal });
    }

    return { steps };
  }

  _formatResponse(output, stats) {
    const cleanOutput = typeof output === 'string'
      ? output.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: \d+$/g, '').trim()
      : String(output || '');
    const footer = `\n\n---\nAPI Calls: ${stats.apiCalls} | Tokens: ${stats.tokens}`;
    return { result: { status: 'completed', output: cleanOutput + footer } };
  }

  _detectActionType(output) {
    if (output.includes('<final_response>')) return 'final_response';
    if (output.includes('<tool_call>')) return 'tool_call';
    if (output.includes('<error_response>')) return 'error_response';
    if (output.includes('<partial_response>')) return 'partial_response';
    return null;
  }
}

module.exports = new BrainHarnessEngine();
