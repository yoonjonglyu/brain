// apps/api/src/routes/deck-routes.ts
// Local HTTP API routes for Brain Action Deck (/v1/deck/*) — zero-LLM direct execution & management.

import http from 'http';
import url from 'url';
import {
  defaultActionDeck,
  findAppsAsync,
  isLaunchAppTargetAllowed,
  type ActionDeckService,
  type DeckErrorCode,
  type DeckPrincipal,
  type DeckRole,
  type DeckTransport,
} from 'ryuis-brain/runtime';
import { parseJsonBody, sendJson } from '../middleware/http-utils.js';

export interface DeckRouteOptions {
  actionDeck?: ActionDeckService;
  findApps?: (query: string, limit?: number) => Promise<{ apps: Array<{ name: string; executablePath: string; source: string }> }>;
}

const LOCAL_OWNER_PRINCIPAL: DeckPrincipal = {
  actorId: 'local-owner',
  ownerId: 'local-owner',
  role: 'owner',
  transport: 'local-api',
};

export function mapDeckErrorToHttpStatus(errorCode: DeckErrorCode): number {
  switch (errorCode) {
    case 'ACTION_NOT_FOUND':
    case 'HANDLER_NOT_FOUND':
      return 404;
    case 'ACTOR_UNBOUND':
    case 'PERMISSION_DENIED':
    case 'TICKET_INVALID':
    case 'TICKET_EXPIRED':
    case 'TICKET_REVOKED':
    case 'TICKET_CONTEXT_MISMATCH':
      return 403;
    case 'REVISION_CONFLICT':
    case 'IDEMPOTENCY_CONFLICT':
    case 'ACTION_ID_REUSE_FORBIDDEN':
    case 'RESOURCE_BUSY':
    case 'OUTCOME_UNKNOWN':
    case 'INVALID_STATE_TRANSITION':
    case 'ACTION_DISABLED':
    case 'ACTION_REVOKED':
    case 'ACTION_DRAFT':
      return 409;
    case 'INVALID_INPUT':
    case 'HANDLER_UNSUPPORTED':
      return 422;
    default:
      return 400;
  }
}

function sendDeckError(res: http.ServerResponse, errorCode: DeckErrorCode, message: string, extra?: Record<string, unknown>): void {
  sendJson(res, mapDeckErrorToHttpStatus(errorCode), {
    ok: false,
    errorCode,
    message,
    ...(extra || {}),
  });
}

