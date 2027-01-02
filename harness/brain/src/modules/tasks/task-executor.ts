// src/modules/tasks/task-executor.ts
// Single Responsibility: Autonomous Task Execution Pipeline & HITL Decision Synchronization

import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import stateManager from '../../infra/state/index.js';
import { getNextCronOccurrence, resolveCronTimezone } from '../../infra/cron-utils.js';
import incidentManager from './incident-manager.js';
import { getRunnerFacade } from '../../kernel/contracts/runner.js';
import { executeScriptTask } from './script-runner.js';
import { formatHitlRequestMessage, type DeliveryAttachment } from './delivery.js';
import pathGuard from '../../guards/path-guard.js';
import type { TaskStore } from './task-store.js';
import { getDeckTaskTriggerHook, type AssistantTask, type BriefingItem, type TaskStatus } from './types.js';
import type { EngineResult, Session, ConversationHistoryItem } from 'types';

export interface TaskRunnerLike {
  run: (session: Session, input: string, history?: ConversationHistoryItem[], onProgress?: null,
    signal?: AbortSignal, checkOwnership?: () => boolean) => Promise<EngineResult>;
}

export interface TaskExecutorDeps {
  store: TaskStore;
  getRunner: () => TaskRunnerLike | null | undefined;
  setActiveTaskExecution: (taskId: string | null) => void;
  wrapTask: (task: AssistantTask) => AssistantTask;
  archiveOldTasks: (keepCount: number) => void;
  recordBriefing: (entry: {
    taskId: string;
    title: string;
    status: TaskStatus;
    summary: string;
    tokens?: number;
  }) => BriefingItem;
  dispatchDelivery: (
    target: string,
    task: AssistantTask,
    resultText: string,
    attachments?: DeliveryAttachment[]
  ) => Promise<boolean>;
}

// An owner UUID identifies one run. A session can also contain an unrelated active turn.
const taskControllers = new Map<string, AbortController>();

export function abortTaskExecution(task: AssistantTask, reason: string): void {
  const owner = task.metadata?.ownerId;
  if (task.status === 'running' && owner) taskControllers.get(owner)?.abort(new Error(reason));
}

