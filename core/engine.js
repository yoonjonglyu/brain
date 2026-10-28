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
const stateManager = require('../state');
const pathGuard = require('../guards/path-guard');
const artifactManager = require('./artifact-manager');

const MAX_ITERATIONS = 20;

class BrainEngine {
  /**
   * 메인 실행 루프 진입점
   * @param {Object} session
   * @param {string} userInput
   * @param {Array} history - 슬라이딩 윈도우 히스토리 (최근 N턴)
   * @param {Function} onProgress - 실시간 진행 상태 통지 콜백 (evt: { type, message, ... })
   * @returns {Promise<{ output: string, stats: Object }>}
   */
  async run(session, userInput, history = [], onProgress = null) {
    // 세션 컨텍스트 정규화 (레거시 경로 마이그레이션 포함)
    contextManager.normalize(session);

    logger.info(
      `[Engine] Starting loop. Role: ${session.context.role}, Template: ${session.context.template}`,
      { userInput: userInput.substring(0, 100) },
    );

    const stats = { apiCalls: 0, tokens: 0 };

    // plan 모드
    if (session.context.activeTask === true) {
      return this._runPlanMode(session, userInput, history, stats, onProgress);
    }

    return this._runStep(session, userInput, history, stats, 0, onProgress);
  }

  /**
   * HITL(Human-In-The-Loop) 인터럽트 재개 진입점
   * @param {Object} session
   * @param {string} interruptId
   * @param {boolean} approved
   * @param {string} feedback
   * @param {Function} onProgress - 실시간 진행 상태 통지 콜백
   * @returns {Promise<{ output: string, stats: Object, history?: Array }>}
   */
  async resume(session, interruptId, approved, feedback = '', onProgress = null) {
    if (!session.interrupted || session.interrupted.interruptId !== interruptId) {
      throw new Error(`[Engine] Valid interrupt with id [${interruptId}] not found in session.`);
    }

    const savedState = session.interrupted;
    const { toolCall, state } = savedState;
    const currentHistory = [...(state.currentHistory || [])];
    const stats = state.stats || { apiCalls: 0, tokens: 0 };
    let nextInput = '';
    const nextIteration = (state.iteration || 0) + 1;

    // 세션에서 동결 상태 해제 및 저장
    session.interrupted = null;
    try {
      stateManager.saveSessionSync(session);
    } catch (_) {}

    if (!approved) {
      logger.audit({
        type: 'HITL_REJECTED',
        sessionId: session.sessionId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        feedback: feedback || 'User denied execution',
      });

      const summary = `사용자가 작업 실행을 거부했습니다: ${feedback || '승인 거부'}`;
      currentHistory.push({
        turn: currentHistory.length + 1,
        input: `<tool_call skill="${escapeXml(toolCall.skill)}" skillName="${escapeXml(toolCall.skillName)}" />`,
        output: `<tool_observation skill="${escapeXml(toolCall.skill)}" status="error">${escapeXml(summary)}</tool_observation>`,
      });

      nextInput = buildToolFeedbackXml({
        request_id: toolCall.request_id || uuidv4(),
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        success: false,
        output: summary,
        error: `Action denied by user: ${feedback || 'Rejected'}`,
      }, contextManager.getLayer(session));
    } else {
      logger.audit({
        type: 'HITL_APPROVED',
        sessionId: session.sessionId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        feedback: feedback || 'Approved by user',
      });

      logger.info(`[Engine] Resuming execution with approved tool call: ${toolCall.skill}.${toolCall.skillName}`);
      if (onProgress) {
        onProgress({
          type: 'tool_call',
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          args: toolCall.args,
          message: `Executing approved tool: ${toolCall.skill}.${toolCall.skillName}...`,
        });
      }
      const approvedTc = { ...toolCall, isApproved: true };
      const { toolResult } = await this._executeTool(approvedTc);

      const summary = toolResult.summary || this._truncateForHistory(toolResult.output || toolResult.error || '');
      if (onProgress) {
        onProgress({
          type: 'tool_result',
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: toolResult.success,
          summary,
          message: `Tool ${toolCall.skill}.${toolCall.skillName} completed`,
        });
      }
      currentHistory.push({
        turn: currentHistory.length + 1,
        input: `<tool_call skill="${escapeXml(toolCall.skill)}" skillName="${escapeXml(toolCall.skillName)}" />`,
        output: `<tool_observation skill="${escapeXml(toolCall.skill)}" status="${toolResult.success ? 'success' : 'error'}">${escapeXml(summary)}</tool_observation>`,
      });

      nextInput = buildToolFeedbackXml(toolResult, contextManager.getLayer(session));
    }

    return this._runStep(session, nextInput, currentHistory, stats, nextIteration, onProgress);
  }

