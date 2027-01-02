// apps/yongyeon/src/embodiment/office-projection.js
// Pure read-only projection mapping Brain overview telemetry, WorldKernel state, and external peers
// into an honest Hideout/Office snapshot for Zone Inspector Drawers.

import { sanitizePublicText } from '../kernel/rules.js';
import { projectBrainRoutineCards } from './brief-and-routines.js';

const KNOWN_TASK_STATUSES = new Set([
  'queued',
  'running',
  'needs_input',
  'succeeded',
  'failed',
  'unknown',
]);

export function normalizeOfficeTaskStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'ok' || s === 'success') return 'succeeded';
  if (s === 'in_progress' || s === 'active' || s === 'working') return 'running';
  if (s === 'pending' || s === 'waiting' || s === 'scheduled') return 'queued';
  if (s === 'awaiting' || s === 'blocked' || s === 'hitl' || s === 'pending_approval') return 'needs_input';
  if (s === 'error' || s === 'errored' || s === 'cancelled' || s === 'canceled') return 'failed';
  return KNOWN_TASK_STATUSES.has(s) ? s : 'unknown';
}

export function buildOfficeProjection({
  worldState,
  overview = null,
  bridgeStatus = {},
  peers = [],
  company = null,
  agentVisuals = null,
  botRoles = [],
  botBindings = [],
  connectionsHealth = [],
  botBudgets = null,
  proactiveOutbox = [],
  companion = null,
  nowMs = Date.now(),
} = {}) {
  const bridgeMode = bridgeStatus?.mode || 'standalone';
  const lastSyncedMs = bridgeStatus?.lastSyncedAt ? Date.parse(bridgeStatus.lastSyncedAt) : NaN;
  const ageSec = Number.isFinite(lastSyncedMs) ? Math.max(0, Math.round((nowMs - lastSyncedMs) / 1000)) : null;
  const stale = bridgeMode === 'standalone'
    ? true
    : ageSec !== null
      ? ageSec > 45
      : false;

  const rawTasks = Array.isArray(overview?.assistant?.tasks) ? overview.assistant.tasks : [];
  const tasks = rawTasks.slice(0, 24).map((t) => ({
    id: sanitizePublicText(String(t?.id || ''), 64),
    title: sanitizePublicText(String(t?.title || t?.name || '작업'), 120),
    status: normalizeOfficeTaskStatus(t?.status),
    updatedAt: t?.updatedAt || t?.finishedAt || t?.scheduledAt || null,
  }));

  const rawCrons = Array.isArray(overview?.assistant?.crons) ? overview.assistant.crons : [];
  const crons = rawCrons.slice(0, 24).map((c) => ({
    id: sanitizePublicText(String(c?.id || ''), 64),
    title: sanitizePublicText(String(c?.title || c?.name || '크론'), 120),
    cron: sanitizePublicText(String(c?.cron || c?.schedule || ''), 64),
    status: sanitizePublicText(String(c?.status || 'unknown'), 24),
    failureStreak: Number(c?.failureStreak || 0),
    error: c?.error ? sanitizePublicText(String(c.error), 140) : null,
  }));

  const rawSessions = Array.isArray(overview?.sessions) ? overview.sessions : [];
  const sessions = rawSessions.slice(0, 16).map((s) => ({
    sessionId: sanitizePublicText(String(s?.sessionId || ''), 64),
    channel: sanitizePublicText(String(s?.channel || 'web'), 24),
    profileId: sanitizePublicText(String(s?.profileId || 'developer'), 32),
    turnCount: Number(s?.turnCount || 0),
    hasInterrupt: Boolean(s?.hasInterrupt),
    updatedAt: s?.updatedAt || null,
  }));

  const rawDecision = overview?.decision && typeof overview.decision === 'object' ? overview.decision : null;
  const decision = rawDecision
    ? {
        totalDecisions: Number(rawDecision.totalDecisions || 0),
        bySource: rawDecision.bySource && typeof rawDecision.bySource === 'object' ? { ...rawDecision.bySource } : {},
        byGateTier: rawDecision.byGateTier && typeof rawDecision.byGateTier === 'object' ? { ...rawDecision.byGateTier } : {},
        brierScore: typeof rawDecision.brierScore === 'number' ? rawDecision.brierScore : null,
        ece: typeof rawDecision.ece === 'number' ? rawDecision.ece : null,
        estimatedTokensSaved: Number(rawDecision.estimatedTokensSaved || 0),
        avgLatencyMs: typeof rawDecision.avgLatencyMs === 'number' ? rawDecision.avgLatencyMs : null,
      }
    : null;

  const safePeers = (Array.isArray(peers) ? peers : []).map((p) => ({
    botId: sanitizePublicText(String(p?.botId || ''), 48),
    name: sanitizePublicText(String(p?.name || p?.botId || 'peer'), 60),
    role: sanitizePublicText(String(p?.role || 'peer'), 32),
    adapter: sanitizePublicText(String(p?.adapter || 'mcp'), 24),
    trustScope: p?.trustScope === 'hideout' ? 'hideout' : 'courtyard',
    online: Boolean(p?.online),
    inboxCount: Number(p?.inboxCount || 0),
    accentColor: sanitizePublicText(String(p?.accentColor || '#7dd3fc'), 16),
    visual: agentVisuals?.[p?.botId] || null,
  }));

  const entities = Array.isArray(worldState?.entities) ? worldState.entities : [];
  const objects = Array.isArray(worldState?.objects) ? worldState.objects : [];

  const healthByConn = new Map();
  for (const c of Array.isArray(connectionsHealth) ? connectionsHealth : []) {
    if (c?.connectionId) healthByConn.set(c.connectionId, c);
  }
  const bindingsByBot = new Map();
  for (const b of Array.isArray(botBindings) ? botBindings : []) {
    if (!b?.botId) continue;
    if (!bindingsByBot.has(b.botId)) bindingsByBot.set(b.botId, []);
    bindingsByBot.get(b.botId).push(b);
  }
  const budgetByBot = new Map();
  for (const br of Array.isArray(botBudgets?.roles) ? botBudgets.roles : []) {
    const bId = br?.botId || br?.id;
    if (!bId) continue;
    budgetByBot.set(bId, br);
  }
  const projectedBotRoles = (Array.isArray(botRoles) ? botRoles : []).map((r) => {
    const id = sanitizePublicText(String(r?.id || r?.botId || ''), 48);
    const bnds = bindingsByBot.get(id) || [];
    const healthEntries = bnds.map((b) => healthByConn.get(b.connectionId)).filter(Boolean);
    const healthy = healthEntries.length > 0 ? healthEntries.every((h) => Boolean(h.healthy)) : null;
    const budget = budgetByBot.get(id) || null;
    const kernelEnt = entities.find((e) => e.id === id) || null;
    const liveStatus = stale || bridgeMode !== 'brain-api'
      ? 'offline'
      : r?.status === 'paused'
        ? 'paused'
        : healthy === false
          ? 'degraded'
          : (kernelEnt?.state?.status || 'idle');
    return {
      id,
      name: sanitizePublicText(String(r?.displayName || r?.publicAlias || r?.name || id), 64),
      status: sanitizePublicText(String(r?.status || 'active'), 24),
      liveStatus,
      audienceKind: sanitizePublicText(String(r?.audienceKind || 'owner'), 24),
      allowedToolsCount: Array.isArray(r?.allowedTools) ? r.allowedTools.length : 0,
      zoneId: kernelEnt?.zoneId || null,
      healthy,
      bindingsCount: bnds.length,
      budget: budget
        ? {
            dailyTokensUsed: Number(budget.dailyTokensUsed ?? budget.usage?.tokensUsed ?? 0) || 0,
            dailyTokenLimit: budget.dailyTokenLimit ?? budget.limit?.dailyMaxTokens ?? null,
            dailyRunsUsed: Number(budget.dailyRunsUsed ?? budget.usage?.runsUsed ?? 0) || 0,
            dailyRunLimit: budget.dailyRunLimit ?? budget.limit?.dailyMaxRuns ?? null,
          }
        : null,
      provenance: 'brain-bot-role',
    };
  });
  const pendingApprovals = Array.isArray(worldState?.pendingApprovals)
    ? worldState.pendingApprovals.filter((g) => g.status === 'needs_input')
    : [];

  const relics = objects
    .filter((o) => o.kind === 'relic')
    .slice(-18)
    .reverse()
    .map((o) => ({
      id: o.id,
      title: sanitizePublicText(String(o.title || '유물'), 80),
      zoneId: o.zoneId,
      summary: sanitizePublicText(String(o.state?.summary || ''), 140),
    }));

  const dollProfile = worldState?.dollProfile || null;
  const zones = {};
  for (const z of worldState?.zones || []) {
    zones[z.id] = {
      id: z.id,
      name: z.name,
      trustTier: z.trustTier,
      entityCount: entities.filter((e) => e.zoneId === z.id).length,
      objectCount: objects.filter((o) => o.zoneId === z.id).length,
    };
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    bridgeMode: bridgeStatus?.mode || 'standalone',
    lastSyncedAt: bridgeStatus?.lastSyncedAt || null,
    syncAgeSec: ageSec,
    stale,
    hasLiveOverview: Boolean(overview),
    runtime: overview?.runtime
      ? {
          version: sanitizePublicText(String(overview.runtime.version || ''), 24),
          uptimeSec: Number(overview.runtime.uptimeSec || 0),
          skillsCount: Number(overview.runtime.skillsCount || 0),
        }
      : null,
    tasks,
    crons,
    routineCards: projectBrainRoutineCards({ overview, bridgeStatus }),
    sessions,
    decision,
    peers: safePeers,
    botRoles: projectedBotRoles,
    botBudgets: botBudgets || null,
    proactiveOutbox: Array.isArray(proactiveOutbox) ? proactiveOutbox.slice(0, 10) : [],
    companion: companion || worldState?.companion || null,
    pendingApprovalsCount: pendingApprovals.length,
    relics,
    beliefs: Array.isArray(dollProfile?.beliefs) ? dollProfile.beliefs : [],
    recentJournal: Array.isArray(dollProfile?.recentJournal) ? dollProfile.recentJournal : [],
    drives: Array.isArray(dollProfile?.drives) ? dollProfile.drives : [],
    dollState: dollProfile?.state || null,
    zones,
    company: company || null,
    agentVisuals: agentVisuals && typeof agentVisuals === 'object' ? agentVisuals : {},
  };
}
