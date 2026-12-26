// src/core/engine/response-dispatcher.ts
// Single Responsibility: Action Type Dispatcher for Brain Engine
// Handles: tool_call, final_response, partial_response, error_response, and no_action fallback

import { randomUUID as uuidv4 } from 'crypto';
import path from 'path';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import stateManager from '../../infra/state/index.js';
import contextManager from '../context/context.js';
import factLedger from '../context/fact-ledger.js';
import configManager from '../../infra/config/index.js';
import { resolveSelfConfigRiskTier, checkBlockedSelfConfigKey } from '../../infra/config/self-registry.js';
import skillRegistry from '../../agent-tools/index.js';
import approvalGrantManager, { isDollToolAllowed } from '../../guards/approval-grants.js';
import { redirectMiddleware, normalizeMiddleware } from '../middleware/index.js';
import type { ToolCallParsed } from '../../protocol/parser.js';
import { formatCompactToolArgs } from '../../protocol/builder.js';
import { desktopObservationEvidence, isDesktopInput, structuredOutcome, uncertainDesktopInput, type AdaptiveEvidence } from './adaptive-execution.js';
import {
  getOutboundAttachments,
  getPendingVisionImages,
  setDesktopActive,
  setOutboundAttachments,
  setPendingVisionImages,
  snapshotInterruptState,
} from '../session/turn-scope.js';
import type { StepContext, ActionDispatchResult } from './types.js';

const DESKTOP_GUI_TOOL_NAMES = new Set([
  'captureScreenAsync',
  'inspectDesktopAsync',
  'mouseMoveAsync',
  'mouseClickAsync',
  'clickElementAsync',
  'mouseDragAsync',
  'mouseScrollAsync',
  'typeKeysAsync',
  'sendHotkeyAsync',
  'focusWindowAsync',
  'openAppAsync',
  'setClipboardAsync',
]);

function canRunReadOnlyInParallel(tc: ToolCallParsed, isReadOnlyShellCommandFn: (command: string) => boolean): boolean {
  if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync') {
    return typeof tc.args?.command === 'string' && isReadOnlyShellCommandFn(tc.args.command);
  }
  const meta = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName);
  // Missing metadata is not evidence that an action is a safe independent read.
  return Boolean(meta && (meta.riskTier ?? meta.tier) === 1 && meta.idempotent === true && !isMutatingToolCall(tc));
}

function isMutatingToolCall(tc?: { skill?: string; skillName?: string }): boolean {
  const fn = String(tc?.skillName || '');
  return /(?:write|replace|append|delete|create|remove|rename|move|execute|patch|apply|set|update|run|install|commit|push|click|type|hotkey|drag)/i.test(
    fn
  );
}

/**
 * Extracts temporary _visionImage attachments from tool results into session.context._pendingVisionImages
 * (capped at latest 2 frames) while stripping heavy base64 data before XML serialization & ledger persistence.
 */
