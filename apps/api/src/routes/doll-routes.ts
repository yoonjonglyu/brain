// src/server/routes/doll-routes.ts
// REST API for Single-Harness Doll Identity, Drives, Heartbeat, Evolution & Switchable Channel (/v1/dolls/*)

import fs from 'fs';
import http from 'http';
import path from 'path';
import url from 'url';
import {
  buildLiveCompanionInstruction,
  buildMemoryDrawerSnapshot,
  dollManager,
  getCompanionConfig,
  updateCompanionConfig,
  VALID_SANCTUARY_EVENTS,
} from 'ryuis-brain/runtime';
import type { BeliefCategory, DollExpressionState,
  DollInteractionDensity,
  DollSanctuaryEvent,
  DriveId, } from 'ryuis-brain/runtime';
import { globalEventBus } from 'ryuis-brain/runtime';
import type { DollActivityPayload } from 'ryuis-brain/runtime';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

const VALID_BELIEF_CATEGORIES: ReadonlySet<string> = new Set([
  'value',
  'interest',
  'habit',
  'opinion',
]);

const VALID_INTERACTION_DENSITIES: ReadonlySet<DollInteractionDensity> = new Set([
  'quiet',
  'milestone',
  'expressive',
]);

function emitDollActivity(payload: Omit<DollActivityPayload, 'timestamp'>): void {
  globalEventBus.emit<DollActivityPayload>('doll:activity', {
    ...payload,
    timestamp: new Date().toISOString(),
  });
}

