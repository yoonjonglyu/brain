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
import type { AssistantTask, BriefingItem, TaskStatus } from './types.js';
import type { EngineResult, Session, ConversationHistoryItem } from 'types';

export interface TaskRunnerLike {
  run: (session: Session, input: string, history?: ConversationHistoryItem[]) => Promise<EngineResult>;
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
    : deps.store.claimNextDueTask(new Date().toISOString(), process.pid, task.id);
  if (!claimed || claimed.status !== 'running') return;
  if (alreadyClaimed && (claimed.metadata?.claimGeneration !== task.metadata?.claimGeneration ||
      claimed.metadata?.ownerId !== task.metadata?.ownerId)) return;
  task = claimed; // fresh detached DB row, never an auto-saving proxy
  deps.setActiveTaskExecution(task.id);

  logger.info(`⚡ [Assistant Worker] Executing task [${task.id}]: "${task.title}"`);

  const sessionId = `assistant-${task.id}`;
  const session = stateManager.loadSession(sessionId);
  if (!session.context) session.context = {};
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

  const runInScope = async (): Promise<any> => {
  try {
    let res: EngineResult;
    let handledByRunner = false;
    const isNoAgent = Boolean(task.noAgent || task.metadata?.no_agent);
    if (isNoAgent) {
      const scriptRes = await executeScriptTask(task);
      res = {
        output: scriptRes.output,
        stats: { apiCalls: 0, tokens: scriptRes.stats?.tokens ?? 0 },
        error: scriptRes.error ? new Error(String(scriptRes.error)) : undefined,
      };
    } else {
      let executionPrompt = basePrompt;
      if (task.script || task.metadata?.script) {
        const preScriptRes = await executeScriptTask(task);
        if (preScriptRes?.output) {
          executionPrompt =
            `${basePrompt}\n\n` +
            `[Deterministic Script Execution Output (${task.script || task.metadata?.script})]\n` +
            `${preScriptRes.output}\n` +
            `Summarize a concise final briefing based on the script execution output above.`;
        }
      }

      const activeRunner = deps.getRunner();
      const prevHistory = isStatelessCron ? [] : (session.history || []).slice(-3);
      if (activeRunner && typeof activeRunner.run === 'function') {
        res = await activeRunner.run(session, executionPrompt, prevHistory);
        handledByRunner = true;
      } else {
        const fallbackRunner = getRunnerFacade();
        if (fallbackRunner && typeof fallbackRunner.run === 'function') {
          res = await fallbackRunner.run(session, executionPrompt, prevHistory);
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

    if (task.cron && task.status !== 'paused' && !res.interrupted) {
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
      ? `${task.id}:${task.metadata?.occurrenceKey || task.finishedAt || 'run'}:${deliverTarget}`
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
      typeof (deps.store as any).saveTaskIfRunning === 'function'
        ? (deps.store as any).saveTaskIfRunning(task, claimGen)
        : (deps.store.saveTask(task), true);
    if (!persisted) {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] is no longer running (cancelled, deleted, or superseded); skipping completion update.`);
      return { cancelled: true };
    }
    deps.wrapTask(task);

    if (!task.cron) {
      deps.archiveOldTasks(archiveKeepCount);
    }

    if (!res.interrupted) {
      deps.recordBriefing({
        taskId: task.id,
        title: task.title,
        status: runOutcomeStatus,
        summary: typeof res.output === 'string' ? res.output.substring(0, 300) : '',
        tokens: res.stats?.tokens || 0,
      });
    }

    if (deliverTarget && shouldAlert) {
      let deliverMsg = res.output;
      if (task.status === 'paused') {
        deliverMsg = `⚠️ [Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak || circuitBreakerLimit} consecutive failures.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`;
      } else if (res.interrupted) {
        deliverMsg = formatHitlRequestMessage(task.title, res.interruptId || '', (res as any).interruptPayload);
      }
      let delivered = false;
      let deliveryError: string | null = null;
      try {
        const dispatchRes = await deps.dispatchDelivery(deliverTarget, task, deliverMsg, (res as any).attachments);
        delivered = dispatchRes !== false;
        if (!delivered) {
          deliveryError = `Delivery target "${deliverTarget}" returned false`;
        }
      } catch (delErr: any) {
        delivered = false;
        deliveryError = delErr?.message || String(delErr);
        logger.warn(`[Assistant Worker] Delivery failed for task [${task.id}] -> ${deliverTarget}: ${deliveryError}`);
      }
      const deliveryPatch = {
        deliveryStatus: delivered ? 'delivered' : 'failed',
        deliveryTarget: String(deliverTarget),
        deliveryIdempotencyKey,
        deliveryError,
        deliveryUpdatedAt: new Date().toISOString(),
      };
      if (!task.metadata) task.metadata = {};
      Object.assign(task.metadata, deliveryPatch);
      if (typeof (deps.store as any).patchTaskMetadata === 'function') {
        (deps.store as any).patchTaskMetadata(task.id, deliveryPatch);
      }
    }

    return res;
  } catch (err: any) {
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
      ? `${task.id}:err:${task.finishedAt}:${errDeliverTarget}`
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
      typeof (deps.store as any).saveTaskIfRunning === 'function'
        ? (deps.store as any).saveTaskIfRunning(task, errClaimGen)
        : (deps.store.saveTask(task), true);
    if (!savedErr) {
      logger.info(`🛑 [Assistant Worker] Task [${task.id}] state changed concurrently during error handling; skipped overwrite.`);
      return { cancelled: true, error: err.message };
    }
    deps.wrapTask(task);
    if (errDeliverTarget && errDeliverTarget !== 'local' && incResult.shouldAlert) {
      const errNotice =
        task.status === 'paused'
          ? `⚠️ [Cronjob Paused Automatically] "${task.title}" paused after ${task.failureStreak} consecutive exceptions.\nReason: ${task.pausedReason}\nResume command: /cron resume ${task.id}`
          : `❌ [Cron/Task Failed] "${task.title}": ${err.message}`;
      let delivered = false;
      let deliveryError: string | null = null;
      try {
        const dispatchRes = await deps.dispatchDelivery(errDeliverTarget, task, errNotice);
        delivered = dispatchRes !== false;
        if (!delivered) {
          deliveryError = `Error delivery target "${errDeliverTarget}" returned false`;
        }
      } catch (delErr: any) {
        delivered = false;
        deliveryError = delErr?.message || String(delErr);
        logger.debug(`[Assistant Worker] Error notification dispatch skipped: ${deliveryError}`);
      }
      const deliveryPatch = {
        deliveryStatus: delivered ? 'delivered' : 'failed',
        deliveryTarget: String(errDeliverTarget),
        deliveryIdempotencyKey: errDeliveryKey,
        deliveryError,
        deliveryUpdatedAt: new Date().toISOString(),
      };
      if (!task.metadata) task.metadata = {};
      Object.assign(task.metadata, deliveryPatch);
      if (typeof (deps.store as any).patchTaskMetadata === 'function') {
        (deps.store as any).patchTaskMetadata(task.id, deliveryPatch);
      }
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
        if (typeof (deps.store as any).patchTaskMetadata === 'function') {
          (deps.store as any).patchTaskMetadata(task.id, { worktree: fin });
        }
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
      if (contextMutated) {
        stateManager.saveSession(session);
      }
    }
    deps.setActiveTaskExecution(null);
  }
  };

  return worktreeInfo
    ? pathGuard.runWithWorkspaceRoot(worktreeInfo.path, runInScope)
    : runInScope();
}

export function syncAssistantHitlDecision(
  deps: Pick<TaskExecutorDeps, 'store' | 'wrapTask' | 'recordBriefing'>,
  taskId: string,
  approved: boolean,
  resumeResult: Partial<EngineResult> & { interruptPayload?: any } | null | undefined,
  feedback: string = ''
): AssistantTask | null {
  const task = deps.store.getTask(taskId);
  if (!task) return null;

  const now = new Date().toISOString();
  if (!task.metadata) task.metadata = {};
  if (resumeResult?.interrupted) {
    task.metadata.interrupted = true;
    if (resumeResult?.interruptId) {
      task.metadata.interruptId = resumeResult.interruptId;
      task.metadata.interruptPayload = resumeResult.interruptPayload;
    }
  } else {
    delete task.metadata.interrupted;
    delete task.metadata.interruptId;
    delete task.metadata.interruptPayload;
  }

  if (approved) {
    task.result = resumeResult?.output || task.result;
    task.failureStreak = 0;
    task.error = null;
    task.finishedAt = now;
    if (resumeResult?.interrupted) {
      task.status = 'pending';
    } else if (task.cron) {
      task.status = 'pending';
      try {
        task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
      } catch (cronErr: any) {
        logger.debug(`[Assistant] getNextCronOccurrence failed for cron '${task.cron}':`, cronErr);
      }
    } else {
      task.status = 'completed';
    }

    if (!resumeResult?.interrupted) {
      deps.recordBriefing({
        taskId: task.id,
        title: task.title,
        status: 'completed',
        summary: typeof task.result === 'string' ? task.result.substring(0, 300) : '',
        tokens: resumeResult?.stats?.tokens || 0,
      });
    }
  } else {
    task.error = feedback || 'Task cancelled due to HITL approval rejection.';
    task.finishedAt = now;
    if (task.cron) {
      task.status = 'pending';
      try {
        task.scheduledAt = getNextCronOccurrence(task.cron, new Date(), task.metadata?.timezone).toISOString();
      } catch (cronErr: any) {
        logger.debug(`[Assistant] getNextCronOccurrence rejection fallback failed:`, cronErr);
      }
    } else {
      task.status = 'cancelled';
    }
  }

  task.updatedAt = now;
  deps.store.saveTask(task);
  return deps.wrapTask(task);
}
