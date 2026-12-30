// src/server/routes/session-routes.ts
// Interactive Session, Chat Execution & HITL Decision REST API Routes

import { withExplicitModelOverride } from 'ryuis-brain/runtime';
import { withLocale } from 'ryuis-brain/runtime';
import { resolveSessionLocale } from 'ryuis-brain/runtime';
import http from 'http';
import url from 'url';
import { runner } from 'ryuis-brain/runtime';
import { stateManager } from 'ryuis-brain/runtime';
import { contextManager } from 'ryuis-brain/runtime';
import { resolveHistoryLimit, calculateRelationshipTier, isPersonaProfile } from 'ryuis-brain/runtime';
import { orchestrator } from 'ryuis-brain/runtime';
import { profileMemory } from 'ryuis-brain/runtime';
import { modelManager } from 'ryuis-brain/runtime';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';
import { normalizeInboundImages } from '../middleware/vision-input.js';

const BROADCAST_PROFILE = 'character-aria-broadcast';
const isBroadcastSession = (id: string): boolean => /^aria-live-studio-r\d+$/i.test(id);

function bindBroadcastProfile(session: any): boolean {
  const p = orchestrator.getProfile(BROADCAST_PROFILE);
  if (!p || p.profileId !== BROADCAST_PROFILE || !p.isConversational || p.category !== 'persona' ||
      !Array.isArray(p.tools) || p.tools.length || !Array.isArray(p.skills) || p.skills.length ||
      (p.standardSkills || []).length || p.defaultSkill || p.defaultTemplate) return false;
  // Never carry the previous developer's tools, task context or dialogue into broadcast.
  if (session.profile?.profileId !== BROADCAST_PROFILE) orchestrator.switchProfile(session, BROADCAST_PROFILE);
  orchestrator.bindProfile(session, BROADCAST_PROFILE);
  session.context.hydratedSkills = [];
  session.context.hydratedTools = [];
  session.context.hydratedToolMeta = {};
  return session.profile?.profileId === BROADCAST_PROFILE && session.context?.tools?.length === 0 &&
    session.context?.skills?.length === 0;
}

