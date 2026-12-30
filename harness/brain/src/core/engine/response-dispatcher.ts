// src/core/engine/response-dispatcher.ts
// Single Responsibility (Zone A): Action Type Dispatcher for Brain Engine
// Handles: tool_call, final_response, partial_response, error_response, and no_action fallback

import { randomUUID as uuidv4 } from 'crypto';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import stateManager from '../../infra/state/index.js';
import contextManager from '../context/context.js';
import factLedger from '../context/fact-ledger.js';
import configManager from '../../infra/config/index.js';
import { resolveSelfConfigRiskTier, checkBlockedSelfConfigKey } from '../../infra/config/self-registry.js';
import skillRegistry from '../../kernel/tool-facade.js';
import approvalGrantManager, { isDollToolAllowed } from '../../guards/approval-grants.js';
import { canExecuteTier, type GatewayRole } from '../../guards/rbac.js';
import { redirectMiddleware, normalizeMiddleware } from '../middleware/index.js';
import type { ToolCallParsed } from '../../protocol/parser.js';
import { formatCompactToolArgs } from '../../protocol/builder.js';
import { desktopObservationEvidence, isDesktopInput, structuredOutcome, type AdaptiveEvidence } from './adaptive-execution.js';
import { getOutboundAttachments, getTurnRole, snapshotInterruptState } from '../session/turn-scope.js';
import type { StepContext, ActionDispatchResult } from './types.js';
import proprioceptionMonitor from '../../infra/telemetry/index.js';
import toolExecutionJournal from '../../infra/tool-execution-journal.js';
import agentIdentityStore from '../../infra/agent-identity.js';
import auditLogger from '../../infra/audit-logger.js';
import {
  canRunReadOnlyInParallel,
  computeDesktopInputSignature,
  enrichBrainHomeEnoentHint,
  extractAndStripVisionImages,
  isDesktopGuiTool,
  runWithConcurrencyLimit,
  syncPullHydrationState,
  updateWorkingMemoryAndAssetCache,
} from './tool-dispatch-helpers.js';
import {
  evaluateBatchRepeatGuardrail,
  evaluateSingleToolOutcome,
  isToolFailureHardStop,
} from './tool-guardrail-evaluator.js';

export { extractAndStripVisionImages };

export class ResponseDispatcher {
  private static instance: ResponseDispatcher | null = null;

  public static getInstance(): ResponseDispatcher {
    if (!ResponseDispatcher.instance) {
      ResponseDispatcher.instance = new ResponseDispatcher();
    }
    return ResponseDispatcher.instance;
  }