  /**
   * 계획 모드: 먼저 plan XML을 생성한 후 각 스텝을 순서대로 실행
   */
  async _runPlanMode(session, userInput, history, stats, onProgress = null) {
    if (onProgress) {
      onProgress({ type: 'thinking', message: 'Generating strategic execution plan...' });
    }
    const planOutput = await harness.execute(
      session.context.role,
      'make-plan',
      userInput,
      {
        history,
        contextLayer: contextManager.getLayer(session),
        cacheXml: cacheManager.buildXmlContext(session),
        session,
      },
    );
    stats.apiCalls++;
    const planUsage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
    stats.tokens += (planUsage.total || 0);
    stats.promptTokens = (stats.promptTokens || 0) + (planUsage.prompt || 0);
    stats.completionTokens = (stats.completionTokens || 0) + (planUsage.completion || 0);

    const plan = this._parsePlan(planOutput);

    // [Antigravity Pattern] 메모리 컨텍스트 팽창을 막기 위해 정적 플랜 마크다운 파일로 생성
    const planFilePath = artifactManager.createPlanFile(session.sessionId, userInput, plan.steps);

    const currentHistory = [
      ...history,
      {
        turn: history.length + 1,
        input: userInput,
        output: planOutput,
      },
    ];

    let stepResult = null;
    let stepIdx = 1;
    for (const step of plan.steps) {
      if (onProgress) {
        onProgress({
          type: 'step',
          message: `Executing plan step ${stepIdx}/${plan.steps.length}: ${step.title || 'in progress'}...`,
        });
      }
      const stepInput = buildStepExecutionXml(step);
      stepResult = await this._runStep(session, stepInput, currentHistory, stats, 0, onProgress);

      // 실시간으로 파일 내 체크리스트 완료 상태([x]) 갱신
      const stepSummary = stepResult?.output ? stepResult.output.replace(/\n/g, ' ').substring(0, 60) : 'Completed';
      artifactManager.updatePlanStep(session.sessionId, step.id, true, stepSummary);

      if (stepResult.interrupted) {
        return stepResult;
      }
      if (stepResult.history) {
        currentHistory.push(...(stepResult.history || []));
      }
      stepIdx++;
    }

    // 작업 완료 후 정적 플랜 파일 자동 정리 (또는 아카이브 보존)
    artifactManager.cleanupPlan(session.sessionId, false);

    const finalOutput = stepResult?.output || planOutput;
    return { output: finalOutput, stats, history: currentHistory };
  }

