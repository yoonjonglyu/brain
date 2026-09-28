// core/engine.js
// Brain Agent XML Protocol v2.0.0 — 루프 제어자 (Loop Controller)
// 책임: Reasoning → Action → Observation 루프 제어만
// XML 빌드: protocol/builder.js 위임
// 컨텍스트 관리: core/context.js 위임
// 툴 실행: skills/index.js 위임

'use strict';
const logger = require('../log');
const harness = require('../harness');
const { HarnessGuardrailError } = require('../harness');
const cacheManager = require('../cache');
const contextManager = require('./context');
const { validate } = require('../protocol/validator');
const {
  detectActionType,
  escapeXml,
} = require('../protocol/parser');
const {
  buildToolFeedbackXml,
  buildCorrectionPromptXml,
  buildNoActionPromptXml,
  buildPartialAckXml,
  buildErrorRetryXml,
  buildStepExecutionXml,
} = require('../protocol/builder');
const { v4: uuidv4 } = require('uuid');
const skillRegistry = require('../skillbook');

const MAX_ITERATIONS = 20;

class BrainEngine {
  /**
   * 메인 실행 루프 진입점
   * @param {Object} session
   * @param {string} userInput
   * @param {Array} history - 슬라이딩 윈도우 히스토리 (최근 N턴)
   * @returns {Promise<{ output: string, stats: Object }>}
   */
  async run(session, userInput, history = []) {
    // 세션 컨텍스트 정규화 (레거시 경로 마이그레이션 포함)
    contextManager.normalize(session);

    logger.info(
      `[Engine] Starting loop. Role: ${session.context.role}, Template: ${session.context.template}`,
      { userInput: userInput.substring(0, 100) },
    );

    const stats = { apiCalls: 0, tokens: 0 };

    // plan 모드
    if (session.context.activeTask === true) {
      return this._runPlanMode(session, userInput, history, stats);
    }

    return this._runStep(session, userInput, history, stats);
  }

  /**
   * 계획 모드: 먼저 plan XML을 생성한 후 각 스텝을 순서대로 실행
   */
  async _runPlanMode(session, userInput, history, stats) {
    const planOutput = await harness.execute(
      session.context.role,
      'make-plan',
      userInput,
      {
        history,
        contextLayer: contextManager.getLayer(session),
        cacheXml: cacheManager.buildXmlContext(session),
      },
    );
    stats.apiCalls++;

    const plan = this._parsePlan(planOutput);
    const currentHistory = [
      ...history,
      {
        turn: history.length + 1,
        input: userInput,
        output: planOutput,
      },
    ];

    let stepResult = null;
    for (const step of plan.steps) {
      const stepInput = buildStepExecutionXml(step);
      stepResult = await this._runStep(session, stepInput, currentHistory, stats);
      if (stepResult.history) {
        currentHistory.push(...(stepResult.history || []));
      }
    }

    const finalOutput = stepResult?.output || planOutput;
    return { output: finalOutput, stats, history: currentHistory };
  }

