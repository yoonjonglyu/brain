// src/server/routes/openai-compat-routes.ts
// Business AI Service Gateway: OpenAI-Compatible Completions, Image Generation & OpenAPI 3.1 Spec

import { withExplicitModelOverride } from 'ryuis-brain/runtime';
import crypto from 'crypto';
import http from 'http';
import url from 'url';
import { runner } from 'ryuis-brain/runtime';
import { stateManager } from 'ryuis-brain/runtime';
import { orchestrator } from 'ryuis-brain/runtime';
import { resolveHistoryLimit } from 'ryuis-brain/runtime';
import { modelManager } from 'ryuis-brain/runtime';
import { generateImage } from 'ryuis-brain/runtime';
import { PACKAGE_VERSION } from 'ryuis-brain/runtime';
import { config } from 'ryuis-brain/runtime';
import { apiResponseCache, buildApiCacheKey } from 'ryuis-brain/runtime';
import { agentIdentityStore } from 'ryuis-brain/runtime';
import { resolveAuthRequired, resolveServerToken, verifyAuth } from '../middleware/auth.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';
import { normalizeInboundImages, extractOpenAiChatMessages } from '../middleware/vision-input.js';

export function buildOpenAiServiceSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Brain Agent & AI Service Gateway API',
      version: PACKAGE_VERSION,
      description:
        'OpenAI-compatible LLM & multimodal API backed by Brain Multi-Vendor Mesh, Profiles, Memory, Computer Use, and Scoped Agent Identities.',
    },
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Use BRAIN_SERVER_TOKEN (admin) or a scoped Agent Identity token (bid_...).',
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      '/v1/health': { get: { summary: 'Health & runtime metadata' } },
      '/v1/openapi.json': { get: { summary: 'OpenAPI 3.1 service specification' } },
      '/v1/chat/completions': {
        post: {
          summary: 'OpenAI-compatible chat completions (sync & SSE stream, multimodal image_url, agent or direct mode)',
        },
      },
      '/v1/images/generations': {
        post: { summary: 'OpenAI-compatible image generation via Google Gemini/Imagen or OpenAI endpoints' },
      },
      '/v1/models': { get: { summary: 'List registered models and vendor endpoints' }, post: { summary: 'Register custom model' } },
      '/v1/models/routing': { get: { summary: 'Inspect dynamic routing profiles' }, post: { summary: 'Apply routing strategy or autoSpecialized toggle' } },
      '/v1/models/sync': { post: { summary: 'Sync live vendor model catalogs & specs' } },
      '/v1/models/endpoints': { get: { summary: 'List vendor endpoints' }, post: { summary: 'Add/update vendor endpoint' } },
      '/v1/sessions/{id}/chat': { post: { summary: 'Stateful interactive session chat (supports images[])' } },
      '/v1/sessions/{id}/chat/stream': { post: { summary: 'Stateful interactive session SSE stream (supports images[])' } },
      '/v1/desktop/input': { post: { summary: 'Execute desktop action with optional verifyChange before/after frame diff' } },
    },
  };
}

function sendOpenAiError(
  res: http.ServerResponse,
  status: number,
  message: string,
  code: string = 'invalid_request_error',
  type: string = 'invalid_request_error'
) {
  sendJson(res, status, {
    error: { message, type,
      code,
    },
  });
}

function sanitizeSessionSegment(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
}

interface OpenAiAuthResult {
  ok: boolean;
  status: number;
  actorId?: string;
  identityId?: string;
  isAdmin?: boolean;
  error?: string;
}

function authenticateOpenAiRequest(
  req: http.IncomingMessage,
  parsedUrl: url.UrlWithParsedQuery
): OpenAiAuthResult {
  let rawKey = '';
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    rawKey = authHeader.slice(7).trim();
  } else if (req.headers['x-api-key']) {
    rawKey = String(req.headers['x-api-key']).trim();
  } else if (req.headers['x-brain-token']) {
    rawKey = String(req.headers['x-brain-token']).trim();
  } else if (parsedUrl.query && parsedUrl.query.token) {
    rawKey = String(parsedUrl.query.token).trim();
  }

  if (rawKey) {
    const serverToken = resolveServerToken();
    if (verifyAuth(req, parsedUrl, serverToken, true)) {
      const requested = req.headers['x-tenant-id'] ? String(req.headers['x-tenant-id']).trim() : 'local_admin';
      return {
        ok: true,
        status: 200,
        actorId: sanitizeSessionSegment(requested) || 'local_admin',
        isAdmin: true,
      };
    }

    if (rawKey.startsWith('bid_')) {
      const verified = agentIdentityStore.verifyToken(rawKey);
      if (verified.valid && verified.identity) {
        return {
          ok: true,
          status: 200,
          actorId: verified.identity.identityId,
          identityId: verified.identity.identityId,
          isAdmin: false,
        };
      }
      return {
        ok: false,
        status: 401,
        error: `Unauthorized: ${verified.reason || 'Invalid agent identity token'}`,
      };
    }

    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: Invalid server token or agent identity token.',
    };
  }

  const authRequired = resolveAuthRequired() || process.env.BRAIN_REQUIRE_AUTH === 'true';
  if (authRequired) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Provide BRAIN_SERVER_TOKEN or a scoped bid_ agent identity token.',
    };
  }

  return {
    ok: true,
    status: 200,
    actorId: 'local_default',
    isAdmin: true,
  };
}

