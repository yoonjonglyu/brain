// src/server/routes/session-routes.ts
// Interactive Session, Chat Execution & HITL Decision REST API Routes

import http from 'http';
import url from 'url';
import runner from '../../core/engine/runner.js';
import stateManager from '../../infra/state/index.js';
import contextManager from '../../core/context/context.js';
import { resolveHistoryLimit, calculateRelationshipTier, isPersonaProfile } from '../../core/profile/profile-utils.js';
import orchestrator from '../../core/skills/orchestrator.js';
import profileMemory from '../../core/memory/profile-memory.js';
import modelManager from '../../models/index.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';
import { normalizeInboundImages } from '../middleware/vision-input.js';

function buildCompanionState(session: any) {
  const profileId = session?.profile?.profileId || session?.context?.role || 'developer';
  const prof = orchestrator.getProfile(profileId) || session?.profile;
  const rec = profileMemory.load(profileId);
  const affinity = rec.relational?.affinity ?? 0;
  const tier = rec.relational?.tier || calculateRelationshipTier(affinity);
  return {
    profileId,
    name: prof?.name || profileId,
    isPersona: isPersonaProfile(prof, profileId),
    avatar: prof?.character?.avatar || null,
    mood: rec.relational?.mood || 'neutral',
    affinity,
    tier,
    currentScene: rec.currentScene || '',
  };
}

