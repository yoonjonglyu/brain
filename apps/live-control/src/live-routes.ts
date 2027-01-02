// apps/live-control/src/live-routes.ts
// REST + SSE Routes for Real-Time Audio & Video/Screen Live Streaming (/v1/live/*)

import type http from 'http';
import type url from 'url';
import { sendJson, parseJsonBody } from './http-utils.js';
import { triggerLiveKillSwitch } from './kill-switch.js';
import liveStreamBridge, { type LiveStreamBridge } from './live-bridge.js';

export async function handleLiveRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery,
  bridge: LiveStreamBridge = liveStreamBridge
): Promise<boolean> {
  if (!pathname.startsWith('/v1/live')) {
    return false;
  }

  // POST /v1/live/kill-switch — emergency stop for all live sessions/hooks
  if (pathname === '/v1/live/kill-switch' && method === 'POST') {
    let reason = 'api-kill-switch';
    try {
      const body = await parseJsonBody(req, 64 * 1024);
      if (typeof body?.reason === 'string' && body.reason.trim()) {
        reason = body.reason.trim();
      }
    } catch {
      // Allow empty/default kill-switch trigger
    }
    const result = await triggerLiveKillSwitch(reason);
    sendJson(res, 200, result);
    return true;
  }

  // GET /v1/live/sessions — list active sessions & readiness
  if (pathname === '/v1/live/sessions' && method === 'GET') {
    sendJson(res, 200, {
      geminiConfigured: bridge.isGeminiConfigured(),
      defaultModel: bridge.getDefaultModel(),
      sessions: bridge.listSessions(),
    });
    return true;
  }

  // POST /v1/live/sessions — start a new bidirectional Live session
  if (pathname === '/v1/live/sessions' && method === 'POST') {
    let body: any;
    try {
      body = await parseJsonBody(req, 256 * 1024);
    } catch {
      sendJson(res, 400, { error: 'Invalid Live session request.' });
      return true;
    }
    if (
      !body || typeof body !== 'object' || Array.isArray(body) ||
      (body.apiKey !== undefined && typeof body.apiKey !== 'string') ||
      (body.companionMode !== undefined && typeof body.companionMode !== 'boolean') ||
      (body.modalities !== undefined && (
        !Array.isArray(body.modalities) ||
        body.modalities.length !== 1 ||
        !['TEXT', 'AUDIO'].includes(body.modalities[0])
      ))
    ) {
      sendJson(res, 400, { error: 'Invalid Live session options.' });
      return true;
    }
    if (!bridge.isGeminiConfigured() && !body?.apiKey) {
      sendJson(res, 400, {
        error: 'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY to use Live Streaming.',
      });
      return true;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once('aborted', abort);
    res.once?.('close', abort);
    try {
      if (req.aborted || res.destroyed) return true;
      const summary = await bridge.createSession({
        signal: controller.signal,
        model: typeof body?.model === 'string' ? body.model : undefined,
        modalities: Array.isArray(body?.modalities) ? body.modalities : ['AUDIO'],
        systemInstruction: typeof body?.systemInstruction === 'string' ? body.systemInstruction : undefined,
        bindCompanion: body?.companionMode !== false,
        apiKey: typeof body?.apiKey === 'string' ? body.apiKey : undefined,
      });
      if (controller.signal.aborted || res.destroyed) {
        bridge.stopSession(summary.sessionId, 'request-ended');
        return true;
      }
      sendJson(res, 201, {
        ...summary,
        streamUrl: `/v1/live/sessions/${summary.sessionId}/stream`,
        mediaUrl: `/v1/live/sessions/${summary.sessionId}/media`,
      });
    } catch {
      if (!controller.signal.aborted && !res.destroyed) sendJson(res, 502, { error: 'Failed to start Live session.' });
    } finally {
      req.off('aborted', abort);
      res.off?.('close', abort);
    }
    return true;
  }

  // GET /v1/live/sessions/:id/stream — SSE stream for model audio/text/transcript events
  const streamMatch = pathname.match(/^\/v1\/live\/sessions\/([^/]+)\/stream$/);
  if (streamMatch && method === 'GET') {
    const sessionId = decodeURIComponent(streamMatch[1]);
    const attached = bridge.attachSseListener(sessionId, req, res);
    if (!attached) {
      sendJson(res, 404, { error: `Live session not found: ${sessionId}` });
    }
    return true;
  }

  // POST /v1/live/sessions/:id/media — ingest live audio PCM / JPEG video frame / text turn
  const mediaMatch = pathname.match(/^\/v1\/live\/sessions\/([^/]+)\/media$/);
  if (mediaMatch && method === 'POST') {
    const sessionId = decodeURIComponent(mediaMatch[1]);
    const body = await parseJsonBody(req, 4 * 1024 * 1024);
    const result = bridge.pushMedia(sessionId, {
      kind: body?.kind,
      data: body?.data,
      mimeType: typeof body?.mimeType === 'string' ? body.mimeType : undefined,
      turnComplete: body?.turnComplete,
    });
    if (!result.ok) {
      sendJson(res, 400, { error: result.error || 'Failed to push live media' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  // DELETE /v1/live/sessions/:id — stop and close a Live session
  const sessionMatch = pathname.match(/^\/v1\/live\/sessions\/([^/]+)$/);
  if (sessionMatch && method === 'DELETE') {
    const sessionId = decodeURIComponent(sessionMatch[1]);
    const stopped = bridge.stopSession(sessionId, 'api-delete');
    sendJson(res, stopped ? 200 : 404, stopped ? { ok: true, sessionId } : { error: `Live session not found: ${sessionId}` });
    return true;
  }

  return false;
}
