// apps/yongyeon/src/bridge/bot-role-normalizer.js
// Pure sanitization and normalization helpers for Brain BotRole, Binding, Health, Budget,
// Proactive Outbox, and Companion snapshots. Strips secrets, tokens, webhook URLs, and local paths.

import { sanitizePublicText } from '../kernel/rules.js';

function cleanId(val, max = 64) {
  return sanitizePublicText(String(val ?? '').trim(), max);
}

function cleanPathOrSecretText(val, max = 220) {
  const raw = String(val ?? '');
  const scrubbed = raw
    .replace(/(?:sk|nvapi|AIza|xox[abp]|ghp|gho|pk|rk)[-_A-Za-z0-9]{10,}/g, '[redacted]')
    .replace(/https?:\/\/[^\s]*token=[^\s&]*/gi, '[redacted-url]')
    .replace(/[A-Za-z]:\\(?:[^\s\\/:*?"<>|]+\\)*[^\s\\/:*?"<>|]*/g, '[local-path]')
    .replace(/\/(?:Users|home|etc|var|root)\/[^\s]+/g, '[local-path]');
  return sanitizePublicText(scrubbed, max);
}

function toFiniteNumber(val, fallback = null) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeBotRoles(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.roles) ? raw.roles : []);
  const out = [];
  for (const r of list.slice(0, 50)) {
    if (!r || typeof r !== 'object') continue;
    const id = cleanId(r.botId || r.id || r.name, 48);
    if (!id) continue;
    const tools = Array.isArray(r.allowedTools)
      ? r.allowedTools.slice(0, 32).map((t) => cleanId(t, 40)).filter(Boolean)
      : [];
    out.push({
      id,
      name: cleanId(r.publicAlias || r.name || id, 48),
      displayName: cleanId(r.publicAlias || r.displayName || r.name || id, 64),
      purpose: cleanPathOrSecretText(r.purpose || '', 120),
      status: cleanId(r.status || 'active', 24),
      audienceKind: cleanId(r.audienceKind || r.audience?.kind || 'owner', 24),
      allowedTools: tools,
      maxTokensPerRun: toFiniteNumber(r.maxTokensPerRun ?? r.budget?.maxTokensPerRun, null),
      provenance: 'brain-bot-role',
    });
  }
  return out;
}

export function normalizeBotBindings(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.bindings) ? raw.bindings : []);
  const out = [];
  for (const b of list.slice(0, 80)) {
    if (!b || typeof b !== 'object') continue;
    const id = cleanId(b.bindingId || b.id || `${b.botId || 'bot'}:${b.channel || b.platform || 'ch'}`, 64);
    const botId = cleanId(b.botId || '', 48);
    if (!botId) continue;
    out.push({
      id,
      botId,
      channel: cleanId(b.channel || b.platform || 'unknown', 24),
      status: cleanId(b.status || (b.enabled === false ? 'disabled' : 'active'), 24),
      connectionId: b.connectionId ? cleanId(b.connectionId, 64) : null,
    });
  }
  return out;
}

export function normalizeBotConnectionsHealth(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.connections) ? raw.connections : []);
  const out = [];
  for (const c of list.slice(0, 60)) {
    if (!c || typeof c !== 'object') continue;
    const connectionId = cleanId(c.connectionId || c.id || '', 64);
    if (!connectionId) continue;
    const status = cleanId(c.status || (c.healthy ? 'healthy' : 'unknown'), 24);
    const healthy = typeof c.healthy === 'boolean' ? c.healthy : status === 'healthy' || status === 'connected';
    out.push({
      connectionId,
      platform: cleanId(c.platform || c.channel || 'unknown', 24),
      status,
      healthy,
      consecutiveFailures: Math.max(0, Math.round(toFiniteNumber(c.consecutiveFailures, 0) || 0)),
      lastError: c.lastError ? cleanPathOrSecretText(c.lastError, 160) : null,
      rateLimitUntil: c.rateLimitUntil ? cleanId(c.rateLimitUntil, 40) : null,
    });
  }
  return out;
}

export function normalizeBotBudgets(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const snap = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : raw;
  const globalBlock = snap.global && typeof snap.global === 'object' ? snap.global : snap;
  const rawRoles = Array.isArray(snap.roles)
    ? snap.roles
    : snap.roles && typeof snap.roles === 'object'
      ? Object.entries(snap.roles).map(([botId, v]) => ({ botId, ...(v && typeof v === 'object' ? v : {}) }))
      : [];
  const roles = [];
  for (const r of rawRoles.slice(0, 50)) {
    if (!r || typeof r !== 'object') continue;
    const botId = cleanId(r.botId || r.id || '', 48);
    if (!botId) continue;
    roles.push({
      botId,
      dailyTokenLimit: toFiniteNumber(r.dailyTokenLimit ?? r.dailyMaxTokens ?? r.limit?.dailyMaxTokens, null),
      dailyTokensUsed: Math.max(0, Math.round(toFiniteNumber(r.dailyTokensUsed ?? r.tokensUsed ?? r.usage?.tokensUsed, 0) || 0)),
      dailyRunLimit: toFiniteNumber(r.dailyRunLimit ?? r.dailyMaxRuns ?? r.limit?.dailyMaxRuns, null),
      dailyRunsUsed: Math.max(0, Math.round(toFiniteNumber(r.dailyRunsUsed ?? r.runsUsed ?? r.usage?.runsUsed, 0) || 0)),
    });
  }
  return {
    globalDailyLimit: toFiniteNumber(globalBlock.globalDailyLimit ?? globalBlock.dailyMaxTokens ?? globalBlock.dailyTokenLimit, null),
    globalDailyUsed: Math.max(0, Math.round(toFiniteNumber(globalBlock.globalDailyUsed ?? globalBlock.dailyTokensUsed ?? globalBlock.tokensUsed, 0) || 0)),
    roles,
  };
}

export function normalizeProactiveOutbox(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.entries) ? raw.entries : []);
  const out = [];
  for (const e of list.slice(0, 40)) {
    if (!e || typeof e !== 'object') continue;
    const operationKey = cleanId(e.operationKey || e.id || '', 96);
    const id = cleanId(e.id || operationKey, 96);
    if (!id) continue;
    out.push({
      id,
      operationKey: operationKey || id,
      botId: cleanId(e.botId || e.dollId || 'aria', 48),
      channel: cleanId(e.channel || e.platform || 'system', 24),
      status: cleanId(e.status || 'pending', 28),
      summary: cleanPathOrSecretText(e.summary || e.message || '', 220),
      createdAt: e.createdAt || e.created_at || null,
      updatedAt: e.updatedAt || e.updated_at || null,
      provenance: 'brain-proactive',
    });
  }
  return out;
}

export function normalizeCompanionConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const c =
    raw.companion && typeof raw.companion === 'object'
      ? raw.companion
      : raw.config && typeof raw.config === 'object'
        ? raw.config
        : raw;
  if (typeof c.enabled !== 'boolean' && c.openingStyle === undefined && c.incognitoDefault === undefined) {
    return null;
  }
  return {
    enabled: Boolean(c.enabled),
    incognitoDefault: Boolean(c.incognitoDefault),
    recallCuesEnabled: c.recallCuesEnabled !== false,
    conversationalHeartbeat: Boolean(c.conversationalHeartbeat),
    cadenceAdaptive: Boolean(c.cadenceAdaptive),
    openingStyle: cleanId(c.openingStyle || 'warm', 24),
    liveBindDoll: c.liveBindDoll !== false,
    collapseToolLogsInUi: c.collapseToolLogsInUi !== false,
  };
}
