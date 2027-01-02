// apps/yongyeon/src/embodiment/mapper.js
// Bidirectional mapper between Brain DOLL/Task/Cron telemetry and Yongyeon spatial state.

import { getEntity, getZone, sanitizePublicText } from '../kernel/rules.js';

const ACTIVITY_ZONE_MAP = {
  resting: 'nest',
  crafting: 'craft',
  working: 'craft',
  observing: 'archive',
  exploring: 'archive',
  waiting_user: 'pond',
  conversing: 'pond',
};

const ACTIVITY_EXPRESSION_MAP = {
  resting: 'resting',
  crafting: 'working',
  working: 'working',
  observing: 'observing',
  exploring: 'observing',
  waiting_user: 'awaiting',
  conversing: 'idle',
};

export function inferBotRoleZoneAndArchetype(role = {}) {
  const audience = String(role.audienceKind || 'owner').trim().toLowerCase();
  const hay = `${role.id || role.botId || ''} ${role.name || ''} ${role.displayName || ''} ${role.purpose || ''}`;
  if (audience === 'public_community') {
    return { zoneId: 'courtyard', role: 'operator', accentColor: '#38bdf8' };
  }
  if (audience === 'private_dm') {
    return { zoneId: 'archive', role: 'researcher', accentColor: '#a78bfa' };
  }
  if (audience === 'team') {
    if (/ops|monitor|alert|cron|sec|deploy/i.test(hay)) {
      return { zoneId: 'observatory', role: 'operator', accentColor: '#2dd4bf' };
    }
    return { zoneId: 'craft', role: 'builder', accentColor: '#fbbf24' };
  }
  if (/dev|build|code|craft/i.test(hay)) {
    return { zoneId: 'craft', role: 'builder', accentColor: '#f59e0b' };
  }
  return { zoneId: 'observatory', role: 'architect', accentColor: '#818cf8' };
}

export function reconcileOfflineBotRoles(currentState) {
  const actions = [];
  const entities = Array.isArray(currentState?.entities) ? currentState.entities : [];
  for (const e of entities) {
    if (e.kind !== 'agent_bot' || e.provenance !== 'brain-bot-role') continue;
    if (e.state?.status === 'offline' && e.state?.currentTask === null) continue;
    actions.push({
      type: 'register_bot',
      actorId: 'system',
      botId: e.id,
      name: e.name,
      zoneId: e.zoneId,
      role: e.state?.role || 'operator',
      accentColor: e.state?.accentColor || '#7dd3fc',
      bio: e.state?.bio || '',
      provenance: 'brain-bot-role',
      status: 'offline',
      expression: 'idle',
      currentTask: null,
      audienceKind: e.state?.audienceKind ?? null,
      allowedToolsCount: e.state?.allowedToolsCount ?? null,
      budgetUsed: e.state?.budgetUsed ?? null,
      budgetLimit: e.state?.budgetLimit ?? null,
      connectionHealthy: false,
    });
  }
  return actions;
}

