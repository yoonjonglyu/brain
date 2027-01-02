// apps/yongyeon/src/server/routes/mobile.js
// Unified UI-independent Mobile Commander API (/api/mobile/*).
// Reuses existing BrainBridgeClient, CompanyService, and Kernel state with zero duplicate execution engine.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../../kernel/rules.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createMobileRouter(ctx) {
  const {
    kernel,
    bridge,
    companyService,
    getCompanyBotIds,
    broadcast,
    broadcastScoped,
    activeMobileDispatches,
    recordMobileBriefingEvent,
    listMobileBriefingEvents,
  } = ctx;

  function buildBriefingPayload({ limit = 40, botId = null, source = null } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Math.round(Number(limit) || 40)));
    const ops = typeof bridge.getBotOperationsSnapshot === 'function'
      ? bridge.getBotOperationsSnapshot()
      : {
          mode: bridge.mode,
          lastSyncedAt: bridge.lastSyncedAt,
          dollProfile: bridge.getDollProfile?.() || null,
          botRoles: [],
          botBindings: [],
          connectionsHealth: [],
          botBudgets: null,
          proactiveOutbox: [],
          companion: null,
        };

    const company = companyService.getSnapshot({ botIds: getCompanyBotIds(), limit: 50 });
    const worldState = kernel.getState();
    const doll = ops.dollProfile;

    const healthByConn = new Map();
    for (const c of ops.connectionsHealth || []) {
      healthByConn.set(c.connectionId, c);
    }
    const bindingsByBot = new Map();
    for (const b of ops.botBindings || []) {
      if (!bindingsByBot.has(b.botId)) bindingsByBot.set(b.botId, []);
      bindingsByBot.get(b.botId).push(b);
    }
    const budgetByBot = new Map();
    for (const rb of ops.botBudgets?.roles || []) {
      budgetByBot.set(rb.botId, rb);
    }

    const seenBotIds = new Set();
    const bots = [];

    // 1. Primary Doll (Aria)
    seenBotIds.add('aria');
    bots.push({
      id: 'aria',
      name: doll?.name || 'Aria',
      displayName: doll?.name || 'Aria',
      provenance: doll ? 'brain-doll' : 'world-local',
      status: doll ? (doll.mounted ? (doll.state?.activity || 'observing') : 'unmounted') : 'local-only',
      mood: doll?.state?.mood || null,
      energy: doll?.state?.energy ?? null,
      currentFocus: doll?.state?.currentFocus || null,
      budget: doll
        ? {
            dailyTokenLimit: doll.autonomy?.dailyTokenBudget ?? null,
            dailyTokensUsed: doll.state?.dailyTokensUsed ?? 0,
            dailyRunLimit: doll.autonomy?.maxDailyAutonomousRuns ?? null,
            dailyRunsUsed: doll.state?.dailyRunsUsed ?? 0,
          }
        : null,
      connections: [],
      queue: company.queueSummaryByBot?.aria || { queued: 0, needsApproval: 0, running: 0, paused: 0, totalActive: 0 },
    });

    // 2. Brain BotRoles
    for (const role of ops.botRoles || []) {
      if (seenBotIds.has(role.id)) continue;
      seenBotIds.add(role.id);
      const binds = bindingsByBot.get(role.id) || [];
      const conns = binds.map((b) => ({
        channel: b.channel,
        status: b.status,
        health: b.connectionId ? (healthByConn.get(b.connectionId) || null) : null,
      }));
      bots.push({
        id: role.id,
        name: role.name,
        displayName: role.displayName,
        provenance: 'brain-bot-role',
        status: role.status,
        audienceKind: role.audienceKind,
        allowedTools: role.allowedTools,
        budget: budgetByBot.get(role.id) || null,
        connections: conns,
        queue: company.queueSummaryByBot?.[role.id] || { queued: 0, needsApproval: 0, running: 0, paused: 0, totalActive: 0 },
      });
    }

    // 3. Yongyeon local bots not already listed
    for (const localId of getCompanyBotIds()) {
      if (seenBotIds.has(localId)) continue;
      seenBotIds.add(localId);
      const entity = (worldState.entities || []).find((e) => e.id === localId);
      bots.push({
        id: localId,
        name: entity?.name || localId,
        displayName: entity?.name || localId,
        provenance: 'world-local',
        status: entity?.status || 'idle',
        budget: null,
        connections: [],
        queue: company.queueSummaryByBot?.[localId] || { queued: 0, needsApproval: 0, running: 0, paused: 0, totalActive: 0 },
      });
    }

    // Merge briefing events (deduped by id, newest-first)
    const eventMap = new Map();
    const pushEvent = (e) => {
      if (!e || !e.id) return;
      if (botId && e.botId !== botId) return;
      if (source && e.source !== source && e.provenance !== source) return;
      if (!eventMap.has(e.id)) eventMap.set(e.id, e);
    };

    for (const e of (listMobileBriefingEvents ? listMobileBriefingEvents({ limit: 100 }) : [])) {
      pushEvent(e);
    }
    for (const ob of ops.proactiveOutbox || []) {
      pushEvent({
        id: `outbox:${ob.id}`,
        botId: ob.botId || 'aria',
        kind: 'proactive',
        status: ob.status || 'pending',
        summary: ob.summary || `${ob.channel} proactive message`,
        source: 'brain-proactive',
        provenance: 'brain-proactive',
        createdAt: ob.updatedAt || ob.createdAt || null,
      });
    }
    for (const j of doll?.recentJournal || []) {
      pushEvent({
        id: `journal:${j.id}`,
        botId: doll.id || 'aria',
        kind: 'journal',
        status: j.sharedWithUser ? 'shared' : 'logged',
        summary: j.summary || '',
        source: 'brain-doll',
        provenance: 'brain-doll',
        createdAt: j.createdAt || null,
      });
    }
    for (const t of company.tasks || []) {
      pushEvent({
        id: `task:${t.id}`,
        botId: t.botId,
        kind: 'task',
        status: t.status,
        summary: t.title + (t.resultSummary ? ` — ${t.resultSummary}` : ''),
        source: 'world-local',
        provenance: t.provenance || 'world-local',
        createdAt: t.updatedAt || t.createdAt || null,
      });
    }

    const events = Array.from(eventMap.values())
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, safeLimit);

    const activeTasks = [];
    for (const [itemId, rec] of activeMobileDispatches.entries()) {
      if (botId && rec.botId !== botId) continue;
      activeTasks.push({
        itemId,
        botId: rec.botId,
        mode: rec.mode,
        runtime: 'brain-session',
        status: 'running',
        summary: rec.summary,
        startedAt: rec.startedAt,
      });
    }
    for (const t of company.tasks || []) {
      if (!['queued', 'running', 'needs_approval', 'paused'].includes(t.status)) continue;
      if (botId && t.botId !== botId) continue;
      activeTasks.push({
        itemId: t.id,
        botId: t.botId,
        mode: 'task',
        runtime: 'company-queue',
        status: t.status,
        summary: t.title,
        startedAt: t.startedAt || t.createdAt,
      });
    }

    const handover = (company.handovers || []).filter((h) => h.state === 'control_requested');
    const companyPending = (company.tasks || []).filter((t) => t.status === 'needs_approval');
    const worldGates = (worldState.pendingApprovals || []).filter((g) => g.status === 'pending' || !g.status);

    return {
      ok: true,
      bridgeMode: bridge.mode,
      bridge: bridge.getStatus(),
      bots,
      events,
      budgets: {
        botBudgets: ops.botBudgets || null,
        aria: doll
          ? {
              dailyTokenLimit: doll.autonomy?.dailyTokenBudget ?? null,
              dailyTokensUsed: doll.state?.dailyTokensUsed ?? 0,
              dailyRunLimit: doll.autonomy?.maxDailyAutonomousRuns ?? null,
              dailyRunsUsed: doll.state?.dailyRunsUsed ?? 0,
            }
          : null,
      },
      activeTasks,
      approvals: {
        handover,
        companyPending,
        worldGates,
      },
      companion: ops.companion || null,
    };
  }

  return async function handleMobileRoute(req, res, { pathname, method, parsedUrl }) {
    if (!pathname.startsWith('/api/mobile')) return false;

    if (pathname === '/api/mobile/briefing' && method === 'GET') {
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      const botId = parsedUrl.searchParams.get('botId') || null;
      const source = parsedUrl.searchParams.get('source') || null;
      sendJson(res, 200, buildBriefingPayload({ limit, botId, source }));
      return true;
    }

    if (pathname === '/api/mobile/companion' && method === 'GET') {
      const result = await bridge.getCompanionConfig();
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/mobile/companion' && (method === 'PUT' || method === 'POST')) {
      ctx.touchUserActivity?.();
      const body = await readJsonBody(req, 32 * 1024);
      const result = await bridge.updateCompanionConfig(body || {});
      if (!result.ok) {
        sendJson(res, result.statusCode || 502, result);
        return true;
      }
      broadcastScoped('mobile', 'companion', { companion: result.companion });
      sendJson(res, 200, result);
      return true;
    }

    const cancelMatch = pathname.match(/^\/api\/mobile\/dispatch\/([^/]+)\/cancel$/);
    if (cancelMatch && method === 'POST') {
      ctx.touchUserActivity?.();
      const itemId = decodeURIComponent(cancelMatch[1]);
      const active = activeMobileDispatches.get(itemId);
      if (active) {
        active.controller.abort(new Error('Cancelled via mobile commander'));
        activeMobileDispatches.delete(itemId);
        if (!active.incognito) {
          recordMobileBriefingEvent?.({
            botId: active.botId,
            kind: 'dispatch',
            status: 'cancelled',
            summary: `Cancelled: ${active.summary}`,
            source: 'brain-api',
            provenance: active.botId === 'aria' ? 'brain-doll' : 'brain-bot-role',
          });
        }
        sendJson(res, 200, { ok: true, itemId, runtime: 'brain-session', status: 'cancelled' });
        return true;
      }
      const trans = companyService.transitionTask(itemId, { action: 'cancel', actorId: 'user' });
      if (!trans.ok) {
        const status = trans.code === 'TASK_NOT_FOUND' ? 404 : 400;
        sendJson(res, status, trans);
        return true;
      }
      broadcast('company', { kind: 'queue_transition', taskId: itemId, status: trans.task.status });
      recordMobileBriefingEvent?.({
        botId: trans.task.botId,
        kind: 'task',
        status: 'cancelled',
        summary: `Cancelled: ${trans.task.title}`,
        source: 'world-local',
        provenance: 'world-local',
      });
      sendJson(res, 200, { ok: true, itemId, runtime: 'company-queue', status: trans.task.status, task: trans.task });
      return true;
    }

    if (pathname === '/api/mobile/dispatch' && method === 'POST') {
      ctx.touchUserActivity?.();
      const body = await readJsonBody(req, 64 * 1024);
      const mode = String(body?.mode || 'chat').trim().toLowerCase();
      if (mode !== 'chat' && mode !== 'task') {
        sendJson(res, 400, { ok: false, error: 'mode must be "chat" or "task"' });
        return true;
      }
      const text = sanitizePublicText(String(body?.text || body?.message || '').trim(), 2000);
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required' });
        return true;
      }
      const targetId = sanitizePublicText(String(body?.targetId || 'aria').trim(), 48) || 'aria';
      const incognito = Boolean(body?.incognito);
      const isBrainBotRole = (bridge.lastBotRoles || []).some((r) => r.id === targetId);
      const itemId = `mob_${crypto.randomUUID().slice(0, 12)}`;

      if (mode === 'task') {
        const useBrainRuntime = (isBrainBotRole || body?.runtime === 'brain')
          && bridge.enableApi
          && bridge.mode === 'brain-api';
        if (useBrainRuntime) {
          const controller = new AbortController();
          const summary = text.slice(0, 140);
          const sessionId = typeof body?.sessionId === 'string' && body.sessionId.trim()
            ? body.sessionId.trim().slice(0, 96)
            : `mobile-task:${targetId}:${itemId}`;
          activeMobileDispatches.set(itemId, {
            controller,
            botId: targetId,
            mode: 'task',
            incognito,
            summary,
            startedAt: new Date().toISOString(),
          });
          if (!incognito) {
            recordMobileBriefingEvent?.({
              id: `dispatch:${itemId}:start`,
              botId: targetId,
              kind: 'task',
              status: 'running',
              summary,
              source: 'brain-api',
              provenance: targetId === 'aria' ? 'brain-doll' : 'brain-bot-role',
            });
          }
          try {
            const result = await bridge.dispatchBrainSession({
              sessionId,
              message: text,
              incognito,
              signal: controller.signal,
            });
            const status = result.isAborted ? 'cancelled' : (result.ok ? 'succeeded' : 'failed');
            if (!incognito) {
              recordMobileBriefingEvent?.({
                id: `dispatch:${itemId}:done`,
                botId: targetId,
                kind: 'task',
                status,
                summary: result.ok ? (result.reply || summary).slice(0, 220) : (result.error || 'Dispatch failed'),
                source: 'brain-api',
                provenance: targetId === 'aria' ? 'brain-doll' : 'brain-bot-role',
              });
            }
            sendJson(res, 200, {
              ok: Boolean(result.ok),
              itemId,
              targetId,
              mode: 'task',
              runtime: 'brain-session',
              sessionId,
              status,
              reply: result.reply || '',
              ...(result.isAborted ? { isAborted: true } : {}),
              ...(result.error ? { error: result.error } : {}),
            });
          } finally {
            activeMobileDispatches.delete(itemId);
          }
          return true;
        }

        // Fallback / local company queue task
        const enq = companyService.enqueueTask({
          botId: targetId,
          title: text.slice(0, 160),
          kind: body?.kind || 'mutate',
          priority: body?.priority || 0,
          context: { source: 'mobile', ...(body?.context && typeof body.context === 'object' ? body.context : {}) },
          provenance: 'world-local',
          createdBy: 'user',
        });
        if (!enq.ok) {
          const status = enq.code === 'PERMISSION_DENIED' ? 403 : 400;
          sendJson(res, status, enq);
          return true;
        }
        broadcast('company', { kind: 'queue_enqueued', botId: enq.task.botId, taskId: enq.task.id });
        if (!incognito) {
          recordMobileBriefingEvent?.({
            id: `task:${enq.task.id}`,
            botId: enq.task.botId,
            kind: 'task',
            status: enq.task.status,
            summary: enq.task.title,
            source: 'world-local',
            provenance: 'world-local',
            createdAt: enq.task.createdAt,
          });
        }
        sendJson(res, 201, {
          ok: true,
          itemId: enq.task.id,
          targetId: enq.task.botId,
          mode: 'task',
          runtime: 'company-queue',
          status: enq.task.status,
          task: enq.task,
        });
        return true;
      }

      // mode === 'chat'
      if (targetId === 'aria' && !incognito) {
        const resAria = await bridge.chatWithAria(text, { worldState: kernel.getState() });
        recordMobileBriefingEvent?.({
          id: `chat:${itemId}`,
          botId: 'aria',
          kind: 'chat',
          status: resAria.source === 'brain-api' ? 'succeeded' : 'local',
          summary: String(resAria.reply || '').slice(0, 220),
          source: resAria.source || 'world-local',
          provenance: resAria.source === 'brain-api' ? 'brain-doll' : 'world-local',
        });
        sendJson(res, 200, {
          ok: true,
          itemId,
          targetId,
          mode: 'chat',
          source: resAria.source || 'world-local',
          reply: resAria.reply || '',
          expression: resAria.expression || 'idle',
        });
        return true;
      }

      if (bridge.enableApi && bridge.mode === 'brain-api') {
        const controller = new AbortController();
        const sessionId = typeof body?.sessionId === 'string' && body.sessionId.trim()
          ? body.sessionId.trim().slice(0, 96)
          : (targetId === 'aria' ? 'yongyeon-sanctuary' : `mobile-bot:${targetId}`);
        activeMobileDispatches.set(itemId, {
          controller,
          botId: targetId,
          mode: 'chat',
          incognito,
          summary: incognito ? 'incognito chat' : text.slice(0, 140),
          startedAt: new Date().toISOString(),
        });
        try {
          const result = await bridge.dispatchBrainSession({
            sessionId,
            message: text,
            incognito,
            signal: controller.signal,
          });
          if (!incognito) {
            recordMobileBriefingEvent?.({
              id: `chat:${itemId}`,
              botId: targetId,
              kind: 'chat',
              status: result.isAborted ? 'cancelled' : (result.ok ? 'succeeded' : 'failed'),
              summary: result.ok ? String(result.reply || '').slice(0, 220) : (result.error || 'Chat failed'),
              source: 'brain-api',
              provenance: targetId === 'aria' ? 'brain-doll' : 'brain-bot-role',
            });
          }
          sendJson(res, 200, {
            ok: Boolean(result.ok),
            itemId,
            targetId,
            mode: 'chat',
            source: 'brain-api',
            sessionId,
            incognito,
            reply: result.reply || '',
            ...(result.isAborted ? { isAborted: true } : {}),
            ...(result.error ? { error: result.error } : {}),
          });
        } finally {
          activeMobileDispatches.delete(itemId);
        }
        return true;
      }

      // Offline fallback for non-aria or incognito aria chat
      if (targetId === 'aria') {
        const resAria = await bridge.chatWithAria(text, { worldState: kernel.getState() });
        sendJson(res, 200, {
          ok: true,
          itemId,
          targetId,
          mode: 'chat',
          offline: true,
          incognito,
          source: 'world-local',
          reply: resAria.reply || '',
        });
        return true;
      }

      sendJson(res, 200, {
        ok: true,
        itemId,
        targetId,
        mode: 'chat',
        offline: true,
        incognito,
        source: 'world-local',
        reply: `[offline] '${targetId}' 봇은 Brain API 연결 시 대화할 수 있습니다. 작업 큐 등록(mode: "task")을 이용해 주세요.`,
      });
      return true;
    }

    return false;
  };
}