export async function executeAssistantTask(
  deps: TaskExecutorDeps,
  task: AssistantTask,
  alreadyClaimed: boolean = false
): Promise<EngineResult | { cancelled?: boolean; error?: string } | undefined> {
  if (!task) return;
  // Public AssistantTask objects are auto-saving proxies. Never mutate them
  // during execution: writing status=pending/failed before the fenced save
  // would invalidate our own claim, or resurrect a concurrently deleted task.
  const claimed = alreadyClaimed
    ? deps.store.getTask(task.id)
    : deps.store.claimNextDueTask(new Date().toISOString(), process.pid, task.id, task);
  if (!claimed || claimed.status !== 'running') return;
  if (alreadyClaimed && (claimed.metadata?.claimGeneration !== task.metadata?.claimGeneration ||
      claimed.metadata?.ownerId !== task.metadata?.ownerId)) return;
  task = claimed; // fresh detached DB row, never an auto-saving proxy
  const generation = Number(task.metadata?.claimGeneration ?? 0);
  const ownerId = String(task.metadata?.ownerId || '');
  const leaseMs = Math.max(60_000, Number(task.metadata?.leaseDurationMs) || 15 * 60_000);
  const leaseAbort = new AbortController();
  if (!ownerId || taskControllers.has(ownerId)) return { cancelled: true };
  taskControllers.set(ownerId, leaseAbort);
  deps.setActiveTaskExecution(task.id);
  const checkLease = () => {
    if (leaseAbort.signal.aborted) return false;
    try {
      if (deps.store.renewTaskLease(task.id, generation, ownerId, leaseMs)) return true;
    } catch (error) {
      logger.warn('[Assistant] Lease renewal failed; stopping task execution', error as any);
    }
    leaseAbort.abort(new Error('Task execution lease lost'));
    return false;
  };
  // Renew during long model/tool calls and stop the real session on ownership loss.
  const heartbeat = setInterval(checkLease, Math.min(5_000, Math.floor(leaseMs / 3)));
  heartbeat.unref?.();
  try {
  if (!checkLease()) return { cancelled: true };


  logger.info(`⚡ [Assistant Worker] Executing task [${task.id}]: "${task.title}"`);

  const sessionId = `assistant-${task.id}`;
  const session = stateManager.loadSession(sessionId);
  if (!session.context) session.context = {};
  (session.context as any).assistantTaskId = task.id;
  if (task.metadata?.requireHitl !== true) {
    session.context.unattended = true;
    if (task.cron) session.context.unattendedCron = true;
  } else {
    session.context.requireHitl = true;
  }

  if (task.profileId) {
    try {
      const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
      orchestrator.bindProfile(session, task.profileId);
    } catch (err: any) {
      logger.warn(`[Assistant] Profile bind warning: ${err.message}`);
    }
  }

  const isStatelessCron = Boolean(task.cron) && task.metadata?.retainHistory !== true;
  const prevTimezone = session.context.timezone;
  const prevDeliverTarget = session.context.deliverTarget;
  session.context.timezone = resolveCronTimezone(task.metadata?.timezone);
  const effectiveDeliver = task.deliver || task.metadata?.deliver;
  if (effectiveDeliver) {
    session.context.deliverTarget = String(effectiveDeliver);
  }

  if (isStatelessCron) {
    session.history = [];
    if (session.profileHistories && task.profileId) {
      delete session.profileHistories[task.profileId];
    }
    session.context.layer = {
      user_answer: null,
      chat_summary: null,
      working_memory: undefined,
      active_plan: undefined,
    };
    delete session.context.chatSummary;
    delete session.context.ledger;
    delete session.context.taskContext;
    if ((session as any).profileContexts && task.profileId) {
      delete (session as any).profileContexts[task.profileId];
    }
  }

  const circuitBreakerLimit = config.get('tasks.cronCircuitBreakerLimit', 3);
  const archiveKeepCount = config.get('tasks.archiveKeepCount', 30);

  let worktreeInfo: { path: string; branch?: string } | null = null;
  const prevWorkspaceRoot = session.context.workspaceRoot;
  let basePrompt = task.prompt;
  const requireWorktreeIsolation = Boolean(task.metadata?.worktree || task.metadata?.isolateWorktree);
  if (requireWorktreeIsolation) {
    let isolationFailureReason = '';
    try {
      const { default: worktreeManager } = await import('../../core/sandbox/worktree.js');
      worktreeInfo = await worktreeManager.createSubagentWorktree(pathGuard.getWorkspaceRoot(), task.id);
      if (worktreeInfo) {
        session.context = { ...(session.context || {}), workspaceRoot: worktreeInfo.path };
        basePrompt += worktreeManager.buildWorktreeContextNote(worktreeInfo as any);
      } else {
        isolationFailureReason = 'Isolated worktree creation returned null (workspace may not be a valid Git repository).';
      }
    } catch (wtErr: any) {
      isolationFailureReason = `Isolated worktree creation failed: ${wtErr?.message || String(wtErr)}`;
    }

    if (!worktreeInfo) {
      const nowIso = new Date().toISOString();
      task.status = 'failed';
      task.error = `Isolation Error (E06): ${isolationFailureReason} Aborting task to protect the primary workspace.`;
      task.finishedAt = nowIso;
      task.updatedAt = nowIso;
      const generation = task.metadata?.claimGeneration;
      if (deps.store.saveTaskIfRunning(task, generation)) deps.wrapTask(task);
      deps.setActiveTaskExecution(null);
      logger.error(`❌ [Assistant Worker] Task [${task.id}] aborted because requested worktree isolation failed: ${isolationFailureReason}`);
      return { error: task.error };
    }
  }

  const finishDelivery = async (target: string, key: string, output: string, attachments?: DeliveryAttachment[]) => {
    let state: 'delivered' | 'failed' | 'uncertain';
    let error: string | null = null;
    try {
      const dispatched = await deps.dispatchDelivery(target, task, output, attachments);
      state = dispatched === true ? 'delivered' : 'uncertain';
      if (!dispatched) error = 'Delivery was not confirmed; do not retry automatically';
    } catch (err: any) {
      state = 'uncertain';
      error = err?.message || String(err);
    }
    deps.store.finishTaskDelivery(task.id, key, generation, state, error);
  };

  const runInScope = async (): Promise<any> => {
  try {
    if (!checkLease()) return { cancelled: true };
    let res: EngineResult;
    let handledByRunner = false;
    const deckActionId = typeof task.metadata?.deckActionId === 'string' && task.metadata.deckActionId.trim()
      ? task.metadata.deckActionId.trim()
      : undefined;
    const deckSequenceId = typeof task.metadata?.deckSequenceId === 'string' && task.metadata.deckSequenceId.trim()
      ? task.metadata.deckSequenceId.trim()
      : undefined;
    const isNoAgent = Boolean(task.noAgent || task.metadata?.no_agent);

    if (deckActionId || deckSequenceId) {
      const deckHook = getDeckTaskTriggerHook();
      if (!deckHook) {
        const err = new Error('DeckTaskTriggerUnavailableError: No Action Deck task trigger hook is registered.');
        err.name = 'DeckTaskTriggerUnavailableError';
        res = {
          output: `❌ Action Deck trigger unavailable: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
          error: err,
        };
      } else {
        const deckRes = await deckHook({
          taskId: task.id,
          generation,
          actionId: deckActionId,
          sequenceId: deckSequenceId,
          expectedRevision: typeof task.metadata?.deckExpectedRevision === 'number'
            ? task.metadata.deckExpectedRevision
            : undefined,
          signal: leaseAbort.signal,
        });
        res = {
          output: deckRes.output,
          stats: { apiCalls: deckRes.llmCalls ?? 0, tokens: deckRes.tokens ?? 0 },
          ...(deckRes.status === 'awaiting_approval' || deckRes.status === 'paused_for_approval'
            ? { interrupted: true, interruptId: deckRes.invocationId }
            : {}),
          error: deckRes.ok ? undefined : new Error(deckRes.error || `Action Deck trigger failed (${deckRes.status})`),
        };
      }
    } else if (isNoAgent) {
      const scriptRes = await executeScriptTask(task, leaseAbort.signal);
      res = {
        output: scriptRes.output,
        stats: { apiCalls: 0, tokens: scriptRes.stats?.tokens ?? 0 },
        error: scriptRes.error ? new Error(String(scriptRes.error)) : undefined,
      };
    } else {
      let executionPrompt = basePrompt;
      if (task.script || task.metadata?.script) {
        const preScriptRes = await executeScriptTask(task, leaseAbort.signal);
        if (preScriptRes?.output) {
          executionPrompt =
            `${basePrompt}\n\n` +
            `[Deterministic Script Execution Output (${task.script || task.metadata?.script})]\n` +
            `${preScriptRes.output}\n` +
            `Summarize a concise final briefing based on the script execution output above.`;
        }
      }

      if (!checkLease()) return { cancelled: true };
      const activeRunner = deps.getRunner();
      const prevHistory = isStatelessCron ? [] : (session.history || []).slice(-3);
      if (activeRunner && typeof activeRunner.run === 'function') {
        res = await activeRunner.run(session, executionPrompt, prevHistory, null, leaseAbort.signal, checkLease);
        handledByRunner = true;
      } else {
        const fallbackRunner = getRunnerFacade();
        if (fallbackRunner && typeof fallbackRunner.run === 'function') {
          res = await fallbackRunner.run(session, executionPrompt, prevHistory, null, leaseAbort.signal, checkLease);
          handledByRunner = true;
        } else if (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') {
          logger.warn('[Assistant] RunnerFacade unavailable in test mode, using simulated execution.');
          res = {
            output: `[Autonomous Worker] Task processed: "${task.title}". Status: OK`,
            stats: { apiCalls: 0, tokens: 120 },
          };
        } else {
          const err = new Error(`RunnerUnavailableError: No active runner or RunnerFacade is registered to execute task "${task.title}" (${task.id}).`);
          err.name = 'RunnerUnavailableError';
          logger.error(`[Assistant] ${err.message}`);
          res = {
            output: `❌ Execution Error: ${err.message}`,
            stats: { apiCalls: 0, tokens: 0 },
            error: err,
          };
        }
      }
    }

    if (!checkLease()) return { cancelled: true };
    const latestInDb = deps.store.getTask(task.id);
    if (!latestInDb || latestInDb.status === 'cancelled' || (task.status as TaskStatus) === 'cancelled') {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] was cancelled or deleted during execution; skipping completion update.`);
      return { cancelled: true };
    }

    if (!task.metadata) task.metadata = {};
    task.result = res.output;
    task.finishedAt = new Date().toISOString();
    task.updatedAt = task.finishedAt;
    task.metadata.stats = res.stats || {};
    task.metadata.interrupted = !!res.interrupted;
    if (res.interrupted && res.interruptId) {
      task.metadata.interruptId = res.interruptId;
      task.metadata.interruptPayload = (res as any).interruptPayload;
    }

    if (!handledByRunner) {
      if (!session.history) session.history = [];
      let nextTurn = session.history.length + 1;
      for (const h of session.history) {
        if (typeof h?.turn === 'number' && h.turn >= nextTurn) nextTurn = h.turn + 1;
      }
      session.history.push({
        turn: nextTurn,
        timestamp: new Date().toISOString(),
        input: basePrompt,
        output: res.output,
      });
      stateManager.saveSession(session);
    }

    const outputText = typeof res.output === 'string' ? res.output : '';
    const isNonCompletionStop =
      !!res.isAborted ||
      !!res.isLoopBreaker ||
      !!res.limitReached ||
      !!res.isSafetyRefusal;
    const isExecutionFailure =
      !!res.error ||
      isNonCompletionStop ||
      outputText.startsWith('❌ Execution Error') ||
      outputText.startsWith('[Script Error]:') ||
      outputText.includes('"RESOURCE_EXHAUSTED"') ||
      outputText.includes('Quota exceeded');

    let shouldAlert = true;

    if (isExecutionFailure) {
      delete task.metadata.interrupted;
      delete task.metadata.interruptId;
      delete task.metadata.interruptPayload;
      task.status = 'failed';
      const flagReason = res.isAborted
        ? 'Execution aborted'
        : res.isLoopBreaker
          ? 'Execution stopped by loop breaker'
          : res.limitReached
            ? 'Execution reached maximum iteration limit'
            : res.isSafetyRefusal
              ? 'Execution refused by safety policy'
              : '';
      task.error =
        (res.error instanceof Error ? res.error.message : String(res.error || '')) ||
        flagReason ||
        outputText.slice(0, 300);
      task.failureStreak = (task.failureStreak || 0) + 1;

      const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution failure');
      shouldAlert = incResult.shouldAlert;
      if (!shouldAlert) {
        logger.info(`[IncidentManager] Suppressing duplicate alert for task [${task.id}] (Incident: ${incResult.incident.id}, Occurrences: ${incResult.incident.occurrenceCount})`);
      }

      if (task.cron && task.failureStreak >= circuitBreakerLimit) {
        task.status = 'paused';
        task.pausedAt = task.finishedAt;
        task.pausedReason = `Auto-paused after ${task.failureStreak} consecutive failures (Circuit Breaker): ${task.error}`;
        shouldAlert = true;
        logger.warn(`⚠️ [Assistant Worker] Cron task [${task.id}] AUTO-PAUSED due to ${task.failureStreak} consecutive failures.`);
      }
    } else if (res.interrupted) {
      task.status = 'pending';
    } else {
      task.failureStreak = 0;
      task.error = null;
      incidentManager.resolveIncident(task.id);
      if (!task.cron) {
        task.status = 'completed';
      }
    }

    const runOutcomeStatus: TaskStatus = isExecutionFailure
      ? (task.status === 'paused' ? 'paused' : 'failed')
      : res.interrupted
        ? 'pending'
        : 'completed';

    if (task.cron && task.status !== 'paused' && (!res.interrupted || isExecutionFailure)) {
      try {
        const nextRun = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone);
        task.status = 'pending';
        task.scheduledAt = nextRun.toISOString();
        logger.info(`⏰ [Assistant Worker] Recurring cron task [${task.id}] rescheduled for next run: ${nextRun.toISOString()} (${task.cron})`);
      } catch (cronErr: any) {
        logger.warn(`[Assistant Worker] Failed to reschedule cron task [${task.id}]: ${cronErr.message}`);
        task.status = isExecutionFailure ? 'failed' : 'completed';
      }
    }

    if (runOutcomeStatus === 'completed') {
      logger.info(`✅ [Assistant Worker] Task [${task.id}] finished successfully.`);
    } else if (task.status === 'paused') {
      logger.warn(`⏸️ [Assistant Worker] Task [${task.id}] paused: ${task.pausedReason}`);
    } else if (runOutcomeStatus === 'failed') {
      logger.warn(`⚠️ [Assistant Worker] Task [${task.id}] marked as failed: ${task.error}`);
    }
    const deliverTarget = task.deliver || task.metadata?.deliver;
    const deliveryIdempotencyKey = deliverTarget
      ? `${task.metadata?.occurrenceKey || task.id}:${res.interrupted ? 'interrupt:' + (res.interruptId || 'missing') : 'outcome'}:${deliverTarget}`
      : undefined;
    if (deliverTarget && shouldAlert) {
      if (!task.metadata) task.metadata = {};
      task.metadata.deliveryStatus = 'pending';
      task.metadata.deliveryTarget = String(deliverTarget);
      task.metadata.deliveryIdempotencyKey = deliveryIdempotencyKey;
      task.metadata.deliveryUpdatedAt = task.finishedAt;
    }

    const claimGen =
      typeof task.metadata?.claimGeneration === 'number' ? task.metadata.claimGeneration : undefined;
    const persisted =
      deps.store.saveTaskIfRunning(task, claimGen);
    if (!persisted) {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] is no longer running (cancelled, deleted, or superseded); skipping completion update.`);
      return { cancelled: true };
    }
    clearInterval(heartbeat);
    deps.wrapTask(task);

    if (!task.cron) {
      deps.archiveOldTasks(archiveKeepCount);
    }

    if (!res.interrupted || isExecutionFailure) {
      deps.recordBriefing({
        taskId: task.id,
        title: task.title,
        status: runOutcomeStatus,
        summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
        tokens: res.stats?.tokens || 0,
      });
    }

    if (deliverTarget && shouldAlert && deliveryIdempotencyKey &&
        deps.store.beginTaskDelivery(task.id, deliveryIdempotencyKey, generation)) {
      let deliverMsg = res.output;
      if (task.status === 'paused') {
        deliverMsg = `[Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak || circuitBreakerLimit} consecutive failures.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`;
      } else if (res.interrupted && !isExecutionFailure) {
        deliverMsg = formatHitlRequestMessage(task.title, res.interruptId || '', (res as any).interruptPayload);
      }
      await finishDelivery(deliverTarget, deliveryIdempotencyKey, deliverMsg, (res as any).attachments);
    }

    return res;
  } catch (err: any) {
    if (!checkLease()) return { cancelled: true, error: err?.message };
    const latestOnErr = deps.store.getTask(task.id);
    if (!latestOnErr || latestOnErr.status === 'cancelled') {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] was cancelled or deleted before error recording; preserving terminal state.`);
      return { cancelled: true, error: err.message };
    }
    task.error = err.message;
    task.finishedAt = new Date().toISOString();
    task.updatedAt = task.finishedAt;
    task.failureStreak = (task.failureStreak || 0) + 1;

    const incResult = incidentManager.recordFailure(task.id, task.error || 'Unknown execution exception');

    if (task.cron && task.failureStreak >= circuitBreakerLimit) {
      task.status = 'paused';
      task.pausedAt = task.finishedAt;
      task.pausedReason = `Auto-paused after ${task.failureStreak} consecutive exceptions: ${task.error}`;
      logger.warn(`⚠️ [Assistant Worker] Cron task [${task.id}] AUTO-PAUSED due to ${task.failureStreak} consecutive exceptions.`);
    } else if (task.cron) {
      try {
        const nextRun = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone);
        task.status = 'pending';
        task.scheduledAt = nextRun.toISOString();
        logger.info(`⏰ [Assistant Worker] Rescheduled failed cron task [${task.id}] for next run: ${nextRun.toISOString()}`);
      } catch (cronErr: any) {
        logger.debug(`[Assistant Worker] Failed cron reschedule fallback: ${cronErr?.message || cronErr}`);
        task.status = 'failed';
      }
    } else {
      task.status = 'failed';
      deps.archiveOldTasks(archiveKeepCount);
    }

    const errDeliverTarget = task.deliver || task.metadata?.deliver;
    const errDeliveryKey = errDeliverTarget
      ? `${task.metadata?.occurrenceKey || task.id}:outcome:${errDeliverTarget}`
      : undefined;
    if (errDeliverTarget && errDeliverTarget !== 'local' && incResult.shouldAlert) {
      if (!task.metadata) task.metadata = {};
      task.metadata.deliveryStatus = 'pending';
      task.metadata.deliveryTarget = String(errDeliverTarget);
      task.metadata.deliveryIdempotencyKey = errDeliveryKey;
      task.metadata.deliveryUpdatedAt = task.finishedAt;
    }

    const errClaimGen =
      typeof task.metadata?.claimGeneration === 'number' ? task.metadata.claimGeneration : undefined;
    const savedErr =
      deps.store.saveTaskIfRunning(task, errClaimGen);
    if (!savedErr) {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] state changed concurrently during error handling; skipped overwrite.`);
      return { cancelled: true, error: err.message };
    }
    clearInterval(heartbeat);
    deps.wrapTask(task);
    if (errDeliverTarget && errDeliverTarget !== 'local' && incResult.shouldAlert && errDeliveryKey &&
        deps.store.beginTaskDelivery(task.id, errDeliveryKey, generation)) {
      const errNotice = task.status === 'paused'
        ? `[Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak || circuitBreakerLimit} consecutive exceptions.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`
        : `[Cron/Task Failed] "${task.title}": ${err.message}`;
      await finishDelivery(errDeliverTarget, errDeliveryKey, errNotice);
    }
    logger.error(`❌ [Assistant Worker] Task [${task.id}] failed: ${err.message}`, { error: err } as any);
    return { error: err.message };
  } finally {
    if (worktreeInfo) {
      try {
        const { default: worktreeManager } = await import('../../core/sandbox/worktree.js');
        const fin = await worktreeManager.finalizeSubagentWorktree(worktreeInfo as any, { prune: true });
        if (!task.metadata) task.metadata = {};
        task.metadata.worktree = fin;
        deps.store.patchTaskMetadata(task.id, { worktree: fin }, generation);
      } catch (wtFinErr: any) {
        logger.warn(`[Assistant] Worktree finalize warning: ${wtFinErr.message}`);
      }
    }
    if (session?.context) {
      let contextMutated = false;
      if ('unattended' in session.context) {
        delete session.context.unattended;
        contextMutated = true;
      }
      if ('unattendedCron' in session.context) {
        delete session.context.unattendedCron;
        contextMutated = true;
      }
      if ('requireHitl' in session.context) {
        delete session.context.requireHitl;
        contextMutated = true;
      }
      if (prevTimezone !== undefined) {
        session.context.timezone = prevTimezone;
      } else {
        delete session.context.timezone;
      }
      if (prevDeliverTarget !== undefined) {
        session.context.deliverTarget = prevDeliverTarget;
      } else {
        delete session.context.deliverTarget;
      }
      contextMutated = true;
      if (worktreeInfo) {
        if (prevWorkspaceRoot !== undefined) {
          session.context.workspaceRoot = prevWorkspaceRoot;
        } else {
          delete session.context.workspaceRoot;
        }
        contextMutated = true;
      }
      if (contextMutated && Number(deps.store.getTask(task.id)?.metadata?.claimGeneration ?? -1) === generation) {
        stateManager.saveSession(session);
      }
    }
  }
  };

  return await (worktreeInfo
    ? pathGuard.runWithWorkspaceRoot(worktreeInfo.path, runInScope)
    : runInScope());
  } finally {
    clearInterval(heartbeat);
    taskControllers.delete(ownerId);
    deps.setActiveTaskExecution(null);
  }
}

export function syncAssistantHitlDecision(
  deps: Pick<TaskExecutorDeps, 'store' | 'wrapTask' | 'recordBriefing'>,
  taskId: string,
  approved: boolean,
  resumeResult: Partial<EngineResult> & { interruptPayload?: any } | null | undefined,
  feedback: string = '',
  expectedInterruptId?: string,
  claimToken?: string
): AssistantTask | null {
  const task = deps.store.getTask(taskId);
  if (!task || task.status !== 'pending' || task.metadata?.interrupted !== true ||
      !expectedInterruptId || !claimToken || task.metadata?.interruptId !== expectedInterruptId ||
      (task.metadata.hitlResumeClaim?.token || undefined) !== claimToken) return null;
  const generation = Number(task.metadata?.claimGeneration ?? 0);
  const now = new Date().toISOString();
  const failed = !resumeResult || !!(resumeResult.error || resumeResult.isAborted ||
    resumeResult.isLoopBreaker || resumeResult.limitReached || resumeResult.isSafetyRefusal);
  const interrupted = !failed && !!resumeResult?.interrupted && !!resumeResult.interruptId;
  task.metadata = { ...task.metadata };
  if (interrupted) {
    task.metadata.interrupted = true;
    task.metadata.interruptId = resumeResult!.interruptId;
    task.metadata.interruptPayload = resumeResult!.interruptPayload;
  } else {
    delete task.metadata.interrupted;
    delete task.metadata.interruptId;
    delete task.metadata.interruptPayload;
  }
  task.result = resumeResult?.output || task.result;
  task.updatedAt = now;
  task.finishedAt = now;
  const outcome: TaskStatus = failed ? 'failed' : interrupted ? 'pending' : approved ? 'completed' : 'cancelled';
  if (failed) {
    task.error = resumeResult?.error ? String(resumeResult.error) : 'HITL resume did not complete successfully';
    task.failureStreak = (task.failureStreak || 0) + 1;
    task.metadata.executionOutcome = 'uncertain';
    task.metadata.recoveryRequiresReview = true;
    task.status = task.cron ? 'paused' : 'failed';
    if (task.cron) {
      task.pausedAt = now;
      task.pausedReason = 'HITL resume outcome uncertain; review required';
    }
  } else if (interrupted) {
    task.status = 'pending';
  } else {
    task.failureStreak = approved ? 0 : task.failureStreak;
    task.error = approved ? null : feedback || 'Task cancelled due to HITL approval rejection.';
    task.status = approved ? 'completed' : 'cancelled';
    if (task.cron) {
      try {
        task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
        task.status = 'pending';
      } catch (err: any) {
        logger.debug('[Assistant] HITL cron reschedule failed:', err);
      }
    }
  }
  const target = task.deliver || task.metadata.deliver;
  if (target) {
    const phase = interrupted ? 'interrupt:' + task.metadata.interruptId : 'outcome';
    task.metadata.deliveryIdempotencyKey = (task.metadata.occurrenceKey || task.id) + ':' + phase + ':' + target;
    task.metadata.deliveryTarget = String(target);
    task.metadata.deliveryAfterRejection = outcome === 'cancelled';
    task.metadata.deliveryStatus = 'pending';
    task.metadata.deliveryUpdatedAt = now;
    delete task.metadata.deliveryError;
  }
  if (!deps.store.saveTaskIfAwaitingHitl(task, expectedInterruptId, generation, claimToken)) return null;
  if (!interrupted) deps.recordBriefing({
    taskId: task.id, title: task.title, status: outcome,
    summary: typeof task.result === 'string' ? task.result.substring(0,300) : '',
    tokens: resumeResult?.stats?.tokens || 0,
  });
  return deps.wrapTask(task);
}