export function projectBrainSnapshotToActions(
  currentState,
  {
    overview,
    dollStatus,
    dollProfile,
    botRoles,
    botBindings,
    connectionsHealth,
    botBudgets,
    proactiveOutbox,
    companion,
    mode,
  } = {}
) {
  const actions = [];
  const inner = dollStatus?.state || overview?.doll?.state || null;
  const profile = dollProfile || null;
  const intentions = Array.isArray(profile?.intentions)
    ? profile.intentions
    : Array.isArray(dollStatus?.intentions)
    ? dollStatus.intentions
    : [];
  const activeIntention = intentions.find((i) => i.status === 'active') || null;
  const blockedIntention = intentions.find((i) => i.status === 'blocked') || null;
  const activeAria = getEntity(currentState, 'aria');
  const nextCompanion = companion && typeof companion === 'object'
    ? {
        enabled: Boolean(companion.enabled),
        openingStyle: sanitizePublicText(companion.openingStyle || 'warm', 24),
        incognitoDefault: Boolean(companion.incognitoDefault),
      }
    : null;
  const prevCompanion = currentState.companion ?? null;
  const companionUnchanged = nextCompanion === null
    ? true
    : JSON.stringify(nextCompanion) === JSON.stringify(prevCompanion);
  const incognitoDefault = Boolean(nextCompanion?.enabled && nextCompanion?.incognitoDefault);

  if (inner || profile || !companionUnchanged) {
    const activity = String(inner?.activity || profile?.state?.activity || activeAria?.state?.activity || 'observing');
    const chosenGoal = activeIntention || blockedIntention;
    const targetZoneId = chosenGoal
      ? chosenGoal.driveId === 'craft'
        ? 'craft'
        : chosenGoal.driveId === 'curiosity'
        ? 'archive'
        : chosenGoal.driveId === 'order'
        ? 'observatory'
        : 'pond'
      : (inner || profile ? ACTIVITY_ZONE_MAP[activity] || 'pond' : activeAria?.zoneId || 'pond');

    let expression = inner || profile
      ? (ACTIVITY_EXPRESSION_MAP[activity] || 'idle')
      : (activeAria?.state?.expression || 'idle');
    if ((inner?.unansweredPingCount ?? profile?.state?.unansweredPingCount ?? 0) > 0) expression = 'awaiting';

    // Detect upstream model degradation from dashboard overview
    let weatherHint = currentState.atmosphere?.weather || 'clear';
    if (inner || profile) {
      weatherHint = 'clear';
      const cbCount = Number(overview?.models?.openCircuits || overview?.health?.openCircuits || 0);
      if (cbCount >= 3) {
        weatherHint = 'storm';
        expression = 'sweating';
      } else if (cbCount >= 1) {
        weatherHint = 'mist';
      } else if (currentState.atmosphere?.lighting === 'night') {
        weatherHint = 'starlight';
      }
    }

    const rawEnergy = inner?.energy ?? profile?.state?.energy;
    const normalizedEnergy =
      typeof rawEnergy === 'number' && Number.isFinite(rawEnergy)
        ? rawEnergy >= 0 && rawEnergy <= 1
          ? Math.round(rawEnergy * 100)
          : Math.max(0, Math.min(100, Math.round(rawEnergy)))
        : undefined;

    const focus = chosenGoal?.focus || inner?.currentFocus || profile?.state?.currentFocus || activeAria?.state?.currentFocus || null;
    const nextMood = inner?.mood || profile?.state?.mood || undefined;
    const prevState = activeAria?.state || {};
    const fieldsUnchanged =
      !(inner || profile) ||
      (activeAria &&
        activeAria.zoneId === targetZoneId &&
        prevState.activity === activity &&
        prevState.expression === expression &&
        (normalizedEnergy === undefined || prevState.energy === normalizedEnergy) &&
        (nextMood === undefined || prevState.mood === nextMood) &&
        (prevState.currentFocus ?? null) === (focus ?? null) &&
        currentState.atmosphere?.weather === weatherHint);
    const profileUnchanged =
      JSON.stringify(profile ?? null) === JSON.stringify(currentState.dollProfile ?? null);

    if (!fieldsUnchanged || !profileUnchanged || !companionUnchanged) {
      actions.push({
        type: 'sync_doll',
        actorId: 'aria',
        activity,
        expression,
        energy: normalizedEnergy,
        mood: nextMood,
        currentFocus: focus,
        targetZoneId,
        weatherHint,
        ...(profileUnchanged ? {} : { dollProfile: profile }),
        ...(companionUnchanged ? {} : { companion: nextCompanion }),
      });
    }
  }

  // Deduplicated intention & journal cards in the proactive Duet feed
  const existingCards = Array.isArray(currentState.feedCards) ? currentState.feedCards : [];
  for (const intent of intentions.filter((i) => i.status === 'active' || i.status === 'blocked').slice(0, 3)) {
    const sourceId = `doll_intention:${intent.id}`;
    const status = intent.status === 'blocked' ? 'needs_input' : 'working';
    const title = `${intent.status === 'blocked' ? '확인 필요 목표' : '진행 중인 목표'} (${intent.driveId || 'doll'})`;
    const body = sanitizePublicText(
      [intent.focus, intent.checkpoint ? `체크포인트: ${intent.checkpoint}` : ''].filter(Boolean).join(' — '),
      320
    );
    const prev = existingCards.find((c) => c.meta?.sourceId === sourceId);
    if (prev && prev.status === status && prev.body === body) continue;
    actions.push({
      type: 'record_card',
      actorId: 'aria',
      kind: 'intention',
      status,
      title,
      body,
      meta: { sourceId, driveId: intent.driveId, intentionId: intent.id },
    });
  }

  const journal = Array.isArray(profile?.recentJournal)
    ? profile.recentJournal
    : Array.isArray(dollStatus?.recentJournal)
    ? dollStatus.recentJournal
    : [];
  for (const entry of journal.slice(0, 2)) {
    if (!entry?.id || !entry?.summary) continue;
    if (entry.incognito === true || (incognitoDefault && entry.kind === 'chat')) continue;
    const sourceId = `doll_journal:${entry.id}`;
    if (existingCards.some((c) => c.meta?.sourceId === sourceId)) continue;
    actions.push({
      type: 'record_card',
      actorId: 'aria',
      kind: 'journal',
      status: 'ready',
      title: `Aria 저널 (${entry.driveId || entry.kind || 'reflection'})`,
      body: sanitizePublicText(entry.summary, 260),
      meta: { sourceId, driveId: entry.driveId || null, createdAt: entry.createdAt || null },
    });
  }

  // Project Brain BotRoles (when online) or reconcile existing brain-bot-role entities offline
  if (mode === 'brain-api' && Array.isArray(botRoles)) {
    const budgetByBot = new Map();
    for (const br of Array.isArray(botBudgets?.roles) ? botBudgets.roles : []) {
      const bId = String(br?.botId || br?.id || '').trim();
      if (!bId) continue;
      budgetByBot.set(bId, {
        used: Number(br.dailyTokensUsed ?? br.usage?.tokensUsed ?? 0) || 0,
        limit: br.dailyTokenLimit ?? br.limit?.dailyMaxTokens ?? null,
      });
    }
    const healthByConn = new Map();
    for (const ch of Array.isArray(connectionsHealth) ? connectionsHealth : []) {
      if (ch?.connectionId) healthByConn.set(ch.connectionId, ch.healthy);
    }
    const healthByBot = new Map();
    for (const bnd of Array.isArray(botBindings) ? botBindings : []) {
      if (!bnd?.botId || !bnd?.connectionId || !healthByConn.has(bnd.connectionId)) continue;
      const isHealthy = Boolean(healthByConn.get(bnd.connectionId));
      const prev = healthByBot.get(bnd.botId);
      healthByBot.set(bnd.botId, prev === undefined ? isHealthy : (prev && isHealthy));
    }

    const eligibleRoles = botRoles.filter((r) => r && (r.id || r.botId) && r.status !== 'archived');
    const existingOtherBots = (currentState.entities || []).filter(
      (e) => e.kind === 'agent_bot' && e.provenance !== 'brain-bot-role'
    ).length;
    const maxProjected = Math.max(0, 8 - existingOtherBots);
    const desiredRoleIds = new Set();

    for (const r of eligibleRoles.slice(0, maxProjected)) {
      const botId = String(r.id || r.botId).trim();
      if (!/^[a-zA-Z0-9_-]{2,48}$/.test(botId)) continue;
      desiredRoleIds.add(botId);
      const placement = inferBotRoleZoneAndArchetype(r);
      const name = sanitizePublicText(r.displayName || r.publicAlias || r.name || botId, 40);
      const budget = budgetByBot.get(botId) || null;
      const budgetUsed = budget ? Math.max(0, Math.floor(budget.used)) : null;
      const budgetLimit = budget && budget.limit !== null && Number.isFinite(Number(budget.limit))
        ? Math.max(0, Math.floor(Number(budget.limit)))
        : null;
      const connectionHealthy = healthByBot.has(botId) ? healthByBot.get(botId) : null;
      const status = r.status === 'paused' ? 'paused' : connectionHealthy === false ? 'waiting' : 'idle';
      const currentTask = budget
        ? sanitizePublicText(`토큰 ${budgetUsed}/${budgetLimit ?? '∞'}`, 90)
        : (r.purpose ? sanitizePublicText(r.purpose, 90) : null);
      const audienceKind = sanitizePublicText(r.audienceKind || 'owner', 24);
      const allowedToolsCount = Array.isArray(r.allowedTools) ? r.allowedTools.length : 0;
      const bio = sanitizePublicText(r.purpose || `${audienceKind} BotRole`, 120);

      const existing = getEntity(currentState, botId);
      const unchanged =
        existing &&
        existing.kind === 'agent_bot' &&
        existing.provenance === 'brain-bot-role' &&
        existing.name === name &&
        existing.zoneId === placement.zoneId &&
        existing.state?.status === status &&
        (existing.state?.currentTask ?? null) === currentTask &&
        (existing.state?.budgetUsed ?? null) === budgetUsed &&
        (existing.state?.budgetLimit ?? null) === budgetLimit &&
        (existing.state?.connectionHealthy ?? null) === connectionHealthy &&
        (existing.state?.audienceKind ?? null) === audienceKind &&
        (existing.state?.allowedToolsCount ?? null) === allowedToolsCount;

      if (!unchanged) {
        actions.push({
          type: 'register_bot',
          actorId: 'system',
          botId,
          name,
          zoneId: placement.zoneId,
          role: placement.role,
          accentColor: placement.accentColor,
          bio,
          provenance: 'brain-bot-role',
          status,
          expression: status === 'waiting' ? 'awaiting' : 'idle',
          currentTask,
          audienceKind,
          allowedToolsCount,
          budgetUsed,
          budgetLimit,
          connectionHealthy,
        });
      }
    }

    for (const ent of currentState.entities || []) {
      if (ent.kind === 'agent_bot' && ent.provenance === 'brain-bot-role' && !desiredRoleIds.has(ent.id)) {
        actions.push({ type: 'remove_bot', actorId: 'system', botId: ent.id });
      }
    }
  } else {
    actions.push(...reconcileOfflineBotRoles(currentState));
  }

  // Deduplicated proactive outbox briefing cards
  if (Array.isArray(proactiveOutbox) && proactiveOutbox.length > 0) {
    let added = 0;
    for (const entry of proactiveOutbox) {
      if (added >= 3) break;
      if (!entry || entry.incognito === true) continue;
      const summary = sanitizePublicText(entry.summary || entry.message || '', 260);
      if (!summary) continue;
      const opKey = String(entry.operationKey || entry.id || '').trim();
      if (!opKey) continue;
      const sourceId = `bot_proactive:${opKey}`;
      const status = entry.status === 'confirmed'
        ? 'ready'
        : entry.status === 'pending'
          ? 'working'
          : 'needs_input';
      const prev = existingCards.find((c) => c.meta?.sourceId === sourceId);
      if (prev && prev.status === status && prev.body === summary) continue;
      const botId = sanitizePublicText(entry.botId || 'aria', 48);
      actions.push({
        type: 'record_card',
        actorId: 'aria',
        kind: 'proactive',
        status,
        title: `[${botId}] 프로액티브 브리핑`,
        body: summary,
        meta: {
          sourceId,
          botId,
          operationKey: opKey,
          channel: sanitizePublicText(entry.channel || 'system', 24),
          provenance: 'brain-proactive',
        },
      });
      added++;
    }
  }

  // Project live crons & tasks into ephemeral spirit NPCs
  const desiredSpirits = new Map();
  const crons = Array.isArray(overview?.assistant?.crons) ? overview.assistant.crons : [];
  for (const cron of crons.slice(0, 6)) {
    const id = `spirit_cron_${String(cron.id || cron.name || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}`;
    if (!id || id === 'spirit_cron_') continue;
    desiredSpirits.set(id, {
      spiritId: id,
      name: sanitizePublicText(cron.name || cron.id || '크론 종지기', 36),
      role: 'cron',
      zoneId: 'observatory',
      sourceRef: `brain:cron:${cron.id || cron.name}`,
      summary: sanitizePublicText(cron.schedule || cron.description || '예약 크론', 80),
    });
  }

  const tasks = Array.isArray(overview?.assistant?.tasks)
    ? overview.assistant.tasks
    : Array.isArray(overview?.assistant?.activeTasks)
    ? overview.assistant.activeTasks
    : [];
  for (const task of tasks.slice(0, 6)) {
    const status = String(task.status || 'running').toLowerCase();
    if (status === 'completed' || status === 'done' || status === 'cancelled' || status === 'failed') continue;
    const id = `spirit_task_${String(task.id || task.title || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}`;
    if (!id || id === 'spirit_task_') continue;
    desiredSpirits.set(id, {
      spiritId: id,
      name: sanitizePublicText(task.title || task.id || '공방 불꽃', 36),
      role: 'task',
      zoneId: 'craft',
      sourceRef: `brain:task:${task.id || task.title}`,
      summary: sanitizePublicText(status, 40),
    });
  }

  for (const [id, spec] of desiredSpirits.entries()) {
    const existing = getEntity(currentState, id);
    if (!existing) {
      actions.push({ type: 'spawn_spirit', actorId: 'system', ...spec });
    }
  }

  // Despawn brain-mirrored spirits whose upstream cron/task is gone
  for (const ent of currentState.entities) {
    if (
      ent.kind === 'spirit' &&
      typeof ent.sourceRef === 'string' &&
      ent.sourceRef.startsWith('brain:') &&
      !desiredSpirits.has(ent.id)
    ) {
      actions.push({ type: 'despawn_spirit', actorId: 'system', spiritId: ent.id, createRelic: false });
    }
  }

  return actions;
}

