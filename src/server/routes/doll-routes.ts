// src/server/routes/doll-routes.ts
// REST API for Single-Harness Doll Identity, Drives, Heartbeat, Evolution & Switchable Channel (/v1/dolls/*)

import http from 'http';
import url from 'url';
import dollManager from '../../modules/dolls/index.js';
import type { DriveId } from '../../modules/dolls/types.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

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
    const nextEnabled = typeof body?.enabled === 'boolean' ? body.enabled : !snap.genome.enabled;
    const updated = dollManager.store.setEnabled(snap.genome.id, nextEnabled);
    sendJson(res, 200, { success: true, genome: updated });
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
      sendJson(res, 200, { success: true, genome: updated });
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err.message });
    }
    return true;
  }

  // POST /v1/dolls/heartbeat
  if (pathname === '/v1/dolls/heartbeat' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false });
    const result = await dollManager.tickHeartbeatIfDueAsync({
      force: body?.force !== false,
      dryRun: body?.dryRun === true,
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
      sendJson(res, 200, { success: true, genome: updated });
    } catch (err: any) {
      sendJson(res, 400, { success: false, code: err.code, error: err.message });
    }
    return true;
  }

  return false;
}
