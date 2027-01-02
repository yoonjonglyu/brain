// src/core/engine/agent-loop.ts
// Single Responsibility: Agent Reasoning -> Action -> Observation Loop Controller

import { t, withLocale } from '../../infra/i18n/index.js';
import { resolveSessionLocale } from '../../infra/i18n/session-locale.js';
import {
  AdaptiveExecutionPolicy,
  evaluateAdaptiveDecisionAsync,
  type BasicExecutionConfig,
} from './adaptive-execution.js';
import { defaultDecisionEngine } from '../../models/decision/index.js';
import logger from '../../infra/log/index.js';
import harness, { HarnessGuardrailError } from '../../harness/index.js';
import contextManager from '../context/context.js';
import modelManager from '../../models/index.js';
import { validate } from '../../protocol/validator.js';
import { detectActionType } from '../../protocol/parser.js';
import outputInterceptor, { isSafetyRefusal, generateCharacterSoftLanding } from '../../guards/output-interceptor.js';
import responseDispatcher from './response-dispatcher.js';
import configManager from '../../infra/config/index.js';
import { ENGINE_LOOP_DEFAULTS } from '../seeds/index.js';
import { getEngineDesktopHooks } from './runtime-hooks.js';
import { SessionFatigueMonitor } from './fatigue-monitor.js';
import proprioceptionMonitor from '../../infra/telemetry/index.js';
import {
  appendUnverifiedNoticeIfNeeded,
  checkMethodologyGateBeforeFinal,
  evaluateStepMethodology,
  initTurnMethodology,
  noteToolsInMethodology,
  toMethodologyRuntimeSummary,
} from './methodology-loop-bridge.js';
import { estimateCostUsd } from '../budget/cost-ledger.js';
import budgetManager from '../context/budget.js';
import {
  consumeLastApprovedToolSig,
  getActiveAbortSignal,
  getOutboundAttachments,
  getPendingVisionImages,
  isDesktopActive,
  resetTurnEphemeral,
} from '../session/turn-scope.js';
import type { Session, ExecutionStats, EngineResult, TurnInput } from 'types';
import type { ProgressCallback, StepContext } from './types.js';

const {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_SECURITY_BREACHES,
  DEFAULT_MAX_XML_RETRIES,
} = ENGINE_LOOP_DEFAULTS;

export class AgentLoop {
  private static instance: AgentLoop | null = null;

  public static getInstance(): AgentLoop {
    if (!AgentLoop.instance) {
      AgentLoop.instance = new AgentLoop();
    }
    return AgentLoop.instance;
  }

  private _buildLoopBreakerResult(
    session: Session,
    category: 'security' | 'xml_format',
    attempts: number,
    maxAllowed: number,
    reason: string,
    stats: ExecutionStats,
    history: any[],
    onProgress: ProgressCallback | null
  ): EngineResult {
    const label = category === 'xml_format'
      ? `XML format/schema failure (${attempts}/${maxAllowed}x): ${reason}`
      : `Repeated guardrail breach (${attempts}/${maxAllowed}x): ${reason}`;
    logger.warn(`[Engine] LoopBreaker triggered: ${label}`);
    if (onProgress) {
      onProgress({
        type: 'error',
        message: `Loop breaker triggered: ${label}`,
      });
    }

    const output = withLocale(resolveSessionLocale(session), () =>
      category === 'xml_format'
        ? t('engine.abort.xmlLoop', { attempts, max: maxAllowed, reason })
        : t('engine.abort.guardrailLoop', { attempts, max: maxAllowed, reason })
    );

    return {
      output,
      error: new Error(label),
      stats,
      history,
      isLoopBreaker: true,
    };
  }

