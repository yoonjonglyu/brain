// src/core/engine/engine.ts
// Brain Agent XML Protocol v2.3.0 — Loop Controller
// Responsibility: Reasoning -> Action -> Observation loop control only
// XML building: delegated to protocol/builder.js
// Context management: delegated to core/context.js
// Tool execution: delegated to skills/index.js

import { isExplicitModelOverride, type BasicExecutionConfig } from './adaptive-execution.js';
import { getEngineDesktopHooks } from './runtime-hooks.js';
import { runWithActiveAbortSignal } from '../../infra/abort-context.js';
import { randomUUID as uuidv4 } from 'crypto';
import logger from '../../infra/log/index.js';
import contextManager from '../context/context.js';
import { parseLooseJsonArgs } from '../../protocol/parser.js';
import { formatCompactToolArgs } from '../../protocol/builder.js';
import orchestrator from '../skills/orchestrator.js';
import FlagParser from '../../infra/flag-parser.js';
import agentLoop from './agent-loop.js';
import planCoordinator from './plan-coordinator.js';
import { isReadOnlyShellCommand } from '../../guards/shell-guard.js';
import config from '../../infra/config/index.js';
import skillRegistry from '../../kernel/tool-facade.js';
import stateManager from '../../infra/state/index.js';
import pathGuard from '../../guards/path-guard.js';
import modelManager from '../../models/index.js';
import { defaultToolPipeline } from '../middleware/index.js';
import approvalGrantManager from '../../guards/approval-grants.js';
import toolExecutionJournal, { extractShellExitCode, extractTouchedFiles } from '../../infra/tool-execution-journal.js';
import auditLogger from '../../infra/audit-logger.js';
import responseDispatcher from './response-dispatcher.js';
import { READONLY_PULL_TOOLS } from '../seeds/index.js';
import {
  getActiveAbortSignal,
  restoreInterruptState,
  setLastApprovedToolSig,
} from '../session/turn-scope.js';
import type { Session, EngineResult, ExecutionStats, TurnInput } from 'types';
import type { PlanStepParsed, ProgressCallback } from './types.js';

export { isReadOnlyShellCommand };
export type { ProgressCallback, PlanStepParsed };

export class BrainEngine {
  private static instance: BrainEngine | null = null;

