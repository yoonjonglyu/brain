// apps/yongyeon/src/company/company-service.js
// Phase 5 P0: Aside · OpenBot Company Operations Layer
// - Aside 3-tier per-bot permission model: read_only | guard | full_access
// - Pre-execution audit trail: persistent 'pending' row recorded BEFORE execution
// - OpenBot per-bot task queue with context retention & pause/resume/cancel/approval lifecycle
// - FallbackRouter model-switch timeline notes

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';

export const PERMISSION_TIERS = Object.freeze(['read_only', 'guard', 'full_access']);
export const DEFAULT_PERMISSION_TIER = 'guard';

export const TASK_KINDS = Object.freeze(['read', 'mutate', 'tool_call', 'collab']);
export const TASK_STATUSES = Object.freeze([
  'queued',
  'needs_approval',
  'running',
  'paused',
  'succeeded',
  'failed',
  'cancelled',
]);

export const AUDIT_PHASES = Object.freeze(['pending', 'completed', 'failed', 'denied']);
export const PROVENANCE_VALUES = Object.freeze(['world-local', 'brain-session', 'brain-profile']);

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);
const HUMAN_APPROVERS = new Set(['user', 'owner', 'admin']);

function normalizeBotId(raw) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64);
  if (!cleaned) throw new Error('Valid botId is required');
  return cleaned;
}

function normalizeTier(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'read-only' || v === 'readonly') return 'read_only';
  if (v === 'full-access' || v === 'fullaccess' || v === 'full') return 'full_access';
  if (PERMISSION_TIERS.includes(v)) return v;
  return null;
}

function normalizeKind(raw) {
  const v = String(raw || 'mutate').trim().toLowerCase();
  return TASK_KINDS.includes(v) ? v : 'mutate';
}

function normalizeProvenance(raw) {
  const v = String(raw || 'world-local').trim().toLowerCase();
  return PROVENANCE_VALUES.includes(v) ? v : 'world-local';
}

function sanitizeContext(input, depth = 0) {
  if (depth > 3) return '[depth_limit]';
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') return sanitizePublicText(input, 280);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizeContext(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out = {};
    const keys = Object.keys(input).slice(0, 24);
    for (const k of keys) {
      const safeKey = String(k).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
      if (!safeKey) continue;
      if (/secret|token|password|apikey|api_key|authorization|cookie/i.test(safeKey)) {
        out[safeKey] = '[REDACTED]';
      } else {
        out[safeKey] = sanitizeContext(input[k], depth + 1);
      }
    }
    return out;
  }
  return String(input).slice(0, 120);
}

export function requiredTierForKind(kind) {
  return normalizeKind(kind) === 'read' ? 'read_only' : 'guard';
}

