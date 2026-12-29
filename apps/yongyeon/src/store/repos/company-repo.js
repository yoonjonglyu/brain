// apps/yongyeon/src/store/repos/company-repo.js
// Repository for company_bot_permissions, task queue, audit log, model switches, skills, handovers, and browser bridges.

export function prepareCompanyStatements(db) {
  return {
    upsertBotPermission: db.prepare(
      'INSERT INTO company_bot_permissions (bot_id, tier, updated_by, updated_at, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET tier = excluded.tier, updated_by = excluded.updated_by, updated_at = excluded.updated_at, note = excluded.note'
    ),
    getBotPermission: db.prepare('SELECT * FROM company_bot_permissions WHERE bot_id = ?'),
    listBotPermissions: db.prepare('SELECT * FROM company_bot_permissions ORDER BY bot_id ASC'),
    insertCompanyTask: db.prepare(
      'INSERT INTO company_task_queue (id, bot_id, title, kind, status, priority, context_json, required_tier, provenance, created_by, created_at, updated_at, started_at, finished_at, result_summary, error_summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    getCompanyTask: db.prepare('SELECT * FROM company_task_queue WHERE id = ?'),
    updateCompanyTask: db.prepare(
      'UPDATE company_task_queue SET status = ?, context_json = ?, updated_at = ?, started_at = ?, finished_at = ?, result_summary = ?, error_summary = ? WHERE id = ?'
    ),
    listCompanyTasksAll: db.prepare(
      'SELECT * FROM company_task_queue ORDER BY priority DESC, created_at DESC LIMIT ?'
    ),
    listCompanyTasksByBot: db.prepare(
      'SELECT * FROM company_task_queue WHERE bot_id = ? ORDER BY priority DESC, created_at DESC LIMIT ?'
    ),
    getNextQueuedTaskForBot: db.prepare(
      "SELECT * FROM company_task_queue WHERE bot_id = ? AND status = 'queued' ORDER BY priority DESC, created_at ASC LIMIT 1"
    ),
    countRunningTasksForBot: db.prepare(
      "SELECT COUNT(*) AS c FROM company_task_queue WHERE bot_id = ? AND status = 'running'"
    ),
    insertCompanyAudit: db.prepare(
      'INSERT INTO company_audit_log (id, bot_id, task_id, action, phase, permission_tier, input_summary, output_summary, provenance, created_at, finalized_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    finalizeCompanyAudit: db.prepare(
      'UPDATE company_audit_log SET phase = ?, output_summary = ?, finalized_at = ?, duration_ms = ? WHERE id = ?'
    ),
    getCompanyAudit: db.prepare('SELECT * FROM company_audit_log WHERE id = ?'),
    listCompanyAuditAll: db.prepare(
      'SELECT * FROM company_audit_log ORDER BY created_at DESC, rowid DESC LIMIT ?'
    ),
    listCompanyAuditByBot: db.prepare(
      'SELECT * FROM company_audit_log WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
    ),
    insertModelSwitch: db.prepare(
      'INSERT INTO company_model_switches (id, bot_id, session_id, from_model, to_model, reason, note, provenance, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    listModelSwitchesAll: db.prepare(
      'SELECT * FROM company_model_switches ORDER BY created_at DESC, rowid DESC LIMIT ?'
    ),
    listModelSwitchesByBot: db.prepare(
      'SELECT * FROM company_model_switches WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
    ),
    upsertCompanySkill: db.prepare(
      'INSERT INTO company_skills (id, name, goal, allowed_tools_json, blocked_tools_json, output_format, default_bot_id, task_kind, source_task_id, provenance, run_count, last_run_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, goal = excluded.goal, allowed_tools_json = excluded.allowed_tools_json, blocked_tools_json = excluded.blocked_tools_json, output_format = excluded.output_format, default_bot_id = excluded.default_bot_id, task_kind = excluded.task_kind, updated_at = excluded.updated_at'
    ),
    getCompanySkill: db.prepare('SELECT * FROM company_skills WHERE id = ?'),
    listCompanySkills: db.prepare('SELECT * FROM company_skills ORDER BY updated_at DESC, rowid DESC LIMIT ?'),
    deleteCompanySkill: db.prepare('DELETE FROM company_skills WHERE id = ?'),
    touchCompanySkillRun: db.prepare('UPDATE company_skills SET run_count = run_count + 1, last_run_at = ?, updated_at = ? WHERE id = ?'),
    insertHandover: db.prepare(
      'INSERT INTO company_handovers (id, bot_id, task_id, state, reason, target_url, summary, requested_at, released_at, released_by, release_note, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    getHandover: db.prepare('SELECT * FROM company_handovers WHERE id = ?'),
    releaseHandover: db.prepare(
      "UPDATE company_handovers SET state = 'control_released', released_at = ?, released_by = ?, release_note = ? WHERE id = ?"
    ),
    listHandoversAll: db.prepare('SELECT * FROM company_handovers ORDER BY requested_at DESC, rowid DESC LIMIT ?'),
    listHandoversByBot: db.prepare('SELECT * FROM company_handovers WHERE bot_id = ? ORDER BY requested_at DESC, rowid DESC LIMIT ?'),
    listActiveHandoversAll: db.prepare("SELECT * FROM company_handovers WHERE state = 'control_requested' ORDER BY requested_at DESC, rowid DESC LIMIT ?"),
    listActiveHandoversByBot: db.prepare("SELECT * FROM company_handovers WHERE bot_id = ? AND state = 'control_requested' ORDER BY requested_at DESC, rowid DESC LIMIT ?"),
    upsertBrowserBridge: db.prepare(
      'INSERT INTO company_browser_bridges (id, name, adapter, endpoint, vault_mode, allowed_origins_json, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, adapter = excluded.adapter, endpoint = excluded.endpoint, vault_mode = excluded.vault_mode, allowed_origins_json = excluded.allowed_origins_json, enabled = excluded.enabled, updated_at = excluded.updated_at'
    ),
    getBrowserBridge: db.prepare('SELECT * FROM company_browser_bridges WHERE id = ?'),
    listBrowserBridges: db.prepare('SELECT * FROM company_browser_bridges ORDER BY updated_at DESC, rowid DESC'),
    deleteBrowserBridge: db.prepare('DELETE FROM company_browser_bridges WHERE id = ?'),
  };
}

function mapCompanyTaskRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    botId: r.bot_id,
    title: r.title,
    kind: r.kind,
    status: r.status,
    priority: Number(r.priority || 0),
    context: JSON.parse(r.context_json || '{}'),
    requiredTier: r.required_tier,
    provenance: r.provenance,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    startedAt: r.started_at || null,
    finishedAt: r.finished_at || null,
    resultSummary: r.result_summary || null,
    errorSummary: r.error_summary || null,
  };
}

function mapCompanyAuditRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    botId: r.bot_id,
    taskId: r.task_id || null,
    action: r.action,
    phase: r.phase,
    permissionTier: r.permission_tier,
    inputSummary: r.input_summary,
    outputSummary: r.output_summary || null,
    provenance: r.provenance,
    createdAt: r.created_at,
    finalizedAt: r.finalized_at || null,
    durationMs: r.duration_ms ?? null,
  };
}

function mapModelSwitchRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    botId: r.bot_id,
    sessionId: r.session_id || null,
    fromModel: r.from_model,
    toModel: r.to_model,
    reason: r.reason,
    note: r.note || null,
    provenance: r.provenance,
    createdAt: r.created_at,
  };
}

function mapCompanySkillRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    goal: r.goal,
    allowedTools: JSON.parse(r.allowed_tools_json || '[]'),
    blockedTools: JSON.parse(r.blocked_tools_json || '[]'),
    outputFormat: r.output_format,
    defaultBotId: r.default_bot_id || null,
    taskKind: r.task_kind || 'mutate',
    sourceTaskId: r.source_task_id || null,
    provenance: r.provenance || 'world-local',
    runCount: Number(r.run_count || 0),
    lastRunAt: r.last_run_at || null,
    createdBy: r.created_by || 'user',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapHandoverRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    botId: r.bot_id,
    taskId: r.task_id || null,
    state: r.state,
    reason: r.reason,
    targetUrl: r.target_url || null,
    summary: r.summary,
    requestedAt: r.requested_at,
    releasedAt: r.released_at || null,
    releasedBy: r.released_by || null,
    releaseNote: r.release_note || null,
    provenance: r.provenance || 'world-local',
  };
}

function mapBrowserBridgeRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    adapter: r.adapter,
    endpoint: r.endpoint,
    vaultMode: r.vault_mode,
    allowedOrigins: JSON.parse(r.allowed_origins_json || '[]'),
    enabled: r.enabled === 1,
    updatedAt: r.updated_at,
  };
}

export function createCompanyRepo(stmts) {
  return {
    upsertBotPermission({ botId, tier, updatedBy, updatedAt, note = null }) {
      stmts.upsertBotPermission.run(botId, tier, updatedBy, updatedAt, note);
    },
    getBotPermission(botId) {
      const r = stmts.getBotPermission.get(botId);
      return r ? {
        botId: r.bot_id,
        tier: r.tier,
        updatedBy: r.updated_by,
        updatedAt: r.updated_at,
        note: r.note || null,
      } : null;
    },
    listBotPermissions() {
      return stmts.listBotPermissions.all().map((r) => ({
        botId: r.bot_id,
        tier: r.tier,
        updatedBy: r.updated_by,
        updatedAt: r.updated_at,
        note: r.note || null,
      }));
    },
    insertCompanyTask(task) {
      stmts.insertCompanyTask.run(
        task.id,
        task.botId,
        task.title,
        task.kind,
        task.status,
        Number(task.priority || 0),
        JSON.stringify(task.context || {}),
        task.requiredTier,
        task.provenance,
        task.createdBy,
        task.createdAt,
        task.updatedAt,
        task.startedAt || null,
        task.finishedAt || null,
        task.resultSummary || null,
        task.errorSummary || null
      );
    },
    getCompanyTask(taskId) {
      return mapCompanyTaskRow(stmts.getCompanyTask.get(taskId));
    },
    updateCompanyTask(task) {
      stmts.updateCompanyTask.run(
        task.status,
        JSON.stringify(task.context || {}),
        task.updatedAt,
        task.startedAt || null,
        task.finishedAt || null,
        task.resultSummary || null,
        task.errorSummary || null,
        task.id
      );
    },
    listCompanyTasks({ botId = null, limit = 60 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
      const rows = botId
        ? stmts.listCompanyTasksByBot.all(botId, safeLimit)
        : stmts.listCompanyTasksAll.all(safeLimit);
      return rows.map(mapCompanyTaskRow);
    },
    getNextQueuedTaskForBot(botId) {
      return mapCompanyTaskRow(stmts.getNextQueuedTaskForBot.get(botId));
    },
    countRunningTasksForBot(botId) {
      return Number(stmts.countRunningTasksForBot.get(botId)?.c || 0);
    },
    insertCompanyAudit(entry) {
      stmts.insertCompanyAudit.run(
        entry.id,
        entry.botId,
        entry.taskId || null,
        entry.action,
        entry.phase,
        entry.permissionTier,
        entry.inputSummary,
        entry.outputSummary || null,
        entry.provenance,
        entry.createdAt,
        entry.finalizedAt || null,
        entry.durationMs ?? null
      );
    },
    finalizeCompanyAudit({ id, phase, outputSummary = null, finalizedAt, durationMs = null }) {
      stmts.finalizeCompanyAudit.run(phase, outputSummary, finalizedAt, durationMs, id);
    },
    getCompanyAudit(auditId) {
      return mapCompanyAuditRow(stmts.getCompanyAudit.get(auditId));
    },
    listCompanyAudit({ botId = null, limit = 50 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
      const rows = botId
        ? stmts.listCompanyAuditByBot.all(botId, safeLimit)
        : stmts.listCompanyAuditAll.all(safeLimit);
      return rows.map(mapCompanyAuditRow);
    },
    insertModelSwitch(entry) {
      stmts.insertModelSwitch.run(
        entry.id,
        entry.botId,
        entry.sessionId || null,
        entry.fromModel,
        entry.toModel,
        entry.reason,
        entry.note || null,
        entry.provenance,
        entry.createdAt
      );
    },
    listModelSwitches({ botId = null, limit = 40 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
      const rows = botId
        ? stmts.listModelSwitchesByBot.all(botId, safeLimit)
        : stmts.listModelSwitchesAll.all(safeLimit);
      return rows.map(mapModelSwitchRow);
    },
    upsertCompanySkill(skill) {
      stmts.upsertCompanySkill.run(
        skill.id,
        skill.name,
        skill.goal,
        JSON.stringify(skill.allowedTools || []),
        JSON.stringify(skill.blockedTools || []),
        skill.outputFormat,
        skill.defaultBotId || null,
        skill.taskKind || 'mutate',
        skill.sourceTaskId || null,
        skill.provenance || 'world-local',
        Number(skill.runCount || 0),
        skill.lastRunAt || null,
        skill.createdBy || 'user',
        skill.createdAt,
        skill.updatedAt
      );
    },
    getCompanySkill(skillId) {
      return mapCompanySkillRow(stmts.getCompanySkill.get(skillId));
    },
    listCompanySkills({ limit = 40 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
      return stmts.listCompanySkills.all(safeLimit).map(mapCompanySkillRow);
    },
    deleteCompanySkill(skillId) {
      const info = stmts.deleteCompanySkill.run(skillId);
      return (info?.changes || 0) > 0;
    },
    touchCompanySkillRun(skillId, iso) {
      stmts.touchCompanySkillRun.run(iso, iso, skillId);
    },
    insertHandover(h) {
      stmts.insertHandover.run(
        h.id,
        h.botId,
        h.taskId || null,
        h.state,
        h.reason,
        h.targetUrl || null,
        h.summary,
        h.requestedAt,
        h.releasedAt || null,
        h.releasedBy || null,
        h.releaseNote || null,
        h.provenance || 'world-local'
      );
    },
    getHandover(id) {
      return mapHandoverRow(stmts.getHandover.get(id));
    },
    releaseHandover({ id, releasedAt, releasedBy, releaseNote = null }) {
      stmts.releaseHandover.run(releasedAt, releasedBy, releaseNote, id);
    },
    listHandovers({ botId = null, activeOnly = false, limit = 40 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
      let rows;
      if (activeOnly) {
        rows = botId
          ? stmts.listActiveHandoversByBot.all(botId, safeLimit)
          : stmts.listActiveHandoversAll.all(safeLimit);
      } else {
        rows = botId
          ? stmts.listHandoversByBot.all(botId, safeLimit)
          : stmts.listHandoversAll.all(safeLimit);
      }
      return rows.map(mapHandoverRow);
    },
    upsertBrowserBridge(b) {
      stmts.upsertBrowserBridge.run(
        b.id,
        b.name,
        b.adapter,
        b.endpoint,
        b.vaultMode || 'external_vault_only',
        JSON.stringify(b.allowedOrigins || []),
        b.enabled ? 1 : 0,
        b.updatedAt
      );
    },
    getBrowserBridge(id) {
      return mapBrowserBridgeRow(stmts.getBrowserBridge.get(id));
    },
    listBrowserBridges() {
      return stmts.listBrowserBridges.all().map(mapBrowserBridgeRow);
    },
    deleteBrowserBridge(id) {
      const info = stmts.deleteBrowserBridge.run(id);
      return (info?.changes || 0) > 0;
    },
  };
}