  public static getInstance(): BrainEngine {
    if (!BrainEngine.instance) {
      BrainEngine.instance = new BrainEngine();
    }
    return BrainEngine.instance;
  }
  /**
   * Main execution loop entry point
   */
  async run(
    session: Session,
    userInput: string,
    history: any[] = [],
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    // Normalize session context (including legacy path migration)
    contextManager.normalize(session);

    // A process may have stopped after the approved action began. Never silently discard or replay an uncertain outcome.
    if (session.interrupted?.executionPhase === 'executing') {
      return {
        output: 'An approved tool may already have executed, but its outcome could not be confirmed. Verify the external state before using /reject to clear the recovery marker. No tool was retried.',
        stats: { apiCalls: 0, tokens: 0 },
        interrupted: true,
        interruptId: session.interrupted.interruptId,
        interruptPayload: session.interrupted,
      };
    }

    // Clear abandoned HITL interrupt state when a fresh user turn starts instead of /approve or /reject
    if (session.interrupted) {
      logger.info(`[Engine] Clearing superseded HITL interrupt [${session.interrupted.interruptId || 'unknown'}] on new turn.`);
      stateManager.clearInterruptIfCurrent(session, session.interrupted.interruptId);
    }

    logger.info(
      `[Engine] Starting loop. Role: ${session.context.role}, Template: ${session.context.template}`,
      { userInput: userInput.substring(0, 100) } as any,
    );

    const stats: ExecutionStats = { apiCalls: 0, tokens: 0 };

    // Autonomous Doll checkpoints are data, not user slash commands or profile/model flags.
    if (session.context?.unattendedDoll === true) {
      if (!Number.isFinite(session.context.dollRunTokenBudget) || session.context.dollRunTokenBudget < 64) {
        return { output: 'Doll run has no valid token budget.', stats, isAborted: true };
      }
      if (!session.context.layer) session.context.layer = {};
      session.context.layer.user_answer = userInput;
      return this._runStep(session, userInput, history, stats, 0, onProgress, null);
    }

    // 0. Systematic parsing of inline flags (--plan, --model, [plan], [model:xxx], etc.) via universal FlagParser
    const parsedInput = FlagParser.parse(userInput, { promptMode: !userInput.trimStart().startsWith('/') });
    let effectiveInput = parsedInput.cleanInput || userInput;
    let taskModelOverride: string | null = parsedInput.flags.model || null;

    // Support dynamic inline profile/role/template switching ([profile:xxx], [role:xxx], [template:xxx])
    if (parsedInput.flags.profile) {
      try {
        orchestrator.switchProfile(session, parsedInput.flags.profile);
      } catch (err: any) {
        logger.warn(`[Engine] Profile switch from flag failed: ${err.message}`);
      }
    }
    if (parsedInput.flags.role) {
      session.context.role = parsedInput.flags.role;
    }
    if (parsedInput.flags.template) {
      session.context.template = parsedInput.flags.template;
    }

    const activeGlobal = modelManager.getActiveModelId?.();
    const workerModel = modelManager.getStageModel?.('worker') || activeGlobal;
    const pinnedModel = session.context.model || session.context.activeModel;
    // Default/profile-derived pins are baseline routing, not explicit overrides. A registered custom active provider has precedence as in Harness.execute.
    const customActive = Boolean(activeGlobal && !modelManager.modelSettings?.[activeGlobal]?.endpoint);
    const legacyNonDefaultPin = Boolean(!customActive && pinnedModel && pinnedModel !== workerModel && pinnedModel !== modelManager.defaultModelId);
    const explicitSession = Boolean(isExplicitModelOverride() || session.context.modelPinExplicit === true || legacyNonDefaultPin);
    if (!taskModelOverride && explicitSession && pinnedModel) taskModelOverride = pinnedModel;

    // Task-specialized model routing (tag or auto-detection for [image], [coding], [reasoning], etc.)
    const hasExplicitModelFlag = Boolean(parsedInput.flags.model);
    if (parsedInput.flags.task) {
      taskModelOverride = taskModelOverride || modelManager.getSpecializedModel(parsedInput.flags.task);
    } else if (!hasExplicitModelFlag) {
      const allowAutoSpecialized = !taskModelOverride &&
        (modelManager.isAutoSpecializedEnabled ? modelManager.isAutoSpecializedEnabled() : true);
      const specializedMatch = modelManager.detectSpecializedTask
        ? modelManager.detectSpecializedTask(effectiveInput, {
            allowAuto: allowAutoSpecialized,
            hasImages: Array.isArray((session.context as any)?.pendingImages) && (session.context as any).pendingImages.length > 0,
          })
        : null;
      if (specializedMatch && (specializedMatch.explicit || !taskModelOverride)) {
        taskModelOverride = specializedMatch.modelId;
        effectiveInput = specializedMatch.cleanInput || effectiveInput;
        if (onProgress) {
          onProgress({
            type: 'specialized_routing',
            task: specializedMatch.task,
            model: taskModelOverride,
            source: specializedMatch.source,
            reason: specializedMatch.reason,
            message: `🎯 Specialized task [${specializedMatch.task}] (${specializedMatch.reason}): applying model [${taskModelOverride}]`,
          });
        }
      }
    }

    // 0.5 Deterministic user_answer & taskGoal binding (preserves original goal 100% even if SLM omits <context_layer>)
    if (!session.context.layer) session.context.layer = {};
    if (effectiveInput && !effectiveInput.trim().startsWith('<')) {
      (session.context as any)._userTurnIndex = Number((session.context as any)._userTurnIndex || 0) + 1;
      contextManager.pruneExpiredHydratedTools(session);
      session.context.layer.user_answer = effectiveInput;
    }

    // 1. Detect systematic plan mode flag (--plan flag, [plan] tag, plan: prefix, or session active flag)
    const isPlanMode = parsedInput.flags.plan === true || session.context.activeTask === true;
    if (isPlanMode) {
      return this._runPlanMode(session, effectiveInput, history, stats, onProgress);
    }

    // 2. Normal single-loop execution
    const explicitModel = Boolean(parsedInput.flags.model || parsedInput.flags.task || explicitSession);
    const basicExecution: BasicExecutionConfig = {
      enabled: config.get('harness.adaptiveExecution', true) !== false && session.profile?.category !== 'persona',
      originalGoal: effectiveInput,
      explicitModel,
    };
    if (explicitModel && !taskModelOverride && pinnedModel) taskModelOverride = pinnedModel;
    return this._runStep(session, effectiveInput, history, stats, 0, onProgress, taskModelOverride, basicExecution);
  }