  /**
   * Tool Call Action Dispatcher (full support for single and multi/parallel tool calls)
   */
  async handleToolCall(
    parsed: any,
    rawOutput: string,
    ctx: StepContext,
    executeToolFn: (tc: any, session: any, iteration?: number) => Promise<{ toolResult: any }>,
    isReadOnlyShellCommandFn: (cmd: string) => boolean,
    truncateHistoryFn: (text: string) => string
  ): Promise<ActionDispatchResult> {
    const rawToolCalls: ToolCallParsed[] = (parsed.tool_calls && parsed.tool_calls.length > 0)
      ? parsed.tool_calls
      : [parsed.tool_call];

    const configuredParallel = Math.max(
      1,
      Number((configManager as any)?.get ? (configManager as any).get('harness.maxParallelTools', 8) : 8) || 8
    );
    const hostPressure = proprioceptionMonitor.sample();
    const maxParallelConcurrency = Math.max(
      1,
      hostPressure.pressureLevel === 'high' || hostPressure.pressureLevel === 'critical'
        ? Math.min(configuredParallel, 2)
        : configuredParallel
    );

    if (rawToolCalls.length > configuredParallel) {
      const rejectMsg = `Batch contains ${rawToolCalls.length} tool calls, exceeding the maximum allowed batch size of ${configuredParallel}. Do not drop calls silently; re-plan and emit at most ${configuredParallel} tool calls per turn.`;
      logger.warn(`[ResponseDispatcher] Rejecting oversized tool batch (${rawToolCalls.length} > ${configuredParallel}).`);
      return {
        action: 'continue',
        fatigueSignals: { failed: true, mutatingSuccess: false, duplicateWarning: false, errorCategory: 'batch_limit' },
        nextInput: {
          kind: 'system_feedback',
          subtype: 'harness_interception',
          breachReason: rejectMsg,
          brokenOutput: '',
        },
      };
    }

    const toolCalls = [...rawToolCalls]; // Never silently drop calls; throttle concurrency below

    // 0. Assign canonical unique toolCallId (request_id) per call before any guard, journal, progress, or HITL step.
    const seenIds = new Set<string>();
    for (const tc of toolCalls) {
      const candidate = typeof tc.request_id === 'string' ? tc.request_id.trim() : '';
      if (!candidate || seenIds.has(candidate) || toolExecutionJournal.getByCallId(candidate)) {
        tc.request_id = uuidv4();
      } else {
        tc.request_id = candidate;
      }
      seenIds.add(tc.request_id);
    }

    // 1. Pre-normalize & resolve redirects BEFORE HITL/Hardline evaluation so aliases/redirects are always audited
    const actorId: string | null = (ctx.session?.context as any)?.agentIdentityId || null;
    for (const tc of toolCalls) {
      const toolCallId = tc.request_id!;
      let currentCall = { ...tc, args: typeof tc.args === 'object' && tc.args ? { ...tc.args } : {} };
      for (const mw of [redirectMiddleware, normalizeMiddleware]) {
        if (typeof mw.beforeExecute === 'function') {
          const mwRes = await mw.beforeExecute({
            session: ctx.session,
            iteration: ctx.iteration,
            toolCall: currentCall,
          });
          if (mwRes?.status === 'redirect' && mwRes.target) {
            currentCall.skill = mwRes.target.skill;
            currentCall.skillName = mwRes.target.skillName;
            currentCall.args = mwRes.target.args;
          } else if (mwRes?.status === 'continue' && mwRes.modifiedCall) {
            currentCall = mwRes.modifiedCall;
          }
        }
      }
      tc.skill = currentCall.skill;
      tc.skillName = currentCall.skillName;
      tc.args = currentCall.args;
      tc.request_id = toolCallId;

      if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync' && !String(tc.args?.command || '').trim()) {
        toolExecutionJournal.recordAttempt({
          toolCallId,
          sessionId: ctx.session.sessionId,
          iteration: ctx.iteration,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          riskTier: 4,
          actorId,
        });
        toolExecutionJournal.markOutcome(toolCallId, {
          status: 'blocked',
          policyDecision: 'empty_command',
          error: 'Missing required argument: command',
          summary: 'shell.executeCommandAsync rejected due to empty command argument.',
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: toolCallId,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              output: 'Execution Error: "command" argument is required for shell.executeCommandAsync.',
              error: 'Missing required argument: command',
              summary: 'shell.executeCommandAsync rejected due to empty command argument.',
            }],
            originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
          },
        };
      }

      const hardline = approvalGrantManager.checkHardlineBlock(tc);
      if (hardline.blocked) {
        logger.warn(`[Engine] Hardline Security Blocklist rejected ${tc.skill}.${tc.skillName}: ${hardline.reason}`);
        logger.audit({
          type: 'HITL_HARDLINE_BLOCKED',
          sessionId: ctx.session.sessionId,
          toolCallId,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          reason: hardline.reason,
        });
        toolExecutionJournal.recordAttempt({
          toolCallId,
          sessionId: ctx.session.sessionId,
          iteration: ctx.iteration,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          riskTier: 4,
          actorId,
        });
        toolExecutionJournal.markOutcome(toolCallId, {
          status: 'blocked',
          policyDecision: 'hardline_blocked',
          error: `Hardline Security Blocklist: ${hardline.reason}`,
          summary: `Blocked by Hardline Security Blocklist: ${hardline.reason}`,
        });
        auditLogger.log({
          platform: String((ctx.session?.context as any)?.platform || 'cli'),
          sessionId: ctx.session.sessionId,
          actionType: 'hitl',
          actionName: `${tc.skill}.${tc.skillName}`,
          decision: 'deny',
          detail: `hardline_blocked toolCallId=${toolCallId} reason=${hardline.reason}`,
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: toolCallId,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              error: `Hardline Security Blocklist: ${hardline.reason}. This command is unconditionally prohibited and cannot be overridden.`,
              summary: `Blocked by Hardline Security Blocklist: ${hardline.reason}`,
            }],
            originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
          },
        };
      }

      if (ctx.session?.context?.unattendedDoll === true && !isDollToolAllowed(ctx.session, tc)) {
        const allowedList = Array.isArray(ctx.session.context.dollAllowedTools)
          ? ctx.session.context.dollAllowedTools.join(', ')
          : '';
        logger.warn(`[Engine] Doll Autonomous Sandbox blocked ${tc.skill}.${tc.skillName} (allowed: [${allowedList}])`);
        logger.audit({
          type: 'DOLL_TOOL_BLOCKED',
          sessionId: ctx.session.sessionId,
          toolCallId,
          skill: tc.skill,
          skillName: tc.skillName,
          allowedTools: ctx.session.context.dollAllowedTools || [],
        });
        toolExecutionJournal.recordAttempt({
          toolCallId,
          sessionId: ctx.session.sessionId,
          iteration: ctx.iteration,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          riskTier: 4,
          actorId,
        });
        toolExecutionJournal.markOutcome(toolCallId, {
          status: 'blocked',
          policyDecision: 'doll_sandbox_blocked',
          error: `Doll Autonomous Sandbox: Tool '${tc.skill}.${tc.skillName}' is not permitted.`,
          summary: `Blocked by Doll Autonomous Sandbox: ${tc.skill}.${tc.skillName}`,
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: toolCallId,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              error: `Doll Autonomous Sandbox: Tool '${tc.skill}.${tc.skillName}' is not permitted. Allowed tools: [${allowedList}].`,
              summary: `Blocked by Doll Autonomous Sandbox: ${tc.skill}.${tc.skillName}`,
            }],
            originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
          },
        };
      }

      const meta = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName);
      let riskTier = meta ? (meta.riskTier ?? 1) : 1;

      if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync' && tc.args?.command) {
        if (isReadOnlyShellCommandFn(tc.args.command)) {
          riskTier = 2;
          logger.info(`[Engine] Read-only shell command "${tc.args.command}" downgraded to Tier 2 (auto-approved).`);
        }
      }

      if (tc.skill === 'self' && tc.skillName === 'applySettingAsync') {
        const settingKey = String(tc.args?.key || '');
        const blockedCheck = checkBlockedSelfConfigKey(settingKey);
        if (!blockedCheck.blocked) {
          riskTier = resolveSelfConfigRiskTier(settingKey, tc.args?.value);
          // Unattended autonomous runs (Doll heartbeat / background cron) must never mutate Tier 3/4 settings.
          const isUnattended = Boolean(ctx.session?.context?.unattendedDoll || ctx.session?.context?.unattended);
          if (isUnattended && riskTier >= 3 && !tc.args?.dryRun) {
            toolExecutionJournal.recordAttempt({
              toolCallId,
              sessionId: ctx.session.sessionId,
              iteration: ctx.iteration,
              skill: tc.skill,
              skillName: tc.skillName,
              args: tc.args,
              riskTier,
              actorId,
            });
            toolExecutionJournal.markOutcome(toolCallId, {
              status: 'blocked',
              policyDecision: 'unattended_config_blocked',
              error: `Unattended session cannot modify Tier ${riskTier} setting '${settingKey}'.`,
              summary: `Blocked unattended config mutation: ${settingKey}`,
            });
            return {
              action: 'continue',
              nextInput: {
                kind: 'tool_feedback',
                toolResults: [{
                  request_id: toolCallId,
                  skill: tc.skill,
                  skillName: tc.skillName,
                  success: false,
                  error: `Unattended session cannot modify Tier ${riskTier} setting '${settingKey}'.`,
                  summary: `Blocked unattended config mutation: ${settingKey}`,
                }],
                originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
              },
            };
          }
          // Reuse existing HITL approval mode: in 'manual' mode Tier 3 settings require approval (auto/turbo proceed with audit).
          if (riskTier === 3 && !tc.args?.dryRun && approvalGrantManager.getMode(ctx.session) === 'manual' && !(tc as any).isApproved) {
            riskTier = 4;
          }
        }
      }

      if (riskTier === 3 && !meta?.idempotent && approvalGrantManager.getMode(ctx.session) === 'manual' && !(tc as any).isApproved) {
        if (tc.skill !== 'self' || !tc.args?.dryRun) {
          riskTier = 4;
        }
      }

      toolExecutionJournal.recordAttempt({
        toolCallId,
        sessionId: ctx.session.sessionId,
        iteration: ctx.iteration,
        skill: tc.skill,
        skillName: tc.skillName,
        args: tc.args,
        riskTier,
        actorId,
      });

      if (actorId) {
        const idAuth = agentIdentityStore.checkAuthorization(actorId, {
          skill: tc.skill,
          skillName: tc.skillName,
          riskTier,
          args: tc.args,
        });
        if (!idAuth.allowed) {
          logger.warn(`[Engine] Agent Identity blocked ${tc.skill}.${tc.skillName} (actor=${actorId}): ${idAuth.reason}`);
          toolExecutionJournal.markOutcome(toolCallId, {
            status: 'blocked',
            policyDecision: 'identity_denied',
            error: idAuth.reason,
            summary: `Blocked by Agent Identity (${actorId}): ${tc.skill}.${tc.skillName}`,
          });
          auditLogger.log({
            platform: String((ctx.session?.context as any)?.platform || 'cli'),
            sessionId: ctx.session.sessionId,
            actionType: 'tool',
            actionName: `${tc.skill}.${tc.skillName}`,
            decision: 'deny',
            detail: `identity_denied actor=${actorId} toolCallId=${toolCallId} reason=${idAuth.reason}`,
          });
          return {
            action: 'continue',
            nextInput: {
              kind: 'tool_feedback',
              toolResults: [{
                request_id: toolCallId,
                skill: tc.skill,
                skillName: tc.skillName,
                success: false,
                error: idAuth.reason,
                summary: `Blocked by Agent Identity (${actorId}): ${tc.skill}.${tc.skillName}`,
              }],
              originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
            },
          };
        }
      }

      const activeRole = getTurnRole(ctx.session) as GatewayRole | undefined;
      if (activeRole && !canExecuteTier(activeRole, riskTier)) {
        logger.warn(`[Engine] RBAC blocked ${tc.skill}.${tc.skillName} (tier ${riskTier}) for role '${activeRole}'`);
        logger.audit({
          type: 'RBAC_TOOL_BLOCKED',
          sessionId: ctx.session.sessionId,
          toolCallId,
          role: activeRole,
          skill: tc.skill,
          skillName: tc.skillName,
          riskTier,
        });
        toolExecutionJournal.markOutcome(toolCallId, {
          status: 'blocked',
          policyDecision: 'rbac_blocked',
          error: `RBAC denied: role '${activeRole}' cannot execute Tier ${riskTier} tool '${tc.skill}.${tc.skillName}'.`,
          summary: `Blocked by RBAC (${activeRole}): ${tc.skill}.${tc.skillName}`,
        });
        auditLogger.log({
          platform: String((ctx.session?.context as any)?.platform || 'cli'),
          role: activeRole,
          sessionId: ctx.session.sessionId,
          actionType: 'tool',
          actionName: `${tc.skill}.${tc.skillName}`,
          decision: 'deny',
          detail: `rbac_blocked toolCallId=${toolCallId} tier=${riskTier}`,
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: toolCallId,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              error: `RBAC denied: role '${activeRole}' cannot execute Tier ${riskTier} tool '${tc.skill}.${tc.skillName}'.`,
              summary: `Blocked by RBAC (${activeRole}): ${tc.skill}.${tc.skillName}`,
            }],
            originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
          },
        };
      }

      if (riskTier === 4 && !(tc as any).isApproved) {
        const grantCheck = approvalGrantManager.isPreAuthorized(ctx.session, tc);
        if (grantCheck.authorized) {
          riskTier = 2;
          logger.info(`[Engine] Tier 4 action ${tc.skill}.${tc.skillName} pre-authorized (${grantCheck.reason}).`);
        }
      }

      if (riskTier === 4 && !(tc as any).isApproved) {
        if (toolCalls.length > 1) {
          logger.warn(`[Engine] Mixed multi-tool batch contains approval-required action ${tc.skill}.${tc.skillName}; rejecting batch to preserve step ordering (E02).`);
          toolExecutionJournal.markOutcome(toolCallId, {
            status: 'blocked',
            policyDecision: 'batch_approval_split_required',
            error: `Approval-required tool ${tc.skill}.${tc.skillName} cannot be combined in a multi-tool batch.`,
            summary: 'Split approval-required action into a standalone call after prerequisite steps.',
            executionMs: 0,
          });
          return {
            action: 'continue',
            nextInput:
              `[Batch Execution Policy (E02)]: Tool "${tc.skill}.${tc.skillName}" requires explicit user approval (Tier 4) and cannot be mixed with ${toolCalls.length - 1} other tool call(s) in the same batch. ` +
              `No tool in this batch was executed. Please run any read/prerequisite steps first, then invoke "${tc.skill}.${tc.skillName}" as a standalone single tool call.`,
          };
        }
        logger.warn(`[Engine] Tier 4 Critical action detected: ${tc.skill}.${tc.skillName}. Triggering HITL interrupt.`);
        const interruptId = uuidv4();
        const interruptPayload = {
          interruptId,
          toolCallId,
          sessionId: ctx.session.sessionId,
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
            iteration: ctx.iteration,
            currentInput: ctx.currentInput,
            originalUserInput: (ctx.originalGoal || ctx.session.context?.layer?.user_answer) || ctx.currentInput,
            modelOverride: ctx.modelOverride,
            basicExecution: ctx.basicExecution,
            currentHistory: ctx.currentHistory,
            stats: ctx.stats,
            rawOutput,
            ...snapshotInterruptState(ctx.session),
          },
        };

        ctx.session.interrupted = interruptPayload;
        try {
          stateManager.saveSessionSync(ctx.session, true);
        } catch (saveErr: any) {
          ctx.session.interrupted = null;
          throw new Error(`Cannot persist the approval request; no tool executed: ${saveErr?.message || saveErr}`);
        }

        toolExecutionJournal.markAwaitingApproval(toolCallId, interruptId);
        auditLogger.log({
          platform: String((ctx.session?.context as any)?.platform || 'cli'),
          sessionId: ctx.session.sessionId,
          actionType: 'hitl',
          actionName: `${tc.skill}.${tc.skillName}`,
          decision: 'deny',
          detail: `awaiting_approval toolCallId=${toolCallId} interruptId=${interruptId}`,
        });

        logger.audit({
          type: 'HITL_INTERRUPT_REQUIRED',
          sessionId: ctx.session.sessionId,
          toolCallId,
          interruptId,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          riskTier: 4,
        });

        if (ctx.onProgress) {
          ctx.onProgress({
            type: 'interrupt',
            toolCallId,
            skill: tc.skill,
            skillName: tc.skillName,
            message: `Paused for approval (${tc.skill}.${tc.skillName})`,
          });
        }

        return {
          action: 'return',
          result: {
            interrupted: true,
            interruptId,
            output: `⏸️ [HITL Approval Required] Tier 4 high-risk operation detected: ${tc.skill}.${tc.skillName}\nSession frozen awaiting user authorization. (Interrupt ID: ${interruptId})`,
            interruptPayload,
            stats: ctx.stats,
            history: ctx.currentHistory,
          },
        };
      }
    }

    const hasDesktopGuiBatch = toolCalls.some((tc) => isDesktopGuiTool(tc));
    const hasOrderedBatch =
      hasDesktopGuiBatch ||
      (toolCalls.length > 1 &&
        toolCalls.some(
          (tc) => !canRunReadOnlyInParallel(tc, (s, fn) => skillRegistry.getFunctionMetadata(s, fn), isReadOnlyShellCommandFn)
        ));
    logger.info(
      `[Engine] Executing ${toolCalls.length} tool call(s) ${hasOrderedBatch ? 'sequentially (side-effect order preserved)' : 'in parallel (independent reads)'} (iter ${ctx.iteration + 1})`
    );
    for (const tc of toolCalls) {
      if (ctx.onProgress) {
        ctx.onProgress({
          type: 'tool_call',
          toolCallId: tc.request_id,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          message: `Executing ${tc.skill}.${tc.skillName}...`,
        });
      }
    }

    // 2. Preserve model order for mutations and unknown effects (including reads that may depend on previous writes).
    // Retain parallelism only for demonstrably independent read-only tools.
    let executed: Array<{ tc: ToolCallParsed; toolResult: any }>;
    if (hasOrderedBatch) {
      executed = [];
      let blockedDesktopReason: string | null = null;
      for (const tc of toolCalls) {
        const isDesktopGui = isDesktopGuiTool(tc);
        if (blockedDesktopReason && isDesktopGui) {
          const skipErr = `Skipped because preceding desktop action was blocked: ${blockedDesktopReason}`;
          const skipSum = `Skipped ${tc.skill}.${tc.skillName} after desktop guardrail halt.`;
          toolExecutionJournal.markOutcome(tc.request_id!, { status: 'skipped', error: skipErr, summary: skipSum });
          executed.push({
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              blocked: true,
              skipped: true,
              error: skipErr,
              summary: skipSum,
            },
          });
          continue;
        }
        const inputSignature = computeDesktopInputSignature(tc);
        if (inputSignature && (ctx.toolGuardrailTracker.pendingDesktopObservation || ctx.toolGuardrailTracker.lastDesktopMutationSignature === inputSignature)) {
          const skipErr = 'Desktop input not dispatched: inspect the current state before repeating an input or acting on an uncertain prior outcome.';
          const skipSum = 'Fresh desktop observation required.';
          toolExecutionJournal.markOutcome(tc.request_id!, { status: 'skipped', error: skipErr, summary: skipSum });
          executed.push({
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              skipped: true,
              doNotRetry: true,
              requiresObservation: true,
              error: skipErr,
              summary: skipSum,
            },
          });
          continue;
        }
        if ((ctx.session?.context as any)?._activeAbortSignal?.aborted) {
          const skipErr = 'Skipped because execution was aborted by kill-switch.';
          const skipSum = `Skipped ${tc.skill}.${tc.skillName} (session aborted).`;
          toolExecutionJournal.markOutcome(tc.request_id!, { status: 'skipped', error: skipErr, summary: skipSum });
          executed.push({
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              skipped: true,
              error: skipErr,
              summary: skipSum,
            },
          });
          break;
        }
        const execRes = await executeToolFn(tc, ctx.session, ctx.iteration);
        const tr = execRes.toolResult;
        const observation = desktopObservationEvidence(tc, tr);
        if (observation.freshDesktopObservation) {
          ctx.toolGuardrailTracker.pendingDesktopObservation = false;
          ctx.toolGuardrailTracker.lastDesktopMutationSignature = '';
        }
        if (inputSignature && tr?.success) ctx.toolGuardrailTracker.lastDesktopMutationSignature = inputSignature;
        if (observation.uncertainDesktop) {
          ctx.toolGuardrailTracker.pendingDesktopObservation = true;
          tr.requiresObservation = true;
        }
        executed.push({ tc, toolResult: tr });
        if (isDesktopGui && !tr?.success && (tr?.blocked || structuredOutcome(tr)?.blocked)) {
          blockedDesktopReason = String(tr.error || tr.code || 'blocked');
        }
      }
    } else {
      const recommended = Number(proprioceptionMonitor.sample().recommendedParallelism) || maxParallelConcurrency;
      const effectiveConcurrency = Math.max(1, Math.min(maxParallelConcurrency, recommended));
      executed = await runWithConcurrencyLimit(toolCalls, effectiveConcurrency, async (tc) => {
        if ((ctx.session?.context as any)?._activeAbortSignal?.aborted) {
          const skipErr = 'Skipped because execution was aborted by kill-switch.';
          const skipSum = `Skipped ${tc.skill}.${tc.skillName} (session aborted).`;
          toolExecutionJournal.markOutcome(tc.request_id!, { status: 'skipped', error: skipErr, summary: skipSum });
          return {
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              skipped: true,
              error: skipErr,
              summary: skipSum,
            },
          };
        }
        const execRes = await executeToolFn(tc, ctx.session, ctx.iteration);
        return { tc, toolResult: execRes.toolResult };
      });
    }

    // 3. Aggregate results and check guardrails / circuit breaker
    const allToolResults: any[] = [];
    let adaptiveEvidence: AdaptiveEvidence = {};
    let pollingCircuitTriggered = false;
    let pollingTaskId = 'unknown';
    let duplicateWarningNote = '';
    const lastSuccessSummaries: string[] = [];
    const batchNonPollingSigs: string[] = [];
    let batchHasMutation = false;
    let allBatchSucceeded = executed.length > 0;
    const maxPollingStreak = (configManager as any)?.get ? (configManager as any).get('harness.maxPollingStreak', 3) : 3;

    for (const { tc, toolResult } of executed) {
      extractAndStripVisionImages(ctx.session, toolResult, tc);
      allToolResults.push(toolResult);
      const evidence = desktopObservationEvidence(tc, toolResult);
      if (evidence.visual) adaptiveEvidence.visual = true;
      if (evidence.freshDesktopObservation) adaptiveEvidence = { ...adaptiveEvidence, visual: true, freshDesktopObservation: true, uncertainDesktop: false };
      if (evidence.uncertainDesktop || (isDesktopInput(tc) && toolResult.requiresObservation)) {
        adaptiveEvidence = { ...adaptiveEvidence, uncertainDesktop: true, freshDesktopObservation: false };
      }
      const risk = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName)?.riskTier ?? 1;
      if (toolResult.success && risk >= 3 && !(tc.skill === 'shell' && isReadOnlyShellCommandFn(tc.args?.command || ''))) {
        adaptiveEvidence.highRisk = true;
      }

      if (!toolResult.success) {
        logger.warn(`[Engine] Tool execution failed: ${tc.skill}.${tc.skillName} -> ${toolResult.error || toolResult.output || 'Unknown error'}`);
      } else {
        logger.info(`[Engine] Tool execution succeeded: ${tc.skill}.${tc.skillName}`);
      }

      enrichBrainHomeEnoentHint(tc, toolResult, PATHS.brain, PATHS.scratch);

      const outcome = evaluateSingleToolOutcome(
        ctx.toolGuardrailTracker,
        tc,
        toolResult,
        batchNonPollingSigs,
        maxPollingStreak
      );
      if (outcome.failed) allBatchSucceeded = false;
      if (outcome.mutatingSuccess) batchHasMutation = true;
      if (outcome.duplicateWarningNote) duplicateWarningNote = outcome.duplicateWarningNote;
      if (outcome.pollingCircuitTriggered) {
        pollingCircuitTriggered = true;
        pollingTaskId = outcome.pollingTaskId;
      }

      const summary = this.recordToolExecutionEffects(
        ctx.session,
        tc,
        toolResult,
        ctx.iteration,
        truncateHistoryFn
      );
      if (toolResult.success && summary) {
        lastSuccessSummaries.push(`${tc.skill}.${tc.skillName}: ${summary}`);
      }

      if (ctx.onProgress) {
        ctx.onProgress({
          type: 'tool_result',
          toolCallId: tc.request_id,
          skill: tc.skill,
          skillName: tc.skillName,
          success: toolResult.success,
          summary,
          message: `Completed ${tc.skill}.${tc.skillName}`,
        });
      }

      const compactArgs = formatCompactToolArgs(tc.args);
      ctx.currentHistory.push({
        turn: ctx.currentHistory.length + 1,
        kind: 'tool_observation',
        input: compactArgs ? `${tc.skill}.${tc.skillName}(${compactArgs})` : `${tc.skill}.${tc.skillName}()`,
        output: summary,
        toolMeta: {
          request_id: tc.request_id,
          skill: tc.skill,
          skillName: tc.skillName,
          ...(compactArgs ? { args: compactArgs } : {}),
          status: toolResult.success ? 'success' : 'error',
          summary,
        },
      });
    }

    if (pollingCircuitTriggered) {
      logger.warn(`[Engine] Polling circuit breaker triggered for task ${pollingTaskId}. Forcing final response.`);
      return {
        action: 'return',
        result: {
          output: `⏳ Task continuing in background (Task ID: ${pollingTaskId}).\nTip: Avoid blind recursive scans or repeated status polling; cancel via shell.cancelTaskAsync if stalled, or narrow the search directory.`,
          stats: ctx.stats,
          history: ctx.currentHistory,
        },
      };
    }

    const repeatEval = evaluateBatchRepeatGuardrail(
      ctx.toolGuardrailTracker,
      allBatchSucceeded,
      batchHasMutation,
      batchNonPollingSigs,
      duplicateWarningNote
    );
    duplicateWarningNote = repeatEval.duplicateWarningNote;

    if (repeatEval.stopKind === 'mutating_repeat') {
      const summaryText = lastSuccessSummaries.join('\n') || 'Action already completed successfully.';
      logger.warn(`[Engine] Identical-success repeat guardrail triggered for [${repeatEval.loopSig}]. Returning completed summary.`);
      const outboundAtts = [...getOutboundAttachments(ctx.session)];
      return {
        action: 'return',
        result: {
          output: `✅ 작업을 이미 완료했습니다. (동일 도구의 반복 호출을 자동 종료함)\n\n${summaryText}`,
          stats: ctx.stats,
          history: ctx.currentHistory,
          ...(outboundAtts.length > 0 ? { attachments: outboundAtts } : {}),
        },
      };
    }

    if (repeatEval.stopKind === 'readonly_loop') {
      const summaryText = lastSuccessSummaries.join('\n') || 'Action already completed successfully.';
      logger.warn(`[Engine] Read-only duplicate tool loop halted for [${repeatEval.loopSig}].`);
      return {
        action: 'return',
        result: {
          error: new Error(`Read-only duplicate tool loop halted (${repeatEval.loopSig})`),
          isLoopBreaker: true,
          output: `⚠️ [Read Loop Aborted] 동일한 읽기/조회 도구가 변경 작업 없이 3회 반복 호출되어 루프를 중단했습니다.\n\n${summaryText}`,
          stats: ctx.stats,
          history: ctx.currentHistory,
        },
      };
    }

    const maxFailureStreak = (configManager as any)?.get ? (configManager as any).get('harness.maxToolFailureStreak', 4) : 4;
    if (isToolFailureHardStop(ctx.toolGuardrailTracker, maxFailureStreak)) {
      logger.warn(`[Engine] Tool guardrail hard stop: ${ctx.toolGuardrailTracker.lastSignature} failed ${maxFailureStreak} times consecutively.`);
      return {
        action: 'return',
        result: {
          error: new Error(`Tool loop hard-stopped: "${ctx.toolGuardrailTracker.lastSignature}" failed consecutively beyond threshold (${maxFailureStreak}).`),
          output: `❌ Execution Aborted: Consecutive tool failures exceeded threshold (${maxFailureStreak} failures). Loop guardrail triggered.`,
          stats: ctx.stats,
          history: ctx.currentHistory,
        },
      };
    }

    const feedbackNote =
      [
        duplicateWarningNote,
        ctx.toolGuardrailTracker.pendingDesktopObservation
          ? 'Input outcome is uncertain: inspect external state before any further desktop input. Do not blindly retry or claim completion.'
          : '',
      ].filter(Boolean).join(' ') || undefined;
    return {
      action: 'continue',
      nextInput: {
        kind: 'tool_feedback',
        toolResults: allToolResults,
        originalGoal: ctx.originalGoal || ctx.session.context?.layer?.user_answer,
        warningNote: feedbackNote,
      },
      adaptiveEvidence,
      fatigueSignals: {
        failed: !allBatchSucceeded,
        mutatingSuccess: allBatchSucceeded && batchHasMutation,
        duplicateWarning: Boolean(duplicateWarningNote),
        errorCategory: !allBatchSucceeded ? (ctx.toolGuardrailTracker.lastToolName || 'tool') : undefined,
      },
    };
  }

  /**
   * Partial Response Action Dispatcher
   */
  handlePartialResponse(ctx: StepContext): ActionDispatchResult {
    logger.info(`[Engine] Partial response (iter ${ctx.iteration})`);
    if (ctx.onProgress) {
      ctx.onProgress({ type: 'partial_response', message: 'Processing partial output...' });
    }
    return {
      action: 'continue',
      nextInput: { kind: 'system_feedback', subtype: 'partial_received' },
    };
  }

  /**
   * Final Response Action Dispatcher
   */
  handleFinalResponse(
    parsed: any,
    ctx: StepContext,
    formatOutputFn: (text: string) => string
  ): ActionDispatchResult {
    contextManager.clearTask(ctx.session);

    if (ctx.onProgress) {
      ctx.onProgress({ type: 'final_response', message: 'Finalizing response...' });
    }
    const output = formatOutputFn(parsed.final_response);
    const rawOutboundAtts = getOutboundAttachments(ctx.session);
    const outboundAtts = rawOutboundAtts.length > 0 ? [...rawOutboundAtts] : undefined;
    logger.info(`[Engine] Final response received after ${ctx.iteration + 1} iteration(s).`);
    return {
      action: 'return',
      result: {
        output,
        stats: ctx.stats,
        history: ctx.currentHistory,
        ...(outboundAtts && outboundAtts.length > 0 ? { attachments: outboundAtts } : {}),
      },
    };
  }

  /**
   * Model Error Response Dispatcher
   */
  handleErrorResponse(parsed: any, ctx: StepContext): ActionDispatchResult {
    logger.warn(`[Engine] Model error_response: ${parsed.error_response?.message}`);
    return {
      action: 'continue',
      nextInput: {
        kind: 'system_feedback',
        subtype: 'error_retry',
        errorResponse: parsed.error_response,
      },
    };
  }

  /**
   * Synchronizes session state effects (Pull hydration, FactLedger, working_memory, processedAssets) after any tool execution.
   */
  public recordToolExecutionEffects(
    session: any,
    tc: ToolCallParsed,
    toolResult: any,
    iteration: number,
    truncateHistoryFn: (text: string) => string
  ): string {
    const summary = toolResult.summary || truncateHistoryFn(toolResult.output || toolResult.error || '');
    if (!session) return summary;
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    try {
      syncPullHydrationState(session, tc, toolResult);
    } catch (hydrateErr: any) {
      logger.debug(`[ResponseDispatcher] Pull hydration sync skipped: ${hydrateErr?.message || hydrateErr}`);
    }

    try {
      const fnMeta = skillRegistry.getFunctionMetadata?.(tc.skill, tc.skillName);
      factLedger.recordToolExecution(session, {
        skill: tc.skill,
        skillName: tc.skillName,
        args: tc.args,
        output: toolResult.output,
        summary,
        success: Boolean(toolResult.success),
        iteration,
        mutationHint: (fnMeta as any)?.ledger?.mutation,
        requestId: tc.request_id,
      });
    } catch (ledgerErr: any) {
      logger.debug(`[ResponseDispatcher] FactLedger record skipped: ${ledgerErr?.message || ledgerErr}`);
    }

    const workingMemoryKeep = (configManager as any)?.get ? (configManager as any).get('harness.workingMemoryKeepCount', 12) : 12;
    updateWorkingMemoryAndAssetCache(session, tc, toolResult, summary, iteration, workingMemoryKeep);

    return summary;
  }

  handleNoAction(ctx: StepContext): ActionDispatchResult {
    logger.warn(`[Engine] No valid action tag in output (iter ${ctx.iteration}).`);
    return {
      action: 'continue',
      nextInput: { kind: 'system_feedback', subtype: 'no_action' },
    };
  }
}

export const defaultDispatcher = ResponseDispatcher.getInstance();
export default defaultDispatcher;