/**
 * Bounded pure-data observation digest for Brain DOLL / Agent prompts (<= 720 chars / ~200 tokens).
 */
export function buildWorldObservationDigest(state, { actorId = 'aria', maxChars = 720, recentEvents = [] } = {}) {
  const actor = getEntity(state, actorId) || getEntity(state, 'aria');
  const zone = actor ? getZone(state, actor.zoneId) : getZone(state, 'pond');
  const objects = state.objects
    .filter((o) => o.zoneId === zone?.id)
    .slice(0, 4)
    .map((o) => `${o.title}[${o.affordances.join('/')}]`);
  const spirits = state.entities
    .filter((e) => e.kind === 'spirit')
    .slice(0, 4)
    .map((e) => `${e.name}@${e.zoneId}`);
  const visitors = state.entities
    .filter((e) => e.kind === 'visitor')
    .slice(0, 3)
    .map((e) => e.name);

  const recentPool = [];
  if (Array.isArray(recentEvents)) {
    for (const ev of recentEvents) {
      if (ev?.summary && ev.actionType !== 'tick' && ev.actionType !== 'sync_doll') {
        recentPool.push(sanitizePublicText(ev.summary, 64));
      }
      if (recentPool.length >= 2) break;
    }
  }
  if (recentPool.length === 0 && Array.isArray(state.feedCards)) {
    for (const card of state.feedCards.slice(0, 4)) {
      if (card?.title && card.kind !== 'brief') {
        recentPool.push(sanitizePublicText(card.title, 48));
      }
      if (recentPool.length >= 2) break;
    }
  }

  const header = `<world_observation tick="${state.clock.tickSeq}" zone="${zone?.id || 'pond'}" lighting="${state.atmosphere.lighting}" weather="${state.atmosphere.weather}" clarity="${state.atmosphere.pondClarity}">`;
  const lines = [
    `actor: ${actor?.name || 'Aria'} | energy=${actor?.state?.energy ?? '?'} | mood=${actor?.state?.mood || 'calm'} | expr=${actor?.state?.expression || 'idle'}`,
    `zone: ${zone?.name || '용연 연못'} (${zone?.trustTier || 'commons'})`,
    `objects: ${objects.join(', ') || 'none'}`,
    `spirits: ${spirits.join(', ') || 'none'}`,
    `visitors: ${visitors.join(', ') || 'none'}`,
  ];
  if (recentPool.length > 0) {
    lines.push(`recent: ${recentPool.join('; ')}`);
  }
  const footer = '</world_observation>';
  const bodyBudget = Math.max(80, maxChars - header.length - footer.length - 4);
  let body = lines.join('\n');
  if (body.length > bodyBudget) {
    body = `${body.slice(0, bodyBudget - 1)}…`;
  }
  return `${header}\n${body}\n${footer}`;
}

export function estimateApproxTokens(text) {
  return Math.ceil(String(text || '').length / 3.5);
}