  /**
   * 단일 스텝: Reasoning → Action → Observation 루프
   * MAX_ITERATIONS 내에서 final_response에 도달해야 합니다.
   */
  async _runStep(session, input, history, stats) {
    let iteration = 0;
    let currentInput = input;
    const currentHistory = [...history];

    while (iteration < MAX_ITERATIONS) {
      // ── Step 1: 하네스 호출 (프롬프트 조립 + 모델 호출) ──────────────────────
      // iteration 0에서만 역할 템플릿 주입; 이후 루프는 피드백만 전달
      const templateId = iteration === 0 ? session.context.template : '';
      let rawOutput;
      try {
        rawOutput = await harness.execute(
          session.context.role,
          templateId,
          currentInput,
          {
            history: currentHistory,
            contextLayer: contextManager.getLayer(session),
            cacheXml: cacheManager.buildXmlContext(session),
          },
        );
      } catch (err) {
        if (err instanceof HarnessGuardrailError) {
          logger.warn(`[Engine] Guardrail violation caught (iter ${iteration}): ${err.message}`);
          currentInput = err.feedbackXml;
          iteration++;
          continue;
        }
        throw err; // 다른 에러는 상위로 전파
      }
      stats.apiCalls++;

      // ── Step 2: 캐시 동기화 ────────────────────────────────────────────────
      cacheManager.updateCacheFromOutput(session, rawOutput);

      // ── Step 3: XML 검증 ───────────────────────────────────────────────────
      const validation = validate(rawOutput);
      if (!validation.success) {
        logger.warn(`[Engine] Validation failed (iter ${iteration}): ${validation.error?.message}`);
        currentInput = buildCorrectionPromptXml(validation.error);
        iteration++;
        continue;
      }

      const parsed = validation.data;
      const actionType = detectActionType(rawOutput);

      // ── Step 4: 컨텍스트 레이어 동기화 ────────────────────────────────────
      contextManager.update(session, parsed.context_layer);

      // ── Step 5: 액션 디스패치 ─────────────────────────────────────────────

      // [Thinking] 로그 (유저에게 비공개)
      if (parsed.thinking) {
        logger.debug(`[Engine][Thinking] ${parsed.thinking.substring(0, 300)}`);
      }

      // --- tool_call ---
      if (actionType === 'tool_call' && parsed.tool_call) {
        const tc = parsed.tool_call;
        logger.info(`[Engine] Tool call: ${tc.skill}.${tc.skillName} (iter ${iteration + 1})`);

        const { toolResult } = await this._executeTool(tc);

        // history에 compact 요약만 기록 (컨텍스트 팽창 방지)
        const summary = toolResult.summary || this._truncateForHistory(toolResult.output || toolResult.error || '');
        currentHistory.push({
          turn: currentHistory.length + 1,
          input: `<tool_call skill="${escapeXml(tc.skill)}" skillName="${escapeXml(tc.skillName)}" />`,
          output: `<tool_observation skill="${escapeXml(tc.skill)}" status="${toolResult.success ? 'success' : 'error'}">${escapeXml(summary)}</tool_observation>`,
        });

        currentInput = buildToolFeedbackXml(toolResult, contextManager.getLayer(session));
        iteration++;
        continue;
      }

      // --- partial_response ---
      if (actionType === 'partial_response' && parsed.partial_response) {
        logger.info(`[Engine] Partial response (iter ${iteration})`);
        currentInput = buildPartialAckXml();
        iteration++;
        continue;
      }

      // --- final_response ---
      if (actionType === 'final_response' && parsed.final_response) {
        // 태스크 완료: plan/memory 초기화 (잔여물 오염 방지)
        contextManager.clearTask(session);

        const output = this._formatOutput(parsed.final_response, stats);
        logger.info(`[Engine] Final response received after ${iteration + 1} iteration(s).`);
        return { output, stats, history: currentHistory };
      }

      // --- error_response ---
      if (actionType === 'error_response' && parsed.error_response) {
        logger.warn(`[Engine] Model error_response: ${parsed.error_response.message}`);
        currentInput = buildErrorRetryXml(parsed.error_response);
        iteration++;
        continue;
      }

      // --- 인식 불가 (no action) ---
      logger.warn(`[Engine] No valid action tag in output (iter ${iteration}).`);
      currentInput = buildNoActionPromptXml();
      iteration++;
    }

    // MAX_ITERATIONS 초과 — 강제 종료
    throw new Error(
      `[Engine] MAX_ITERATIONS (${MAX_ITERATIONS}) exceeded without final_response.`,
    );
  }

  /**
   * 툴 실행 + 결과 반환
   * @param {Object} toolCall
   * @returns {Promise<{ toolResult: Object }>}
   */
  async _executeTool(toolCall) {
    const requestId = toolCall.request_id || uuidv4();
    const startTime = Date.now();

    try {
      let args = toolCall.args;
      if (typeof args === 'string') {
        try { args = JSON.parse(args); } catch { args = { input: args }; }
      } else if (!args) {
        args = {};
      }

      const result = await skillRegistry.run(toolCall.skill, toolCall.skillName, args);
      const executionMs = Date.now() - startTime;
      const outputStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      const summaryStr = this._truncateForHistory(outputStr);

      return {
        toolResult: {
          request_id: requestId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: true,
          output: outputStr,
          summary: summaryStr,
          tokens_used: 0,
          execution_ms: executionMs,
        },
      };
    } catch (err) {
      return {
        toolResult: {
          request_id: requestId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: false,
          output: err.message,
          summary: `Tool failed: ${err.message}`,
          error: err.message,
          tokens_used: 0,
          execution_ms: Date.now() - startTime,
        },
      };
    }
  }

  /**
   * make-plan 응답에서 스텝 목록을 파싱합니다.
   */
  _parsePlan(planText) {
    const steps = [];
    const stepRegex = /<step\b([^>]*)>([\s\S]*?)<\/step>/gi;
    let match;
    while ((match = stepRegex.exec(planText)) !== null) {
      const attrs = match[1];
      const body = match[2].trim();
      const idMatch = attrs.match(/id=['"]?([^'">\s]+)['"]?/i);
      const id = idMatch ? idMatch[1] : String(steps.length + 1);
      const descMatch = body.match(/<description>([\s\S]*?)<\/description>/i);
      const goalMatch = body.match(/<goal>([\s\S]*?)<\/goal>/i);
      steps.push({
        id,
        description: descMatch ? descMatch[1].trim() : body,
        goal: goalMatch ? goalMatch[1].trim() : '',
      });
    }
    return { steps };
  }

  /**
   * 출력 포맷 정규화 + API 통계 푸터 부착
   */
  _formatOutput(rawOutput, stats) {
    const clean = typeof rawOutput === 'string'
      ? rawOutput.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: \d+$/g, '').trim()
      : String(rawOutput || '');
    return `${clean}\n\n---\nAPI Calls: ${stats.apiCalls} | Tokens: ${stats.tokens}`;
  }

  /**
   * 히스토리 기록용 텍스트 트런케이션 (컨텍스트 팽창 방지)
   */
  _truncateForHistory(text, maxLen = 250) {
    if (!text) return '';
    if (typeof text !== 'string') text = String(text);
    return text.length > maxLen ? text.substring(0, maxLen) + '... (truncated)' : text;
  }
}

module.exports = new BrainEngine();
