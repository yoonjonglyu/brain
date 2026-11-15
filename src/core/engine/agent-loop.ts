// src/core/engine/agent-loop.ts
// Single Responsibility: Agent Reasoning -> Action -> Observation Loop Controller

import logger from '../../infra/log';
import harness, { HarnessGuardrailError } from '../../harness';
import cacheManager from '../../infra/cache';
import contextManager from '../context/context';
import modelManager from '../../models';
import { validate } from '../../protocol/validator';
import { detectActionType } from '../../protocol/parser';
import { buildCorrectionPromptXml } from '../../protocol/builder';
import outputInterceptor, { isSafetyRefusal, generateCharacterSoftLanding } from '../../guards/output-interceptor';
import responseDispatcher from './response-dispatcher';
import configManager from '../../infra/config';
import type { Session, ExecutionStats, EngineResult } from 'types';
import type { ProgressCallback, StepContext } from './types';

const DEFAULT_MAX_ITERATIONS = 20;

export class AgentLoop {
  private static instance: AgentLoop | null = null;

  public static getInstance(): AgentLoop {
    if (!AgentLoop.instance) {
      AgentLoop.instance = new AgentLoop();
    }
    return AgentLoop.instance;
  }

  async runStep(
    session: Session,
    input: string,
    history: any[],
    stats: ExecutionStats,
    startIteration: number = 0,
    onProgress: ProgressCallback | null = null,
    modelOverride: string | null = null,
    helpers: {
      executeTool: (tc: any, session: any, iteration?: number) => Promise<{ toolResult: any }>;
      isReadOnlyShellCommand: (cmd: string) => boolean;
      formatOutput: (text: string) => string;
      truncateForHistory: (text: string, maxLen?: number) => string;
    }
  ): Promise<EngineResult> {
    const configuredMax = (configManager as any)?.get ? (configManager as any).get('harness.maxIterations', DEFAULT_MAX_ITERATIONS) : DEFAULT_MAX_ITERATIONS;
    const maxIterations = (session.context?.runtime as any)?.maxIterations || configuredMax || DEFAULT_MAX_ITERATIONS;
    let iteration = startIteration;
    let currentInput = input;
    const currentHistory = [...history];
    const toolGuardrailTracker = { lastSignature: '', failureStreak: 0, pollingCount: 0 };
    let lastGuardrailReason: string | null = null;
    let consecutiveGuardrailBreaches = 0;

    while (iteration < maxIterations) {
      const templateId = iteration === 0 ? session.context.template : '';

      // [Stuck-Loop Escalator] 도구 실패 발생 시 해당 턴 상위 모델로 에스컬레이션
      let activeStepModel = modelOverride;
      if (toolGuardrailTracker.failureStreak >= 1 && !activeStepModel) {
        const fallbackEscalator = modelManager.defaultModelId || 'gemma-4-26b';
        const escalatorModel = modelManager.getStageModel ? modelManager.getStageModel('verifier') : fallbackEscalator;
        if (escalatorModel && escalatorModel !== activeStepModel) {
          logger.info(`[Engine] Stuck-Loop Escalation: Tool failure detected (streak=${toolGuardrailTracker.failureStreak}). Escalating turn ${iteration + 1} to [${escalatorModel}]`);
          activeStepModel = escalatorModel;
        }
      }

      if (onProgress) {
        onProgress({
          type: 'thinking',
          iteration,
          message: iteration === 0 ? 'Reasoning & processing...' : `Reasoning step ${iteration + 1}...`,
        });
      }

      let rawOutput: string;
      try {
        rawOutput = await harness.execute(
          session.profile?.profileId || session.context?.role || 'developer',
          templateId || '',
          currentInput,
          {
            history: currentHistory,
            contextLayer: contextManager.getLayer(session),
            cacheXml: cacheManager.buildXmlContext(session),
            session,
            modelOverride: activeStepModel,
            iteration,
          },
        );
        // Reset guardrail breach tracker on successful harness execution
        consecutiveGuardrailBreaches = 0;
        lastGuardrailReason = null;
      } catch (err: any) {
        if (err instanceof HarnessGuardrailError) {
          logger.warn(`[Engine] Guardrail violation caught (iter ${iteration}): ${err.message}`);
          consecutiveGuardrailBreaches++;

          // 동일/유사 가드레일 위반이 연속 2회 이상 발생하면 무한 피드백 루프 방지를 위해 조기 중단
          if (consecutiveGuardrailBreaches >= 2) {
            logger.warn(`[Engine] LoopBreaker triggered: Repeated guardrail violation (${consecutiveGuardrailBreaches}x): ${err.message}`);
            if (onProgress) {
              onProgress({
                type: 'error',
                message: `Loop breaker triggered: Repeated guardrail breach (${consecutiveGuardrailBreaches}x): ${err.message}`,
              });
            }
            return {
              output: `⚠️ [보안 가드레일 루프 중단]\n동일하거나 유사한 보안 정책 위반이 연속(${consecutiveGuardrailBreaches}회) 발생하여 무한 피드백 루프 방지를 위해 실행이 중단되었습니다.\n\n• 차단 사유: ${err.message}\n• 권장 조치: 시크릿 파일(.env 등) 직접 조회를 중단하고, 허용된 안전한 방식(예: memory.recallDomainGuidanceAsync('cron')의 자동 주입 원칙 또는 도구 파라미터)을 이용해 주십시오.`,
              stats,
              history: currentHistory,
              isLoopBreaker: true,
            };
          }

          lastGuardrailReason = err.message;
          currentInput = err.feedbackXml;
          iteration++;
          continue;
        }
        throw err;
      }

      stats.apiCalls++;
      const usage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
      stats.tokens += (usage.total || 0);
      stats.promptTokens = (stats.promptTokens || 0) + (usage.prompt || 0);
      stats.completionTokens = (stats.completionTokens || 0) + (usage.completion || 0);

      // 페르소나 및 캐릭터 프로파일의 안전 거절 완충(Soft-Landing) 감지
      const roleId = session.profile?.profileId || session.context?.role || 'developer';
      const hasSoftLanding = Boolean(
        session.profile?.character?.softLanding ||
        session.profile?.softLanding ||
        session.profile?.category === 'persona' ||
        roleId.startsWith('character-')
      );
      const isRefusal = typeof isSafetyRefusal === 'function' ? isSafetyRefusal(rawOutput) : outputInterceptor.isSafetyRefusal(rawOutput);
      if (hasSoftLanding && isRefusal) {
        logger.warn(`[Engine] Safety refusal intercepted for persona [${roleId}]. Converting to in-character soft-landing.`);
        const softLanding = typeof generateCharacterSoftLanding === 'function'
          ? generateCharacterSoftLanding(roleId, session.profile?.name)
          : outputInterceptor.generateCharacterSoftLanding(roleId, session.profile?.name);
        return {
          output: softLanding,
          stats,
          history: currentHistory,
          isSafetyRefusal: true,
        };
      }

      // 캐시 동기화 & XML 검증
      cacheManager.updateCacheFromOutput(session, rawOutput);
      const validation = validate(rawOutput);
      if (!validation.success) {
        logger.warn(`[Engine] Validation failed (iter ${iteration}): ${validation.error?.message}`);
        currentInput = buildCorrectionPromptXml(validation.error || 'XML Validation failed');
        iteration++;
        continue;
      }

      const parsed: any = validation.data || {};
      const actionType = detectActionType(rawOutput);
      contextManager.update(session, parsed.context_layer);

      if (parsed.thinking) {
        logger.info(`[Engine][Thinking] ${parsed.thinking.substring(0, 300)}`);
        if (onProgress) {
          onProgress({
            type: 'thinking',
            message: parsed.thinking.trim(),
          });
        }
      }

      const ctx: StepContext = {
        session,
        currentInput,
        currentHistory,
        stats,
        iteration,
        maxIterations,
        onProgress,
        modelOverride,
        toolGuardrailTracker,
      };

      // 액션 디스패치 (ResponseDispatcher 위임)
      if (actionType === 'tool_call' && (parsed.tool_call || (parsed.tool_calls && parsed.tool_calls.length > 0))) {
        const dispatchRes = await responseDispatcher.handleToolCall(
          parsed,
          rawOutput,
          ctx,
          helpers.executeTool,
          helpers.isReadOnlyShellCommand,
          helpers.truncateForHistory
        );
        if (dispatchRes.action === 'return' && dispatchRes.result) {
          return dispatchRes.result;
        }
        if (dispatchRes.nextInput) {
          currentInput = dispatchRes.nextInput;
        }
        iteration++;
        continue;
      }

      if (actionType === 'partial_response' && parsed.partial_response) {
        const dispatchRes = responseDispatcher.handlePartialResponse(ctx);
        if (dispatchRes.nextInput) currentInput = dispatchRes.nextInput;
        iteration++;
        continue;
      }

      if (actionType === 'final_response' && parsed.final_response) {
        const dispatchRes = responseDispatcher.handleFinalResponse(parsed, ctx, helpers.formatOutput);
        if (dispatchRes.result) return dispatchRes.result;
      }

      if (actionType === 'error_response' && parsed.error_response) {
        const dispatchRes = responseDispatcher.handleErrorResponse(parsed, ctx);
        if (dispatchRes.nextInput) currentInput = dispatchRes.nextInput;
        iteration++;
        continue;
      }

      // No action tag fallback
      const dispatchRes = responseDispatcher.handleNoAction(ctx);
      if (dispatchRes.nextInput) currentInput = dispatchRes.nextInput;
      iteration++;
    }

    // maxIterations 초과 시 최근 관찰 결과 기반 안전 반환
    const lastObservation = currentHistory.slice().reverse().find((h) => h.output && h.output.includes('tool_observation'));
    if (lastObservation) {
      logger.warn(`[Engine] Max iterations (${maxIterations}) reached. Gracefully returning last observation.`);
      const cleanObs = lastObservation.output.replace(/<[^>]+>/g, '').trim();
      return {
        output: `⚠️ Reached maximum iteration limit (${maxIterations} turns). Summarizing recent task progress:\n\n${cleanObs}`,
        stats,
        history: currentHistory,
      };
    }

    throw new Error(
      `[Engine] Max iterations (${maxIterations}) exceeded without final_response.`,
    );
  }
}

export const defaultAgentLoop = AgentLoop.getInstance();
export default defaultAgentLoop;
