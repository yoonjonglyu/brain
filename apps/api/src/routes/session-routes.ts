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
import {
  resolveHistoryLimit,
  calculateRelationshipTier,
  isPersonaProfile,
  getCompanionConfig,
  resolveEffectiveIncognito,
} from 'ryuis-brain/runtime';
import { orchestrator } from 'ryuis-brain/runtime';
import { profileMemory } from 'ryuis-brain/runtime';
import { modelManager } from 'ryuis-brain/runtime';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';
import { normalizeInboundImages } from '../middleware/vision-input.js';
import { reserveSaasTurn, rejectSaasTurnBeforeExecution, receiptHttpStatus, type PreExecutionRejection } from '../middleware/saas-turn-receipts.js';
import { SAAS_BINDING_HEADER, parseTrustedSaasBinding, bindSaasRuntimeContext, type SaasSessionBinding } from '../middleware/saas-session-binding.js';

/** Attach cancellation to this request, never abort another active session turn. */
function requestAbort(req: http.IncomingMessage, res: http.ServerResponse) {
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('Client request cancelled'));
  const close = () => { if (!res.writableEnded) abort(); };
  req.once?.('aborted', abort);
  res.once?.('close', close);
  if (req.aborted || res.destroyed) abort();
  return { signal: controller.signal, dispose: () => {
    req.removeListener?.('aborted', abort);
    res.removeListener?.('close', close);
  }};
}

function bindExecutionOwner(req: http.IncomingMessage, res: http.ServerResponse, parsedUrl: url.UrlWithParsedQuery, sessionId: string) {
  const reserved = sessionId.startsWith('saas_');
  if (!reserved && !req.headers?.[SAAS_BINDING_HEADER]) return { ok: true, binding: null };
  const binding = reserved ? parseTrustedSaasBinding(req, parsedUrl, sessionId) : null;
  if (!binding) {
    sendJson(res, 403, { success: false, error: 'Invalid or missing trusted SaaS session binding' });
    return { ok: false, binding: null };
  }
  return { ok: true, binding };
}

function sendPreExecutionRejection(res: http.ServerResponse, binding: SaasSessionBinding | null, sessionId: string,
  op: 'chat' | 'stream' | 'approve', body: Record<string, unknown>, status: PreExecutionRejection['httpStatus'], error: string) {
  if (!binding) { sendJson(res, status, { success: false, error }); return; }
  const outcome = rejectSaasTurnBeforeExecution(binding, sessionId, op, body, status, error);
  sendJson(res, outcome.status, outcome.body);
}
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
  const isolated = String(session?.sessionId || '').startsWith('saas_');
  const rec = isolated ? {relational: undefined, currentScene: ''} : profileMemory.load(profileId);
  const affinity = rec.relational?.affinity ?? 0;
  const tier = rec.relational?.tier || calculateRelationshipTier(affinity);
  const cfg = getCompanionConfig();
  return { profileId, name: prof?.name || profileId,
    isPersona: isPersonaProfile(prof, profileId),
    avatar: prof?.character?.avatar || null,
    mood: rec.relational?.mood || 'neutral',
    affinity,
    tier,
    currentScene: rec.currentScene || '',
    companionEnabled: Boolean(cfg.enabled),
    incognito: resolveEffectiveIncognito(session?.context),
  };
}