export function extractAndStripVisionImages(
  session: any,
  toolResult: any,
  tc?: { skill?: string; skillName?: string }
): void {
  if (!session || !toolResult) return;
  if (!session.context) session.context = {};

  if (tc?.skill === 'system' && tc?.skillName && DESKTOP_GUI_TOOL_NAMES.has(tc.skillName)) {
    setDesktopActive(session, true);
  }

  let pending: Array<{ mimeType: string; base64: string; label?: string; desktopObservation?: boolean }> = [
    ...getPendingVisionImages(session),
  ];

  const desktop = tc?.skill === 'system' && !!tc.skillName && DESKTOP_GUI_TOOL_NAMES.has(tc.skillName);
  const mayHaveChanged = Boolean(desktop && (isDesktopInput(tc) || tc?.skillName === 'focusWindowAsync' || tc?.skillName === 'openAppAsync') && (toolResult.success || uncertainDesktopInput(tc, toolResult)));
  // Do not ask a model to interpret a pre-input screenshot as the current desktop. User-supplied images remain available.
  if (mayHaveChanged) pending = pending.filter(img => !img.desktopObservation);
  const appended: typeof pending = [];
  const appendImage = (img: any) => {
    const entry = desktop ? {...img, desktopObservation: true} : img;
    pending.push(entry); appended.push(entry);
  };
  let modified = false;
  if (toolResult._visionImage && typeof toolResult._visionImage === 'object' && toolResult._visionImage.base64) {
    appendImage(toolResult._visionImage);
    delete toolResult._visionImage;
    modified = true;
  }

  if (typeof toolResult.output === 'string' && toolResult.output.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(toolResult.output);
      if (parsed && typeof parsed === 'object') {
        if (parsed._visionImage && typeof parsed._visionImage === 'object' && parsed._visionImage.base64) {
          appendImage(parsed._visionImage);
          delete parsed._visionImage;
          modified = true;
        }
        if (Array.isArray(parsed._visionImages)) {
          for (const img of parsed._visionImages) {
            if (img && typeof img === 'object' && img.base64) {
              appendImage(img);
            }
          }
          delete parsed._visionImages;
          modified = true;
        }
        if (modified) {
          toolResult.output = JSON.stringify(parsed, null, 2);
        }
      }
    } catch {
      // Non-JSON output; leave untouched
    }
  } else if (toolResult.output && typeof toolResult.output === 'object') {
    const cloned = { ...toolResult.output };
    if (cloned._visionImage && typeof cloned._visionImage === 'object' && cloned._visionImage.base64) {
      appendImage(cloned._visionImage);
      delete cloned._visionImage;
      modified = true;
    }
    if (Array.isArray(cloned._visionImages)) {
      for (const img of cloned._visionImages) {
        if (img && typeof img === 'object' && img.base64) {
          appendImage(img);
        }
      }
      delete cloned._visionImages;
      modified = true;
    }
    if (modified) {
      toolResult.output = JSON.stringify(cloned, null, 2);
    }
  }

  if (pending.length > 0 || mayHaveChanged) {
    // Image Observation Decay: retain only the 2 most recent frames.
    setPendingVisionImages(session, pending.slice(-2));
  }
  if (desktop && appended.length > 0) toolResult.freshDesktopFrame = true;

  // Track latest desktop screenshot/inspection or generated image for automatic outbound delivery
  if (
    tc?.skill === 'system' &&
    (tc.skillName === 'captureScreenAsync' || tc.skillName === 'inspectDesktopAsync' || tc.skillName === 'generateImageAsync')
  ) {
    const latestImg = appended[appended.length - 1];
    if (latestImg && latestImg.base64) {
      let filePath: string | undefined;
      try {
        if (typeof toolResult.output === 'string' && toolResult.output.trim().startsWith('{')) {
          const parsedOut = JSON.parse(toolResult.output);
          if (typeof parsedOut?.filePath === 'string' && parsedOut.filePath.trim()) {
            filePath = parsedOut.filePath.trim();
          }
        }
      } catch {}
      const ext = String(latestImg.mimeType || '').includes('png') ? 'png' : 'jpg';
      setOutboundAttachments(session, [
        {
          type: 'photo',
          base64: latestImg.base64,
          mimeType: latestImg.mimeType || 'image/jpeg',
          ...(filePath ? { filePath } : {}),
          filename: filePath ? path.basename(filePath) : `desktop_${Date.now()}.${ext}`,
          caption: latestImg.label || 'Desktop Screenshot',
        },
      ]);
    }
  }
}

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

    const maxParallel = (configManager as any)?.get ? (configManager as any).get('harness.maxParallelTools', 8) : 8;
    const toolCalls = rawToolCalls.slice(0, maxParallel); // Max N concurrent parallel calls

    // 1. Pre-normalize & resolve redirects BEFORE HITL/Hardline evaluation so aliases/redirects are always audited
    for (const tc of toolCalls) {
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

      if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync' && !String(tc.args?.command || '').trim()) {
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: tc.request_id || uuidv4(),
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
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          reason: hardline.reason,
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: tc.request_id || uuidv4(),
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
          skill: tc.skill,
          skillName: tc.skillName,
          allowedTools: ctx.session.context.dollAllowedTools || [],
        });
        return {
          action: 'continue',
          nextInput: {
            kind: 'tool_feedback',
            toolResults: [{
              request_id: tc.request_id || uuidv4(),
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
            return {
              action: 'continue',
              nextInput: {
                kind: 'tool_feedback',
                toolResults: [{
                  request_id: tc.request_id || uuidv4(),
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

      if (riskTier === 4 && !(tc as any).isApproved) {
        const grantCheck = approvalGrantManager.isPreAuthorized(ctx.session, tc);
        if (grantCheck.authorized) {
          riskTier = 2;
          logger.info(`[Engine] Tier 4 action ${tc.skill}.${tc.skillName} pre-authorized (${grantCheck.reason}).`);
        }
      }

      if (riskTier === 4 && !(tc as any).isApproved) {
        logger.warn(`[Engine] Tier 4 Critical action detected: ${tc.skill}.${tc.skillName}. Triggering HITL interrupt.`);
        const interruptId = uuidv4();
        const interruptPayload = {
          interruptId,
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

        logger.audit({
          type: 'HITL_INTERRUPT_REQUIRED',
          sessionId: ctx.session.sessionId,
          interruptId,
          skill: tc.skill,
          skillName: tc.skillName,
          args: tc.args,
          riskTier: 4,
        });

        if (ctx.onProgress) {
          ctx.onProgress({
            type: 'interrupt',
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

    const hasDesktopGuiBatch =
      toolCalls.some((tc) => tc.skill === 'system' && DESKTOP_GUI_TOOL_NAMES.has(tc.skillName));
    const hasOrderedBatch = hasDesktopGuiBatch || (toolCalls.length > 1 &&
      toolCalls.some((tc) => !canRunReadOnlyInParallel(tc, isReadOnlyShellCommandFn)));
    logger.info(
      `[Engine] Executing ${toolCalls.length} tool call(s) ${hasOrderedBatch ? 'sequentially (side-effect order preserved)' : 'in parallel (independent reads)'} (iter ${ctx.iteration + 1})`
    );
    for (const tc of toolCalls) {
      if (ctx.onProgress) {
        ctx.onProgress({
          type: 'tool_call',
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
        const isDesktopGui = tc.skill === 'system' && DESKTOP_GUI_TOOL_NAMES.has(tc.skillName);
        if (blockedDesktopReason && isDesktopGui) {
          executed.push({
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              blocked: true,
              skipped: true,
              error: `Skipped because preceding desktop action was blocked: ${blockedDesktopReason}`,
              summary: `Skipped ${tc.skill}.${tc.skillName} after desktop guardrail halt.`,
            },
          });
          continue;
        }
        const inputSignature = isDesktopInput(tc) ? tc.skillName + ':' + JSON.stringify(Object.keys(tc.args || {}).filter(k => !['verifyChange','observationId'].includes(k)).sort().map(k => [k,tc.args[k]])) : '';
        if (inputSignature && (ctx.toolGuardrailTracker.pendingDesktopObservation || ctx.toolGuardrailTracker.lastDesktopMutationSignature === inputSignature)) {
          executed.push({ tc, toolResult: { request_id: tc.request_id, skill: tc.skill, skillName: tc.skillName, success: false, skipped: true, doNotRetry: true, requiresObservation: true, error: 'Desktop input not dispatched: inspect the current state before repeating an input or acting on an uncertain prior outcome.', summary: 'Fresh desktop observation required.' } });
          continue;
        }
        if ((ctx.session?.context as any)?._activeAbortSignal?.aborted) {
          executed.push({
            tc,
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: false,
              skipped: true,
              error: 'Skipped because execution was aborted by kill-switch.',
              summary: `Skipped ${tc.skill}.${tc.skillName} (session aborted).`,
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
      executed = await Promise.all(
        toolCalls.map(async (tc) => {
          if ((ctx.session?.context as any)?._activeAbortSignal?.aborted) {
            return {
              tc,
              toolResult: {
                request_id: tc.request_id,
                skill: tc.skill,
                skillName: tc.skillName,
                success: false,
                skipped: true,
                error: 'Skipped because execution was aborted by kill-switch.',
                summary: `Skipped ${tc.skill}.${tc.skillName} (session aborted).`,
              },
            };
          }
          const execRes = await executeToolFn(tc, ctx.session, ctx.iteration);
          return { tc, toolResult: execRes.toolResult };
        })
      );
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

    for (const { tc, toolResult } of executed) {
      extractAndStripVisionImages(ctx.session, toolResult, tc);
      allToolResults.push(toolResult);
      const evidence = desktopObservationEvidence(tc, toolResult);
      if (evidence.visual) adaptiveEvidence.visual = true;
      if (evidence.freshDesktopObservation) adaptiveEvidence = {...adaptiveEvidence, visual: true, freshDesktopObservation: true, uncertainDesktop: false};
      if (evidence.uncertainDesktop || (isDesktopInput(tc) && toolResult.requiresObservation)) adaptiveEvidence = {...adaptiveEvidence, uncertainDesktop: true, freshDesktopObservation: false};
      const risk = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName)?.riskTier ?? 1;
      if (toolResult.success && risk >= 3 && !(tc.skill === "shell" && isReadOnlyShellCommandFn(tc.args?.command || ""))) adaptiveEvidence.highRisk = true;

      const currentSig = `${tc.skill}.${tc.skillName}:${JSON.stringify(tc.args || {})}`;
      const toolKey = `${tc.skill}.${tc.skillName}`;
      const isPollingCall =
        (tc.skill === 'shell' && tc.skillName === 'getTaskStatusAsync') ||
        (tc.skill === 'task' && tc.skillName === 'getTaskAsync');

      if (!toolResult.success) {
        allBatchSucceeded = false;
        logger.warn(`[Engine] Tool execution failed: ${tc.skill}.${tc.skillName} -> ${toolResult.error || toolResult.output || 'Unknown error'}`);
        ctx.toolGuardrailTracker.lastSuccessSignature = '';
        ctx.toolGuardrailTracker.identicalSuccessStreak = 0;
        if (!toolResult.skipped) {
          if (ctx.toolGuardrailTracker.lastSignature === currentSig) {
            ctx.toolGuardrailTracker.failureStreak++;
          } else {
            ctx.toolGuardrailTracker.lastSignature = currentSig;
            ctx.toolGuardrailTracker.failureStreak = 1;
          }
          if (ctx.toolGuardrailTracker.lastToolName === toolKey) {
            ctx.toolGuardrailTracker.toolNameFailureStreak = (ctx.toolGuardrailTracker.toolNameFailureStreak || 0) + 1;
          } else {
            ctx.toolGuardrailTracker.lastToolName = toolKey;
            ctx.toolGuardrailTracker.toolNameFailureStreak = 1;
          }
        }
      } else {
        logger.info(`[Engine] Tool execution succeeded: ${tc.skill}.${tc.skillName}`);
        ctx.toolGuardrailTracker.failureStreak = 0;
        ctx.toolGuardrailTracker.lastSignature = '';
        ctx.toolGuardrailTracker.toolNameFailureStreak = 0;
        ctx.toolGuardrailTracker.lastToolName = '';

        if (!isPollingCall) {
          batchNonPollingSigs.push(currentSig);
          if (isMutatingToolCall(tc)) {
            batchHasMutation = true;
          }
          if (ctx.toolGuardrailTracker.lastSuccessSignature === currentSig) {
            ctx.toolGuardrailTracker.identicalSuccessStreak = (ctx.toolGuardrailTracker.identicalSuccessStreak || 1) + 1;
            if (ctx.toolGuardrailTracker.identicalSuccessStreak === 2) {
              duplicateWarningNote =
                `DUPLICATE CALL DETECTED: ${toolKey} was just executed with identical arguments and ALREADY SUCCEEDED. Do NOT invoke it again — output <final_response> now or perform a different next step.`;
            }
          } else {
            ctx.toolGuardrailTracker.lastSuccessSignature = currentSig;
            ctx.toolGuardrailTracker.identicalSuccessStreak = 1;
          }
        }
      }

      // [Shell Polling Circuit Breaker]
      const maxPollingStreak = (configManager as any)?.get ? (configManager as any).get('harness.maxPollingStreak', 3) : 3;
      if (
        tc.skill === 'file' &&
        (tc.skillName === 'readFileAsync' || tc.skillName === 'readDirAsync') &&
        !toolResult?.success &&
        typeof toolResult?.error === 'string' &&
        /ENOENT/i.test(toolResult.error)
      ) {
        const requestedPath = String(tc.args?.filePath || tc.args?.dirPath || tc.args?.path || '');
        if (requestedPath && /[/\\]\.brain(?:[/\\]|$)/i.test(requestedPath)) {
          toolResult.error = `${toolResult.error} (Hint: active Brain home is '${String(PATHS.brain).replace(/\\/g, '/')}', scratchDir is '${String(PATHS.scratch).replace(/\\/g, '/')}')`;
        }
      }

      if (isPollingCall) {
        const isStillRunning =
          toolResult.output &&
          (toolResult.output.includes('"status": "running"') || toolResult.output.includes('"status":"running"'));
        if (isStillRunning) {
          ctx.toolGuardrailTracker.pollingCount = (ctx.toolGuardrailTracker.pollingCount || 0) + 1;
          if (ctx.toolGuardrailTracker.pollingCount >= maxPollingStreak) {
            pollingCircuitTriggered = true;
            pollingTaskId = tc.args?.taskId || 'unknown';
          }
        } else {
          ctx.toolGuardrailTracker.pollingCount = 0;
        }
      }

      const summary = this.recordToolExecutionEffects(
        ctx.session,
        tc,
        toolResult,
        ctx.iteration,
        truncateHistoryFn
      );
      if (toolResult.success && summary) {
        lastSuccessSummaries.push(`${toolKey}: ${summary}`);
      }

      if (ctx.onProgress) {
        ctx.onProgress({
          type: 'tool_result',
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

    if (allBatchSucceeded && batchHasMutation) {
      ctx.toolGuardrailTracker.successSignatureCounts = {};
      ctx.toolGuardrailTracker.batchSuccessSignature = '';
      ctx.toolGuardrailTracker.batchSuccessStreak = 0;
    } else if (allBatchSucceeded && batchNonPollingSigs.length > 0 && !batchHasMutation) {
      const counts = (ctx.toolGuardrailTracker.successSignatureCounts =
        ctx.toolGuardrailTracker.successSignatureCounts || {});
      let maxSigCount = 0;
      for (const sig of batchNonPollingSigs) {
        counts[sig] = (counts[sig] || 0) + 1;
        if (counts[sig] > maxSigCount) maxSigCount = counts[sig];
      }
      const batchSig = [...batchNonPollingSigs].sort().join('||');
      if (ctx.toolGuardrailTracker.batchSuccessSignature === batchSig) {
        ctx.toolGuardrailTracker.batchSuccessStreak = (ctx.toolGuardrailTracker.batchSuccessStreak || 1) + 1;
      } else {
        ctx.toolGuardrailTracker.batchSuccessSignature = batchSig;
        ctx.toolGuardrailTracker.batchSuccessStreak = 1;
      }
      if (!duplicateWarningNote && ((ctx.toolGuardrailTracker.batchSuccessStreak || 0) === 2 || maxSigCount === 2)) {
        duplicateWarningNote =
          'DUPLICATE CALL DETECTED: You already executed the exact same read/query call(s) and received their full results. Do NOT re-read unchanged files — proceed directly to editing/writing or output <final_response>.';
      }
    }

    const maxReadRepeatCount = Object.values(ctx.toolGuardrailTracker.successSignatureCounts || {}).reduce(
      (acc, n) => Math.max(acc, Number(n) || 0),
      0
    );

    const isRepeatStop =
      (ctx.toolGuardrailTracker.identicalSuccessStreak || 0) >= 3 ||
      (ctx.toolGuardrailTracker.batchSuccessStreak || 0) >= 3 ||
      maxReadRepeatCount >= 3;

    if (isRepeatStop) {
      const loopSig =
        ctx.toolGuardrailTracker.batchSuccessSignature ||
        ctx.toolGuardrailTracker.lastSuccessSignature ||
        'duplicate_tool_loop';
      const summaryText = lastSuccessSummaries.join('\n') || 'Action already completed successfully.';
      if (batchHasMutation && (ctx.toolGuardrailTracker.identicalSuccessStreak || 0) >= 3) {
        logger.warn(`[Engine] Identical-success repeat guardrail triggered for [${loopSig}]. Returning completed summary.`);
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
      logger.warn(`[Engine] Read-only duplicate tool loop halted for [${loopSig}].`);
      return {
        action: 'return',
        result: {
          error: new Error(`Read-only duplicate tool loop halted (${loopSig})`),
          isLoopBreaker: true,
          output: `⚠️ [Read Loop Aborted] 동일한 읽기/조회 도구가 변경 작업 없이 3회 반복 호출되어 루프를 중단했습니다.\n\n${summaryText}`,
          stats: ctx.stats,
          history: ctx.currentHistory,
        },
      };
    }

    const maxFailureStreak = (configManager as any)?.get ? (configManager as any).get('harness.maxToolFailureStreak', 4) : 4;
    if (
      ctx.toolGuardrailTracker.failureStreak >= maxFailureStreak ||
      (ctx.toolGuardrailTracker.toolNameFailureStreak || 0) >= maxFailureStreak + 2
    ) {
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
        ...(feedbackNote ? { note: feedbackNote } : {}),
      },
      adaptiveEvidence,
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
      nextInput: { kind: 'system_feedback', subtype: 'partial_ack' },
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
        error: parsed.error_response,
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

    this._syncPullHydration(session, tc, toolResult);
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
      });
    } catch (ledgerErr: any) {
      logger.debug(`[ResponseDispatcher] FactLedger record skipped: ${ledgerErr?.message || ledgerErr}`);
    }

    const wmList = Array.isArray(session.context.layer.working_memory?.item)
      ? [...session.context.layer.working_memory.item]
      : Array.isArray(session.context.layer.working_memory)
        ? [...session.context.layer.working_memory]
        : [];
    const compactArgHint = formatCompactToolArgs(tc.args, 64);
    const stepBrief = `[Step ${iteration + 1}] ${tc.skill}.${tc.skillName}${compactArgHint ? `(${compactArgHint})` : ''} -> ${toolResult.success ? 'OK' : 'FAIL'}`;
    if (!wmList.includes(stepBrief)) {
      wmList.push(stepBrief);
    }
    const workingMemoryKeep = (configManager as any)?.get ? (configManager as any).get('harness.workingMemoryKeepCount', 12) : 12;
    session.context.layer.working_memory = { item: wmList.slice(-workingMemoryKeep) };

    const targetAsset = tc.args?.filePath || tc.args?.dirPath || tc.args?.path;
    if (targetAsset && typeof targetAsset === 'string' && session.context.cache) {
      if (!Array.isArray(session.context.cache.processedAssets)) {
        session.context.cache.processedAssets = [];
      }
      if (!session.context.cache.processedAssets.includes(targetAsset)) {
        session.context.cache.processedAssets.push(targetAsset);
      }
      if (toolResult.success && summary) {
        if (!session.context.cache.findings || typeof session.context.cache.findings !== 'object') {
          session.context.cache.findings = {};
        }
        if (!session.context.cache.findings[targetAsset]) {
          session.context.cache.findings[targetAsset] = `${tc.skill}.${tc.skillName}: ${summary.substring(0, 120)}`;
        }
      }
    }

    return summary;
  }

  private _syncPullHydration(session: any, tc: ToolCallParsed, toolResult: any): void {
    if (!session || !toolResult?.success || tc.skill !== 'skill') return;
    if (tc.skillName !== 'getSkillAsync' && tc.skillName !== 'hydrateToolsAsync') return;
    try {
      const parsedOut = typeof toolResult.output === 'string' ? JSON.parse(toolResult.output) : null;
      if (!parsedOut || !parsedOut.success) return;
      if (!session.context) session.context = {};

      const MAX_HYDRATED_TOOLS = 4;
      const recordHydratedTools = (incoming: string[]) => {
        const prevTools: string[] = Array.isArray(session.context.hydratedTools) ? session.context.hydratedTools : [];
        const meta: Record<string, { useCount: number; lastUsedAt: number; lastUsedTurn?: number; hydratedAt: number }> =
          session.context.hydratedToolMeta && typeof session.context.hydratedToolMeta === 'object'
            ? session.context.hydratedToolMeta
            : {};
        const now = Date.now();
        const currentTurn = Number(session.context._userTurnIndex || 0);
        const merged = Array.from(new Set([...prevTools, ...incoming]));
        for (const name of incoming) {
          if (!meta[name]) {
            meta[name] = { useCount: 0, lastUsedAt: 0, lastUsedTurn: currentTurn, hydratedAt: now };
          } else {
            meta[name].hydratedAt = now;
            meta[name].lastUsedTurn = currentTurn;
          }
        }
        // Evict unused/least-recently-used hydrated tools first when exceeding cap
        while (merged.length > MAX_HYDRATED_TOOLS) {
          const evictCandidates = merged.filter((name) => !incoming.includes(name));
          const pool = evictCandidates.length > 0 ? evictCandidates : merged;
          pool.sort((a, b) => {
            const ma = meta[a] || { useCount: 0, lastUsedAt: 0, lastUsedTurn: 0, hydratedAt: 0 };
            const mb = meta[b] || { useCount: 0, lastUsedAt: 0, lastUsedTurn: 0, hydratedAt: 0 };
            if (ma.useCount !== mb.useCount) return ma.useCount - mb.useCount;
            if (ma.lastUsedAt !== mb.lastUsedAt) return ma.lastUsedAt - mb.lastUsedAt;
            return ma.hydratedAt - mb.hydratedAt;
          });
          const drop = pool[0];
          const idx = merged.indexOf(drop);
          if (idx >= 0) merged.splice(idx, 1);
          delete meta[drop];
        }
        session.context.hydratedTools = merged;
        session.context.hydratedToolMeta = meta;
      };

      if (tc.skillName === 'getSkillAsync' && parsedOut.skill?.name) {
        const prevSkills: string[] = Array.isArray(session.context.hydratedSkills) ? session.context.hydratedSkills : [];
        if (!prevSkills.includes(parsedOut.skill.name)) {
          session.context.hydratedSkills = [...prevSkills, parsedOut.skill.name].slice(-4);
        }
        if (Array.isArray(parsedOut.skill.tools) && parsedOut.skill.tools.length > 0) {
          recordHydratedTools(parsedOut.skill.tools);
        }
      } else if (tc.skillName === 'hydrateToolsAsync' && Array.isArray(parsedOut.hydrated)) {
        recordHydratedTools(parsedOut.hydrated);
      }
    } catch (ledgerErr: any) {
      logger.debug(`[ResponseDispatcher] FactLedger record skipped: ${ledgerErr?.message || ledgerErr}`);
    }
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