  async runStep(
    session: Session,
    input: TurnInput,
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
    },
    basicExecution?: BasicExecutionConfig
  ): Promise<EngineResult> {
    const cfgGet = (configManager as any)?.get ? (k: string, d: any) => (configManager as any).get(k, d) : (_k: string, d: any) => d;
    const maxIterations = (session.context?.runtime as any)?.maxIterations || cfgGet('harness.maxIterations', DEFAULT_MAX_ITERATIONS);
    const maxSecurityBreaches = cfgGet('harness.maxGuardrailBreaches', DEFAULT_MAX_SECURITY_BREACHES);
    const maxXmlRetries = cfgGet('harness.maxXmlRetries', DEFAULT_MAX_XML_RETRIES);

    const adaptive = basicExecution ? new AdaptiveExecutionPolicy(basicExecution) : null;
    const originalGoal = basicExecution?.originalGoal;
    let iteration = startIteration;
    let currentInput: TurnInput = input;
    const currentHistory = [...history];
    let stickyTurnModel: string | null = null;
    let visionOmitted = false;
    let turnPromptTokens = 0;
    let turnCompletionTokens = 0;
    let turnCachedTokens = 0;
    let turnRecordedCostUsd = 0;
    let hasTurnRecordedCost = false;
    let lastTurnModelId = String(modelOverride || session.context?.model || modelManager.getActiveModelId?.() || '');
    const lastApprovedSig = consumeLastApprovedToolSig(session);
    const toolGuardrailTracker = {
      lastSignature: '',
      failureStreak: 0,
      lastToolName: '',
      toolNameFailureStreak: 0,
      lastSuccessSignature: lastApprovedSig,
      identicalSuccessStreak: lastApprovedSig ? 1 : 0,
      pollingCount: 0,
      pendingDesktopObservation: false,
    };
    let consecutiveSecurityBreaches = 0;
    let consecutiveXmlFailures = 0;
    const excludedSchemaModels = new Set<string>();
    const modelXmlBreachCounts = new Map<string, number>();
    let loopCompactedSummary: string | null = null;
    const fallbackLastUpdatedAt =
      (session.context?.runtime as any)?.fatigueState?.lastUpdatedAt ||
      (session.context?.runtime as any)?.methodology?.updatedAt ||
      (session as any).updatedAt;
    const fatigueMonitor = SessionFatigueMonitor.fromState(
      (session.context?.runtime as any)?.fatigueState,
      {},
      { fallbackLastUpdatedAt }
    );
    const methodologyCtx = initTurnMethodology(
      session,
      input,
      originalGoal,
      cfgGet('harness.methodology.enabled', true) !== false
    );
    let lastAlertedFatigueLevel = fatigueMonitor.getSnapshot().level;
    const recordFatigue = (event: Parameters<SessionFatigueMonitor['record']>[0]) => {
      const snap = fatigueMonitor.record(event);
      if ((snap.level === 'fatigued' || snap.level === 'critical') && snap.level !== lastAlertedFatigueLevel) {
        lastAlertedFatigueLevel = snap.level;
        logger.warn(`[Engine][Nociception] Session fatigue reached ${snap.level} (${snap.score}/100, source=${snap.dominantPainSource || 'mixed'}, action=${snap.recommendation}).`);
        if (onProgress) {
          onProgress({
            type: 'status',
            message: `Session fatigue ${snap.level} (${snap.score}/100) — recommended: ${snap.recommendation}`,
          });
        }
      }
      return snap;
    };

    const isSessionAborted = (): boolean => Boolean(getActiveAbortSignal(session)?.aborted);
    const buildSessionAbortResult = (): EngineResult => {
      const reason = getActiveAbortSignal(session)?.reason;
      const detail = reason instanceof Error ? reason.message : (typeof reason === 'string' ? reason : '');
      logger.warn(`[Engine] Session AbortSignal triggered mid-loop (iter=${iteration})${detail ? `: ${detail}` : ''}.`);
      if (onProgress) {
        onProgress({
          type: 'error',
          message: resolveSessionLocale(session) === 'ko' ? '중단 버튼으로 실행을 중단했습니다.' : 'Execution aborted by kill-switch.',
        });
      }
      return {
        output: resolveSessionLocale(session) === 'ko'
          ? '🛑 [Execution Aborted] 사용자 요청(중단 버튼/Kill-Switch)으로 실행이 즉시 중단되었습니다.'
          : '🛑 [Execution Aborted] Execution stopped immediately at the user’s request (stop button/kill-switch).',
        stats,
        history: currentHistory,
        isAborted: true,
      };
    };

    let preservedForInterrupt = false;
    try {
      while (iteration < maxIterations) {
        if (isSessionAborted()) {
          return buildSessionAbortResult();
        }
        if (getEngineDesktopHooks().isKillSwitchEngaged() && isDesktopActive(session)) {
          logger.warn('[Engine] Desktop Kill-Switch engaged mid-loop; aborting desktop automation cleanly.');
          if (onProgress) {
            onProgress({
              type: 'error',
              message: 'Emergency desktop Kill-Switch engaged; execution halted.',
            });
          }
          return {
            output: withLocale(resolveSessionLocale(session), () => t('engine.abort.desktopKillSwitch')),
            stats,
            history: currentHistory,
            isAborted: true,
          };
        }
        const rawSessionTemplate = session.context?.template || '';
        const templateId =
          iteration === 0 && (rawSessionTemplate === 'make-plan' || rawSessionTemplate === 'review')
            ? rawSessionTemplate
            : '';

      // [In-Turn Sticky Model & Stuck-Loop Escalator] Keep a healthy fallback model for remaining iterations of this turn
      let activeStepModel = modelOverride || stickyTurnModel;
      if (!adaptive && (toolGuardrailTracker.failureStreak >= 2 || toolGuardrailTracker.toolNameFailureStreak >= 2) && !activeStepModel) {
        const fallbackEscalator = modelManager.defaultModelId || cfgGet('default.model', '') || null;
        const primaryEscalator = modelManager.getStageModel ? modelManager.getStageModel('verifier') : fallbackEscalator;
        const baselineModel = modelManager.activeModelId || modelManager.defaultModelId;
        const isModelBlocked = (id?: string | null) =>
          Boolean(id && (modelManager.isCircuitOpen?.(id) || modelManager.circuitBreaker?.isOpen(id)));
        const healthPenalty = (id: string) =>
          typeof modelManager.circuitBreaker?.getHealthPenalty === 'function'
            ? modelManager.circuitBreaker.getHealthPenalty(id)
            : 0;

        if (primaryEscalator && primaryEscalator !== baselineModel) {
          const escalatorPenalty = healthPenalty(primaryEscalator);
          if (!isModelBlocked(primaryEscalator) && escalatorPenalty < 100) {
            logger.info(`[Engine] Stuck-Loop Escalation: Repeated tool failure detected (streak=${toolGuardrailTracker.failureStreak}, toolStreak=${toolGuardrailTracker.toolNameFailureStreak}). Escalating turn ${iteration + 1} to [${primaryEscalator}]`);
            activeStepModel = primaryEscalator;
          } else {
            const healthyCandidate = [
              modelManager.modelSettings?.[primaryEscalator]?.fallback,
              ...(modelManager.safetyFallbackChain || []),
            ]
              .filter((cand): cand is string =>
                Boolean(cand && cand !== baselineModel && modelManager.models?.has(cand) && !isModelBlocked(cand))
              )
              .sort((a, b) => healthPenalty(a) - healthPenalty(b))[0];

            if (healthyCandidate) {
              logger.info(`[Engine] Stuck-Loop Escalation: [${primaryEscalator}] unavailable/penalized (${escalatorPenalty}); escalating turn ${iteration + 1} to [${healthyCandidate}]`);
              activeStepModel = healthyCandidate;
            } else if (!isModelBlocked(primaryEscalator)) {
              logger.info(`[Engine] Stuck-Loop Escalation: Escalating turn ${iteration + 1} to [${primaryEscalator}]`);
              activeStepModel = primaryEscalator;
            } else {
              logger.info(`[Engine] Stuck-Loop Escalation skipped: [${primaryEscalator}] circuit breaker is open.`);
            }
          }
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
      let requestedStepModel: string | null = null;
      let stepStartMs = Date.now();
      const callMeta: { modelId?: string; usage?: { prompt: number; completion: number; total: number } } = {};
      const dollBudget = session.context?.unattendedDoll === true ? Number(session.context?.dollRunTokenBudget) : NaN;
      const dollRemaining = Number.isFinite(dollBudget) ? Math.max(0, dollBudget - stats.tokens) : undefined;
      if (dollRemaining !== undefined && dollRemaining < 64) {
        return { output: withLocale(resolveSessionLocale(session), () => t('engine.abort.dollBudget')), stats, history: currentHistory, isAborted: true };
      }
      try {
        const baseLayer = contextManager.getLayer(session);
        const loopLayer = { ...baseLayer, ...(loopCompactedSummary ? {chat_summary: loopCompactedSummary} : {}), ...(originalGoal ? {user_answer: originalGoal} : {}) };
        const rawPendingImages = getPendingVisionImages(session).slice(-2);
        const baseModel = activeStepModel || session.context?.model || modelManager.getActiveModelId?.() || null;
        const adaptiveInput = {
          iteration,
          hasImages: rawPendingImages.length > 0,
          repeatedFailure: toolGuardrailTracker.failureStreak >= 2 || toolGuardrailTracker.toolNameFailureStreak >= 2,
          repeatedSuccess:
            toolGuardrailTracker.identicalSuccessStreak >= 2 ||
            ((toolGuardrailTracker as any).batchSuccessStreak || 0) >= 2 ||
            Object.values((toolGuardrailTracker as any).successSignatureCounts || {}).some((n) => Number(n) >= 2),
          baseline: baseModel,
          manager: modelManager,
          excluded: excludedSchemaModels,
        };
        const quality = adaptive
          ? defaultDecisionEngine.hasModelBackend()
            ? await evaluateAdaptiveDecisionAsync(adaptive, adaptiveInput, defaultDecisionEngine)
            : adaptive.select(adaptiveInput)
          : null;
        if (quality) {
          if (quality.modelId) activeStepModel = quality.modelId;
          logger.info('[Engine] Adaptive BASIC quality decision', {stage: quality.stage, reason: quality.reason, model: quality.modelId || baseModel, switched: Boolean(quality.modelId)});
          onProgress?.({type: 'adaptive_routing', stage: quality.stage, reason: quality.reason, model: quality.modelId || baseModel, message: 'Adaptive BASIC: ' + quality.reason});
        }
        let pendingImages = rawPendingImages;
        if (pendingImages.length > 0) {
          const targetModelId = activeStepModel || session.context?.model || modelManager.getActiveModelId?.() || '';
          const caps = modelManager.getModelCapabilities ? modelManager.getModelCapabilities(targetModelId) : null;
          if (caps && caps.supportsVision === false) {
            const visionModel = modelManager.getSpecializedModel ? modelManager.getSpecializedModel('image') : null;
            if (
              !basicExecution?.explicitModel && visionModel &&
              visionModel !== targetModelId &&
              modelManager.models?.has(visionModel) &&
              modelManager.getModelCapabilities?.(visionModel)?.supportsVision !== false
            ) {
              logger.info(`[Engine] Routing multimodal vision turn from text-only [${targetModelId}] to [${visionModel}].`);
              activeStepModel = visionModel;
            } else {
              logger.warn(`[Engine] Active model [${targetModelId}] does not support vision inputs and no vision fallback is registered; omitting frame attachments.`);
              pendingImages = [];
              visionOmitted = true;
            }
          }
        }
        if (pendingImages.length > 0) visionOmitted = false;
        const adaptiveInstruction = [quality?.instruction, adaptive?.hasUnresolvedDesktopOutcome() ? 'Desktop outcome is unverified. Inspect latest state before more input, or report uncertainty.' : '', visionOmitted ? 'The selected model cannot accept the latest image. Do not infer unseen visual content; report that the image was not analyzed.' : ''].filter(Boolean).join(' ');
        requestedStepModel = activeStepModel || session.context?.model || modelManager.getActiveModelId?.() || null;
        const stepMethodology = evaluateStepMethodology(
          methodologyCtx,
          session,
          iteration,
          fatigueMonitor.getSnapshot(),
          proprioceptionMonitor.sample(),
          stats,
          currentHistory,
          consecutiveXmlFailures > 0 || consecutiveSecurityBreaches > 0,
          fatigueMonitor.getTurnPainEvents() > 0
        );
        if (stepMethodology.escalationResult) {
          return stepMethodology.escalationResult;
        }
        stepStartMs = Date.now();
        rawOutput = await harness.executeWithStats(stats,
          session.profile?.profileId || session.context?.role || 'developer',
          templateId || '',
          currentInput,
          {
            history: currentHistory,
            contextLayer: loopLayer,
            session,
            modelOverride: activeStepModel,
            ...(adaptiveInstruction ? {adaptiveInstruction} : {}),
            ...(stepMethodology.directive ? { methodologyDirective: stepMethodology.directive } : {}),
            ...(stepMethodology.pullDomainLessons ? { pullDomainLessons: true } : {}),
            ...(excludedSchemaModels.size > 0 ? { excludeModelIds: Array.from(excludedSchemaModels) } : {}),
            iteration,
            _callMeta: callMeta,
            ...(dollRemaining !== undefined ? { dollRemainingTokens: dollRemaining } : {}),
            ...(pendingImages.length > 0 ? { images: pendingImages } : {}),
            onCompacted: (compactionRes: any) => {
              recordFatigue({ kind: 'compaction', level: Number(compactionRes?.level) || 1 });
              // Keep full in-turn history non-destructively so fallback to larger-window models restores full context
              const nextSum = typeof compactionRes?.compactedChatSummary === 'string'
                ? compactionRes.compactedChatSummary.trim()
                : '';
              if (nextSum && nextSum.length > (loopCompactedSummary || '').length) {
                loopCompactedSummary = nextSum;
              }
            },
          },
        );
        const succeededModel = callMeta.modelId || (typeof (harness as any).getLastModelId === 'function'
          ? (harness as any).getLastModelId()
          : null);
        if (succeededModel) lastTurnModelId = String(succeededModel);
        if (callMeta.usage) {
          const stepPrompt = Number(callMeta.usage.prompt || 0);
          const stepComp = Number(callMeta.usage.completion || 0);
          const stepCached = Number((callMeta.usage as any).cached || 0);
          turnPromptTokens += stepPrompt;
          turnCompletionTokens += stepComp;
          turnCachedTokens += stepCached;
          if (typeof (callMeta as any).costUsd === 'number' && Number.isFinite((callMeta as any).costUsd)) {
            turnRecordedCostUsd += (callMeta as any).costUsd;
            hasTurnRecordedCost = true;
          } else if (succeededModel) {
            turnRecordedCostUsd += estimateCostUsd(String(succeededModel), stepPrompt, stepComp, stepCached);
            hasTurnRecordedCost = true;
          }
        }
        if (succeededModel || requestedStepModel) {
          proprioceptionMonitor.recordModelLatency(String(succeededModel || requestedStepModel), Date.now() - stepStartMs, true);
        }
        if (succeededModel && !modelOverride && !quality && succeededModel !== requestedStepModel) {
          stickyTurnModel = succeededModel;
        }
        // Reset security breach tracker on successful harness execution
        consecutiveSecurityBreaches = 0;
      } catch (err: any) {
        if (requestedStepModel) {
          proprioceptionMonitor.recordModelLatency(String(requestedStepModel), Date.now() - stepStartMs, false);
        }
        if (isSessionAborted()) {
          return buildSessionAbortResult();
        }
        if (dollRemaining !== undefined && !(err instanceof HarnessGuardrailError)) {
          return { output: 'Doll inference stopped: ' + String(err?.message || err).slice(0, 200),
            stats, history: currentHistory, isAborted: true };
        }
        if (err instanceof HarnessGuardrailError) {
          logger.warn(`[Engine] Guardrail violation caught (iter ${iteration}, category=${err.category}): ${err.message}`);
          if (err.category === 'xml_format') {
            consecutiveXmlFailures++;
            recordFatigue({ kind: 'xml_retry' });
            if (err.modelId) {
              const nextCount = (modelXmlBreachCounts.get(err.modelId) || 0) + 1;
              modelXmlBreachCounts.set(err.modelId, nextCount);
              if (nextCount >= 2 && !excludedSchemaModels.has(err.modelId)) {
                excludedSchemaModels.add(err.modelId);
                if (stickyTurnModel === err.modelId) stickyTurnModel = null;
                logger.warn(
                  `[Engine] XML-format escalation: excluding [${err.modelId}] for remainder of turn after ${nextCount} schema breaches.`
                );
              }
            }
            if (consecutiveXmlFailures >= maxXmlRetries) {
              return this._buildLoopBreakerResult(
                session,
                'xml_format',
                consecutiveXmlFailures,
                maxXmlRetries,
                err.message,
                stats,
                currentHistory,
                onProgress
              );
            }
          } else {
            consecutiveSecurityBreaches++;
            recordFatigue({ kind: 'security_breach' });
            if (consecutiveSecurityBreaches >= maxSecurityBreaches) {
              return this._buildLoopBreakerResult(
                session,
                'security',
                consecutiveSecurityBreaches,
                maxSecurityBreaches,
                err.message,
                stats,
                currentHistory,
                onProgress
              );
            }
          }

          currentInput = err.feedback || err.feedbackXml;
          iteration++;
          continue;
        }
        throw err;
      }

      if (isSessionAborted()) {
        return buildSessionAbortResult();
      }
      if (dollRemaining !== undefined && stats.tokens > dollBudget) {
        return { output: 'Doll token budget exceeded; no further tools or model calls.', stats,
          history: currentHistory, isAborted: true };
      }

      // Detect safety refusal soft-landing for persona and character profiles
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

      // XML validation (reuse validated parse result from Harness.execute to avoid double XML/Zod parsing)
      const cachedParsed = typeof (harness as any).getLastParsed === 'function'
        ? (harness as any).getLastParsed(rawOutput)
        : null;
      const validation = cachedParsed
        ? { success: true as const, data: cachedParsed, error: undefined }
        : validate(rawOutput);
      if (!validation.success) {
        const valMsg = validation.error?.message || 'XML Validation failed';
        logger.warn(`[Engine] Validation failed (iter ${iteration}): ${valMsg}`);
        consecutiveXmlFailures++;
        if (consecutiveXmlFailures >= maxXmlRetries) {
          return this._buildLoopBreakerResult(
            session,
            'xml_format',
            consecutiveXmlFailures,
            maxXmlRetries,
            valMsg,
            stats,
            currentHistory,
            onProgress
          );
        }
        currentInput = {
          kind: 'system_feedback',
          subtype: 'schema_violation',
          error: validation.error || 'XML Validation failed',
          brokenOutput: rawOutput,
        };
        iteration++;
        continue;
      }
      consecutiveXmlFailures = 0;

      const parsed: any = validation.data || {};
      const actionType = detectActionType(rawOutput);
      contextManager.update(session, parsed.context_layer);
      if (originalGoal && session.context?.layer) session.context.layer.user_answer = originalGoal;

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
        basicExecution,
        originalGoal,
        toolGuardrailTracker,
      };

      // Action dispatch (delegated to ResponseDispatcher)
      if (actionType === 'tool_call' && (parsed.tool_call || (parsed.tool_calls && parsed.tool_calls.length > 0))) {
        const dispatchRes = await responseDispatcher.handleToolCall(
          parsed,
          rawOutput,
          ctx,
          helpers.executeTool,
          helpers.isReadOnlyShellCommand,
          helpers.truncateForHistory
        );
        adaptive?.observe(dispatchRes.adaptiveEvidence);
        const fsig = dispatchRes.fatigueSignals;
        if (fsig?.failed || toolGuardrailTracker.failureStreak > 0) {
          recordFatigue({ kind: 'tool_failure', errorCategory: fsig?.errorCategory || toolGuardrailTracker.lastToolName || 'tool' });
        } else {
          recordFatigue({ kind: 'tool_success', mutating: Boolean(fsig?.mutatingSuccess) });
        }
        if (fsig?.duplicateWarning) {
          recordFatigue({ kind: 'duplicate_warning' });
        }
        noteToolsInMethodology(methodologyCtx, fsig);
        if (isSessionAborted()) {
          return buildSessionAbortResult();
        }
        if (dispatchRes.action === 'return' && dispatchRes.result) {
          if (dispatchRes.result.interrupted) {
            preservedForInterrupt = true;
          }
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
        if (!hasSoftLanding) {
          const gateCheck = checkMethodologyGateBeforeFinal(
            methodologyCtx,
            session,
            String(parsed.final_response || ''),
            helpers.isReadOnlyShellCommand
          );
          if (gateCheck.rejectedInput) {
            currentInput = gateCheck.rejectedInput;
            iteration++;
            continue;
          }
        }
        recordFatigue({ kind: 'turn_completed', clean: consecutiveXmlFailures === 0 && consecutiveSecurityBreaches === 0 });
        const dispatchRes = responseDispatcher.handleFinalResponse(parsed, ctx, helpers.formatOutput);
        if (dispatchRes.result) {
          dispatchRes.result.output = appendUnverifiedNoticeIfNeeded(
            methodologyCtx,
            String(dispatchRes.result.output || '')
          );
          if (adaptive?.hasUnresolvedDesktopOutcome()) {
            dispatchRes.result.output = String(dispatchRes.result.output || '') + '\n\n[Unverified desktop outcome] Input result was not independently confirmed. Inspect the external state before repeating it.';
          }
          if (adaptive && visionOmitted) dispatchRes.result.output = String(dispatchRes.result.output || '') + '\n\n[Visual input not analyzed] The selected model could not accept the image.';
          return dispatchRes.result;
        }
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

      // Preserve any outbound screenshot attachments generated during iterations before finally clears them
      const fallbackAtts = [...getOutboundAttachments(session)];
      const lastObservation = currentHistory
        .slice()
        .reverse()
        .find((h) => h?.kind === 'tool_observation' || (typeof h?.output === 'string' && h.output.includes('tool_observation')));
      if (lastObservation) {
        logger.warn(`[Engine] Max iterations (${maxIterations}) reached. Gracefully returning last observation.`);
        const cleanObs = lastObservation.toolMeta?.summary
          ? String(lastObservation.toolMeta.summary).trim()
          : String(lastObservation.output || '').replace(/<[^>]+>/g, '').trim();
        const wmRaw = session?.context?.layer?.working_memory;
        const wmItems: string[] = Array.isArray(wmRaw?.item)
          ? wmRaw.item
          : Array.isArray(wmRaw)
            ? wmRaw
            : [];
        const output = withLocale(resolveSessionLocale(session), () => {
          const stepLines = wmItems.length > 0 ? `\n\n${t('engine.abort.recentSteps')}\n${wmItems.slice(-6).join('\n')}` : '';
          return `${t('engine.abort.maxIterations', { max: maxIterations })}\n\n${cleanObs}${stepLines}`;
        });
        return {
          output,
          stats,
          history: currentHistory,
          limitReached: true,
          ...(fallbackAtts.length > 0 ? { attachments: fallbackAtts } : {}),
        };
      }
    } catch (err: any) {
      if (err && typeof err === 'object') {
        err.partialStats = { ...stats };
      }
      throw err;
    } finally {
      if (session?.context) {
        const rt = (session.context.runtime = session.context.runtime || {});
        (rt as any).fatigue = fatigueMonitor.getSnapshot();
        (rt as any).fatigueState = fatigueMonitor.toState();
        (rt as any).methodology = toMethodologyRuntimeSummary(methodologyCtx);
        const modelSettings = modelManager.modelSettings?.[lastTurnModelId];
        const softBudget = typeof budgetManager.resolveSoftBudget === 'function'
          ? budgetManager.resolveSoftBudget(modelSettings)
          : undefined;
        const promptTok = turnPromptTokens || Math.round((stats.tokens || 0) * 0.75);
        const compTok = turnCompletionTokens || Math.max(0, (stats.tokens || 0) - promptTok);
        const meterUsd = hasTurnRecordedCost
          ? Number(turnRecordedCostUsd.toFixed(6))
          : estimateCostUsd(lastTurnModelId || 'unknown', promptTok, compTok, turnCachedTokens);
        (rt as any).lastTurnMeter = {
          modelId: lastTurnModelId || 'unknown',
          promptTokens: promptTok,
          completionTokens: compTok,
          cachedTokens: turnCachedTokens,
          estimatedUsd: meterUsd,
          costSource: hasTurnRecordedCost ? 'ledger_sum' : 'fallback_estimate',
          contextUsedTokens: promptTok + compTok,
          contextSoftBudget: softBudget,
          updatedAt: new Date().toISOString(),
        };
      }
      resetTurnEphemeral(session, {
        preserveForInterrupt: preservedForInterrupt,
        preserveLastTurnFailed: true,
      });
    }

    throw new Error(
      `[Engine] Max iterations (${maxIterations}) exceeded without final_response.`,
    );
  }
}

export const defaultAgentLoop = AgentLoop.getInstance();
export default defaultAgentLoop;