export async function handleOpenAiCompatRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  _parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  // GET /v1/openapi.json
  if (pathname === '/v1/openapi.json' && method === 'GET') {
    sendJson(res, 200, buildOpenAiServiceSpec());
    return true;
  }

  // POST /v1/images/generations
  if (pathname === '/v1/images/generations' && method === 'POST') {
    const authResult = authenticateOpenAiRequest(req, _parsedUrl);
    if (!authResult.ok || !authResult.actorId) {
      sendOpenAiError(res, authResult.status, authResult.error || 'Unauthorized', 'unauthorized', 'authentication_error');
      return true;
    }

    const body = await parseJsonBody(req, { maxBytes: 2 * 1024 * 1024, requireContentType: false });
    const prompt = String(body?.prompt || '').trim();
    if (!prompt) {
      sendOpenAiError(res, 400, 'Missing required "prompt" field.');
      return true;
    }

    const genRes = await generateImage({ prompt, ...(typeof body.model === 'string' && body.model.trim() ? { model: body.model.trim() } : {}),
      ...(typeof body.endpoint === 'string' && body.endpoint.trim() ? { endpoint: body.endpoint.trim() } : {}),
      ...(typeof body.size === 'string' && body.size.trim() ? { size: body.size.trim() } : {}),
      ...(typeof body.aspectRatio === 'string' && body.aspectRatio.trim() ? { aspectRatio: body.aspectRatio.trim() } : {}),
      ...(typeof body.savePath === 'string' && body.savePath.trim() ? { savePath: body.savePath.trim() } : {}),
    });

    if (!genRes.success) {
      sendOpenAiError(res, 502, genRes.error || 'Image generation failed.', 'image_generation_failed', 'api_error');
      return true;
    }

    sendJson(res, 200, {
      created: Math.floor(Date.now() / 1000),
      provider: genRes.provider,
      model: genRes.model,
      data: [
        {
          b64_json: genRes.base64,
          mime_type: genRes.mimeType,
          ...(genRes.revisedPrompt ? { revised_prompt: genRes.revisedPrompt } : {}),
          ...(genRes.filePath ? { file_path: genRes.filePath } : {}),
        },
      ],
    });
    return true;
  }

  // POST /v1/chat/completions
  if (pathname === '/v1/chat/completions' && method === 'POST') {
    const authResult = authenticateOpenAiRequest(req, _parsedUrl);
    if (!authResult.ok || !authResult.actorId) {
      sendOpenAiError(res, authResult.status, authResult.error || 'Unauthorized', 'unauthorized', 'authentication_error');
      return true;
    }
    const actorId = authResult.actorId;

    const body = await parseJsonBody(req, { maxBytes: 12 * 1024 * 1024, requireContentType: false });
    const messages = Array.isArray(body?.messages) ? body.messages : null;
    if (!messages || messages.length === 0) {
      sendOpenAiError(res, 400, 'Missing or empty "messages" array.');
      return true;
    }

    const extracted = extractOpenAiChatMessages(messages);
    const normalizedImages = await normalizeInboundImages(
      [...extracted.rawImages, ...(Array.isArray(body?.images) ? body.images : [])],
      { maxImages: 4, maxBytesPerImage: 6 * 1024 * 1024 }
    );

    const rawModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
    let profileId =
      typeof body.brain_profile === 'string' && body.brain_profile.trim()
        ? body.brain_profile.trim()
        : typeof body.profile === 'string' && body.profile.trim()
        ? body.profile.trim()
        : '';
    let modelOverride: string | undefined;

    if (rawModel.toLowerCase().startsWith('brain:')) {
      profileId = rawModel.slice('brain:'.length).trim() || profileId || 'developer';
    } else if (rawModel && rawModel.toLowerCase() !== 'default' && rawModel.toLowerCase() !== 'brain') {
      modelOverride = rawModel;
    }

    const mode = String(body.brain_mode || 'agent').toLowerCase() === 'direct' ? 'direct' : 'agent';
    const wantStream = Boolean(body.stream);
    const completionId = `chatcmpl-${crypto.randomUUID()}`;
    const createdSec = Math.floor(Date.now() / 1000);

    let effectivePrompt = extracted.promptText;
    let effectiveSystem = extracted.systemPrompt;
    const respFmt = body.response_format?.type;
    const requestedMaxTokens =
      typeof body.max_completion_tokens === 'number'
        ? body.max_completion_tokens
        : typeof body.max_tokens === 'number'
          ? body.max_tokens
          : undefined;
    const responseSchemaFingerprint = body.response_format
      ? crypto.createHash('sha256').update(JSON.stringify(body.response_format)).digest('hex').slice(0, 16)
      : 'none';

    if (respFmt === 'json_object' || respFmt === 'json_schema') {
      const schemaSnippet =
        respFmt === 'json_schema' && body.response_format?.json_schema
          ? `\nTarget JSON Schema:\n${JSON.stringify(body.response_format.json_schema)}`
          : '';
      const jsonDirective = `IMPORTANT: Respond ONLY with valid JSON matching the requested schema, with no markdown fences.${schemaSnippet}`;
      effectiveSystem = effectiveSystem ? `${effectiveSystem}\n\n${jsonDirective}` : jsonDirective;
      if (mode === 'agent') {
        effectivePrompt = `${effectivePrompt}\n\n[Output Format Requirement: Respond ONLY with valid JSON.${schemaSnippet ? ' Follow the schema in system instructions.' : ''}]`;
      }
    }

    // 1. Direct LLM Mesh mode (bypasses tool loop; fast stateless/gateway completions)
    if (mode === 'direct') {
      const clientAbort = new AbortController();
      const onClientClose = () => {
        if (!res.writableEnded && !clientAbort.signal.aborted) {
          clientAbort.abort(new Error('Client disconnected'));
        }
      };
      // IncomingMessage 'close' also fires after a normally consumed body;
      // only an aborted request or prematurely closed response cancels inference.
      req.on('aborted', onClientClose);
      res.on('close', onClientClose);
      if (req.aborted || res.destroyed) onClientClose();
      try {
      if (clientAbort.signal.aborted) return true;

      const callMeta: { modelId?: string; usage?: { prompt: number; completion: number; total: number } } = {};
      const callOpts = {
        system: effectiveSystem,
        ...(modelOverride ? { modelOverride } : {}),
        ...(normalizedImages.length > 0 ? { images: normalizedImages } : {}),
        signal: clientAbort.signal,
        config: {
          ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}),
          ...(typeof requestedMaxTokens === 'number' ? { maxTokens: requestedMaxTokens } : {}),
          ...(body.response_format ? { response_format: body.response_format } : {}),
        },
        _callMeta: callMeta,
      };

      if (wantStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        const sendChunk = (delta: Record<string, any>, finishReason: string | null = null, usedModel?: string) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(
            `data: ${JSON.stringify({
              id: completionId,
              object: 'chat.completion.chunk',
              created: createdSec,
              model: usedModel || callMeta.modelId || modelOverride || modelManager.getActiveModelId(),
              choices: [{ index: 0, delta, finish_reason: finishReason }],
            })}\n\n`
          );
        };

        try {
          sendChunk({ role: 'assistant' }, null);
          const streamRes = await modelManager.generateStream(effectivePrompt, callOpts, (chunk: string) => {
            if (chunk) sendChunk({ content: chunk }, null);
          });
          const usedModel = callMeta.modelId || streamRes?.modelId || modelOverride || modelManager.getActiveModelId();
          sendChunk({}, 'stop', usedModel);
          if (!res.destroyed && !res.writableEnded) res.write('data: [DONE]\n\n');
        } catch (err: any) {
          if (!res.destroyed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ error: { message: err?.message || 'Stream failed' } })}\n\n`);
            res.write('data: [DONE]\n\n');
          }
        } finally {
          if (!res.destroyed && !res.writableEnded) res.end();
        }
        return true;
      }

      const cacheHeader = String(req.headers['x-brain-cache'] || '').toLowerCase().trim();
      const cacheEnabled =
        config.get('cache.apiResponseEnabled', true) !== false && body.brain_cache !== false;
      const cacheTtlMs = Math.max(0, Number(config.get('cache.apiResponseTtlMs', 300_000)) || 300_000);
      const tempVal = typeof body.temperature === 'number' ? body.temperature : undefined;
      const deterministicTemp = tempVal === undefined || tempVal <= 0.3;
      const canReadCache = cacheEnabled && deterministicTemp && cacheHeader !== 'bypass' && cacheHeader !== 'no-cache';
      const canWriteCache = cacheEnabled && deterministicTemp && cacheTtlMs > 0;
      const imageHashes = normalizedImages.map((img) =>
        crypto.createHash('sha256').update(img.base64).digest('hex').slice(0, 16)
      );
      const cacheKeyModel = modelOverride || modelManager.getActiveModelId();
      const responseCacheKey = buildApiCacheKey({
        tenantId: actorId,
        model: cacheKeyModel,
        system: effectiveSystem,
        prompt: effectivePrompt,
        responseFormat: `v2:${respFmt ? String(respFmt) : 'text'}:max=${requestedMaxTokens ?? 'auto'}:schema=${responseSchemaFingerprint}`,
        temperature: tempVal,
        imageHashes,
      });

      if (canReadCache) {
        const cached = apiResponseCache.get(responseCacheKey);
        if (cached) {
          res.setHeader('X-Brain-Cache', 'HIT');
          sendJson(res, 200, {
            id: completionId,
            object: 'chat.completion',
            created: createdSec,
            model: cached.model,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: cached.text },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: cached.usage.prompt || 0,
              completion_tokens: cached.usage.completion || 0,
              total_tokens: cached.usage.total || 0,
            },
            brain: {
              mode: 'direct',
              actorId,
              tenantId: actorId,
              cacheHit: true,
              cachedAt: cached.cachedAt,
            },
          });
          return true;
        }
      }

      const text = await modelManager.generate(effectivePrompt, callOpts);
      if (clientAbort.signal.aborted || res.destroyed) return true;
      const usedModel = callMeta.modelId || modelOverride || modelManager.getActiveModelId();
      const usage = callMeta.usage || modelManager.getLastUsage() || { prompt: 0, completion: 0, total: 0 };

      let isValidForCache = canWriteCache;
      if (isValidForCache && (respFmt === 'json_object' || respFmt === 'json_schema')) {
        try {
          JSON.parse(String(text || '').trim());
        } catch {
          isValidForCache = false;
        }
      }

      if (isValidForCache) {
        apiResponseCache.set(
          responseCacheKey,
          {
            model: usedModel,
            text,
            usage: {
              prompt: usage.prompt || 0,
              completion: usage.completion || 0,
              total: usage.total || 0,
            },
            cachedAt: new Date().toISOString(),
          },
          cacheTtlMs
        );
      }

      res.setHeader('X-Brain-Cache', 'MISS');
      sendJson(res, 200, {
        id: completionId,
        object: 'chat.completion',
        created: createdSec,
        model: usedModel,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: text },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: usage.prompt || 0,
          completion_tokens: usage.completion || 0,
          total_tokens: usage.total || 0,
        },
        brain: {
          mode: 'direct',
          actorId,
          tenantId: actorId,
          cacheHit: false,
        },
      });
      return true;
      } catch (err) {
        if (clientAbort.signal.aborted || res.destroyed) return true;
        throw err;
      } finally {
        req.off('aborted', onClientClose);
        res.off('close', onClientClose);
      }
    }

    // 2. Full Agent Harness mode (tenant-namespaced session isolation)
    const rawStickyId =
      typeof body.brain_session_id === 'string' && body.brain_session_id.trim()
        ? body.brain_session_id.trim()
        : typeof body.user === 'string' && body.user.trim()
        ? body.user.trim()
        : '';
    const isStateless = !rawStickyId;
    const scopedSessionId = rawStickyId
      ? `api-${sanitizeSessionSegment(actorId)}-${sanitizeSessionSegment(rawStickyId)}`
      : `api-${sanitizeSessionSegment(actorId)}-ephem-${crypto.randomUUID().slice(0, 8)}`;

    const session = stateManager.loadSession(scopedSessionId);
    if (!session.context) session.context = {};
    session.context.channel = 'api';
    session.context.tenantId = actorId;
    if (authResult.identityId) {
      session.context.agentIdentityId = authResult.identityId;
    }

    const prevModel = session.context.model;
    const prevActiveModel = session.context.activeModel;

    if (profileId && session.profile?.profileId !== profileId) {
      orchestrator.switchProfile(session, profileId);
    }
    if (modelOverride) {
      session.context.model = modelOverride;
      session.context.activeModel = modelOverride;
    }
    if (effectiveSystem) {
      effectivePrompt = `[API System Instruction]\n${effectiveSystem}\n\n[User Request]\n${effectivePrompt}`;
    }
    if (normalizedImages.length > 0) {
      session.context._pendingVisionImages = normalizedImages;
    }

    const WINDOW_SIZE = resolveHistoryLimit(session.profile);
    const prevHistory = (session.history || []).slice(-WINDOW_SIZE);

    if (wantStream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const sendChunk = (delta: Record<string, any>, finishReason: string | null = null, extra: Record<string, any> = {}) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created: createdSec,
            model: modelOverride || modelManager.getActiveModelId(),
            choices: [{ index: 0, delta, finish_reason: finishReason }],
            ...extra,
          })}\n\n`
        );
      };

      let wasInterrupted = false;
      try {
        sendChunk({ role: 'assistant' }, null);
        const result = await withExplicitModelOverride(
          Boolean(modelOverride),
          () => runner.run(session, effectivePrompt, prevHistory),
          modelOverride || null
        );
        wasInterrupted = Boolean(result.interrupted);
        if (isStateless && wasInterrupted) {
          session.context._ephemeralApprovalExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
          try {
            stateManager.saveSessionSync(session);
          } catch {}
        }
        const outputText = String(result.output || '');
        sendChunk({ content: outputText }, null);
        sendChunk({}, result.interrupted ? 'tool_calls' : 'stop', {
          brain: {
            mode: 'agent',
            sessionId: scopedSessionId,
            profileId: session.profile?.profileId || 'developer',
            interrupted: Boolean(result.interrupted),
            interruptId: result.interruptId || null,
            ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
            stats: result.stats || {},
          },
        });
        res.write('data: [DONE]\n\n');
      } catch (err: any) {
        res.write(`data: ${JSON.stringify({ error: { message: err?.message || 'Agent stream failed' } })}\n\n`);
        res.write('data: [DONE]\n\n');
      } finally {
        delete session.context._pendingVisionImages;
        if (modelOverride) {
          session.context.model = prevModel;
          session.context.activeModel = prevActiveModel;
        }
        if (isStateless && !wasInterrupted) {
          try {
            stateManager.deleteSession(scopedSessionId);
          } catch {}
        }
        if (!res.writableEnded) res.end();
      }
      return true;
    }

    let wasInterrupted = false;
    try {
      const result = await withExplicitModelOverride(
        Boolean(modelOverride),
        () => runner.run(session, effectivePrompt, prevHistory),
        modelOverride || null
      );
      wasInterrupted = Boolean(result.interrupted);
      if (isStateless && wasInterrupted) {
        session.context._ephemeralApprovalExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
        try {
          stateManager.saveSessionSync(session);
        } catch {}
      }
      const totalTokens = Number(result.stats?.tokens || 0);
      const lastUsage = modelManager.getLastUsage() || { prompt: 0, completion: 0, total: totalTokens };
      sendJson(res, 200, {
        id: completionId,
        object: 'chat.completion',
        created: createdSec,
        model: modelOverride || session.context?.activeModel || modelManager.getActiveModelId(),
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: result.output || '',
            },
            finish_reason: result.interrupted ? 'tool_calls' : 'stop',
          },
        ],
        usage: {
          prompt_tokens: lastUsage.prompt || 0,
          completion_tokens: lastUsage.completion || Math.max(0, totalTokens - (lastUsage.prompt || 0)),
          total_tokens: totalTokens || lastUsage.total || 0,
        },
        brain: {
          mode: 'agent',
          actorId,
          tenantId: actorId,
          sessionId: scopedSessionId,
          profileId: session.profile?.profileId || 'developer',
          interrupted: Boolean(result.interrupted),
          interruptId: result.interruptId || null,
          ...(Array.isArray((result as any).attachments) ? { attachments: (result as any).attachments } : {}),
          stats: result.stats || {},
        },
      });
      return true;
    } finally {
      delete session.context._pendingVisionImages;
      if (modelOverride) {
        session.context.model = prevModel;
        session.context.activeModel = prevActiveModel;
      }
      if (isStateless && !wasInterrupted) {
        try {
          stateManager.deleteSession(scopedSessionId);
        } catch {}
      }
    }
  }

  return false;
}