// A terminal delivery hint only. Device access and user opt-in remain client decisions.
function speechEligible(result: { output?: string; interrupted?: boolean; error?: unknown }, failed: boolean, signal: AbortSignal) {
  return !failed && !signal.aborted && !result.error && !result.interrupted &&
    typeof result.output === 'string' && result.output.trim().length > 0;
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
      incognito: resolveEffectiveIncognito(session.context),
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
  // POST /v1/sessions/:id/incognito
  const incognitoMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/incognito$/);
  if (incognitoMatch && method === 'POST') {
    const sessionId = decodeURIComponent(incognitoMatch[1]);
    if (isBroadcastSession(sessionId)) {
      sendJson(res, 403, { success: false, error: 'Not permitted for broadcast sessions' });
      return true;
    }
    const body = await parseJsonBody(req);
    if (typeof body?.enabled !== 'boolean') {
      sendJson(res, 400, { success: false, error: 'Field "enabled" must be a boolean' });
      return true;
    }
    const session = stateManager.loadSession(sessionId);
    if (!session.context) session.context = {};
    session.context.incognito = body.enabled;
    stateManager.saveSession(session);
    sendJson(res, 200, {
      success: true,
      sessionId,
      incognito: Boolean(session.context.incognito),
      companionState: buildCompanionState(session),
    });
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

    const owner = bindExecutionOwner(req, res, parsedUrl, sessionId);
    if (!owner.ok) return true;
    const session = stateManager.loadSession(sessionId);
    if (owner.binding && !bindSaasRuntimeContext(session, owner.binding)) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'chat', body, 403, 'SaaS session ownership mismatch');
      return true;
    }
    if (broadcastOnly && (!bindBroadcastProfile(session) || session.interrupted)) {
      sendJson(res, 409, { success: false, error: 'Broadcast profile unavailable or prior session interrupted; reset the studio' });
      return true;
    }
    if (!session.context) session.context = {};
    if (!session.context.channel && !/^(telegram|slack|discord)-/i.test(sessionId)) {
      session.context.channel = 'web';
    }
    const trimmed = message.trim();
    if (owner.binding && !trimmed) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'chat', body, 400, 'Message cannot be empty.');
      return true;
    }

    // Dedicated slash command handling (/skills, /tasks, /goal, /status, /model, /harness2, etc.)
    if ((broadcastOnly || owner.binding) && trimmed.startsWith('/')) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'chat', body, 403, 'Commands are not permitted in isolated sessions');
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
          speechEligible: false,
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
    const prevIncognito = session.context.incognito;
    const hasPerTurnIncognito = typeof body.incognito === 'boolean';
    const rawProfile = typeof body.profile === 'string' && body.profile.trim() ? body.profile.trim() : '';
    const rawProfileId = typeof body.profileId === 'string' && body.profileId.trim() ? body.profileId.trim() : '';
    if (rawProfile && rawProfileId && rawProfile !== rawProfileId) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'chat', body, 400, 'Conflicting "profile" and "profileId" fields');
      return true;
    }
    const overrideProfile = !broadcastOnly ? rawProfile || rawProfileId : '';
    const overrideModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
    const canOverrideModel = Boolean(overrideModel && modelManager.models.has(overrideModel));

    const receipt = owner.binding ? reserveSaasTurn(owner.binding, sessionId, 'chat', body) : undefined;
    if (receipt === null || (receipt && 'replay' in receipt)) {
      sendJson(res, receipt ? receiptHttpStatus(receipt.replay) : 409, receipt?.replay ?? { success: false, error: 'Remote turn conflict or unknown outcome' });
      return true;
    }
    if (overrideProfile && prevProfile !== overrideProfile) {
      orchestrator.switchProfile(session, overrideProfile);
    }
    if (canOverrideModel) {
      session.context.model = overrideModel;
      session.context.activeModel = overrideModel;
    }
    if (normalizedImages.length > 0) {
      session.context._pendingVisionImages = normalizedImages;
    }
    if (hasPerTurnIncognito) {
      session.context.incognito = body.incognito;
    }

    const WINDOW_SIZE = resolveHistoryLimit(session.profile);
    const prevHistory = (session.history || []).slice(-WINDOW_SIZE);

    const cancellation = requestAbort(req, res);
    try {
      const result = await withExplicitModelOverride(
        canOverrideModel,
        () => withLocale(resolveSessionLocale(session, body.locale), () => runner.run(session, message, prevHistory, null, cancellation.signal)),
        canOverrideModel ? overrideModel : null
      );

      const errorMessage = result.error instanceof Error ? result.error.message : result.error ? String(result.error) : undefined;
      const hasFailure = Boolean(
        errorMessage || result.isAborted || result.isLoopBreaker || result.limitReached || result.isSafetyRefusal
      );
      const outcome = {
        success: !hasFailure,
        speechEligible: speechEligible(result, hasFailure, cancellation.signal),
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
      };
      sendJson(res, 200, receipt ? receipt.settle(outcome) : outcome);
    } finally {
      cancellation.dispose();
      delete session.context._pendingVisionImages;
      if (hasPerTurnIncognito) {
        if (prevIncognito === undefined) delete session.context.incognito;
        else session.context.incognito = prevIncognito;
      }
      if (canOverrideModel) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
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

    const owner = bindExecutionOwner(req, res, parsedUrl, sessionId);
    if (!owner.ok) return true;
    const session = stateManager.loadSession(sessionId);
    if (owner.binding && !bindSaasRuntimeContext(session, owner.binding)) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'stream', body, 403, 'SaaS session ownership mismatch');
      return true;
    }
    if (!session.context) session.context = {};
    if (!session.context.channel && !/^(telegram|slack|discord)-/i.test(sessionId)) {
      session.context.channel = 'web';
    }

    if (owner.binding && (!message.trim() || message.trim().startsWith('/'))) {
      const empty = !message.trim();
      sendPreExecutionRejection(res, owner.binding, sessionId, 'stream', body, empty ? 400 : 403,
        empty ? 'Message cannot be empty.' : 'Commands are not permitted in isolated sessions');
      return true;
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
    const prevIncognito = session.context.incognito;
    const hasPerTurnIncognito = typeof body.incognito === 'boolean';
    const overrideProfile = typeof body.profile === 'string' && body.profile.trim() ? body.profile.trim() : '';
    const overrideModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';

    const cancellation = requestAbort(req, res);
    try {
      if (owner.binding && trimmed.startsWith('/')) {
        sendEvent('error', {success: false, error: 'Commands are not permitted in isolated sessions'});
        return true;
      }
      if (trimmed.startsWith('/')) {
        const cmdRes = await withLocale(resolveSessionLocale(session, body.locale), () => runner.handleSlashCommand(session, trimmed));
        if (cmdRes) {
          stateManager.saveSession(session);
          sendEvent('done', {
            success: true,
            output: cmdRes.output,
            isCommand: true,
            speechEligible: false,
            interrupted: false,
            stats: cmdRes.stats || { apiCalls: 0, tokens: 0 },
            companionState: buildCompanionState(session),
          });
          res.end();
          return true;
        }
      }

      const receipt = owner.binding ? reserveSaasTurn(owner.binding, sessionId, 'stream', body) : undefined;
      if (receipt === null || (receipt && 'replay' in receipt)) {
        if (receipt) sendEvent('done', receipt.replay);
        else sendEvent('error', { success: false, error: 'Remote turn conflict or unknown outcome' });
        return true;
      }
      if (overrideProfile && session.profile?.profileId !== overrideProfile) {
        orchestrator.switchProfile(session, overrideProfile);
      }
      if (overrideModel && modelManager.models.has(overrideModel)) {
        session.context.model = overrideModel;
        session.context.activeModel = overrideModel;
      }
      if (normalizedImages.length > 0) {
        session.context._pendingVisionImages = normalizedImages;
      }
      if (hasPerTurnIncognito) {
        session.context.incognito = body.incognito;
      }

      const WINDOW_SIZE = resolveHistoryLimit(session.profile);
      const prevHistory = (session.history || []).slice(-WINDOW_SIZE);
      const canOverride = Boolean(overrideModel && modelManager.models.has(overrideModel));
      const result = await withExplicitModelOverride(canOverride, () => withLocale(resolveSessionLocale(session, body.locale), () => runner.run(session, message, prevHistory, (evt: any) => {
        sendEvent('progress', evt);
      }, cancellation.signal)), canOverride ? overrideModel : null);
      const errorMessage = result.error instanceof Error ? result.error.message : result.error ? String(result.error) : undefined;
      const hasFailure = Boolean(errorMessage || result.isAborted || result.isLoopBreaker || result.limitReached || result.isSafetyRefusal);
      const outcome = {
        success: !hasFailure,
        speechEligible: speechEligible(result, hasFailure, cancellation.signal),
        output: result.output,
        ...(errorMessage ? {error: errorMessage} : {}),
        ...(result.isAborted ? {isAborted: true} : {}),
        ...(result.isLoopBreaker ? {isLoopBreaker: true} : {}),
        ...(result.limitReached ? {limitReached: true} : {}),
        ...(result.isSafetyRefusal ? {isSafetyRefusal: true} : {}),
        ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
        interrupted: !!result.interrupted,
        interruptId: result.interruptId || null,
        interruptPayload: result.interruptPayload || null,
        stats: result.stats || {},
        companionState: buildCompanionState(session),
      };
      sendEvent('done', receipt ? receipt.settle(outcome) : outcome);
    } catch (err: any) {
      sendEvent('error', { success: false, error: err?.message || 'Stream execution failed' });
    } finally {
      cancellation.dispose();
      delete session.context._pendingVisionImages;
      if (hasPerTurnIncognito) {
        if (prevIncognito === undefined) delete session.context.incognito;
        else session.context.incognito = prevIncognito;
      }
      if (overrideModel && modelManager.models.has(overrideModel)) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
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
    const owner = bindExecutionOwner(req, res, parsedUrl, sessionId);
    if (!owner.ok) return true;
    if (typeof approved !== 'boolean') {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'approve', body, 400, 'Field "approved" must be a boolean');
      return true;
    }
    const session = stateManager.loadSession(sessionId);
    if (owner.binding && !bindSaasRuntimeContext(session, owner.binding)) {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'approve', body, 403, 'SaaS session ownership mismatch');
      return true;
    }
    if (owner.binding && scope !== undefined && scope !== 'once' && scope !== 'session') {
      sendPreExecutionRejection(res, owner.binding, sessionId, 'approve', body, 400, 'SaaS approvals support once or session scope only'); return true;
    }
    const receipt = owner.binding ? reserveSaasTurn(owner.binding, sessionId, 'approve', body) : undefined;
    if (receipt === null || (receipt && 'replay' in receipt)) {
      sendJson(res, receipt ? receiptHttpStatus(receipt.replay) : 409, receipt?.replay ?? { success: false, error: 'Remote turn conflict or unknown outcome' });
      return true;
    }
    const validScope = scope === 'once' || scope === 'session' || scope === 'always' ? scope : undefined;
    const cancellation = requestAbort(req, res);
    let result;
    try {
      result = await withLocale(resolveSessionLocale(session, body.locale), () => runner.resume(session, interruptId, approved, feedback, validScope, cancellation.signal));
    } finally { cancellation.dispose(); }

    const errorMessage = result.error instanceof Error ? result.error.message : result.error ? String(result.error) : undefined;
    const hasFailure = Boolean(
      errorMessage || result.isAborted || result.isLoopBreaker || result.limitReached || result.isSafetyRefusal
    );
    const outcome = {
      success: !hasFailure,
      speechEligible: approved && speechEligible(result, hasFailure, cancellation.signal),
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
    };
    sendJson(res, 200, receipt ? receipt.settle(outcome) : outcome);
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
