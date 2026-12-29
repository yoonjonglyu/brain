// apps/yongyeon/src/company/permissions-audit.js
// Aside 3-tier per-bot permission model, pre-execution audit trail, and model-switch notes.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';
import {
  PERMISSION_TIERS,
  DEFAULT_PERMISSION_TIER,
  AUDIT_PHASES,
  HUMAN_APPROVERS,
  normalizeBotId,
  normalizeTier,
  normalizeKind,
  normalizeProvenance,
  requiredTierForKind,
} from './constants.js';

export function createPermissionsAudit({ store, now, nowIso }) {
  const nowMs = () => now().getTime();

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

  return {
    getBotPermission,
    setBotPermission,
    evaluatePermission,
    beginAudit,
    finalizeAudit,
    runWithPreAudit,
    recordModelSwitch,
  };
}