export function createCompanyService({ store, now = () => new Date() } = {}) {
  if (!store) throw new Error('createCompanyService requires a SqliteWorldStore instance');

  const nowIso = () => now().toISOString();
  const nowMs = () => now().getTime();

  // ── 1. Aside 3-Tier Permission Model ──────────────────────────────────────

  function getBotPermission(botId) {
    const safeBotId = normalizeBotId(botId);
    const saved = store.getBotPermission(safeBotId);
    if (saved) return saved;
    return {
      botId: safeBotId,
      tier: DEFAULT_PERMISSION_TIER,
      updatedBy: 'default',
      updatedAt: null,
      note: null,
    };
  }

  function setBotPermission(botId, tier, { updatedBy = 'user', note = null } = {}) {
    const safeBotId = normalizeBotId(botId);
    const normalizedTier = normalizeTier(tier);
    if (!normalizedTier) {
      return {
        ok: false,
        code: 'INVALID_TIER',
        error: `Permission tier must be one of: ${PERMISSION_TIERS.join(', ')}`,
      };
    }
    const prev = getBotPermission(safeBotId);
    const ts = nowIso();
    const audit = beginAudit({
      botId: safeBotId,
      action: 'permission:set',
      permissionTier: prev.tier,
      inputSummary: `${prev.tier} -> ${normalizedTier}${note ? ` (${note})` : ''}`,
      provenance: 'world-local',
    });

    const record = {
      botId: safeBotId,
      tier: normalizedTier,
      updatedBy: sanitizePublicText(String(updatedBy || 'user'), 48),
      updatedAt: ts,
      note: note ? sanitizePublicText(String(note), 160) : null,
    };
    store.upsertBotPermission(record);
    finalizeAudit(audit.id, {
      phase: 'completed',
      outputSummary: `tier=${normalizedTier}`,
    });
    return { ok: true, permission: record, audit: store.getCompanyAudit(audit.id) };
  }

  function evaluatePermission(botId, { kind = 'mutate', preApprovedBy = null } = {}) {
    const safeBotId = normalizeBotId(botId);
    const safeKind = normalizeKind(kind);
    const perm = getBotPermission(safeBotId);
    const requiredTier = requiredTierForKind(safeKind);

    if (safeKind === 'read') {
      return { decision: 'allow', tier: perm.tier, requiredTier };
    }
    if (perm.tier === 'read_only') {
      return {
        decision: 'deny',
        tier: perm.tier,
        requiredTier,
        reason: `Bot '${safeBotId}' is set to read_only and cannot execute '${safeKind}' actions.`,
      };
    }
    if (perm.tier === 'guard') {
      if (preApprovedBy && HUMAN_APPROVERS.has(String(preApprovedBy).toLowerCase())) {
        return { decision: 'allow', tier: perm.tier, requiredTier };
      }
      return {
        decision: 'needs_approval',
        tier: perm.tier,
        requiredTier,
        reason: `Bot '${safeBotId}' is in guard mode; human approval is required before executing '${safeKind}'.`,
      };
    }
    return { decision: 'allow', tier: perm.tier, requiredTier };
  }

  // ── 2. Pre-Execution Audit Trail (선기록) ─────────────────────────────────

  function beginAudit({
    botId,
    taskId = null,
    action,
    permissionTier = null,
    inputSummary = '',
    provenance = 'world-local',
  }) {
    const safeBotId = normalizeBotId(botId);
    const tier = permissionTier || getBotPermission(safeBotId).tier;
    const entry = {
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      botId: safeBotId,
      taskId: taskId ? String(taskId).slice(0, 64) : null,
      action: sanitizePublicText(String(action || 'action'), 80),
      phase: 'pending',
      permissionTier: tier,
      inputSummary: sanitizePublicText(String(inputSummary || ''), 240),
      outputSummary: null,
      provenance: normalizeProvenance(provenance),
      createdAt: nowIso(),
      finalizedAt: null,
      durationMs: null,
    };
    store.insertCompanyAudit(entry);
    return entry;
  }

  function finalizeAudit(auditId, { phase = 'completed', outputSummary = null } = {}) {
    const existing = store.getCompanyAudit(auditId);
    if (!existing) return null;
    const safePhase = AUDIT_PHASES.includes(phase) ? phase : 'completed';
    const finalizedAt = nowIso();
    const startMs = Date.parse(existing.createdAt);
    const durationMs = Number.isFinite(startMs) ? Math.max(0, nowMs() - startMs) : 0;
    store.finalizeCompanyAudit({
      id: auditId,
      phase: safePhase,
      outputSummary: outputSummary !== null && outputSummary !== undefined
        ? sanitizePublicText(String(outputSummary), 240)
        : null,
      finalizedAt,
      durationMs,
    });
    return store.getCompanyAudit(auditId);
  }

  /**
   * Guarantees pre-execution audit persistence BEFORE invoking `executor`.
   * Enforces the bot's 3-tier permission model before executing external tools/actions.
   */
  async function runWithPreAudit({
    botId,
    taskId = null,
    action,
    kind = 'tool_call',
    inputSummary = '',
    provenance = 'world-local',
    preApprovedBy = null,
    executor,
  }) {
    if (typeof executor !== 'function') {
      throw new Error('runWithPreAudit requires an executor function');
    }
    const safeBotId = normalizeBotId(botId);
    const evaluation = evaluatePermission(safeBotId, { kind, preApprovedBy });

    // ALWAYS write the persistent 'pending' audit row BEFORE any decision or execution.
    const audit = beginAudit({
      botId: safeBotId,
      taskId,
      action,
      permissionTier: evaluation.tier,
      inputSummary,
      provenance,
    });

    if (evaluation.decision === 'deny') {
      const finalized = finalizeAudit(audit.id, {
        phase: 'denied',
        outputSummary: evaluation.reason,
      });
      return { ok: false, denied: true, code: 'PERMISSION_DENIED', reason: evaluation.reason, audit: finalized };
    }

    if (evaluation.decision === 'needs_approval') {
      const finalized = finalizeAudit(audit.id, {
        phase: 'denied',
        outputSummary: evaluation.reason,
      });
      return {
        ok: false,
        needsApproval: true,
        code: 'APPROVAL_REQUIRED',
        reason: evaluation.reason,
        audit: finalized,
      };
    }

    try {
      const result = await executor({ auditId: audit.id, tier: evaluation.tier });
      const summary = typeof result === 'string'
        ? result
        : result && typeof result === 'object' && typeof result.summary === 'string'
          ? result.summary
          : 'ok';
      const finalized = finalizeAudit(audit.id, {
        phase: 'completed',
        outputSummary: summary,
      });
      return { ok: true, result, audit: finalized };
    } catch (err) {
      const finalized = finalizeAudit(audit.id, {
        phase: 'failed',
        outputSummary: err?.message || String(err),
      });
      return {
        ok: false,
        code: 'EXECUTION_FAILED',
        error: sanitizePublicText(err?.message || String(err), 200),
        audit: finalized,
      };
    }
  }

  // ── 3. OpenBot Per-Bot Task Queue ─────────────────────────────────────────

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

  // ── 4. FallbackRouter Model-Switch Notes ──────────────────────────────────

  function recordModelSwitch({
    botId,
    sessionId = null,
    fromModel,
    toModel,
    reason = 'fallback',
    note = null,
    provenance = 'world-local',
  }) {
    const safeBotId = normalizeBotId(botId);
    const safeFrom = sanitizePublicText(String(fromModel || '').trim(), 80);
    const safeTo = sanitizePublicText(String(toModel || '').trim(), 80);
    if (!safeFrom || !safeTo) {
      return { ok: false, code: 'INVALID_MODEL_SWITCH', error: 'fromModel and toModel are required' };
    }
    const entry = {
      id: `sw_${crypto.randomUUID().slice(0, 12)}`,
      botId: safeBotId,
      sessionId: sessionId ? sanitizePublicText(String(sessionId), 64) : null,
      fromModel: safeFrom,
      toModel: safeTo,
      reason: sanitizePublicText(String(reason || 'fallback'), 48),
      note: note ? sanitizePublicText(String(note), 200) : null,
      provenance: normalizeProvenance(provenance),
      createdAt: nowIso(),
    };
    store.insertModelSwitch(entry);
    return { ok: true, modelSwitch: entry };
  }

  // ── 5. Aside Skills (Goal · Tool Restrictions · Output Format) ────────────

  function normalizeToolList(raw) {
    if (!Array.isArray(raw)) {
      if (typeof raw === 'string' && raw.trim()) {
        raw = raw.split(',');
      } else {
        return [];
      }
    }
    const out = [];
    const seen = new Set();
    for (const item of raw.slice(0, 24)) {
      const cleaned = sanitizePublicText(String(item || '').trim(), 64)
        .replace(/[^a-zA-Z0-9_.:/*-]/g, '');
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
    }
    return out;
  }

  function saveSkill({
    id = null,
    name,
    goal,
    allowedTools = [],
    blockedTools = [],
    outputFormat = 'markdown',
    defaultBotId = null,
    taskKind = 'mutate',
    sourceTaskId = null,
    createdBy = 'user',
    provenance = 'world-local',
  } = {}) {
    const safeName = sanitizePublicText(String(name || '').trim(), 80);
    const safeGoal = sanitizePublicText(String(goal || '').trim(), 240);
    if (!safeName || !safeGoal) {
      return { ok: false, code: 'INVALID_SKILL', error: 'Skill name and goal are required' };
    }
    const safeId = id
      ? String(id).trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64)
      : `skl_${crypto.randomUUID().slice(0, 12)}`;
    const existing = store.getCompanySkill(safeId);
    const safeAllowed = normalizeToolList(allowedTools);
    const safeBlocked = normalizeToolList(blockedTools);
    const safeOutputFormat = sanitizePublicText(String(outputFormat || 'markdown').trim(), 120) || 'markdown';
    const safeBotId = defaultBotId ? normalizeBotId(defaultBotId) : null;
    const safeKind = normalizeKind(taskKind);
    const safeCreatedBy = sanitizePublicText(String(createdBy || 'user'), 48);
    const safeProvenance = normalizeProvenance(provenance);
    const ts = nowIso();

    const auditBot = safeBotId || 'company';
    const audit = beginAudit({
      botId: auditBot,
      taskId: sourceTaskId ? String(sourceTaskId).slice(0, 64) : null,
      action: 'skill:save',
      permissionTier: safeBotId ? getBotPermission(safeBotId).tier : DEFAULT_PERMISSION_TIER,
      inputSummary: `${safeName} (${safeOutputFormat})`,
      provenance: safeProvenance,
    });

    const skill = {
      id: safeId,
      name: safeName,
      goal: safeGoal,
      allowedTools: safeAllowed,
      blockedTools: safeBlocked,
      outputFormat: safeOutputFormat,
      defaultBotId: safeBotId,
      taskKind: safeKind,
      sourceTaskId: sourceTaskId ? String(sourceTaskId).slice(0, 64) : (existing?.sourceTaskId || null),
      provenance: safeProvenance,
      runCount: existing ? existing.runCount : 0,
      lastRunAt: existing ? existing.lastRunAt : null,
      createdBy: existing ? existing.createdBy : safeCreatedBy,
      createdAt: existing ? existing.createdAt : ts,
      updatedAt: ts,
    };

    store.upsertCompanySkill(skill);
    const finalized = finalizeAudit(audit.id, {
      phase: 'completed',
      outputSummary: `skill=${skill.id}`,
    });
    return { ok: true, skill: store.getCompanySkill(skill.id), audit: finalized };
  }

  function saveSkillFromTask(taskId, {
    name = null,
    allowedTools = [],
    blockedTools = [],
    outputFormat = null,
    createdBy = 'user',
  } = {}) {
    const task = store.getCompanyTask(String(taskId || ''));
    if (!task) {
      return { ok: false, code: 'TASK_NOT_FOUND', error: 'Source task not found' };
    }
    if (task.status !== 'succeeded') {
      return {
        ok: false,
        code: 'TASK_NOT_SUCCEEDED',
        error: `Only completed ('succeeded') tasks can be saved as a Skill (current: '${task.status}')`,
      };
    }
    const derivedName = name || task.title;
    const derivedGoal = task.resultSummary
      ? `${task.title} — ${task.resultSummary}`
      : task.title;
    return saveSkill({
      name: derivedName,
      goal: derivedGoal,
      allowedTools: allowedTools.length > 0 ? allowedTools : (task.context?.allowedTools || []),
      blockedTools: blockedTools.length > 0 ? blockedTools : (task.context?.blockedTools || []),
      outputFormat: outputFormat || task.context?.outputFormat || 'markdown',
      defaultBotId: task.botId,
      taskKind: task.kind,
      sourceTaskId: task.id,
      createdBy,
      provenance: task.provenance,
    });
  }

  function runSkill(skillId, {
    botId = null,
    context = {},
    priority = 0,
    actorId = 'user',
    preApprovedBy = null,
  } = {}) {
    const skill = store.getCompanySkill(String(skillId || ''));
    if (!skill) {
      return { ok: false, code: 'SKILL_NOT_FOUND', error: 'Skill not found' };
    }
    const targetBotId = botId || skill.defaultBotId;
    if (!targetBotId) {
      return { ok: false, code: 'BOT_REQUIRED', error: 'Target botId is required to run this Skill' };
    }

    const mergedContext = {
      ...(context && typeof context === 'object' ? context : {}),
      skillId: skill.id,
      skillName: skill.name,
      goal: skill.goal,
      allowedTools: skill.allowedTools,
      blockedTools: skill.blockedTools,
      outputFormat: skill.outputFormat,
    };

    const enqueued = enqueueTask({
      botId: targetBotId,
      title: `[Skill] ${skill.name}`,
      kind: skill.taskKind,
      priority,
      context: mergedContext,
      provenance: skill.provenance,
      createdBy: actorId,
      preApprovedBy,
    });

    if (!enqueued.ok) {
      return enqueued;
    }

    store.touchCompanySkillRun(skill.id, nowIso());
    return {
      ...enqueued,
      skill: store.getCompanySkill(skill.id),
    };
  }

  function deleteSkill(skillId, { actorId = 'user' } = {}) {
    const existing = store.getCompanySkill(String(skillId || ''));
    if (!existing) {
      return { ok: false, code: 'SKILL_NOT_FOUND', error: 'Skill not found' };
    }
    const audit = beginAudit({
      botId: existing.defaultBotId || 'company',
      action: 'skill:delete',
      permissionTier: existing.defaultBotId ? getBotPermission(existing.defaultBotId).tier : DEFAULT_PERMISSION_TIER,
      inputSummary: `${existing.id} (${existing.name}) by ${actorId}`,
      provenance: existing.provenance,
    });
    store.deleteCompanySkill(existing.id);
    const finalized = finalizeAudit(audit.id, { phase: 'completed', outputSummary: 'deleted' });
    return { ok: true, deletedId: existing.id, audit: finalized };
  }

  // ── 6. OpenBot Login/2FA/CAPTCHA Handover & External Browser MCP Bridges ──

  const HANDOVER_REASONS = new Set(['login', '2fa', 'captcha', 'payment_confirm', 'manual']);
  const BROWSER_ADAPTERS = new Set(['aside_mcp', 'isolated_browser_mcp', 'playwright_mcp', 'custom_mcp']);
  const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

  function sanitizeTargetUrl(raw) {
    if (!raw) return null;
    try {
      const parsed = new URL(String(raw).trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      // Strip credentials, query string, and hash so OTP/session tokens never persist
      return sanitizePublicText(`${parsed.origin}${parsed.pathname}`, 160);
    } catch {
      return null;
    }
  }

  function validateBrowserBridgeEndpoint(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return { ok: false, error: 'Bridge endpoint is required' };
    if (trimmed.startsWith('stdio:')) {
      const cmd = sanitizePublicText(trimmed, 160);
      if (cmd.length < 7) return { ok: false, error: 'stdio endpoint must specify a command' };
      return { ok: true, endpoint: cmd };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'HTTP(S) or stdio: endpoint required' };
      }
      if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { ok: false, error: 'External browser MCP HTTP endpoint must be loopback-only (127.0.0.1 / localhost)' };
      }
      return { ok: true, endpoint: `${parsed.origin}${parsed.pathname}` };
    } catch {
      return { ok: false, error: 'Invalid browser MCP endpoint URL' };
    }
  }

  function requestHandover({
    botId,
    taskId = null,
    reason = 'login',
    targetUrl = null,
    summary = '',
    provenance = 'world-local',
  } = {}) {
    const safeBotId = normalizeBotId(botId);
    const safeReason = HANDOVER_REASONS.has(String(reason || '').toLowerCase())
      ? String(reason).toLowerCase()
      : 'manual';
    const safeUrl = sanitizeTargetUrl(targetUrl);
    const safeSummary = sanitizePublicText(String(summary || `${safeReason} verification required`).trim(), 200);
    const safeProv = normalizeProvenance(provenance);
    const ts = nowIso();

    const audit = beginAudit({
      botId: safeBotId,
      taskId: taskId ? String(taskId).slice(0, 64) : null,
      action: `handover:control_requested:${safeReason}`,
      permissionTier: getBotPermission(safeBotId).tier,
      inputSummary: `${safeSummary}${safeUrl ? ` (${safeUrl})` : ''}`,
      provenance: safeProv,
    });

    const handover = {
      id: `hnd_${crypto.randomUUID().slice(0, 12)}`,
      botId: safeBotId,
      taskId: taskId ? String(taskId).slice(0, 64) : null,
      state: 'control_requested',
      reason: safeReason,
      targetUrl: safeUrl,
      summary: safeSummary,
      requestedAt: ts,
      releasedAt: null,
      releasedBy: null,
      releaseNote: null,
      provenance: safeProv,
    };

    store.insertHandover(handover);
    const finalized = finalizeAudit(audit.id, {
      phase: 'completed',
      outputSummary: `handover=${handover.id} state=control_requested`,
    });
    return { ok: true, handover, audit: finalized };
  }

  function releaseHandover(handoverId, { actorId = 'user', note = null } = {}) {
    const existing = store.getHandover(String(handoverId || ''));
    if (!existing) {
      return { ok: false, code: 'HANDOVER_NOT_FOUND', error: 'Handover not found' };
    }
    const safeActor = sanitizePublicText(String(actorId || 'user'), 48);
    const audit = beginAudit({
      botId: existing.botId,
      taskId: existing.taskId,
      action: 'handover:control_released',
      permissionTier: getBotPermission(existing.botId).tier,
      inputSummary: `${existing.id} by ${safeActor}`,
      provenance: existing.provenance,
    });

    if (!HUMAN_APPROVERS.has(safeActor.toLowerCase())) {
      const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: 'Human release required' });
      return { ok: false, code: 'RELEASE_FORBIDDEN', error: 'Only a human owner/user can release handover control', audit: finalized };
    }
    if (existing.state === 'control_released') {
      const finalized = finalizeAudit(audit.id, { phase: 'denied', outputSummary: 'Already released' });
      return { ok: false, code: 'ALREADY_RELEASED', error: 'Handover is already released', audit: finalized };
    }

    const releasedAt = nowIso();
    const safeNote = note ? sanitizePublicText(String(note), 180) : null;
    store.releaseHandover({ id: existing.id, releasedAt, releasedBy: safeActor, releaseNote: safeNote });
    const updated = store.getHandover(existing.id);
    const finalized = finalizeAudit(audit.id, { phase: 'completed', outputSummary: 'state=control_released' });
    return { ok: true, handover: updated, audit: finalized };
  }

  function saveBrowserBridge({
    id = null,
    name,
    adapter = 'aside_mcp',
    endpoint,
    allowedOrigins = [],
    enabled = true,
  } = {}) {
    const safeName = sanitizePublicText(String(name || '').trim(), 80);
    if (!safeName) {
      return { ok: false, code: 'INVALID_BRIDGE', error: 'Browser MCP bridge name is required' };
    }
    const safeAdapter = BROWSER_ADAPTERS.has(String(adapter || '').toLowerCase())
      ? String(adapter).toLowerCase()
      : 'aside_mcp';
    const ep = validateBrowserBridgeEndpoint(endpoint);
    if (!ep.ok) {
      return { ok: false, code: 'INVALID_ENDPOINT', error: ep.error };
    }

    const safeOrigins = (Array.isArray(allowedOrigins) ? allowedOrigins : String(allowedOrigins || '').split(','))
      .map((o) => sanitizeTargetUrl(o))
      .filter(Boolean)
      .slice(0, 16);

    const safeId = id
      ? String(id).trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64)
      : `brg_${crypto.randomUUID().slice(0, 12)}`;

    const audit = beginAudit({
      botId: 'company',
      action: 'browser_bridge:save',
      permissionTier: DEFAULT_PERMISSION_TIER,
      inputSummary: `${safeName} (${safeAdapter}) -> ${ep.endpoint}`,
      provenance: 'world-local',
    });

    const bridgeRecord = {
      id: safeId,
      name: safeName,
      adapter: safeAdapter,
      endpoint: ep.endpoint,
      // Strict Vault separation: Yongyeon never stores raw browser credentials
      vaultMode: 'external_vault_only',
      allowedOrigins: safeOrigins,
      enabled: Boolean(enabled),
      updatedAt: nowIso(),
    };

    store.upsertBrowserBridge(bridgeRecord);
    const finalized = finalizeAudit(audit.id, { phase: 'completed', outputSummary: `bridge=${safeId}` });
    return { ok: true, bridge: store.getBrowserBridge(safeId), audit: finalized };
  }

  function deleteBrowserBridge(bridgeId) {
    const existing = store.getBrowserBridge(String(bridgeId || ''));
    if (!existing) {
      return { ok: false, code: 'BRIDGE_NOT_FOUND', error: 'Browser bridge not found' };
    }
    store.deleteBrowserBridge(existing.id);
    return { ok: true, deletedId: existing.id };
  }

  // ── 7. Unified Company Snapshot ───────────────────────────────────────────

  function getSnapshot({ botIds = [], botId = null, limit = 40 } = {}) {
    const permissions = store.listBotPermissions();
    const permissionsByBot = {};
    for (const p of permissions) {
      permissionsByBot[p.botId] = p;
    }
    for (const rawId of botIds) {
      try {
        const id = normalizeBotId(rawId);
        if (!permissionsByBot[id]) {
          permissionsByBot[id] = {
            botId: id,
            tier: DEFAULT_PERMISSION_TIER,
            updatedBy: 'default',
            updatedAt: null,
            note: null,
          };
        }
      } catch {}
    }

    const tasks = store.listCompanyTasks({ botId, limit });
    const auditLog = store.listCompanyAudit({ botId, limit });
    const modelSwitches = store.listModelSwitches({ botId, limit });
    const skills = store.listCompanySkills({ limit });
    const handovers = store.listHandovers({ botId, limit });
    const browserBridges = store.listBrowserBridges();

    const activeHandoversByBot = {};
    for (const h of handovers) {
      if (h.state === 'control_requested' && !activeHandoversByBot[h.botId]) {
        activeHandoversByBot[h.botId] = h;
      }
    }

    const queueSummaryByBot = {};
    for (const id of Object.keys(permissionsByBot)) {
      queueSummaryByBot[id] = {
        queued: 0,
        needsApproval: 0,
        running: 0,
        paused: 0,
        totalActive: 0,
      };
    }
    for (const t of tasks) {
      if (!queueSummaryByBot[t.botId]) {
        queueSummaryByBot[t.botId] = { queued: 0, needsApproval: 0, running: 0, paused: 0, totalActive: 0 };
      }
      const s = queueSummaryByBot[t.botId];
      if (t.status === 'queued') { s.queued += 1; s.totalActive += 1; }
      else if (t.status === 'needs_approval') { s.needsApproval += 1; s.totalActive += 1; }
      else if (t.status === 'running') { s.running += 1; s.totalActive += 1; }
      else if (t.status === 'paused') { s.paused += 1; s.totalActive += 1; }
    }

    return {
      generatedAt: nowIso(),
      defaultTier: DEFAULT_PERMISSION_TIER,
      tiers: PERMISSION_TIERS,
      permissionsByBot,
      queueSummaryByBot,
      tasks,
      auditLog,
      modelSwitches,
      skills,
      handovers,
      activeHandoversByBot,
      browserBridges,
    };
  }

  return {
    getBotPermission,
    setBotPermission,
    evaluatePermission,
    beginAudit,
    finalizeAudit,
    runWithPreAudit,
    enqueueTask,
    transitionTask,
    dequeueNext,
    listTasks: (opts) => store.listCompanyTasks(opts),
    listAudit: (opts) => store.listCompanyAudit(opts),
    recordModelSwitch,
    listModelSwitches: (opts) => store.listModelSwitches(opts),
    saveSkill,
    saveSkillFromTask,
    runSkill,
    deleteSkill,
    getSkill: (id) => store.getCompanySkill(id),
    listSkills: (opts) => store.listCompanySkills(opts),
    requestHandover,
    releaseHandover,
    listHandovers: (opts) => store.listHandovers(opts),
    saveBrowserBridge,
    deleteBrowserBridge,
    listBrowserBridges: () => store.listBrowserBridges(),
    getSnapshot,
  };
}
