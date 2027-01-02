// apps/yongyeon/src/server/routes/work/work-ops-routes.js
// Work domain Phase 2B routes: Agent Capability Matrix, Audit Timeline Filters, Bidirectional Handovers,
// DB-persisted Work Whiteboard, and Focus Session Report.
// Architectural invariant: MUST NOT import Play, mods, or games modules.

import { readJsonBody, sendJson } from '../../http-utils.js';

export function createWorkOpsRouter(ctx) {
  const { work, companyService, broadcast } = ctx;
  const { focusWhiteboard } = work;

  return async function handleWorkOpsRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/work/agents/matrix' && method === 'GET') {
      const capability = parsedUrl.searchParams.get('capability') || null;
      const permissionTier = parsedUrl.searchParams.get('permissionTier') || null;
      const scope = parsedUrl.searchParams.get('scope') || null;
      const matrix = work.getCapabilityMatrix({ capability, permissionTier, scope });
      sendJson(res, 200, { ok: true, matrix });
      return true;
    }

    if (pathname === '/api/work/audit' && method === 'GET') {
      const timeline = work.getAuditTimeline({
        botId: parsedUrl.searchParams.get('botId') || null,
        phase: parsedUrl.searchParams.get('phase') || null,
        action: parsedUrl.searchParams.get('action') || null,
        permissionTier: parsedUrl.searchParams.get('permissionTier') || null,
        since: parsedUrl.searchParams.get('since') || null,
        until: parsedUrl.searchParams.get('until') || null,
        limit: Number(parsedUrl.searchParams.get('limit') || 50),
      });
      sendJson(res, 200, { ok: true, ...timeline });
      return true;
    }

    if (pathname === '/api/work/handovers' && method === 'GET') {
      const botId = parsedUrl.searchParams.get('botId') || null;
      const activeOnly = parsedUrl.searchParams.get('activeOnly') === '1' || parsedUrl.searchParams.get('activeOnly') === 'true';
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      sendJson(res, 200, { ok: true, handovers: companyService.listHandovers({ botId, activeOnly, limit }) });
      return true;
    }

    if (pathname === '/api/work/handovers' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      try {
        const result = companyService.requestHandover({
          botId: body?.botId,
          taskId: body?.taskId || null,
          reason: body?.reason || 'login',
          targetUrl: body?.targetUrl || null,
          summary: body?.summary || '',
          provenance: body?.provenance || 'world-local',
        });
        broadcast('company', { kind: 'handover_requested', botId: result.handover.botId, handoverId: result.handover.id });
        work.publishHandoverRequested({
          handoverId: result.handover.id,
          botId: result.handover.botId || null,
          taskId: result.handover.taskId || null,
          reason: result.handover.reason || 'login',
          summary: result.handover.summary || '',
        });
        sendJson(res, 201, { ...result, handovers: companyService.listHandovers({ activeOnly: true, limit: 40 }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid handover request' });
      }
      return true;
    }

    const handoverRelMatch = pathname.match(/^\/api\/work\/handovers\/([^/]+)\/release$/);
    if (handoverRelMatch && method === 'POST') {
      ctx.touchUserActivity();
      const handoverId = decodeURIComponent(handoverRelMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      const result = companyService.releaseHandover(handoverId, {
        actorId: body?.actorId || 'user',
        note: body?.note || null,
      });
      if (!result.ok) {
        const status = result.code === 'HANDOVER_NOT_FOUND' ? 404 : result.code === 'RELEASE_FORBIDDEN' ? 403 : 400;
        sendJson(res, status, result);
        return true;
      }
      broadcast('company', { kind: 'handover_released', handoverId });
      work.publishHandoverReleased({
        handoverId,
        botId: result.handover?.botId || null,
        taskId: result.handover?.taskId || null,
        actorId: body?.actorId || 'user',
        note: body?.note || '',
      });
      sendJson(res, 200, { ...result, handovers: companyService.listHandovers({ activeOnly: true, limit: 40 }) });
      return true;
    }

    if (pathname === '/api/work/whiteboard' && method === 'GET') {
      const zoneId = parsedUrl.searchParams.get('zoneId') || null;
      const limit = Number(parsedUrl.searchParams.get('limit') || 50);
      sendJson(res, 200, { ok: true, notes: focusWhiteboard.listNotes({ zoneId, limit }) });
      return true;
    }

    if (pathname === '/api/work/whiteboard' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = focusWhiteboard.addNote({
        authorId: body?.authorId || 'user',
        authorName: body?.authorName || 'User',
        zoneId: body?.zoneId || 'craft',
        color: body?.color || 'amber',
        text: body?.text || '',
        pinned: body?.pinned !== false,
      });
      if (!result.ok) {
        sendJson(res, result.statusCode || 400, result);
        return true;
      }
      broadcast('work_whiteboard', { action: 'added', note: result.note });
      sendJson(res, 201, { ...result, notes: focusWhiteboard.listNotes({ limit: 50 }) });
      return true;
    }

    if (pathname === '/api/work/whiteboard/migrate' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = focusWhiteboard.migrateLegacyNotes(body?.notes || []);
      if (!result.alreadyMigrated && result.importedCount > 0) {
        broadcast('work_whiteboard', { action: 'migrated', importedCount: result.importedCount });
      }
      sendJson(res, 200, result);
      return true;
    }

    const wbDelMatch = pathname.match(/^\/api\/work\/whiteboard\/([^/]+)$/);
    if (wbDelMatch && method === 'DELETE') {
      ctx.touchUserActivity();
      const id = decodeURIComponent(wbDelMatch[1]);
      const result = focusWhiteboard.deleteNote(id);
      if (!result.ok) {
        sendJson(res, result.statusCode || 404, result);
        return true;
      }
      broadcast('work_whiteboard', { action: 'deleted', deletedId: id });
      sendJson(res, 200, { ...result, notes: focusWhiteboard.listNotes({ limit: 50 }) });
      return true;
    }

    if (pathname === '/api/work/focus/report' && method === 'GET') {
      const days = Number(parsedUrl.searchParams.get('days') || 14);
      const limit = Number(parsedUrl.searchParams.get('limit') || 20);
      const actorId = parsedUrl.searchParams.get('actorId') || null;
      sendJson(res, 200, { ok: true, report: focusWhiteboard.getFocusReport({ days, limit, actorId }) });
      return true;
    }

    if (pathname === '/api/work/focus/sessions' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = focusWhiteboard.recordFocusSession({
        actorId: body?.actorId || 'user',
        title: body?.title || 'Co-Work Focus',
        plannedMinutes: body?.plannedMinutes ?? 25,
        completedMinutes: body?.completedMinutes,
        status: body?.status || 'completed',
        notes: body?.notes ?? null,
        startedAt: body?.startedAt ?? null,
        completedAt: body?.completedAt ?? null,
      });
      broadcast('work_focus', { action: 'recorded', session: result.session, report: result.report });
      sendJson(res, 201, result);
      return true;
    }

    // Action Deck (Work-only surface, strictly isolated from Play/Doll persona)
    if (pathname === '/api/work/deck' && method === 'GET') {
      if (!ctx.brainBridge || typeof ctx.brainBridge.listWorkDeck !== 'function') {
        sendJson(res, 200, { ok: true, available: false, reason: 'bridge_unavailable', actions: [], sequences: [] });
        return true;
      }
      const deckData = await ctx.brainBridge.listWorkDeck();
      sendJson(res, 200, { ok: true, ...deckData });
      return true;
    }

    const deckActionRunMatch = pathname.match(/^\/api\/work\/deck\/actions\/([^/]+)\/run$/);
    if (deckActionRunMatch && method === 'POST') {
      ctx.touchUserActivity();
      if (!ctx.brainBridge || typeof ctx.brainBridge.invokeWorkDeckAction !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Brain Action Deck bridge unavailable' });
        return true;
      }
      const actionId = decodeURIComponent(deckActionRunMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      const result = await ctx.brainBridge.invokeWorkDeckAction(actionId, {
        expectedRevision: typeof body?.expectedRevision === 'number' ? body.expectedRevision : undefined,
        clientIdempotencyKey: typeof body?.clientIdempotencyKey === 'string' ? body.clientIdempotencyKey : undefined,
      });
      if (!result.ok) {
        sendJson(res, result.statusCode || 502, result);
        return true;
      }
      broadcast('work_deck', { kind: 'action_invoked', actionId, invocation: result.invocation || null });
      sendJson(res, result.statusCode || 200, result);
      return true;
    }

    const deckSeqRunMatch = pathname.match(/^\/api\/work\/deck\/sequences\/([^/]+)\/run$/);
    if (deckSeqRunMatch && method === 'POST') {
      ctx.touchUserActivity();
      if (!ctx.brainBridge || typeof ctx.brainBridge.runWorkDeckSequence !== 'function') {
        sendJson(res, 503, { ok: false, error: 'Brain Action Deck bridge unavailable' });
        return true;
      }
      const sequenceId = decodeURIComponent(deckSeqRunMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      const result = await ctx.brainBridge.runWorkDeckSequence(sequenceId, {
        expectedRevision: typeof body?.expectedRevision === 'number' ? body.expectedRevision : undefined,
        clientIdempotencyKey: typeof body?.clientIdempotencyKey === 'string' ? body.clientIdempotencyKey : undefined,
      });
      if (!result.ok) {
        sendJson(res, result.statusCode || 502, result);
        return true;
      }
      broadcast('work_deck', { kind: 'sequence_run', sequenceId, run: result.run || null });
      sendJson(res, result.statusCode || 200, result);
      return true;
    }

    return false;
  };
}