export async function handleDeckRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery,
  options: DeckRouteOptions = {}
): Promise<boolean> {
  if (!pathname.startsWith('/v1/deck')) return false;

  const deck = options.actionDeck || defaultActionDeck;
  const principal = LOCAL_OWNER_PRINCIPAL;

  // GET /v1/deck/handlers
  if (pathname === '/v1/deck/handlers' && method === 'GET') {
    sendJson(res, 200, { ok: true, handlers: deck.listHandlers() });
    return true;
  }

  // GET /v1/deck/apps — safe installed app suggestions for beginner-friendly Action Deck UI
  if (pathname === '/v1/deck/apps' && method === 'GET') {
    const query = typeof parsedUrl.query?.q === 'string' ? parsedUrl.query.q.trim() : '';
    const rawLimit = Number(parsedUrl.query?.limit ?? 15);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(25, Math.floor(rawLimit))) : 15;
    const lookup = options.findApps || findAppsAsync;
    const found = await lookup(query, limit);
    const rawApps: Array<{ name?: unknown; executablePath?: unknown; source?: unknown }> = Array.isArray(found?.apps) ? found.apps : [];
    const safeApps = rawApps
      .filter((app): app is { name: string; executablePath: string; source: string } =>
        Boolean(app) && typeof app.name === 'string' && typeof app.executablePath === 'string'
      )
      .filter((app) => isLaunchAppTargetAllowed(app.name) && isLaunchAppTargetAllowed(app.executablePath))
      .slice(0, limit)
      .map((app) => ({
        name: app.name,
        executablePath: app.executablePath,
        source: app.source,
      }));
    sendJson(res, 200, { ok: true, apps: safeApps });
    return true;
  }

  // GET /v1/deck/actions
  if (pathname === '/v1/deck/actions' && method === 'GET') {
    const includeRevoked = parsedUrl.query?.includeRevoked === '1' || parsedUrl.query?.includeRevoked === 'true';
    const result = deck.listActions(principal, { includeRevoked });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, actions: result.data });
    return true;
  }

  // POST /v1/deck/action-drafts/assist (read-only proposal + diff preview, zero DB mutations)
  if (pathname === '/v1/deck/action-drafts/assist' && method === 'POST') {
    const body = await parseJsonBody(req);
    const prompt = String(body?.prompt || '').trim();
    if (!prompt) {
      sendDeckError(res, 'INVALID_INPUT', 'prompt is required.');
      return true;
    }
    const preferredExecutionKind =
      body?.preferredExecutionKind === 'direct' ||
      body?.preferredExecutionKind === 'model' ||
      body?.preferredExecutionKind === 'agent'
        ? body.preferredExecutionKind
        : undefined;
    const result = await deck.assistActionDraft(principal, {
      prompt,
      targetActionId: typeof body?.targetActionId === 'string' && body.targetActionId.trim() ? body.targetActionId.trim() : undefined,
      preferredExecutionKind,
    });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, ...result.data });
    return true;
  }

  // POST /v1/deck/actions
  if (pathname === '/v1/deck/actions' && method === 'POST') {
    const body = await parseJsonBody(req);
    const slug = String(body?.slug || '').trim();
    const handlerId = String(body?.handlerId || '').trim();
    if (!slug || !handlerId) {
      sendDeckError(res, 'INVALID_INPUT', 'slug and handlerId are required.');
      return true;
    }
    const executionKind =
      body?.executionKind === 'direct' || body?.executionKind === 'model' || body?.executionKind === 'agent'
        ? body.executionKind
        : undefined;
    const result = deck.registerAction(principal, {
      id: typeof body?.id === 'string' ? body.id : undefined,
      slug,
      handlerId,
      ...(executionKind ? { executionKind } : {}),
      display: body?.display && typeof body.display === 'object' ? body.display : { label: slug },
      input: body?.input && typeof body.input === 'object' ? body.input : undefined,
      workspaceId: typeof body?.workspaceId === 'string' ? body.workspaceId : undefined,
      resourceKeys: Array.isArray(body?.resourceKeys) ? body.resourceKeys.map(String) : undefined,
      accessPolicyId: typeof body?.accessPolicyId === 'string' ? body.accessPolicyId : undefined,
      approvalMode: body?.approvalMode === 'always_confirm' ? 'always_confirm' : 'policy',
      timeoutMs: typeof body?.timeoutMs === 'number' ? body.timeoutMs : undefined,
      enableImmediately: Boolean(body?.enableImmediately),
    });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 201, { ok: true, action: result.data });
    return true;
  }

  // POST /v1/deck/actions/:id/invocations
  const invokeMatch = pathname.match(/^\/v1\/deck\/actions\/([^/]+)\/invocations$/);
  if (invokeMatch && method === 'POST') {
    const actionId = decodeURIComponent(invokeMatch[1]);
    const body = await parseJsonBody(req);
    const result = await deck.invoke(principal, {
      actionId,
      revision: typeof body?.revision === 'number' ? body.revision : undefined,
      clientIdempotencyKey:
        typeof body?.clientIdempotencyKey === 'string' && body.clientIdempotencyKey.trim()
          ? body.clientIdempotencyKey.trim()
          : undefined,
      input: body?.input && typeof body.input === 'object' ? body.input : undefined,
    });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message, result.existing ? { existing: result.existing } : undefined);
      return true;
    }
    const status = result.data.status === 'awaiting_approval' || result.data.status === 'queued' ? 202 : 200;
    sendJson(res, status, { ok: true, invocation: result.data });
    return true;
  }

  // GET / PATCH / DELETE /v1/deck/actions/:id
  const actionMatch = pathname.match(/^\/v1\/deck\/actions\/([^/]+)$/);
  if (actionMatch) {
    const actionId = decodeURIComponent(actionMatch[1]);

    if (method === 'GET') {
      const result = deck.getAction(principal, actionId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, action: result.data });
      return true;
    }

    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      if (body?.state === 'enabled' || body?.state === 'disabled' || body?.state === 'revoked') {
        const stateRes = deck.setActionState(principal, actionId, body.state);
        if (!stateRes.ok) {
          sendDeckError(res, stateRes.errorCode, stateRes.message);
          return true;
        }
        sendJson(res, 200, { ok: true, action: stateRes.data });
        return true;
      }
      if (typeof body?.expectedRevision !== 'number') {
        sendDeckError(res, 'INVALID_INPUT', 'expectedRevision (number) or state (enabled|disabled|revoked) is required.');
        return true;
      }
      const updateRes = deck.updateAction(principal, actionId, body.expectedRevision, {
        display: body?.display,
        handlerId: typeof body?.handlerId === 'string' ? body.handlerId : undefined,
        input: body?.input,
        workspaceId: typeof body?.workspaceId === 'string' ? body.workspaceId : undefined,
        resourceKeys: Array.isArray(body?.resourceKeys) ? body.resourceKeys.map(String) : undefined,
        accessPolicyId: typeof body?.accessPolicyId === 'string' ? body.accessPolicyId : undefined,
        approvalMode:
          body?.approvalMode === 'always_confirm' || body?.approvalMode === 'policy' ? body.approvalMode : undefined,
        timeoutMs: typeof body?.timeoutMs === 'number' ? body.timeoutMs : undefined,
      });
      if (!updateRes.ok) {
        sendDeckError(res, updateRes.errorCode, updateRes.message);
        return true;
      }
      sendJson(res, 200, { ok: true, action: updateRes.data });
      return true;
    }

    if (method === 'DELETE') {
      const revokeRes = deck.setActionState(principal, actionId, 'revoked');
      if (!revokeRes.ok) {
        sendDeckError(res, revokeRes.errorCode, revokeRes.message);
        return true;
      }
      sendJson(res, 200, { ok: true, action: revokeRes.data });
      return true;
    }
  }

  // GET /v1/deck/invocations
  if (pathname === '/v1/deck/invocations' && method === 'GET') {
    const limitRaw = Number(parsedUrl.query?.limit ?? 30);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : 30;
    const actionId = typeof parsedUrl.query?.actionId === 'string' ? parsedUrl.query.actionId : undefined;
    const result = deck.listInvocations(principal, { actionId, limit });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, invocations: result.data });
    return true;
  }

  // POST /v1/deck/invocations/:id/{approve|reject|cancel|reconcile}
  const invOpMatch = pathname.match(/^\/v1\/deck\/invocations\/([^/]+)\/(approve|reject|cancel|reconcile)$/);
  if (invOpMatch && method === 'POST') {
    const invocationId = decodeURIComponent(invOpMatch[1]);
    const op = invOpMatch[2];
    const body = await parseJsonBody(req);

    if (op === 'approve') {
      const result = await deck.approveInvocation(principal, invocationId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message, result.existing ? { existing: result.existing } : undefined);
        return true;
      }
      sendJson(res, 200, { ok: true, invocation: result.data });
      return true;
    }

    if (op === 'reject') {
      const result = deck.rejectInvocation(principal, invocationId, typeof body?.reason === 'string' ? body.reason : undefined);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, invocation: result.data });
      return true;
    }

    if (op === 'cancel') {
      const result = deck.cancelInvocation(principal, invocationId, typeof body?.reason === 'string' ? body.reason : undefined);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, invocation: result.data });
      return true;
    }

    if (op === 'reconcile') {
      const finalStatus = body?.finalStatus;
      if (finalStatus !== 'succeeded' && finalStatus !== 'failed' && finalStatus !== 'cancelled') {
        sendDeckError(res, 'INVALID_INPUT', "finalStatus must be 'succeeded', 'failed', or 'cancelled'.");
        return true;
      }
      const result = deck.reconcileInvocation(
        principal,
        invocationId,
        finalStatus,
        typeof body?.note === 'string' ? body.note : undefined
      );
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, invocation: result.data });
      return true;
    }
  }

  // GET /v1/deck/invocations/:id
  const invMatch = pathname.match(/^\/v1\/deck\/invocations\/([^/]+)$/);
  if (invMatch && method === 'GET') {
    const invocationId = decodeURIComponent(invMatch[1]);
    const result = deck.getInvocation(principal, invocationId);
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, invocation: result.data });
    return true;
  }

  // GET / POST /v1/deck/bindings
  if (pathname === '/v1/deck/bindings' && method === 'GET') {
    const includeDisabled = parsedUrl.query?.includeDisabled === '1' || parsedUrl.query?.includeDisabled === 'true';
    const result = deck.listBindings(principal, { includeDisabled });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, bindings: result.data });
    return true;
  }

  if (pathname === '/v1/deck/bindings' && method === 'POST') {
    const body = await parseJsonBody(req);
    const validTransports = new Set<DeckTransport>(['telegram', 'slack', 'discord', 'cockpit', 'yongyeon']);
    const transport = String(body?.transport || '').trim().toLowerCase() as DeckTransport;
    const actorId = String(body?.actorId || '').trim();
    if (!validTransports.has(transport) || !actorId) {
      sendDeckError(res, 'INVALID_INPUT', 'Valid transport (telegram|slack|discord|cockpit|yongyeon) and actorId are required.');
      return true;
    }
    const rawRole = String(body?.allowedRole || 'operator').trim().toLowerCase();
    const allowedRole: DeckRole = rawRole === 'viewer' || rawRole === 'operator' || rawRole === 'admin' ? rawRole : 'operator';
    const result = deck.bindActor(principal, {
      actorId,
      transport,
      allowedRole,
      ...(typeof body?.channelId === 'string' && body.channelId.trim() ? { channelId: body.channelId.trim() } : {}),
      ...(typeof body?.threadId === 'string' && body.threadId.trim() ? { threadId: body.threadId.trim() } : {}),
      ...(typeof body?.actionId === 'string' && body.actionId.trim() ? { actionId: body.actionId.trim() } : {}),
    });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 201, { ok: true, binding: result.data });
    return true;
  }

  // GET /v1/deck/profiles
  if (pathname === '/v1/deck/profiles' && method === 'GET') {
    const result = deck.listProfiles(principal);
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, profiles: result.data });
    return true;
  }

  // GET / PUT / DELETE /v1/deck/profiles/:id
  const profileMatch = pathname.match(/^\/v1\/deck\/profiles\/([^/]+)$/);
  if (profileMatch) {
    const profileId = decodeURIComponent(profileMatch[1]);
    if (method === 'GET') {
      const result = deck.getProfile(principal, profileId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, profile: result.data });
      return true;
    }
    if (method === 'PUT') {
      const body = await parseJsonBody(req);
      const label = String(body?.label || '').trim();
      const tiles = Array.isArray(body?.tiles) ? body.tiles : null;
      if (!label || !tiles) {
        sendDeckError(res, 'INVALID_INPUT', 'label (string) and tiles (array) are required.');
        return true;
      }
      const result = deck.saveProfile(principal, {
        id: profileId,
        label,
        expectedRevision: typeof body?.expectedRevision === 'number' ? body.expectedRevision : undefined,
        tiles,
      });
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, profile: result.data });
      return true;
    }
    if (method === 'DELETE') {
      const result = deck.deleteProfile(principal, profileId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, ...result.data });
      return true;
    }
  }

  // GET /v1/deck/sequences
  if (pathname === '/v1/deck/sequences' && method === 'GET') {
    const result = deck.listSequences(principal);
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, sequences: result.data });
    return true;
  }

  // POST /v1/deck/sequences/:id/runs
  const seqRunMatch = pathname.match(/^\/v1\/deck\/sequences\/([^/]+)\/runs$/);
  if (seqRunMatch && method === 'POST') {
    const sequenceId = decodeURIComponent(seqRunMatch[1]);
    const body = await parseJsonBody(req);
    const result = await deck.runSequence(principal, sequenceId, {
      expectedRevision: typeof body?.expectedRevision === 'number' ? body.expectedRevision : undefined,
      clientIdempotencyKey: typeof body?.clientIdempotencyKey === 'string' ? body.clientIdempotencyKey : undefined,
      eventKey: typeof body?.eventKey === 'string' ? body.eventKey : undefined,
    });
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    const statusCode = result.data.status === 'paused_for_approval' ? 202 : 200;
    sendJson(res, statusCode, { ok: true, run: result.data });
    return true;
  }

  // GET / PUT / DELETE /v1/deck/sequences/:id
  const seqMatch = pathname.match(/^\/v1\/deck\/sequences\/([^/]+)$/);
  if (seqMatch) {
    const sequenceId = decodeURIComponent(seqMatch[1]);
    if (method === 'GET') {
      const result = deck.getSequence(principal, sequenceId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, sequence: result.data });
      return true;
    }
    if (method === 'PUT') {
      const body = await parseJsonBody(req);
      const label = String(body?.label || '').trim();
      const steps = Array.isArray(body?.steps) ? body.steps : null;
      if (!label || !steps) {
        sendDeckError(res, 'INVALID_INPUT', 'label (string) and steps (array) are required.');
        return true;
      }
      const result = deck.saveSequence(principal, {
        id: sequenceId,
        label,
        description: typeof body?.description === 'string' ? body.description : undefined,
        expectedRevision: typeof body?.expectedRevision === 'number' ? body.expectedRevision : undefined,
        steps,
      });
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, sequence: result.data });
      return true;
    }
    if (method === 'DELETE') {
      const result = deck.deleteSequence(principal, sequenceId);
      if (!result.ok) {
        sendDeckError(res, result.errorCode, result.message);
        return true;
      }
      sendJson(res, 200, { ok: true, ...result.data });
      return true;
    }
  }

  // GET /v1/deck/events — real-time SSE status stream with initial snapshot
  if (pathname === '/v1/deck/events' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (eventName: string, payload: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };

    const actionsRes = deck.listActions(principal);
    const profilesRes = deck.listProfiles(principal);
    const sequencesRes = deck.listSequences(principal);
    const invsRes = deck.listInvocations(principal, { limit: 30 });
    writeEvent('snapshot', {
      type: 'snapshot',
      timestamp: new Date().toISOString(),
      actions: actionsRes.ok ? actionsRes.data : [],
      profiles: profilesRes.ok ? profilesRes.data : [],
      sequences: sequencesRes.ok ? sequencesRes.data : [],
      invocations: invsRes.ok ? invsRes.data : [],
    });

    const unsubscribe = deck.subscribeEvents((ev) => {
      writeEvent(ev.type, ev);
    });

    const keepAlive = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(': keepalive\n\n');
      } catch {}
    }, 15_000);
    if (typeof keepAlive.unref === 'function') {
      keepAlive.unref();
    }

    const cleanup = () => {
      unsubscribe();
      clearInterval(keepAlive);
    };
    req.on?.('close', cleanup);
    res.on?.('close', cleanup);
    return true;
  }

  // DELETE /v1/deck/bindings/:id
  const bindMatch = pathname.match(/^\/v1\/deck\/bindings\/([^/]+)$/);
  if (bindMatch && method === 'DELETE') {
    const bindingId = decodeURIComponent(bindMatch[1]);
    const result = deck.revokeBinding(principal, bindingId);
    if (!result.ok) {
      sendDeckError(res, result.errorCode, result.message);
      return true;
    }
    sendJson(res, 200, { ok: true, ...result.data });
    return true;
  }

  return false;
}