export async function handleSessionRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  // GET /v1/sessions
  if (pathname === '/v1/sessions' && method === 'GET') {
    const sessions = stateManager
      .viewSessions()
      .slice(0, 30)
      .map((sid) => {
        try {
          const s = stateManager.loadSession(sid);
          const hist = Array.isArray(s.history) ? s.history : [];
          const lastItem = hist.length > 0 ? hist[hist.length - 1] : null;
          const channel = sid.startsWith('telegram-')
            ? 'telegram'
            : sid.startsWith('slack-')
              ? 'slack'
              : sid.startsWith('discord-')
                ? 'discord'
                : sid.startsWith('assistant-')
                  ? 'cron'
                  : 'web';
          return {
            sessionId: s.sessionId || sid,
            channel,
            profileId: s.profile?.profileId || 'developer',
            activeModel: s.context?.model || (s.context as any)?.activeModel || modelManager.getActiveModelId(),
            turnCount: hist.length,
            totalTokensUsed: s.metadata?.totalTokensUsed || 0,
            totalApiCalls: s.metadata?.totalApiCalls || 0,
            updatedAt: s.lastUpdated || (s as any).updatedAt || null,
            hasInterrupt: Boolean(s.interrupted?.interruptId),
            lastInput: lastItem?.input ? String(lastItem.input).slice(0, 80) : '',
          };
        } catch {
          return {
            sessionId: sid,
            channel: 'web',
            profileId: 'developer',
            activeModel: modelManager.getActiveModelId(),
            turnCount: 0,
            totalTokensUsed: 0,
            totalApiCalls: 0,
            updatedAt: null,
            hasInterrupt: false,
            lastInput: '',
          };
        }
      });
    sendJson(res, 200, { success: true, sessions });
    return true;
  }

  // GET /v1/sessions/:id
  const getMatch = pathname.match(/^\/v1\/sessions\/([^/]+)$/);
  if (getMatch && method === 'GET') {
    const sessionId = getMatch[1];
    const session = stateManager.loadSession(sessionId);
    const history = session.history || [];
    sendJson(res, 200, {
      success: true,
      sessionId: session.sessionId,
      profileId: session.profile?.profileId || 'developer',
      activeModel: session.context?.model || (session.context as any)?.activeModel || modelManager.getActiveModelId(),
      history,
      turnCount: history.length,
      totalTokensUsed: session.metadata?.totalTokensUsed || 0,
      totalApiCalls: session.metadata?.totalApiCalls || 0,
      updatedAt: session.lastUpdated || (session as any).updatedAt || null,
      ledger: session.context?.ledger || null,
      interrupted: session.interrupted || null,
      companionState: buildCompanionState(session),
    });
    return true;
  }

  // DELETE /v1/sessions/:id
  if (getMatch && method === 'DELETE') {
    const sessionId = decodeURIComponent(getMatch[1]);
    const deleted = stateManager.deleteSession(sessionId);
    if (!deleted) {
      sendJson(res, 404, { success: false, error: `Session '${sessionId}' not found` });
      return true;
    }
    sendJson(res, 200, { success: true, sessionId });
    return true;
  }
  // POST /v1/sessions/:id/switch
  const switchMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/switch$/);
  if (switchMatch && method === 'POST') {
    const sessionId = switchMatch[1];
    const body = await parseJsonBody(req);
    const session = stateManager.loadSession(sessionId);

    runner.switchProfile(session, body.profileId);
    sendJson(res, 200, { success: true, session, companionState: buildCompanionState(session) });
    return true;
  }

  // POST /v1/sessions/:id/reset
  const resetMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/reset$/);
  if (resetMatch && method === 'POST') {
    const sessionId = resetMatch[1];
    const session = stateManager.loadSession(sessionId);
    session.history = [];
    contextManager.reset(session);
    stateManager.saveSession(session);

    sendJson(res, 200, { success: true, message: 'Session reset successfully' });
    return true;
  }

  // POST /v1/sessions/:id/chat
  const chatMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/chat$/);
  if (chatMatch && method === 'POST') {
    const sessionId = chatMatch[1];
    const body = await parseJsonBody(req, { maxBytes: 12 * 1024 * 1024 });
    const rawMsg = String(body.message || body.input || '');
    const normalizedImages = await normalizeInboundImages(body.images, { maxImages: 4, maxBytesPerImage: 6 * 1024 * 1024 });
    const message = rawMsg.trim() ? rawMsg : (normalizedImages.length > 0 ? 'Analyze the attached image(s).' : '');

    const session = stateManager.loadSession(sessionId);
    if (!session.context) session.context = {};
    if (!session.context.channel && !/^(telegram|slack|discord)-/i.test(sessionId)) {
      session.context.channel = 'web';
    }
    const trimmed = message.trim();

    // Dedicated slash command handling (/skills, /tasks, /goal, /status, /model, /harness2, etc.)
    if (trimmed.startsWith('/')) {
      const cmdRes = await runner.handleSlashCommand(session, trimmed);
      if (cmdRes) {
        stateManager.saveSession(session);
        sendJson(res, 200, {
          success: true,
          output: cmdRes.output,
          isCommand: true,
          interrupted: false,
          stats: cmdRes.stats || { apiCalls: 0, tokens: 0 },
          companionState: buildCompanionState(session),
        });
        return true;
      }
    }

    const prevProfile = session.profile?.profileId;
    const prevModel = session.context.model;
    const prevActiveModel = session.context.activeModel;
    const prevMgrActive = modelManager.getActiveModelId();
    const overrideProfile = typeof body.profile === 'string' && body.profile.trim() ? body.profile.trim() : '';
    const overrideModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';

    if (overrideProfile && prevProfile !== overrideProfile) {
      orchestrator.switchProfile(session, overrideProfile);
    }
    if (overrideModel && modelManager.models.has(overrideModel)) {
      modelManager.setActiveModel(overrideModel);
      session.context.model = overrideModel;
      session.context.activeModel = overrideModel;
    }
    if (normalizedImages.length > 0) {
      session.context._pendingVisionImages = normalizedImages;
    }

    const WINDOW_SIZE = resolveHistoryLimit(session.profile);
    const prevHistory = (session.history || []).slice(-WINDOW_SIZE);

    try {
      const result = await runner.run(session, message, prevHistory);

      sendJson(res, 200, {
        success: true,
        output: result.output,
        ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
        companionState: buildCompanionState(session),
      });
    } finally {
      delete session.context._pendingVisionImages;
      if (overrideModel && modelManager.models.has(overrideModel)) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
        modelManager.setActiveModel(prevMgrActive);
      }
    }
    return true;
  }

  // POST /v1/sessions/:id/chat/stream (Server-Sent Events real-time progress + final response)
  const streamMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/chat\/stream$/);
  if (streamMatch && method === 'POST') {
    const sessionId = streamMatch[1];
    const body = await parseJsonBody(req, { maxBytes: 12 * 1024 * 1024 });
    const rawMsg = String(body.message || body.input || '');
    const normalizedImages = await normalizeInboundImages(body.images, { maxImages: 4, maxBytesPerImage: 6 * 1024 * 1024 });
    const message = rawMsg.trim() ? rawMsg : (normalizedImages.length > 0 ? 'Analyze the attached image(s).' : '');

    const session = stateManager.loadSession(sessionId);
    if (!session.context) session.context = {};
    if (!session.context.channel && !/^(telegram|slack|discord)-/i.test(sessionId)) {
      session.context.channel = 'web';
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const sendEvent = (event: string, data: any) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    const trimmed = message.trim();
    if (!trimmed) {
      sendEvent('error', { success: false, error: 'Message cannot be empty.' });
      res.end();
      return true;
    }

    const prevModel = session.context.model;
    const prevActiveModel = session.context.activeModel;
    const prevMgrActive = modelManager.getActiveModelId();
    const overrideProfile = typeof body.profile === 'string' && body.profile.trim() ? body.profile.trim() : '';
    const overrideModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';

    try {
      if (trimmed.startsWith('/')) {
        const cmdRes = await runner.handleSlashCommand(session, trimmed);
        if (cmdRes) {
          stateManager.saveSession(session);
          sendEvent('done', {
            success: true,
            output: cmdRes.output,
            isCommand: true,
            interrupted: false,
            stats: cmdRes.stats || { apiCalls: 0, tokens: 0 },
            companionState: buildCompanionState(session),
          });
          res.end();
          return true;
        }
      }

      if (overrideProfile && session.profile?.profileId !== overrideProfile) {
        orchestrator.switchProfile(session, overrideProfile);
      }
      if (overrideModel && modelManager.models.has(overrideModel)) {
        modelManager.setActiveModel(overrideModel);
        session.context.model = overrideModel;
        session.context.activeModel = overrideModel;
      }
      if (normalizedImages.length > 0) {
        session.context._pendingVisionImages = normalizedImages;
      }

      const WINDOW_SIZE = resolveHistoryLimit(session.profile);
      const prevHistory = (session.history || []).slice(-WINDOW_SIZE);
      const result = await runner.run(session, message, prevHistory, (evt: any) => {
        sendEvent('progress', evt);
      });

      sendEvent('done', {
        success: true,
        output: result.output,
        ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
        companionState: buildCompanionState(session),
      });
    } catch (err: any) {
      sendEvent('error', { success: false, error: err?.message || 'Stream execution failed' });
    } finally {
      delete session.context._pendingVisionImages;
      if (overrideModel && modelManager.models.has(overrideModel)) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
        modelManager.setActiveModel(prevMgrActive);
      }
      if (!res.writableEnded) res.end();
    }
    return true;
  }

  // POST /v1/sessions/:id/approve (HITL Decision Callback)
  const approveMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/approve$/);
  if (approveMatch && method === 'POST') {
    const sessionId = approveMatch[1];
    const body = await parseJsonBody(req);
    const { interruptId, approved, feedback, scope } = body;

    const session = stateManager.loadSession(sessionId);
    const validScope = scope === 'once' || scope === 'session' || scope === 'always' ? scope : undefined;
    const result = await runner.resume(session, interruptId, approved, feedback, validScope);

    sendJson(res, 200, {
      success: true,
      output: result.output,
      ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
      interrupted: !!result.interrupted,
      interruptId: result.interruptId || null,
      interruptPayload: result.interruptPayload || null,
      stats: result.stats || {},
      companionState: buildCompanionState(session),
    });
    return true;
  }

  // GET /v1/checkpoints
  if (pathname === '/v1/checkpoints' && method === 'GET') {
    const checkpointManager = (await import('../../core/checkpoints/checkpoint-manager.js')).default;
    const list = checkpointManager.listCheckpoints(process.cwd());
    sendJson(res, 200, { success: true, checkpoints: list });
    return true;
  }

  // GET /v1/checkpoints/:id/diff
  const cpDiffMatch = pathname.match(/^\/v1\/checkpoints\/([^/]+)\/diff$/);
  if (cpDiffMatch && method === 'GET') {
    const checkpointManager = (await import('../../core/checkpoints/checkpoint-manager.js')).default;
    const diffRes = await checkpointManager.diffCheckpoint(process.cwd(), decodeURIComponent(cpDiffMatch[1]));
    sendJson(res, diffRes.success ? 200 : 404, diffRes);
    return true;
  }

  // POST /v1/checkpoints/rollback
  if (pathname === '/v1/checkpoints/rollback' && method === 'POST') {
    const body = await parseJsonBody(req);
    const target = body.checkpointId || body.turn || 'latest';
    const checkpointManager = (await import('../../core/checkpoints/checkpoint-manager.js')).default;
    const rbRes = await checkpointManager.rollback(process.cwd(), target);
    sendJson(res, rbRes.success ? 200 : 400, rbRes);
    return true;
  }

  // GET /v1/budget
  if (pathname === '/v1/budget' && method === 'GET') {
    const costLedger = (await import('../../core/budget/cost-ledger.js')).default;
    sendJson(res, 200, { success: true, budget: costLedger.getSummary() });
    return true;
  }

  return false;
}