export async function handleDollRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/dolls')) {
    return false;
  }

  // GET /v1/dolls/status
  if (pathname === '/v1/dolls/status' && method === 'GET') {
    const snap = dollManager.getStatusSnapshot();
    sendJson(res, 200, { success: true, ...snap });
    return true;
  }

  // POST /v1/dolls/intentions/cancel
  if (pathname === '/v1/dolls/intentions/cancel' && method === 'POST') {
    const body = await parseJsonBody(req);
    const snap = dollManager.getStatusSnapshot();
    const goal = snap.intentions.find(i => i.id === body?.id && (i.status === 'active' || i.status === 'blocked'));
    if (!goal) { sendJson(res, 404, { success: false, error: 'Open intention not found.' }); return true; }
    const intention = dollManager.store.saveIntention({ ...goal, status: 'cancelled',
      updatedAt: new Date().toISOString(), nextEligibleAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString() });
    sendJson(res, 200, { success: true, intention });
    return true;
  }

  // GET /v1/dolls/stickers
  if (pathname === '/v1/dolls/stickers' && method === 'GET') {
    const requestedId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : undefined;
    const manifest = dollManager.getStickerManifest(requestedId);
    const snap = dollManager.getStatusSnapshot(requestedId);
    sendJson(res, 200, {
      success: true,
      manifest,
      interactionDensity: snap.genome?.channel?.interactionDensity || 'expressive',
      sendStickers: snap.genome?.channel?.sendStickers !== false,
    });
    return true;
  }

  // GET /v1/dolls/stickers/file/:dollId/:filename
  if (pathname.startsWith('/v1/dolls/stickers/file/') && method === 'GET') {
    const relParts = pathname.slice('/v1/dolls/stickers/file/'.length).split('/').filter(Boolean);
    const dollId = decodeURIComponent(relParts[0] || 'aria');
    const filename = path.basename(decodeURIComponent(relParts[1] || 'idle.png'));
    const ext = path.extname(filename).toLowerCase();
    const state = (path.basename(filename, ext) || 'idle') as DollExpressionState;
    const fmt: 'webp' | 'png' = ext === '.webp' ? 'webp' : 'png';
    const resolved = dollManager.resolveStickerAsset(state, fmt, dollId);
    if (!resolved || !fs.existsSync(resolved.filePath)) {
      sendJson(res, 404, { success: false, error: 'Sticker asset not found.' });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': fmt === 'webp' ? 'image/webp' : 'image/png',
      'Cache-Control': 'public, max-age=300',
    });
    fs.createReadStream(resolved.filePath).pipe(res);
    return true;
  }

  // GET /v1/dolls/export
  if (pathname === '/v1/dolls/export' && method === 'GET') {
    const rawDollId = _parsedUrl.query?.dollId;
    const dollId = typeof rawDollId === 'string' && rawDollId.trim() ? rawDollId.trim() : undefined;
    const markdown = dollManager.exportMarkdown(dollId);
    sendJson(res, 200, { success: true, markdown });
    return true;
  }

  // POST /v1/dolls/init
  if (pathname === '/v1/dolls/init' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    const genome = dollManager.initDefaultDoll({
      id: body?.id,
      name: body?.name,
      archetype: body?.archetype,
      voiceStyle: body?.voiceStyle,
      userRelation: body?.userRelation,
    });
    emitDollActivity({
      dollId: genome.id,
      event: 'initialized',
      version: genome.version,
      summary: `Initialized Doll ${genome.anchor.name}`,
    });
    sendJson(res, 201, { success: true, genome });
    return true;
  }

  // POST /v1/dolls/toggle
  if (pathname === '/v1/dolls/toggle' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    const nextEnabled = typeof body?.enabled === 'boolean' ? body.enabled : !snap.mounted;
    const mountRes = nextEnabled ? dollManager.store.mountDoll(snap.genome.id) : null;
    const mountState = nextEnabled
      ? mountRes?.mountState || dollManager.store.getMountState()
      : dollManager.store.unmountDoll();
    const updated = nextEnabled ? mountRes?.genome || dollManager.store.getDoll(snap.genome.id) : dollManager.store.getDoll(snap.genome.id);
    emitDollActivity({
      dollId: snap.genome.id,
      event: 'toggled',
      version: updated?.version,
      summary: `${nextEnabled ? 'Mounted' : 'Unmounted'} Doll ${snap.genome.anchor.name}`,
    });
    sendJson(res, 200, { success: true, genome: updated, mountState });
    return true;
  }

  // POST /v1/dolls/outbox/reconcile
  if (pathname === '/v1/dolls/outbox/reconcile' && method === 'POST') {
    const body = await parseJsonBody(req);
    const operationKey = typeof body?.operationKey === 'string' ? body.operationKey.trim() : '';
    const status = body?.status;
    if (!operationKey || (status !== 'confirmed' && status !== 'definitively_rejected')) {
      sendJson(res, 400, {
        success: false,
        error: 'operationKey and status ("confirmed" | "definitively_rejected") are required.',
      });
      return true;
    }
    const result = dollManager.store.reconcileOutbox(operationKey, status, {
      providerMessageId: typeof body?.providerMessageId === 'string' ? body.providerMessageId : null,
      errorDetail: typeof body?.detail === 'string' ? body.detail : null,
    });
    if (!result.entry) {
      sendJson(res, 404, { success: false, error: 'Outbox entry not found.' });
      return true;
    }
    sendJson(res, 200, { success: true, ...result });
    return true;
  }

  // PATCH /v1/dolls/drives/:id
  const driveMatch = pathname.match(/^\/v1\/dolls\/drives\/([^/]+)$/);
  if (driveMatch && method === 'PATCH') {
    const driveId = decodeURIComponent(driveMatch[1]) as DriveId;
    const body = await parseJsonBody(req);
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    try {
      const updated = dollManager.updateDriveConfig(snap.genome.id, driveId, {
        enabled: body?.enabled,
        weight: body?.weight,
      });
      emitDollActivity({
        dollId: snap.genome.id,
        event: 'drive_updated',
        driveId,
        version: updated.version,
        summary: `Updated drive ${driveId}`,
      });
      sendJson(res, 200, { success: true, genome: updated });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err.message });
    }
    return true;
  }

  // POST /v1/dolls/beliefs
  if (pathname === '/v1/dolls/beliefs' && method === 'POST') {
    const body = await parseJsonBody(req);
    const category = typeof body?.category === 'string' ? body.category.trim() : '';
    const statement = typeof body?.statement === 'string' ? body.statement.trim() : '';
    if (!VALID_BELIEF_CATEGORIES.has(category) || !statement) {
      sendJson(res, 400, {
        success: false,
        error: 'Valid category (value|interest|habit|opinion) and statement are required.',
      });
      return true;
    }
    try {
      const belief = dollManager.recordBeliefEvidence(category as BeliefCategory, statement, body?.dollId, typeof body?.sourceId === 'string' ? body.sourceId : undefined);
      emitDollActivity({
        dollId: belief.dollId,
        event: 'belief_recorded',
        summary: `Recorded belief evidence (${belief.category}): ${belief.statement.slice(0, 80)}`,
      });
      sendJson(res, 201, { success: true, belief });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err.message });
    }
    return true;
  }

  // POST /v1/dolls/anchor/approve
  if (pathname === '/v1/dolls/anchor/approve' && method === 'POST') {
    const body = await parseJsonBody(req);
    const proposalId = typeof body?.proposalId === 'string' ? body.proposalId.trim() : '';
    if (!proposalId) {
      sendJson(res, 400, { success: false, error: 'proposalId is required.' });
      return true;
    }
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    const result = dollManager.evolution.approveAnchorPrinciple(snap.genome.id, proposalId, 'web-hitl');
    sendJson(res, result.success ? 200 : 404, result);
    return true;
  }

  // GET /v1/dolls/autonomy
  if (pathname === '/v1/dolls/autonomy' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' && _parsedUrl.query.dollId.trim()
      ? _parsedUrl.query.dollId.trim()
      : undefined;
    const snap = dollManager.getStatusSnapshot(dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    sendJson(res, 200, { success: true, dollId: snap.genome.id, autonomy: snap.genome.autonomy });
    return true;
  }

  // PUT|POST /v1/dolls/autonomy
  if (pathname === '/v1/dolls/autonomy' && (method === 'PUT' || method === 'POST')) {
    try {
      const body = await parseJsonBody(req);
      const updated = dollManager.updateAutonomyPolicy(body || {}, typeof body?.dollId === 'string' ? body.dollId : undefined);
      sendJson(res, 200, { success: true, dollId: updated.id, autonomy: updated.autonomy });
    } catch (err: any) {
      const msg = err?.message || 'Invalid autonomy policy patch.';
      sendJson(res, /No Doll initialized/i.test(msg) ? 404 : 400, { success: false, error: msg });
    }
    return true;
  }

  // POST /v1/dolls/heartbeat
  if (pathname === '/v1/dolls/heartbeat' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    const reqLocale = body?.locale === 'ko' || body?.locale === 'en' ? body.locale : undefined;
    const result = await dollManager.tickHeartbeatIfDueAsync({
      force: body?.force !== false,
      dryRun: body?.dryRun === true,
      ...(reqLocale ? { locale: reqLocale } : {}),
    });
    sendJson(res, 200, { success: true, result });
    return true;
  }

  // POST /v1/dolls/evolve
  if (pathname === '/v1/dolls/evolve' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    try {
      const result = dollManager.runEvolutionCycle(body?.dollId, {
        force: body?.force === true,
        traitDeltas: body?.traitDeltas,
        reason: body?.reason,
      });
      sendJson(res, 200, { success: true, result });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err.message });
    }
    return true;
  }

  // POST /v1/dolls/rollback
  if (pathname === '/v1/dolls/rollback' && method === 'POST') {
    const body = await parseJsonBody(req);
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    const ver = Number(body?.version);
    if (!Number.isFinite(ver)) {
      sendJson(res, 400, { success: false, error: 'Valid snapshot version is required.' });
      return true;
    }
    const rb = dollManager.evolution.rollback(snap.genome.id, ver);
    sendJson(res, rb.success ? 200 : 404, rb);
    return true;
  }

  // POST /v1/dolls/channel
  if (pathname === '/v1/dolls/channel' && method === 'POST') {
    const body = await parseJsonBody(req);
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    if (body?.mode !== 'shared' && body?.mode !== 'dedicated') {
      sendJson(res, 400, { success: false, error: 'mode must be "shared" or "dedicated".' });
      return true;
    }
    try {
      const updated = dollManager.channelBridge.setChannelMode(snap.genome.id, body.mode, {
        botTokenEnvKey: body.botTokenEnvKey,
        allowedChatIds: body.allowedChatIds,
      });
      emitDollActivity({
        dollId: snap.genome.id,
        event: 'channel_updated',
        version: updated.version,
        summary: `Switched Doll channel mode to ${body.mode}`,
      });
      sendJson(res, 200, { success: true, genome: updated });
    } catch (err: any) {
      sendJson(res, 400, { success: false, code: err.code, error: err.message });
    }
    return true;
  }

  // POST /v1/dolls/interact — bounded sanctuary interaction ingestion from Yongyeon
  if (pathname === '/v1/dolls/interact' && method === 'POST') {
    const body = await parseJsonBody(req);
    const event = typeof body?.event === 'string' ? (body.event.trim() as DollSanctuaryEvent) : ('' as DollSanctuaryEvent);
    const sourceId = typeof body?.sourceId === 'string' ? body.sourceId.trim() : '';
    if (!VALID_SANCTUARY_EVENTS.has(event) || !sourceId || sourceId.length > 120) {
      sendJson(res, 400, {
        success: false,
        error: 'Valid sanctuary event and non-empty sourceId (<= 120 chars) are required.',
      });
      return true;
    }
    const rawSummary = typeof body?.summary === 'string' ? body.summary : undefined;
    const summary = rawSummary
      ? rawSummary
          .replace(/[\u0000-\u001f\u007f]+/g, ' ')
          .replace(/\b(Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,})\b/gi, '[REDACTED]')
          .trim()
          .slice(0, 220)
      : undefined;
    try {
      const result = dollManager.recordSanctuaryInteraction(
        { event, sourceId,
          summary,
          metadata: body?.metadata && typeof body.metadata === 'object' ? body.metadata : undefined,
        },
        { dollId: typeof body?.dollId === 'string' ? body.dollId : undefined }
      );
      if (result.applied) {
        emitDollActivity({
          dollId: result.dollId,
          event: 'sanctuary_interacted',
          activity: result.state.activity,
          mood: result.state.mood,
          summary: summary || `Sanctuary event: ${event}`,
        });
      }
      sendJson(res, 200, { success: true, ...result });
    } catch (err: any) {
      const isMissing = /no doll initialized/i.test(String(err?.message || ''));
      sendJson(res, isMissing ? 404 : 400, { success: false, error: err?.message || 'Interact failed' });
    }
    return true;
  }

  // POST /v1/dolls/interaction
  if (pathname === '/v1/dolls/interaction' && method === 'POST') {
    const body = await parseJsonBody(req);
    const snap = dollManager.getStatusSnapshot(body?.dollId);
    if (!snap.genome) {
      sendJson(res, 404, { success: false, error: 'No Doll initialized.' });
      return true;
    }
    const density = (body?.interactionDensity || snap.genome.channel?.interactionDensity || 'expressive') as DollInteractionDensity;
    if (!VALID_INTERACTION_DENSITIES.has(density)) {
      sendJson(res, 400, {
        success: false,
        error: 'interactionDensity must be "quiet", "milestone", or "expressive".',
      });
      return true;
    }
    try {
      const updated = dollManager.setInteractionDensity(density, {
        dollId: snap.genome.id,
        ...(typeof body?.sendStickers === 'boolean' ? { sendStickers: body.sendStickers } : {}),
        ...(typeof body?.stickerCooldownMs === 'number' ? { stickerCooldownMs: body.stickerCooldownMs } : {}),
      });
      sendJson(res, 200, { success: true, genome: updated });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err.message });
    }
    return true;
  }

  // ── Dolls R3/R5 local-admin metadata, shadow, connection health & budget routes ──
  if (pathname === '/v1/dolls/roles' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : undefined;
    const roles = dollManager.botRoles.listRoles(dollId ? { dollId } : undefined);
    sendJson(res, 200, { success: true, roles });
    return true;
  }

  if (pathname === '/v1/dolls/roles' && method === 'POST') {
    const body = await parseJsonBody(req);
    const resRole = dollManager.botRoles.createRole(body || {});
    if (!resRole.ok) {
      const code = resRole.code === 'DOLL_NOT_FOUND' ? 404 : resRole.code === 'PRINCIPLE_CONFLICT' ? 403 : 400;
      sendJson(res, code, { success: false, code: resRole.code, error: resRole.error });
      return true;
    }
    sendJson(res, 201, { success: true, role: resRole.data });
    return true;
  }

  if (pathname === '/v1/dolls/roles/shadow-evaluate' && method === 'POST') {
    const body = await parseJsonBody(req);
    const comparison = dollManager.botRoles.evaluateShadowRoute(
      body?.incoming || {},
      String(body?.legacySessionId || ''),
      {
        installationId: typeof body?.installationId === 'string' ? body.installationId : undefined,
        ownerAllowedTools: Array.isArray(body?.ownerAllowedTools) ? body.ownerAllowedTools : undefined,
        featureEnabled: typeof body?.featureEnabled === 'boolean' ? body.featureEnabled : undefined,
      }
    );
    sendJson(res, 200, { success: true, comparison });
    return true;
  }

  const rolePreviewMatch = pathname.match(/^\/v1\/dolls\/roles\/([^/]+)\/preview$/);
  if (rolePreviewMatch && method === 'POST') {
    const botId = decodeURIComponent(rolePreviewMatch[1]);
    const proj = dollManager.botRoles.projectRoleIdentity(botId, { preview: true });
    if (!proj.ok) {
      const code = proj.code === 'ROLE_NOT_FOUND' ? 404 : proj.code === 'DOLL_MOUNT_MISMATCH' ? 409 : 400;
      sendJson(res, code, { success: false, code: proj.code, error: proj.error });
      return true;
    }
    sendJson(res, 200, { success: true, projection: proj.data });
    return true;
  }

  const roleStatusMatch = pathname.match(/^\/v1\/dolls\/roles\/([^/]+)\/status$/);
  if (roleStatusMatch && method === 'POST') {
    const botId = decodeURIComponent(roleStatusMatch[1]);
    const body = await parseJsonBody(req);
    const resStatus = dollManager.botRoles.setRoleStatus(botId, body?.status);
    if (!resStatus.ok) {
      sendJson(res, resStatus.code === 'ROLE_NOT_FOUND' ? 404 : 400, { success: false, code: resStatus.code, error: resStatus.error });
      return true;
    }
    sendJson(res, 200, { success: true, role: resStatus.data });
    return true;
  }

  const roleMatch = pathname.match(/^\/v1\/dolls\/roles\/([^/]+)$/);
  if (roleMatch) {
    const botId = decodeURIComponent(roleMatch[1]);
    if (method === 'GET') {
      const role = dollManager.botRoles.getRole(botId);
      if (!role) {
        sendJson(res, 404, { success: false, error: `BotRole '${botId}' not found.` });
        return true;
      }
      sendJson(res, 200, { success: true, role });
      return true;
    }
    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      const updated = dollManager.botRoles.updateRole(botId, body || {});
      if (!updated.ok) {
        const code = updated.code === 'ROLE_NOT_FOUND' ? 404 : updated.code === 'PRINCIPLE_CONFLICT' ? 403 : 400;
        sendJson(res, code, { success: false, code: updated.code, error: updated.error });
        return true;
      }
      sendJson(res, 200, { success: true, role: updated.data });
      return true;
    }
  }

  if (pathname === '/v1/dolls/bindings' && method === 'GET') {
    const botId = typeof _parsedUrl.query?.botId === 'string' ? _parsedUrl.query.botId : undefined;
    const bindings = dollManager.botRoles.listBindings(botId ? { botId } : undefined);
    sendJson(res, 200, { success: true, bindings });
    return true;
  }

  if (pathname === '/v1/dolls/bindings' && method === 'POST') {
    const body = await parseJsonBody(req);
    const created = dollManager.botRoles.createBinding(body || {});
    if (!created.ok) {
      const code = created.code === 'DUPLICATE_CREDENTIAL_REF' ? 409 : created.code === 'RAW_SECRET_FORBIDDEN' ? 422 : 400;
      sendJson(res, code, { success: false, code: created.code, error: created.error });
      return true;
    }
    sendJson(res, 201, { success: true, binding: created.data });
    return true;
  }

  // GET /v1/dolls/connections/health (R5 per-connection health & backoff snapshot)
  if (pathname === '/v1/dolls/connections/health' && method === 'GET') {
    const connections = dollManager.botConnections.listConnectionHealth();
    sendJson(res, 200, { success: true, connections });
    return true;
  }

  // GET /v1/dolls/budgets (R5 global + per-role budget & unobserved cost snapshot)
  if (pathname === '/v1/dolls/budgets' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : dollManager.getMountedDoll()?.id;
    if (!dollId) {
      sendJson(res, 404, { success: false, error: 'No mounted Doll found.' });
      return true;
    }
    const usageDateKey = typeof _parsedUrl.query?.date === 'string' ? _parsedUrl.query.date : undefined;
    const snapshot = dollManager.botBudgets.getSnapshot(dollId, { usageDateKey });
    sendJson(res, 200, { success: true, snapshot });
    return true;
  }

  // PUT /v1/dolls/roles/:botId/budget (R5 per-role daily cap)
  const roleBudgetMatch = pathname.match(/^\/v1\/dolls\/roles\/([^/]+)\/budget$/);
  if (roleBudgetMatch && method === 'PUT') {
    const botId = decodeURIComponent(roleBudgetMatch[1]);
    const role = dollManager.botRoles.getRole(botId);
    if (!role) {
      sendJson(res, 404, { success: false, error: `BotRole '${botId}' not found.` });
      return true;
    }
    const body = await parseJsonBody(req);
    const limit = dollManager.botBudgets.setRoleBudgetLimit(role.botId, role.dollId, {
      dailyMaxRuns: body?.dailyMaxRuns,
      dailyMaxTokens: body?.dailyMaxTokens,
      dailyMaxCostUsd: body?.dailyMaxCostUsd,
    });
    sendJson(res, 200, { success: true, limit });
    return true;
  }

  // PUT /v1/dolls/roles/:botId/proactive-policy (R6 owner opt-in proactive policy)
  const roleProactiveMatch = pathname.match(/^\/v1\/dolls\/roles\/([^/]+)\/proactive-policy$/);
  if (roleProactiveMatch && method === 'PUT') {
    const botId = decodeURIComponent(roleProactiveMatch[1]);
    try {
      const body = await parseJsonBody(req);
      const policy = dollManager.botProactive.setPolicy(botId, body || {});
      sendJson(res, 200, { success: true, policy });
    } catch (err: any) {
      sendJson(res, err?.code === 'ROLE_NOT_FOUND' ? 404 : 400, { success: false, code: err?.code, error: err?.message });
    }
    return true;
  }

  // GET /v1/dolls/proactive/outbox (R6 role proactive outbox inspection)
  if (pathname === '/v1/dolls/proactive/outbox' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : undefined;
    const botId = typeof _parsedUrl.query?.botId === 'string' ? _parsedUrl.query.botId : undefined;
    const entries = dollManager.botProactive.listOutbox({ dollId, botId });
    sendJson(res, 200, { success: true, entries });
    return true;
  }

  // POST /v1/dolls/proactive/outbox/reconcile (R6 manual reconciliation of uncertain sends)
  if (pathname === '/v1/dolls/proactive/outbox/reconcile' && method === 'POST') {
    const body = await parseJsonBody(req);
    const operationKey = typeof body?.operationKey === 'string' ? body.operationKey.trim() : '';
    const status = body?.status;
    if (!operationKey || (status !== 'confirmed' && status !== 'reconciled_rejected')) {
      sendJson(res, 400, {
        success: false,
        error: 'operationKey and status ("confirmed" | "reconciled_rejected") are required.',
      });
      return true;
    }
    const result = dollManager.botProactive.reconcileOutbox(operationKey, status, {
      providerMessageId: typeof body?.providerMessageId === 'string' ? body.providerMessageId : null,
      reason: typeof body?.reason === 'string' ? body.reason : null,
    });
    if (!result.entry) {
      sendJson(res, 404, { success: false, error: 'Proactive outbox entry not found.' });
      return true;
    }
    sendJson(res, 200, { success: true, ...result });
    return true;
  }

  // GET /v1/dolls/proactive/audit (R6 privacy-safe audit trail)
  if (pathname === '/v1/dolls/proactive/audit' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : dollManager.getMountedDoll()?.id;
    if (!dollId) {
      sendJson(res, 404, { success: false, error: 'No mounted Doll found.' });
      return true;
    }
    const records = dollManager.botProactive.listAudit(dollId);
    sendJson(res, 200, { success: true, records });
    return true;
  }

  // ── Companion Mode (Phase 2: configurable thin glue, zero duplicate DB) ──
  if (pathname === '/v1/dolls/companion' && method === 'GET') {
    const mounted = dollManager.getMountedDoll();
    sendJson(res, 200, {
      success: true,
      config: getCompanionConfig(),
      mounted: Boolean(mounted),
      dollId: mounted?.id || null,
      dollName: mounted?.anchor.name || null,
    });
    return true;
  }

  if (pathname === '/v1/dolls/companion' && (method === 'PUT' || method === 'POST')) {
    try {
      const body = await parseJsonBody(req);
      const updated = updateCompanionConfig(body || {}, { persist: true });
      const mounted = dollManager.getMountedDoll();
      sendJson(res, 200, {
        success: true,
        config: updated,
        mounted: Boolean(mounted),
        dollId: mounted?.id || null,
        dollName: mounted?.anchor.name || null,
      });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err?.message || 'Invalid companion config patch.' });
    }
    return true;
  }

  if (pathname === '/v1/dolls/companion/memory-drawer' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' && _parsedUrl.query.dollId.trim()
      ? _parsedUrl.query.dollId.trim()
      : undefined;
    const drawer = buildMemoryDrawerSnapshot(dollManager, dollId);
    sendJson(res, 200, { success: true, drawer });
    return true;
  }

  if (pathname === '/v1/dolls/companion/live-instruction' && method === 'GET') {
    const base = typeof _parsedUrl.query?.base === 'string' ? _parsedUrl.query.base : undefined;
    const result = buildLiveCompanionInstruction(dollManager, base);
    sendJson(res, 200, { success: true, ...result });
    return true;
  }

  // ── Dolls R7 (Verified Experience, Typed Evidence & Approval Gates) ──
  if (pathname === '/v1/dolls/experience/candidates' && method === 'GET') {
    const dollId = typeof _parsedUrl.query?.dollId === 'string' ? _parsedUrl.query.dollId : undefined;
    const candidates = dollManager.experience.listCandidates(dollId ? { dollId } : undefined);
    sendJson(res, 200, { success: true, candidates });
    return true;
  }

  if (pathname === '/v1/dolls/experience/evidence' && method === 'POST') {
    const body = await parseJsonBody(req);
    const resEv = dollManager.experience.recordTypedEvidence(body || {});
    if (!resEv.ok) {
      sendJson(res, resEv.code === 'DOLL_NOT_FOUND' ? 404 : 400, { success: false, code: resEv.code, error: resEv.error });
      return true;
    }
    sendJson(res, resEv.inserted ? 201 : 200, { success: true, ...resEv });
    return true;
  }

  const candActionMatch = pathname.match(/^\/v1\/dolls\/experience\/candidates\/([^/]+)\/(approve|correct|revoke)$/);
  if (candActionMatch && method === 'POST') {
    const candidateId = decodeURIComponent(candActionMatch[1]);
    const action = candActionMatch[2];
    const body = await parseJsonBody(req);

    if (action === 'approve') {
      const resApp = dollManager.experience.approveCandidateEvolution(candidateId, {
        approvedBy: String(body?.approvedBy || 'owner-api'),
        reason: typeof body?.reason === 'string' ? body.reason : undefined,
      });
      sendJson(res, resApp.ok ? 200 : resApp.code === 'CANDIDATE_NOT_FOUND' ? 404 : 409, { success: resApp.ok, ...resApp });
      return true;
    }
    if (action === 'correct') {
      const resCor = dollManager.experience.correctCandidate(candidateId, {
        correctedStatement: String(body?.correctedStatement || ''),
        actorId: String(body?.actorId || 'owner-api'),
        reason: typeof body?.reason === 'string' ? body.reason : undefined,
      });
      sendJson(res, resCor.ok ? 200 : resCor.code === 'CANDIDATE_NOT_FOUND' ? 404 : 400, { success: resCor.ok, ...resCor });
      return true;
    }
    if (action === 'revoke') {
      const resRev = dollManager.experience.revokeCandidateApproval(candidateId, {
        revokedBy: String(body?.revokedBy || 'owner-api'),
        reason: typeof body?.reason === 'string' ? body.reason : undefined,
      });
      sendJson(res, resRev.ok ? 200 : resRev.code === 'CANDIDATE_NOT_FOUND' ? 404 : 400, { success: resRev.ok, ...resRev });
      return true;
    }
  }

  return false;
}