  /**
   * 단일 스텝: Reasoning → Action → Observation 루프
   * maxIterations 내에서 final_response에 도달해야 합니다.
   */
  async _runStep(session, input, history, stats, startIteration = 0, onProgress = null) {
    const maxIterations = session.context?.runtime?.maxIterations || MAX_ITERATIONS;
    let iteration = startIteration;
    let currentInput = input;
    const currentHistory = [...history];

    while (iteration < maxIterations) {
      // ── Step 1: 하네스 호출 (프롬프트 조립 + 모델 호출) ──────────────────────
      // iteration 0에서만 역할 템플릿 주입; 이후 루프는 피드백만 전달
      const templateId = iteration === 0 ? session.context.template : '';
      if (onProgress) {
        onProgress({
          type: 'thinking',
          iteration,
          message: iteration === 0 ? 'Reasoning & processing...' : `Reasoning step ${iteration + 1}...`,
        });
      }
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
            session,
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
      const usage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
      stats.tokens += (usage.total || 0);
      stats.promptTokens = (stats.promptTokens || 0) + (usage.prompt || 0);
      stats.completionTokens = (stats.completionTokens || 0) + (usage.completion || 0);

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
        const meta = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName);
        const riskTier = meta ? (meta.riskTier ?? 1) : 1;

        // HITL Check: Tier 4 고위험 작업 시 인간 승인 전까지 일시 동결(인터럽트)
        if (riskTier === 4 && !tc.isApproved) {
          logger.warn(`[Engine] Tier 4 Critical action detected: ${tc.skill}.${tc.skillName}. Triggering HITL interrupt.`);
          const interruptId = uuidv4();
          const interruptPayload = {
            interruptId,
            sessionId: session.sessionId,
            status: 'interrupted',
            riskTier: 4,
            toolCall: tc,
            securityAssessment: {
              targetPath: tc.args?.filePath || tc.args?.dirPath || null,
              command: tc.args?.command || null,
              potentialRisk: `Critical risk action (Tier 4): ${tc.skill}.${tc.skillName} can alter or delete persistent system data.`,
            },
            timestamp: new Date().toISOString(),
            state: {
              iteration,
              currentInput,
              currentHistory,
              stats,
              rawOutput,
            },
          };

          session.interrupted = interruptPayload;
          try {
            stateManager.saveSessionSync(session);
          } catch (_) {}

          logger.audit({
            type: 'HITL_INTERRUPT_REQUIRED',
            sessionId: session.sessionId,
            interruptId,
            skill: tc.skill,
            skillName: tc.skillName,
            args: tc.args,
            riskTier: 4,
          });

          if (onProgress) {
            onProgress({
              type: 'interrupt',
              skill: tc.skill,
              skillName: tc.skillName,
              message: `Paused for approval (${tc.skill}.${tc.skillName})`,
            });
          }

          return {
            interrupted: true,
            interruptId,
            output: `⏸️ [HITL 승인 대기] Tier 4 고위험 작업 감지: ${tc.skill}.${tc.skillName}\n사용자 승인이 필요하여 세션 실행이 일시 동결되었습니다. (인터럽트 ID: ${interruptId})`,
            interruptPayload,
            stats,
            history: currentHistory,
          };
        }

        logger.info(`[Engine] Tool call: ${tc.skill}.${tc.skillName} (iter ${iteration + 1})`);
        if (onProgress) {
          onProgress({
            type: 'tool_call',
            skill: tc.skill,
            skillName: tc.skillName,
            args: tc.args,
            message: `Executing ${tc.skill}.${tc.skillName}...`,
          });
        }

        const { toolResult } = await this._executeTool(tc);

        // history에 compact 요약만 기록 (컨텍스트 팽창 방지)
        const summary = toolResult.summary || this._truncateForHistory(toolResult.output || toolResult.error || '');
        if (onProgress) {
          onProgress({
            type: 'tool_result',
            skill: tc.skill,
            skillName: tc.skillName,
            success: toolResult.success,
            summary,
            message: `Completed ${tc.skill}.${tc.skillName}`,
          });
        }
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
        if (onProgress) {
          onProgress({ type: 'partial_response', message: 'Processing partial output...' });
        }
        currentInput = buildPartialAckXml();
        iteration++;
        continue;
      }

