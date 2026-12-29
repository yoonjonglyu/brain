// apps/yongyeon/src/company/task-queue.js
// OpenBot per-bot task queue with context retention and permission-gated lifecycle transitions.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';
import {
  TERMINAL_STATUSES,
  HUMAN_APPROVERS,
  normalizeBotId,
  normalizeKind,
  normalizeProvenance,
  sanitizeContext,
} from './constants.js';

export function createTaskQueue({ store, nowIso, permissionsAudit }) {
  const { getBotPermission, evaluatePermission, beginAudit, finalizeAudit } = permissionsAudit;

  function enqueueTask({
    botId,
    title,
    kind = 'mutate',
    priority = 0,
    context = {},
    provenance = 'world-local',
    createdBy = 'user',
    preApprovedBy = null,
  }) {
    const safeBotId = normalizeBotId(botId);
    const safeTitle = sanitizePublicText(String(title || '').trim(), 160);
    if (!safeTitle) {
      return { ok: false, code: 'INVALID_TITLE', error: 'Task title is required' };
    }
    const safeKind = normalizeKind(kind);
    const safePriority = Math.max(-10, Math.min(100, Math.round(Number(priority) || 0)));
    const safeContext = sanitizeContext(context && typeof context === 'object' ? context : {});
    const safeProvenance = normalizeProvenance(provenance);
    const safeCreatedBy = sanitizePublicText(String(createdBy || 'user'), 48);

    const evaluation = evaluatePermission(safeBotId, { kind: safeKind, preApprovedBy });
    const taskId = `tsk_${crypto.randomUUID().slice(0, 12)}`;

    // Pre-execution audit row written before queue mutation
    const audit = beginAudit({
      botId: safeBotId,
      taskId,
      action: `queue:enqueue:${safeKind}`,
      permissionTier: evaluation.tier,
      inputSummary: safeTitle,
      provenance: safeProvenance,
    });

    if (evaluation.decision === 'deny') {
      const finalized = finalizeAudit(audit.id, {
        phase: 'denied',
        outputSummary: evaluation.reason,
      });
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        tier: evaluation.tier,
        error: evaluation.reason,
        audit: finalized,
      };
    }

    const status = evaluation.decision === 'needs_approval' ? 'needs_approval' : 'queued';
    const ts = nowIso();
    const task = {
      id: taskId,
      botId: safeBotId,
      title: safeTitle,
      kind: safeKind,
      status,
      priority: safePriority,
      context: safeContext,
      requiredTier: evaluation.requiredTier,
      provenance: safeProvenance,
      createdBy: safeCreatedBy,
      createdAt: ts,
      updatedAt: ts,
      startedAt: null,
      finishedAt: null,
      resultSummary: null,
      errorSummary: null,
    };

    store.insertCompanyTask(task);
    const finalized = finalizeAudit(audit.id, {
      phase: 'completed',
      outputSummary: `status=${status}`,
    });

    return {
      ok: true,
      task,
      needsApproval: status === 'needs_approval',
      audit: finalized,
    };
  }

  function transitionTask(taskId, {
    action,
    actorId = 'user',
    note = null,
    resultSummary = null,
    errorSummary = null,
    contextPatch = null,
  } = {}) {
    const existing = store.getCompanyTask(String(taskId || ''));
    if (!existing) {
      return { ok: false, code: 'TASK_NOT_FOUND', error: 'Task not found' };
    }
    const act = String(action || '').trim().toLowerCase();
    const safeActor = sanitizePublicText(String(actorId || 'user'), 48);
    const perm = getBotPermission(existing.botId);

    const audit = beginAudit({
      botId: existing.botId,
      taskId: existing.id,
      action: `queue:${act || 'unknown'}`,
      permissionTier: perm.tier,
      inputSummary: `${existing.status} -> ${act}${note ? ` (${note})` : ''}`,
      provenance: existing.provenance,
    });

    if (TERMINAL_STATUSES.has(existing.status)) {
      const finalized = finalizeAudit(audit.id, {
        phase: 'denied',
        outputSummary: `Task already in terminal state '${existing.status}'`,
      });
      return {
        ok: false,
        code: 'INVALID_TRANSITION',
        error: `Task is already '${existing.status}' and cannot transition via '${act}'`,
        audit: finalized,
      };
    }

    let nextStatus = null;
    if (act === 'approve') {
      if (existing.status !== 'needs_approval') {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: 'Not awaiting approval' });
        return { ok: false, code: 'INVALID_TRANSITION', error: 'Task is not awaiting approval', audit: finalized };
      }
      if (!HUMAN_APPROVERS.has(safeActor.toLowerCase())) {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: 'Human approval required' });
        return { ok: false, code: 'APPROVAL_FORBIDDEN', error: 'Only a human owner/user can approve guarded tasks', audit: finalized };
      }
      nextStatus = 'queued';
    } else if (act === 'start') {
      if (existing.status !== 'queued') {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Cannot start from ${existing.status}` });
        return { ok: false, code: 'INVALID_TRANSITION', error: `Cannot start task from '${existing.status}'`, audit: finalized };
      }
      // Re-check read_only in case permission was downgraded while queued
      if (existing.kind !== 'read' && perm.tier === 'read_only') {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: 'Blocked by read_only tier' });
        return { ok: false, code: 'PERMISSION_DENIED', error: `Bot '${existing.botId}' is now read_only`, audit: finalized };
      }
      nextStatus = 'running';
    } else if (act === 'pause') {
      if (!['running', 'queued'].includes(existing.status)) {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Cannot pause from ${existing.status}` });
        return { ok: false, code: 'INVALID_TRANSITION', error: `Cannot pause task from '${existing.status}'`, audit: finalized };
      }
      nextStatus = 'paused';
    } else if (act === 'resume') {
      if (existing.status !== 'paused') {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Cannot resume from ${existing.status}` });
        return { ok: false, code: 'INVALID_TRANSITION', error: `Cannot resume task from '${existing.status}'`, audit: finalized };
      }
      nextStatus = 'queued';
    } else if (act === 'complete') {
      if (existing.status !== 'running') {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Cannot complete from ${existing.status}` });
        return { ok: false, code: 'INVALID_TRANSITION', error: `Cannot complete task from '${existing.status}'`, audit: finalized };
      }
      nextStatus = 'succeeded';
    } else if (act === 'fail') {
      if (!['running', 'queued', 'paused'].includes(existing.status)) {
        const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Cannot fail from ${existing.status}` });
        return { ok: false, code: 'INVALID_TRANSITION', error: `Cannot fail task from '${existing.status}'`, audit: finalized };
      }
      nextStatus = 'failed';
    } else if (act === 'cancel') {
      nextStatus = 'cancelled';
    } else {
      const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: `Unknown action '${act}'` });
      return { ok: false, code: 'INVALID_ACTION', error: `Unsupported queue action '${act}'`, audit: finalized };
    }

    const ts = nowIso();
    const mergedContext = contextPatch && typeof contextPatch === 'object'
      ? { ...existing.context, ...sanitizeContext(contextPatch) }
      : existing.context;

    const updated = {
      ...existing,
      status: nextStatus,
      context: mergedContext,
      updatedAt: ts,
      startedAt: nextStatus === 'running' ? (existing.startedAt || ts) : existing.startedAt,
      finishedAt: TERMINAL_STATUSES.has(nextStatus) ? ts : existing.finishedAt,
      resultSummary: resultSummary !== null && resultSummary !== undefined
        ? sanitizePublicText(String(resultSummary), 240)
        : (act === 'complete' && note ? sanitizePublicText(String(note), 240) : existing.resultSummary),
      errorSummary: errorSummary !== null && errorSummary !== undefined
        ? sanitizePublicText(String(errorSummary), 240)
        : ((act === 'fail' || act === 'cancel') && note ? sanitizePublicText(String(note), 240) : existing.errorSummary),
    };

    store.updateCompanyTask(updated);
    const finalized = finalizeAudit(audit.id, {
      phase: 'completed',
      outputSummary: `${existing.status} -> ${nextStatus}`,
    });

    return { ok: true, task: updated, audit: finalized };
  }

  function dequeueNext(botId, { actorId = 'user' } = {}) {
    const safeBotId = normalizeBotId(botId);
    if (store.countRunningTasksForBot(safeBotId) > 0) {
      return {
        ok: false,
        code: 'BOT_BUSY',
        error: `Bot '${safeBotId}' already has a running task`,
      };
    }
    const next = store.getNextQueuedTaskForBot(safeBotId);
    if (!next) {
      return { ok: true, task: null };
    }
    return transitionTask(next.id, { action: 'start', actorId });
  }

  return {
    enqueueTask,
    transitionTask,
    dequeueNext,
  };
}
