// apps/yongyeon/src/company/skills-handovers.js
// Aside reusable Skills, OpenBot login/2FA/CAPTCHA handovers, and external browser MCP bridges.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';
import {
  DEFAULT_PERMISSION_TIER,
  HUMAN_APPROVERS,
  HANDOVER_REASONS,
  BROWSER_ADAPTERS,
  normalizeBotId,
  normalizeKind,
  normalizeProvenance,
  normalizeToolList,
  sanitizeTargetUrl,
  validateBrowserBridgeEndpoint,
} from './constants.js';

export function createSkillsHandovers({ store, nowIso, permissionsAudit, taskQueue }) {
  const { getBotPermission, beginAudit, finalizeAudit } = permissionsAudit;
  const { enqueueTask } = taskQueue;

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

  return {
    saveSkill,
    saveSkillFromTask,
    runSkill,
    deleteSkill,
    requestHandover,
    releaseHandover,
    saveBrowserBridge,
    deleteBrowserBridge,
  };
}