function buildCompanionState(session: any) {
  const profileId = session?.profile?.profileId || session?.context?.role || 'developer';
  const prof = orchestrator.getProfile(profileId) || session?.profile;
  const rec = profileMemory.load(profileId);
  const affinity = rec.relational?.affinity ?? 0;
  const tier = rec.relational?.tier || calculateRelationshipTier(affinity);
  return { profileId, name: prof?.name || profileId,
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
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  // GET /v1/sessions
  if (pathname === '/v1/sessions' && method === 'GET') {
    const q = parsedUrl?.query || {};
    const tenantId = typeof q.tenantId === 'string' && q.tenantId.trim() ? q.tenantId.trim() : undefined;
    const channel = typeof q.channel === 'string' && q.channel.trim() ? q.channel.trim() : undefined;
    const limit = q.limit !== undefined && Number.isFinite(Number(q.limit)) ? Number(q.limit) : 30;
    const sessions = stateManager.listSessionSummaries({ limit, tenantId,
      channel,
      fallbackModelId: modelManager.getActiveModelId(),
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
    const sessionId = decodeURIComponent(switchMatch[1]);
    if (isBroadcastSession(sessionId)) {
      sendJson(res, 403, { success: false, error: 'Not permitted for broadcast sessions' });
      return true;
    }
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
  const chatMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/(chat|broadcast)$/);
  if (chatMatch && method === 'POST') {
    const sessionId = decodeURIComponent(chatMatch[1]);
    const broadcastOnly = isBroadcastSession(sessionId);
    if (broadcastOnly !== (chatMatch[2] === 'broadcast')) {
      sendJson(res, 403, { success: false, error: 'Broadcast sessions require the isolated broadcast endpoint' });
      return true;
    }
    const body = await parseJsonBody(req, { maxBytes: 12 * 1024 * 1024 });
    const rawMsg = String(body.message || body.input || '');
    const normalizedImages = await normalizeInboundImages(body.images, { maxImages: 4, maxBytesPerImage: 6 * 1024 * 1024 });
    const message = rawMsg.trim() ? rawMsg : (normalizedImages.length > 0 ? 'Analyze the attached image(s).' : '');

    const session = stateManager.loadSession(sessionId);
    if (broadcastOnly && (!bindBroadcastProfile(session) || session.interrupted)) {
      sendJson(res, 409, { success: false, error: 'Broadcast profile unavailable or prior session interrupted; reset the studio' });
      return true;
    }
    if (!session.context) session.context = {};
    if (!session.context.channel && !/^(telegram|slack|discord)-/i.test(sessionId)) {
      session.context.channel = 'web';
    }
    const trimmed = message.trim();

    // Dedicated slash command handling (/skills, /tasks, /goal, /status, /model, /harness2, etc.)
    if (broadcastOnly && trimmed.startsWith('/')) {
      sendJson(res, 403, { success: false, error: 'Commands are not permitted in broadcast sessions' });
      return true;
    }
    if (trimmed.startsWith('/')) {
      const cmdRes = await withLocale(resolveSessionLocale(session, body.locale), () => runner.handleSlashCommand(session, trimmed));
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
    const rawProfile = typeof body.profile === 'string' && body.profile.trim() ? body.profile.trim() : '';
    const rawProfileId = typeof body.profileId === 'string' && body.profileId.trim() ? body.profileId.trim() : '';
    if (rawProfile && rawProfileId && rawProfile !== rawProfileId) {
      sendJson(res, 400, { success: false, error: 'Conflicting "profile" and "profileId" fields' });
      return true;
    }
    const overrideProfile = !broadcastOnly ? rawProfile || rawProfileId : '';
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
      const result = await withExplicitModelOverride(Boolean(overrideModel && modelManager.models.has(overrideModel)), () => withLocale(resolveSessionLocale(session, body.locale), () => runner.run(session, message, prevHistory)));

      const errorMessage = result.error instanceof Error ? result.error.message : result.error ? String(result.error) : undefined;
      const hasFailure = Boolean(
        errorMessage || result.isAborted || result.isLoopBreaker || result.limitReached || result.isSafetyRefusal
      );
      sendJson(res, 200, {
        success: !hasFailure,
        output: result.output,
        ...(errorMessage ? { error: errorMessage } : {}),
        ...(result.isAborted ? { isAborted: true } : {}),
        ...(result.isLoopBreaker ? { isLoopBreaker: true } : {}),
        ...(result.limitReached ? { limitReached: true } : {}),
        ...(result.isSafetyRefusal ? { isSafetyRefusal: true } : {}),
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
    const sessionId = decodeURIComponent(streamMatch[1]);
    if (isBroadcastSession(sessionId)) {
      sendJson(res, 403, { success: false, error: 'Not permitted for broadcast sessions' });
      return true;
    }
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
      sendEvent('error', { success: false, error: resolveSessionLocale(session, body.locale) === 'ko' ? '메시지를 입력해주세요.' : 'Message cannot be empty.' });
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
        const cmdRes = await withLocale(resolveSessionLocale(session, body.locale), () => runner.handleSlashCommand(session, trimmed));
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
      const result = await withExplicitModelOverride(Boolean(overrideModel && modelManager.models.has(overrideModel)), () => withLocale(resolveSessionLocale(session, body.locale), () => runner.run(session, message, prevHistory, (evt: any) => {
        sendEvent('progress', evt);
      })));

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
    const sessionId = decodeURIComponent(approveMatch[1]);
    if (isBroadcastSession(sessionId)) {
      sendJson(res, 403, { success: false, error: 'Not permitted for broadcast sessions' });
      return true;
    }
    const body = await parseJsonBody(req);
    const { interruptId, approved, feedback, scope } = body;
    if (typeof approved !== 'boolean') {
      sendJson(res, 400, { success: false, error: 'Field "approved" must be a boolean' });
      return true;
    }

    const session = stateManager.loadSession(sessionId);
    const validScope = scope === 'once' || scope === 'session' || scope === 'always' ? scope : undefined;
    const result = await withLocale(resolveSessionLocale(session, body.locale), () => runner.resume(session, interruptId, approved, feedback, validScope));

    const errorMessage = result.error instanceof Error ? result.error.message : result.error ? String(result.error) : undefined;
    const hasFailure = Boolean(
      errorMessage || result.isAborted || result.isLoopBreaker || result.limitReached || result.isSafetyRefusal
    );
    sendJson(res, 200, {
      success: !hasFailure,
      output: result.output,
      ...(errorMessage ? { error: errorMessage } : {}),
      ...(result.isAborted ? { isAborted: true } : {}),
      ...(result.isLoopBreaker ? { isLoopBreaker: true } : {}),
      ...(result.limitReached ? { limitReached: true } : {}),
      ...(result.isSafetyRefusal ? { isSafetyRefusal: true } : {}),
      ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
      interrupted: !!result.interrupted,
      interruptId: result.interruptId || null,
      interruptPayload: result.interruptPayload || null,
      stats: result.stats || {},
      companionState: buildCompanionState(session),
    });
    return true;
  }

  const resolveCheckpointRoot = async (sessionIdParam?: unknown): Promise<string> => {
    const { pathGuard } = await import('ryuis-brain/runtime');
    const sid = typeof sessionIdParam === 'string' ? sessionIdParam.trim() : '';
    if (sid) {
      const sess = stateManager.loadSession(sid);
      const sessRoot = (sess as any)?.context?.workspaceRoot;
      if (typeof sessRoot === 'string' && sessRoot.trim()) {
        return sessRoot.trim();
      }
    }
    return pathGuard.getWorkspaceRoot() || process.cwd();
  };

  // GET /v1/checkpoints
  if (pathname === '/v1/checkpoints' && method === 'GET') {
    const { checkpointManager } = await import('ryuis-brain/runtime');
    const root = await resolveCheckpointRoot(parsedUrl.query?.sessionId);
    const list = checkpointManager.listCheckpoints(root);
    sendJson(res, 200, { success: true, root, checkpoints: list });
    return true;
  }

  // GET /v1/checkpoints/:id/diff
  const cpDiffMatch = pathname.match(/^\/v1\/checkpoints\/([^/]+)\/diff$/);
  if (cpDiffMatch && method === 'GET') {
    const { checkpointManager } = await import('ryuis-brain/runtime');
    const root = await resolveCheckpointRoot(parsedUrl.query?.sessionId);
    const diffRes = await checkpointManager.diffCheckpoint(root, decodeURIComponent(cpDiffMatch[1]));
    sendJson(res, diffRes.success ? 200 : 404, diffRes);
    return true;
  }

  // POST /v1/checkpoints/rollback
  if (pathname === '/v1/checkpoints/rollback' && method === 'POST') {
    const body = await parseJsonBody(req);
    const target = body.checkpointId || body.turn || 'latest';
    const { checkpointManager } = await import('ryuis-brain/runtime');
    const root = await resolveCheckpointRoot(body.sessionId || parsedUrl.query?.sessionId);
    const rbRes = await checkpointManager.rollback(root, target);
    sendJson(res, rbRes.success ? 200 : 400, rbRes);
    return true;
  }

  // GET /v1/budget
  if (pathname === '/v1/budget' && method === 'GET') {
    const { costLedger } = await import('ryuis-brain/runtime');
    sendJson(res, 200, { success: true, budget: costLedger.getSummary() });
    return true;
  }

  return false;
}
