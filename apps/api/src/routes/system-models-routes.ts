// src/server/routes/system-models-routes.ts
// Sub-router extracted from system-routes.ts: /v1/models* endpoints

import http from 'http';
import url from 'url';
import { modelManager } from 'ryuis-brain/runtime';
import { stateManager } from 'ryuis-brain/runtime';
import { logger } from 'ryuis-brain/runtime';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleSystemModelRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/models')) return false;

  // GET /v1/models (supports optional ?kind=<kind> filter)
  if (pathname === '/v1/models' && method === 'GET') {
    const kindFilter = typeof parsedUrl.query?.kind === 'string' ? parsedUrl.query.kind.trim().toLowerCase() : '';
    const allDetails = modelManager.listModels();
    const filteredDetails = kindFilter
      ? allDetails.filter((m: any) => String(m?.kind || 'chat').toLowerCase() === kindFilter)
      : allDetails;
    sendJson(res, 200, {
      models: filteredDetails.map((m: any) => m.id),
      modelDetails: filteredDetails,
      endpoints: modelManager.listEndpoints(),
      features: modelManager.getFeatureModels(),
      activeModel: modelManager.getActiveModelId(),
      defaultModel: modelManager.defaultModelId,
    });
    return true;
  }

  // GET /v1/models/features
  if (pathname === '/v1/models/features' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      features: modelManager.getFeatureModels(),
    });
    return true;
  }

  // POST /v1/models/features
  if (pathname === '/v1/models/features' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const result = modelManager.setFeatureModel(body.slot || body.feature, body.modelId);
      sendJson(res, 200, {
        success: true,
        ...result,
        features: modelManager.getFeatureModels(),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // PATCH /v1/models/:id/kind
  const modelKindMatch = pathname.match(/^\/v1\/models\/([^/]+)\/kind$/);
  if (modelKindMatch && (method === 'PATCH' || method === 'POST')) {
    const targetId = decodeURIComponent(modelKindMatch[1]);
    const body = await parseJsonBody(req);
    try {
      const result = modelManager.setModelKind(targetId, body.kind);
      sendJson(res, 200, { success: true, ...result });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/models/enrich (Multi-catalog + optional official-doc web enrichment)
  if (pathname === '/v1/models/enrich' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const result = await modelManager.enrichModelMetadata({
        ...(typeof body.modelId === 'string' && body.modelId.trim() ? { modelId: body.modelId.trim() } : {}),
        missingOnly: body.missingOnly !== undefined ? Boolean(body.missingOnly) : !body.modelId,
        useWeb: Boolean(body.useWeb),
        dryRun: Boolean(body.dryRun),
        forceRefresh: Boolean(body.forceRefresh),
      });
      sendJson(res, 200, { success: true, ...result });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/models (Dynamic model registration)
  if (pathname === '/v1/models' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const added = modelManager.addModel(body.id, body);
      sendJson(res, 201, { success: true, model: added });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/models/sync (Vendor catalog discovery & live spec sync)
  if (pathname === '/v1/models/sync' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const endpoints = Array.isArray(body.endpoints)
        ? body.endpoints.map((e: any) => String(e).trim()).filter(Boolean)
        : typeof body.endpoint === 'string' && body.endpoint.trim()
        ? [body.endpoint.trim()]
        : undefined;

      const disableProbe = body.probe === false || Boolean(body.dryRun);
      const report = await modelManager.syncVendorCatalog({
        ...(endpoints && endpoints.length > 0 ? { endpoints } : {}),
        dryRun: Boolean(body.dryRun),
        addNew: body.addNew !== undefined ? Boolean(body.addNew) : true,
        prune: Boolean(body.prune),
        filter: typeof body.filter === 'string' && body.filter.trim() ? body.filter.trim() : undefined,
        limit: body.limit !== undefined && Number.isFinite(Number(body.limit)) ? Number(body.limit) : undefined,
        includeUnconfigured: Boolean(body.includeUnconfigured),
        autoEnrich: body.autoEnrich !== false,
        autoHealSlots: body.autoHealSlots !== false,
        probe: !disableProbe,
        probeLimit: disableProbe ? 0 : (Number.isFinite(Number(body.probeLimit)) ? Number(body.probeLimit) : 5),
      });
      sendJson(res, 200, { success: true, report });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/models/endpoints
  if (pathname === '/v1/models/endpoints' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      endpoints: modelManager.listEndpoints(),
    });
    return true;
  }

  // POST /v1/models/endpoints
  if (pathname === '/v1/models/endpoints' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      if (!body.name || typeof body.name !== 'string') {
        sendJson(res, 400, { error: 'Field "name" is required.' });
        return true;
      }
      const saved = modelManager.upsertEndpoint(body.name, body);
      sendJson(res, 201, { success: true, name: body.name.trim(), endpoint: saved });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // DELETE /v1/models/endpoints/:name
  const endpointDeleteMatch = pathname.match(/^\/v1\/models\/endpoints\/([^/]+)$/);
  if (endpointDeleteMatch && method === 'DELETE') {
    const targetName = decodeURIComponent(endpointDeleteMatch[1]);
    const force = parsedUrl.query?.force === 'true' || parsedUrl.query?.force === '1';
    try {
      const result = modelManager.removeEndpoint(targetName, { force });
      sendJson(res, 200, { success: true, ...result });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/models/routing/advise (Opt-in multi-vendor + local AI Routing Advisor)
  if (pathname === '/v1/models/routing/advise' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const advisor = await modelManager.adviseRoutingAsync({
        scope: typeof body.scope === 'string' ? body.scope : undefined,
        goal: typeof body.goal === 'string' ? body.goal : undefined,
        endpoint: typeof body.endpoint === 'string' && body.endpoint.trim() ? body.endpoint.trim() : undefined,
        judgeModel: typeof body.judgeModel === 'string' && body.judgeModel.trim() ? body.judgeModel.trim() : undefined,
        useWeb: Boolean(body.useWeb),
        apply: Boolean(body.apply),
      });
      sendJson(res, 200, {
        success: true,
        advisor,
        routing: modelManager.getRoutingSummary(),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/models/routing
  if (pathname === '/v1/models/routing' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      routing: modelManager.getRoutingSummary(),
    });
    return true;
  }

  // POST /v1/models/routing (Apply dynamic routing strategy or toggle autoSpecialized)
  if (pathname === '/v1/models/routing' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      let applied: any = null;
      if (typeof body.autoSpecialized === 'boolean') {
        modelManager.setAutoSpecialized(body.autoSpecialized);
      }
      if (body.allowPreview === true || body.allowPreview === false) {
        modelManager.setAllowPreview(body.allowPreview);
      } else if (body.allowPreview === null || body.allowPreview === 'auto') {
        modelManager.setAllowPreview(undefined);
      }
      if (typeof body.reasoningEffort === 'string' && body.reasoningEffort.trim()) {
        modelManager.setReasoningEffort(body.reasoningEffort.trim() as any, typeof body.modelId === 'string' ? body.modelId.trim() : undefined);
      }
      if (body.strategy !== undefined && body.strategy !== null && String(body.strategy).trim() !== '') {
        applied = modelManager.applyRoutingStrategy(body.strategy, {
          dryRun: Boolean(body.dryRun),
          updateDefault: body.updateDefault !== undefined ? Boolean(body.updateDefault) : true,
          updateSpecialized: body.updateSpecialized !== undefined ? Boolean(body.updateSpecialized) : true,
        });
      }
      sendJson(res, 200, {
        success: true,
        ...(applied ? { applied } : {}),
        routing: modelManager.getRoutingSummary(),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // DELETE /v1/models/:id (Remove model)
  const modelDeleteMatch = pathname.match(/^\/v1\/models\/([^/]+)$/);
  if (modelDeleteMatch && method === 'DELETE') {
    const targetId = decodeURIComponent(modelDeleteMatch[1]);
    try {
      modelManager.removeModel(targetId);
      sendJson(res, 200, { success: true, removed: targetId });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/models/active
  if (pathname === '/v1/models/active' && method === 'POST') {
    const body = await parseJsonBody(req);
    const targetModel = body.modelId;
    if (modelManager.models.has(targetModel)) {
      modelManager.setActiveModel(targetModel);
      if (typeof body.sessionId === 'string' && body.sessionId.trim()) {
        try {
          const sess = stateManager.loadSession(body.sessionId.trim());
          if (!sess.context) sess.context = {};
          sess.context.model = targetModel;
          sess.context.modelPinExplicit = true;
          (sess.context as any).activeModel = targetModel;
          stateManager.saveSession(sess);
        } catch (err: any) {
          logger.debug(`[SystemModelsRoutes] Failed to pin active model on session ${body.sessionId}: ${err?.message || err}`);
        }
      }
      sendJson(res, 200, { success: true, activeModel: targetModel });
    } else {
      sendJson(res, 400, { error: `Model [${targetModel}] not registered` });
    }
    return true;
  }

  return false;
}