  /**
   * HITL (Human-In-The-Loop) interrupt resume entry point
   */
  async resume(
    session: Session,
    interruptId: string,
    approved: boolean,
    feedback: string = '',
    onProgress: ProgressCallback | null = null,
    scope?: 'once' | 'session' | 'always'
  ): Promise<EngineResult> {
    if (!session.interrupted || session.interrupted.interruptId !== interruptId) {
      throw new Error(`[Engine] Valid interrupt with id [${interruptId}] not found in session.`);
    }

    const savedState = session.interrupted;
    const { toolCall, state } = savedState;
    const toolCallId = toolCall.request_id || savedState.toolCallId || uuidv4();
    toolCall.request_id = toolCallId;
    restoreInterruptState(session, state);
    const currentHistory = [...(state.currentHistory || [])];
    const stats: ExecutionStats = state.stats || { apiCalls: 0, tokens: 0 };
    let nextInput: TurnInput = '';
    const nextIteration = (state.iteration || 0) + 1;

    const clearInterrupt = () => stateManager.clearInterruptIfCurrent(session, interruptId);

    if (savedState.executionPhase === 'executing') {
      if (approved) {
        throw new Error('The approved tool may already have executed. Verify the outcome before clearing the recovery marker; automatic retry is blocked.');
      }
      toolExecutionJournal.markOutcome(toolCallId, {
        status: 'uncertain',
        summary: 'Recovery marker cleared without re-executing the approved tool.',
      });
      clearInterrupt();
      return {
        output: 'Recovery marker cleared without re-executing the approved tool. The prior outcome is unknown; verify the external state before repeating the operation.',
        stats,
      };
    }

    if (!approved) {
      clearInterrupt();
      toolExecutionJournal.markApprovalDecision(toolCallId, false, undefined, feedback || 'User denied execution');
      auditLogger.log({
        platform: String((session?.context as any)?.platform || 'cli'),
        sessionId: session.sessionId,
        actionType: 'hitl',
        actionName: `${toolCall.skill}.${toolCall.skillName}`,
        decision: 'rejected',
        detail: `toolCallId=${toolCallId} interruptId=${interruptId} feedback=${feedback || 'User denied execution'}`,
      });
      logger.audit({
        type: 'HITL_REJECTED',
        sessionId: session.sessionId,
        toolCallId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        feedback: feedback || 'User denied execution',
      });

      const summary = `User rejected operation execution: ${feedback || 'Authorization denied'}`;
      currentHistory.push({
        turn: currentHistory.length + 1,
        kind: 'tool_observation',
        input: `${toolCall.skill}.${toolCall.skillName}()`,
        output: summary,
        toolMeta: {
          request_id: toolCallId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          status: 'error',
          summary,
        },
      });

      nextInput = {
        kind: 'tool_feedback',
        toolResults: [{
          request_id: toolCallId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: false,
          output: summary,
          error: `Action denied by user: ${feedback || 'Rejected'}`,
        }],
        originalGoal: savedState.state?.originalUserInput,
      };
    } else {
      // Claim the persisted interrupt before recording grants or invoking the tool.
      getActiveAbortSignal(session)?.throwIfAborted();
      stateManager.claimInterruptForExecution(session, interruptId);
      let effectiveScope =
        scope ||
        (/^(?:always|항상|영구)$/i.test(String(feedback || '').trim())
          ? 'always'
          : /^(?:session|세션|이번\s*세션)$/i.test(String(feedback || '').trim())
            ? 'session'
            : 'once');
      if (String(session?.sessionId || '').startsWith('saas_') && effectiveScope === 'always') effectiveScope = 'once';
      getActiveAbortSignal(session)?.throwIfAborted();
      toolExecutionJournal.markApprovalDecision(toolCallId, true, effectiveScope, feedback || 'Approved by user');
      auditLogger.log({
        platform: String((session?.context as any)?.platform || 'cli'),
        sessionId: session.sessionId,
        actionType: 'hitl',
        actionName: `${toolCall.skill}.${toolCall.skillName}`,
        decision: 'approved',
        detail: `toolCallId=${toolCallId} interruptId=${interruptId} scope=${effectiveScope}`,
      });
      logger.audit({
        type: 'HITL_APPROVED',
        sessionId: session.sessionId,
        toolCallId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        scope: effectiveScope,
        feedback: feedback || 'Approved by user',
      });

      approvalGrantManager.recordApproval(session, toolCall, feedback, effectiveScope);

      logger.info(`[Engine] Resuming execution with approved tool call: ${toolCall.skill}.${toolCall.skillName}`);
      if (onProgress) {
        onProgress({
          type: 'tool_call',
          toolCallId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          args: toolCall.args,
          message: `Executing approved tool: ${toolCall.skill}.${toolCall.skillName}...`,
        });
      }
      const approvedTc = { ...toolCall, request_id: toolCallId, isApproved: true };
      const { toolResult } = await this._executeTool(approvedTc, session, state.iteration || 0);

      const summary = responseDispatcher.recordToolExecutionEffects(
        session,
        approvedTc,
        toolResult,
        state.iteration || 0,
        (text: string) => this._truncateForHistory(text)
      );
      if (onProgress) {
        onProgress({
          type: 'tool_result',
          toolCallId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: toolResult.success,
          summary,
          message: `Tool ${toolCall.skill}.${toolCall.skillName} completed`,
        });
      }
      const compactArgs = formatCompactToolArgs(toolCall.args);
      currentHistory.push({
        turn: currentHistory.length + 1,
        kind: 'tool_observation',
        input: compactArgs ? `${toolCall.skill}.${toolCall.skillName}(${compactArgs})` : `${toolCall.skill}.${toolCall.skillName}()`,
        output: summary,
        toolMeta: {
          request_id: toolCallId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          ...(compactArgs ? { args: compactArgs } : {}),
          status: toolResult.success ? 'success' : 'error',
          summary,
        },
      });

      if (toolResult.success) {
        setLastApprovedToolSig(session, `${toolCall.skill}.${toolCall.skillName}:${JSON.stringify(toolCall.args || {})}`);
      }

      nextInput = {
        kind: 'tool_feedback',
        toolResults: [toolResult],
        originalGoal: savedState.state?.originalUserInput,
      };
      // Record the outcome in the session before clearing the claim. If writing fails,
      // retain the executing marker and require reconciliation rather than replay.
      clearInterrupt();
    }

    const stepRes = await this._runStep(session, nextInput, currentHistory, stats, nextIteration, onProgress, state.modelOverride || null, state.basicExecution);
    const planCont = savedState.planContinuation;
    if (planCont && planCoordinator.canCompleteStep(stepRes)) {
      if (planCont.currentStepId) {
        const sum = stepRes.output ? stepRes.output.replace(/\n/g, ' ').substring(0, 60) : 'Completed';
        const { default: artifactMgr } = await import('../memory/artifact-manager.js');
        artifactMgr.updatePlanStep(session.sessionId, planCont.currentStepId, true, sum);
      }
      return planCoordinator.executeStepsAndVerify({
        session,
        userInput: planCont.userInput || savedState.state?.originalUserInput || '',
        steps: planCont.remainingSteps || [],
        initialOutput: stepRes.output || '',
        history: stepRes.history || currentHistory,
        stats: stepRes.stats || stats,
        onProgress,
        runStepFn: (sess, inp, hist, st, iter, prog, mod) => this._runStep(sess, inp, hist, st, iter, prog, mod),
      });
    }
    return stepRes;
  }