      // --- final_response ---
      if (actionType === 'final_response' && parsed.final_response) {
        // 태스크 완료: plan/memory 초기화 (잔여물 오염 방지)
        contextManager.clearTask(session);

        if (onProgress) {
          onProgress({ type: 'final_response', message: 'Finalizing response...' });
        }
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

    // maxIterations 초과 — 도구 실행 이력이 있다면 마지막 관찰 결과를 기반으로 안전하게 반환
    const lastObservation = currentHistory.slice().reverse().find((h) => h.output && h.output.includes('tool_observation'));
    if (lastObservation) {
      logger.warn(`[Engine] Max iterations (${maxIterations}) reached. Gracefully returning last observation.`);
      const cleanObs = lastObservation.output.replace(/<[^>]+>/g, '').trim();
      return {
        output: `⚠️ 최대 반복 한도(${maxIterations}회)에 도달하여 최근 작업 결과를 정리하여 전달합니다:\n\n${cleanObs}`,
        stats,
        history: currentHistory,
      };
    }

    throw new Error(
      `[Engine] Max iterations (${maxIterations}) exceeded without final_response.`,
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

      // ── Centralized Path Traversal Guard ─────────────────────────────────
      // 어떤 스킬이든 파일/경로 파라미터가 작업 공간 상위 디렉터리를 가리키면 사전 차단
      const pathCheck = pathGuard.validateToolArgs(toolCall.skill, toolCall.skillName, args);
      if (!pathCheck.isSafe) {
        logger.warn(`[Engine] Path traversal blocked: ${pathCheck.reason}`);
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: `Security Violation: ${pathCheck.reason}`,
            summary: `Security Violation: Path traversal blocked - '${pathCheck.offendingValue}' is outside workspace root.`,
            errorType: 'PathSecurityError',
            error: pathCheck.reason,
            hint: '프로젝트 루트 상위 디렉터리 접근은 보안 정책상 엄격히 금지됩니다. 작업 공간 내부의 상대 경로를 사용하세요.',
            tokens_used: 0,
            execution_ms: Date.now() - startTime,
          },
        };
      }

      const result = await skillRegistry.run(toolCall.skill, toolCall.skillName, args);
      const executionMs = Date.now() - startTime;
      const outputStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      const summaryStr = this._truncateForHistory(outputStr);

      const isExplicitFail = result && typeof result === 'object' && result.success === false;

      return {
        toolResult: {
          request_id: requestId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: !isExplicitFail,
          output: outputStr,
          summary: isExplicitFail ? (result.error || summaryStr) : summaryStr,
          errorType: isExplicitFail ? (result.errorType || 'ToolExecutionError') : undefined,
          error: isExplicitFail ? result.error : undefined,
          hint: result && typeof result === 'object' ? result.hint : undefined,
          syntaxError: result && typeof result === 'object' ? result.syntaxError : undefined,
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
          errorType: 'ExceptionThrown',
          error: err.message,
          hint: '도구 실행 중 예외가 발생했습니다. 파라미터 타입과 경로를 점검하세요.',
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
      ? rawOutput.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/g, '').trim()
      : String(rawOutput || '');
    return `${clean}\n\n---\nAPI Calls: ${stats.apiCalls} | Tokens: ${stats.tokens} (입력: ${stats.promptTokens || 0}, 출력: ${stats.completionTokens || 0})`;
  }

  /**
   * 히스토리 기록용 시맨틱 스마트 압축 (컨텍스트 팽창 방지 및 중요 맥락 보존)
   * 단순 글자수 자르기가 아닌 헤드/테일 보존 및 에러 정보 우선 보존
   */
  _truncateForHistory(text, maxLen = 400) {
    if (!text) return '';
    if (typeof text !== 'string') text = String(text);
    if (text.length <= maxLen) return text;

    const lines = text.split('\n');
    if (lines.length > 10) {
      const head = lines.slice(0, 5).join('\n');
      const tail = lines.slice(-3).join('\n');
      const omitted = lines.length - 8;
      return `${head}\n... [${omitted} lines omitted for compact context] ...\n${tail}`;
    }

    const headChars = Math.floor(maxLen * 0.65);
    const tailChars = Math.floor(maxLen * 0.25);
    return `${text.substring(0, headChars)}\n... [truncated] ...\n${text.substring(text.length - tailChars)}`;
  }
}

module.exports = new BrainEngine();
