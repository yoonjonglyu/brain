// apps/yongyeon/src/domains/work/roster/ops-analytics.js
// Work domain analytics: Agent Capability Matrix and multi-dimensional Audit Timeline queries.
// Architectural invariant: MUST NOT import domains/play, mods, games, or kernel/rules.js.

function parseIsoOrNull(raw) {
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function mapAuditRow(row) {
  return {
    id: row.id,
    botId: row.bot_id,
    taskId: row.task_id ?? null,
    action: row.action,
    phase: row.phase,
    permissionTier: row.permission_tier,
    inputSummary: row.input_summary,
    outputSummary: row.output_summary ?? null,
    provenance: row.provenance,
    createdAt: row.created_at,
    finalizedAt: row.finalized_at ?? null,
    durationMs: row.duration_ms ?? null,
  };
}

export function buildAgentCapabilityMatrix({
  agents = [],
  companySnapshot = null,
  workItems = [],
  capabilityFilter = null,
  permissionTierFilter = null,
  scopeFilter = null,
} = {}) {
  const permissionsByBot = companySnapshot?.permissionsByBot || {};
  const queueSummaryByBot = companySnapshot?.queueSummaryByBot || {};
  const defaultTier = companySnapshot?.defaultTier || 'guard';
  const handovers = Array.isArray(companySnapshot?.handovers) ? companySnapshot.handovers : [];

  const activeHandoverCounts = new Map();
  for (const h of handovers) {
    if (h?.state === 'control_requested' && h.botId) {
      activeHandoverCounts.set(h.botId, (activeHandoverCounts.get(h.botId) || 0) + 1);
    }
  }

  const itemStatsByBot = new Map();
  for (const item of Array.isArray(workItems) ? workItems : []) {
    const botId = item?.assigneeId;
    if (!botId) continue;
    const stats = itemStatsByBot.get(botId) || { active: 0, completed: 0, failed: 0 };
    if (item.status === 'failed') {
      stats.failed += 1;
    } else if (item.kanbanColumn === 'done' && item.status !== 'cancelled') {
      stats.completed += 1;
    } else if (item.kanbanColumn === 'todo' || item.kanbanColumn === 'in_progress' || item.kanbanColumn === 'review') {
      stats.active += 1;
    }
    itemStatsByBot.set(botId, stats);
  }

  const capNeedle = capabilityFilter ? String(capabilityFilter).trim().toLowerCase() : null;
  const tierNeedle = permissionTierFilter ? String(permissionTierFilter).trim().toLowerCase() : null;
  const scopeNeedle = scopeFilter ? String(scopeFilter).trim().toLowerCase() : null;

  const rows = [];
  for (const a of Array.isArray(agents) ? agents : []) {
    const perm = permissionsByBot[a.id];
    const permissionTier = perm?.tier || defaultTier;
    const trustScope = a.trustScope || 'hideout';
    const capabilities = Array.isArray(a.capabilities) ? a.capabilities : [];

    if (capNeedle && !capabilities.some((c) => String(c).toLowerCase() === capNeedle)) continue;
    if (tierNeedle && String(permissionTier).toLowerCase() !== tierNeedle) continue;
    if (scopeNeedle && String(trustScope).toLowerCase() !== scopeNeedle) continue;

    const itemStats = itemStatsByBot.get(a.id) || { active: 0, completed: 0, failed: 0 };
    const queueSummary = queueSummaryByBot[a.id];

    rows.push({
      id: a.id,
      name: a.name,
      role: a.role,
      adapter: a.adapter,
      connectionMode: a.connectionMode,
      lifecycleState: a.lifecycleState,
      online: Boolean(a.online),
      canReceiveRealtime: Boolean(a.canReceiveRealtime),
      trustScope,
      zoneId: a.zoneId || 'pond',
      permissionTier,
      capabilities,
      activeTasksCount: itemStats.active,
      completedTasksCount: itemStats.completed,
      failedTasksCount: itemStats.failed,
      queueActiveCount: queueSummary?.totalActive || 0,
      activeHandoversCount: activeHandoverCounts.get(a.id) || 0,
      visual: a.visual || null,
    });
  }

  const capabilityIndex = {};
  const tierSummary = { read_only: 0, guard: 0, full_access: 0 };
  for (const row of rows) {
    if (Object.prototype.hasOwnProperty.call(tierSummary, row.permissionTier)) {
      tierSummary[row.permissionTier] += 1;
    }
    for (const cap of row.capabilities) {
      if (!capabilityIndex[cap]) capabilityIndex[cap] = [];
      capabilityIndex[cap].push(row.id);
    }
  }

  return {
    total: rows.length,
    capabilityIndex,
    tierSummary,
    agents: rows,
  };
}

export function queryAuditTimeline({
  db,
  botId = null,
  phase = null,
  action = null,
  permissionTier = null,
  since = null,
  until = null,
  limit = 50,
} = {}) {
  if (!db) throw new Error('queryAuditTimeline requires a SQLite db handle');

  const clauses = [];
  const params = [];

  const cleanBotId = botId ? String(botId).trim() : null;
  const cleanPhase = phase ? String(phase).trim() : null;
  const cleanAction = action ? String(action).trim() : null;
  const cleanTier = permissionTier ? String(permissionTier).trim() : null;
  const cleanSince = parseIsoOrNull(since);
  const cleanUntil = parseIsoOrNull(until);

  if (cleanBotId) {
    clauses.push('bot_id = ?');
    params.push(cleanBotId);
  }
  if (cleanPhase) {
    clauses.push('phase = ?');
    params.push(cleanPhase);
  }
  if (cleanAction) {
    clauses.push('action LIKE ?');
    params.push(`%${cleanAction}%`);
  }
  if (cleanTier) {
    clauses.push('permission_tier = ?');
    params.push(cleanTier);
  }
  if (cleanSince) {
    clauses.push('created_at >= ?');
    params.push(cleanSince);
  }
  if (cleanUntil) {
    clauses.push('created_at <= ?');
    params.push(cleanUntil);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));

  const byPhase = { pending: 0, completed: 0, denied: 0, failed: 0 };
  const byTier = { read_only: 0, guard: 0, full_access: 0 };
  let total = 0;

  const phaseRows = db.prepare(`SELECT phase, COUNT(*) AS cnt FROM company_audit_log ${whereSql} GROUP BY phase`).all(...params);
  for (const r of phaseRows) {
    const cnt = Number(r.cnt) || 0;
    total += cnt;
    if (Object.prototype.hasOwnProperty.call(byPhase, r.phase)) byPhase[r.phase] = cnt;
  }

  const tierRows = db.prepare(`SELECT permission_tier, COUNT(*) AS cnt FROM company_audit_log ${whereSql} GROUP BY permission_tier`).all(...params);
  for (const r of tierRows) {
    const cnt = Number(r.cnt) || 0;
    if (Object.prototype.hasOwnProperty.call(byTier, r.permission_tier)) byTier[r.permission_tier] = cnt;
  }

  const rows = db.prepare(`
    SELECT * FROM company_audit_log
    ${whereSql}
    ORDER BY created_at DESC
    LIMIT ?
  `).all(...params, safeLimit);

  return {
    total,
    limit: safeLimit,
    filters: {
      botId: cleanBotId,
      phase: cleanPhase,
      action: cleanAction,
      permissionTier: cleanTier,
      since: cleanSince,
      until: cleanUntil,
    },
    summary: { byPhase, byTier },
    entries: rows.map(mapAuditRow),
  };
}