  /**
   * Plan Mode: Executes 3-stage pipeline (Plan -> Work -> Verify)
   */
  async _runPlanMode(
    session: Session,
    userInput: string,
    history: any[],
    stats: ExecutionStats,
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    return planCoordinator.runPlanMode(
      session,
      userInput,
      history,
      stats,
      onProgress,
      (sess, input, hist, st, iter, prog, mod) => this._runStep(sess, input, hist, st, iter, prog, mod)
    );
  }

  /**
   * Single step: Reasoning -> Action -> Observation loop (delegated to AgentLoop)
   */
  async _runStep(
    session: Session,
    input: TurnInput,
    history: any[],
    stats: ExecutionStats,
    startIteration: number = 0,
    onProgress: ProgressCallback | null = null,
    modelOverride: string | null = null,
    basicExecution?: BasicExecutionConfig
  ): Promise<EngineResult> {
    return agentLoop.runStep(
      session,
      input,
      history,
      stats,
      startIteration,
      onProgress,
      modelOverride,
      {
        executeTool: (tc, sess, iter = 0) => this._executeTool(tc, sess, iter),
        isReadOnlyShellCommand: (cmd) => isReadOnlyShellCommand(cmd),
        formatOutput: (raw) => this._formatOutput(raw),
        truncateForHistory: (text: string, maxLen?: number) => this._truncateForHistory(text, maxLen),
      },
      basicExecution
    );
  }

  /**
   * Execute tool and return result
   */
  async _executeTool(toolCall: any, session: Session | null = null, iteration: number = 0): Promise<{ toolResult: any }> {
    const requestId = toolCall.request_id || uuidv4();
    toolCall.request_id = requestId;
    const startTime = Date.now();
    const sessionId = session?.sessionId || 'direct';
    const actorId: string | null = (session?.context as any)?.agentIdentityId || null;

    try {
      let args = toolCall.args;
      if (typeof args === 'string') {
        args = parseLooseJsonArgs(args);
      } else if (!args) {
        args = {};
      }

      // ── ToolPipeline Middleware Execution (normalization, redirects, etc.) ──
      const wasApproved = Boolean((toolCall as any).isApproved);
      const approvedFingerprint = wasApproved
        ? JSON.stringify({ skill: toolCall.skill, skillName: toolCall.skillName, args })
        : '';

      const pipelineRes = await defaultToolPipeline.runBefore({
        session: session as Session,
        iteration,
        toolCall: { ...toolCall, args },
      });

      if (pipelineRes.action?.status === 'redirect' && pipelineRes.action.target) {
        toolCall.skill = pipelineRes.action.target.skill;
        toolCall.skillName = pipelineRes.action.target.skillName;
        args = pipelineRes.action.target.args;
      } else if (pipelineRes.action?.status === 'shortCircuit') {
        const executionMs = Date.now() - startTime;
        const scRes = pipelineRes.action.result;
        const scOutput = typeof scRes === 'string' ? scRes : JSON.stringify(scRes ?? '');
        toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 1, actorId });
        toolExecutionJournal.markOutcome(requestId, {
          status: 'succeeded',
          policyDecision: 'middleware_short_circuit',
          summary: `Short-circuited by middleware: ${scOutput.slice(0, 160)}`,
          executionMs,
        });
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: true,
            output: scOutput,
            summary: `Short-circuited by middleware`,
            shortCircuited: true,
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      } else if (pipelineRes.action?.status === 'interrupt') {
        const executionMs = Date.now() - startTime;
        const interruptMsg = pipelineRes.action.output || 'Tool execution interrupted by middleware.';
        toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId });
        toolExecutionJournal.markOutcome(requestId, {
          status: 'blocked',
          policyDecision: 'middleware_interrupt',
          error: interruptMsg,
          summary: `Middleware interrupted tool execution (${pipelineRes.action.interruptId || 'no-id'}).`,
          executionMs,
        });
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            interrupted: true,
            interruptId: pipelineRes.action.interruptId,
            interruptPayload: pipelineRes.action.payload,
            output: interruptMsg,
            summary: `Middleware interrupted tool execution.`,
            errorType: 'MiddlewareInterruptError',
            error: interruptMsg,
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      } else if (pipelineRes.action && pipelineRes.action.status !== 'continue') {
        const executionMs = Date.now() - startTime;
        const unknownStatus = String((pipelineRes.action as any).status || 'unknown');
        const errMsg = `Unsupported middleware action status: '${unknownStatus}'. Tool execution aborted.`;
        toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId });
        toolExecutionJournal.markOutcome(requestId, {
          status: 'blocked',
          policyDecision: 'middleware_unsupported_action',
          error: errMsg,
          summary: errMsg,
          executionMs,
        });
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: errMsg,
            summary: errMsg,
            errorType: 'MiddlewareActionError',
            error: errMsg,
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      } else {
        toolCall.skill = pipelineRes.currentCall.skill;
        toolCall.skillName = pipelineRes.currentCall.skillName;
        args = pipelineRes.currentCall.args;
      }

      // B02: Ensure an approved call was not altered/redirected by middleware after approval
      if (wasApproved) {
        const finalFingerprint = JSON.stringify({ skill: toolCall.skill, skillName: toolCall.skillName, args });
        if (finalFingerprint !== approvedFingerprint) {
          const executionMs = Date.now() - startTime;
          const errMsg = `Approved tool call was modified after user authorization (${toolCall.skill}.${toolCall.skillName}); re-approval required (B02).`;
          logger.warn(`[Engine] ${errMsg}`);
          toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId });
          toolExecutionJournal.markOutcome(requestId, {
            status: 'blocked',
            policyDecision: 'approval_fingerprint_mismatch',
            error: errMsg,
            summary: errMsg,
            executionMs,
          });
          return {
            toolResult: {
              request_id: requestId,
              skill: toolCall.skill,
              skillName: toolCall.skillName,
              success: false,
              output: errMsg,
              summary: errMsg,
              errorType: 'ApprovalMismatchError',
              error: errMsg,
              tokens_used: 0,
              execution_ms: executionMs,
            },
          };
        }
      }

      // ── Profile Skill Authorization Check ────────────────────────────────
      const allowedSkills = session?.context?.skills;
      const fullToolKey = `${toolCall.skill}.${toolCall.skillName}`;
      if (String(session?.sessionId || '').startsWith('saas_') &&
          (!session?.context?.tenantId || String(toolCall.skill).toLowerCase() === 'memory')) {
        const error = 'Shared local memory tools are not available in SaaS tenant sessions.';
        toolExecutionJournal.recordAttempt({toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId});
        toolExecutionJournal.markOutcome(requestId, {status:'blocked', policyDecision:'tenant_memory_boundary', error, summary:error});
        return {toolResult:{request_id:requestId, skill:toolCall.skill, skillName:toolCall.skillName, success:false, output:error, summary:error, error, errorType:'TenantScopeError', tokens_used:0, execution_ms:Date.now()-startTime}};
      }
      const toolModuleMeta = (skillRegistry as any)[toolCall.skill];
      const isDynamicExtension = Boolean(
        toolModuleMeta?.isDynamic ||
        toolModuleMeta?.source === 'plugin' ||
        toolModuleMeta?.source === 'mcp' ||
        toolModuleMeta?.category === 'plugin' ||
        toolModuleMeta?.category === 'mcp'
      );
      const isPullReadAllowed = READONLY_PULL_TOOLS.has(fullToolKey);

      // Hydration only changes prompt visibility, never the profile permission boundary.
      if (
        Array.isArray(allowedSkills) &&
        !allowedSkills.includes(toolCall.skill) &&
        !isDynamicExtension &&
        !isPullReadAllowed
      ) {
        const executionMs = Date.now() - startTime;
        logger.warn(`[Engine] Unauthorized skill call blocked for profile: ${toolCall.skill}.${toolCall.skillName}`);
        toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId });
        toolExecutionJournal.markOutcome(requestId, {
          status: 'blocked',
          policyDecision: 'profile_denied',
          error: `Skill '${toolCall.skill}' is not enabled in the current profile.`,
          summary: `Authorization Error: Skill '${toolCall.skill}' is not permitted in active profile.`,
          executionMs,
        });
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: `Authorization Error: Skill '${toolCall.skill}' is not enabled in the current profile ([${allowedSkills.join(', ')}]).`,
            summary: `Authorization Error: Skill '${toolCall.skill}' is not permitted in active profile.`,
            errorType: 'SkillNotAuthorizedError',
            error: `Skill '${toolCall.skill}' is not enabled in the current profile.`,
            hint: `Available skills in the current profile are [${allowedSkills.join(', ')}].`,
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      }

      // ── Centralized Path Traversal & System Directory Guard ──────────────
      // Pre-emptively block if any skill's file/path parameter points to OS-protected directories or sensitive areas
      const pathCheck = pathGuard.validateToolArgs(toolCall.skill, toolCall.skillName, args);
      if (!pathCheck.isSafe) {
        const executionMs = Date.now() - startTime;
        logger.warn(`[Engine] Path security violation blocked: ${pathCheck.reason}`);
        toolExecutionJournal.recordAttempt({ toolCallId: requestId, sessionId, iteration, skill: toolCall.skill, skillName: toolCall.skillName, args, riskTier: 4, actorId });
        toolExecutionJournal.markOutcome(requestId, {
          status: 'blocked',
          policyDecision: 'path_guard_blocked',
          error: pathCheck.reason,
          summary: `Security Violation: Protected path access blocked - '${pathCheck.offendingValue}'.`,
          executionMs,
        });
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: `Security Violation: ${pathCheck.reason}`,
            summary: `Security Violation: Protected path access blocked - '${pathCheck.offendingValue}'.`,
            errorType: 'PathSecurityError',
            error: pathCheck.reason,
            hint: 'Access to OS system folders and sensitive credential directories is strictly prohibited by security policy.',
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      }

      const fnMeta = skillRegistry.getFunctionMetadata(toolCall.skill, toolCall.skillName);
      const effectiveRiskTier = fnMeta ? (fnMeta.riskTier ?? 1) : 1;
      const attemptRecord = toolExecutionJournal.recordAttempt({
        toolCallId: requestId,
        sessionId,
        iteration,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        args,
        riskTier: effectiveRiskTier,
        actorId,
      });
      // R02: Mutating/high-risk tools (Tier 3+) must not execute if durable journal recording failed
      if (!attemptRecord && effectiveRiskTier >= 3) {
        const executionMs = Date.now() - startTime;
        const errMsg = `Durable tool execution journal unavailable for mutating action ${toolCall.skill}.${toolCall.skillName}; aborting execution (R02).`;
        logger.error(`[Engine] ${errMsg}`);
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: errMsg,
            summary: errMsg,
            errorType: 'JournalPersistenceError',
            error: errMsg,
            tokens_used: 0,
            execution_ms: executionMs,
          },
        };
      }
      toolExecutionJournal.markExecuting(requestId);

      let result: any;
      const activeSignal: AbortSignal | undefined = getActiveAbortSignal(session);
      try {
        activeSignal?.throwIfAborted();
        const desktopHooks = getEngineDesktopHooks();
        result = await runWithActiveAbortSignal(activeSignal, () =>
          toolCall.skill === 'system' && desktopHooks.isDesktopTool(toolCall.skillName)
            ? desktopHooks.runDesktopOperation(session ? 'session:' + session.sessionId : 'engine:direct', toolCall.skillName, () => skillRegistry.run(toolCall.skill, toolCall.skillName, args))
            : skillRegistry.run(toolCall.skill, toolCall.skillName, args)
        );
      } catch (runErr: any) {
        // [EISDIR Auto-Correction] Automatically redirect readFileAsync to readDirAsync when called on a directory
        if (toolCall.skill === 'file' && toolCall.skillName === 'readFileAsync' && runErr.code === 'EISDIR') {
          const targetDir = args.filePath || args.path;
          logger.info(`[Engine] EISDIR auto-correction: redirecting readFileAsync to readDirAsync for [${targetDir}]`);
          result = await skillRegistry.run('file', 'readDirAsync', { dirPath: targetDir });
        } else {
          throw runErr;
        }
      }
      const executionMs = Date.now() - startTime;
      const hydTools: string[] = Array.isArray((session?.context as any)?.hydratedTools)
        ? (session!.context as any).hydratedTools
        : [];
      const matchedHydKeys = hydTools.filter((entry) => entry === toolCall.skill || entry === fullToolKey);
      if (matchedHydKeys.length > 0) {
        const ctxAny = session!.context as any;
        if (!ctxAny.hydratedToolMeta || typeof ctxAny.hydratedToolMeta !== 'object') {
          ctxAny.hydratedToolMeta = {};
        }
        const currentTurn = Number(ctxAny._userTurnIndex || 0);
        for (const key of matchedHydKeys) {
          const prev = ctxAny.hydratedToolMeta[key] || { useCount: 0, lastUsedAt: 0, lastUsedTurn: currentTurn, hydratedAt: Date.now() };
          ctxAny.hydratedToolMeta[key] = {
            ...prev,
            useCount: (prev.useCount || 0) + 1,
            lastUsedAt: Date.now(),
            lastUsedTurn: currentTurn,
          };
        }
      }
      const outputStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      const summaryStr = this._truncateForHistory(outputStr);

      const isShellStringFail =
        toolCall.skill === 'shell' &&
        toolCall.skillName === 'executeCommandAsync' &&
        typeof result === 'string' &&
        /^(?:Execution Error:|Error \(Exit Code [1-9]\d*\):)/.test(result.trim());
      const isExplicitFail = (result && typeof result === 'object' && result.success === false) || isShellStringFail;
      const resolvedError = isExplicitFail
        ? (typeof result === 'object' ? result.error : undefined) || summaryStr
        : undefined;
      const initialToolResult = {
        request_id: requestId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        args,
        success: !isExplicitFail,
        output: outputStr,
        summary: resolvedError || summaryStr,
        errorType: isExplicitFail ? (result?.errorType || (isShellStringFail ? 'ShellExitError' : 'ToolExecutionError')) : undefined,
        error: resolvedError,
        hint: result && typeof result === 'object' ? result.hint : undefined,
        syntaxError: result && typeof result === 'object' ? result.syntaxError : undefined,
        tokens_used: 0,
        execution_ms: executionMs,
      };
      const finalToolResult = await defaultToolPipeline.runAfter(
        {
          session: session as Session,
          iteration,
          toolCall: { ...toolCall, args },
        },
        initialToolResult
      );
      toolExecutionJournal.markOutcome(requestId, {
        status: finalToolResult.success ? 'succeeded' : 'failed',
        summary: finalToolResult.summary,
        error: finalToolResult.error,
        executionMs,
        exitCode: extractShellExitCode(toolCall.skill, toolCall.skillName, finalToolResult.output, Boolean(finalToolResult.success)),
        touchedFiles: extractTouchedFiles(toolCall.skill, toolCall.skillName, args, Boolean(finalToolResult.success)),
      });

      return { toolResult: finalToolResult };
    } catch (err: any) {
      const executionMs = Date.now() - startTime;
      toolExecutionJournal.markOutcome(requestId, {
        status: 'failed',
        summary: `Tool failed: ${err.message}`,
        error: err.message,
        executionMs,
        exitCode: extractShellExitCode(toolCall.skill, toolCall.skillName, `Execution Error: ${err.message}`, false),
      });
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
          hint: 'An exception occurred during tool execution. Verify parameter types and file paths.',
          tokens_used: 0,
          execution_ms: executionMs,
        },
      };
    }
  }

  /**
   * Parses step list from make-plan response (delegated to PlanCoordinator).
   */
  _parsePlan(planText: string): { steps: PlanStepParsed[] } {
    return planCoordinator.parsePlan(planText);
  }

  /**
   * Normalize output format (clean raw text)
   */
  _formatOutput(rawOutput: string, _stats?: ExecutionStats): string {
    return typeof rawOutput === 'string'
      ? rawOutput.replace(/\n\n---\n(?:⚡\s*)?API Calls: \d+ \| [^\n]+$/g, '').trim()
      : String(rawOutput || '');
  }

  /**
   * Semantic smart compression for history logs (prevents context bloat and preserves key context)
   */
  _truncateForHistory(text: string, maxLen: number = 3600): string {
    if (!text) return '';
    if (typeof text !== 'string') text = String(text);
    if (text.length <= maxLen) return text;

    const lines = text.split('\n');
    const minLinesForSemantic = maxLen >= 2400 ? 60 : (maxLen >= 800 ? 18 : 10);
    if (lines.length > minLinesForSemantic) {
      const headCount = maxLen >= 2400 ? 45 : (maxLen >= 800 ? 10 : 4);
      const tailCount = maxLen >= 2400 ? 25 : (maxLen >= 800 ? 6 : 3);
      const omitted = lines.length - (headCount + tailCount);
      const marker = `\n... [${omitted} lines omitted for compact context] ...\n`;
      let head = lines.slice(0, headCount).join('\n');
      let tail = lines.slice(-tailCount).join('\n');
      if (head.length + marker.length + tail.length <= maxLen) {
        return `${head}${marker}${tail}`;
      }
      const avail = Math.max(40, maxLen - marker.length);
      const headBudget = Math.floor(avail * 0.6);
      const tailBudget = Math.max(20, avail - headBudget);
      head = head.substring(0, headBudget);
      tail = tail.substring(Math.max(0, tail.length - tailBudget));
      return `${head}${marker}${tail}`;
    }

    const headChars = Math.floor(maxLen * 0.65);
    const tailChars = Math.floor(maxLen * 0.25);
    return `${text.substring(0, headChars)}\n... [truncated] ...\n${text.substring(text.length - tailChars)}`;
  }
}

const defaultEngine = BrainEngine.getInstance();
(defaultEngine as any).isReadOnlyShellCommand = isReadOnlyShellCommand;
export default defaultEngine;
