// src/server/routes/system-routes.ts
// System, Model, Config, Env, Profile, Skills, Harness2 & Gateway API Routes

import http from 'http';
import url from 'url';
import config from '../../infra/config';
import runner from '../../core/engine/runner';
import modelManager from '../../models';
import assistant from '../../modules/tasks';
import { sendJson, parseJsonBody } from '../middleware/http-utils';

export async function handleSystemRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  // GET /v1/health
  if (pathname === '/v1/health' && method === 'GET') {
    const envStatus = config.getEnvStatus(true);
    sendJson(res, 200, {
      status: 'healthy',
      activeModel: modelManager.getActiveModelId(),
      models: Array.from(modelManager.models.keys()),
      profiles: runner.listProfiles().map((p: any) => p.profileId),
      agentBackend: 'ready',
      needsOnboarding: envStatus.needsOnboarding,
      hasAnyApiKey: envStatus.hasAnyApiKey,
    });
    return true;
  }

  // GET /v1/models
  if (pathname === '/v1/models' && method === 'GET') {
    sendJson(res, 200, {
      models: Array.from(modelManager.models.keys()),
      activeModel: modelManager.getActiveModelId(),
      defaultModel: modelManager.defaultModelId,
    });
    return true;
  }

  // POST /v1/models (동적 모델 등록)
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

  // DELETE /v1/models/:id (모델 삭제)
  const modelDeleteMatch = pathname.match(/^\/v1\/models\/([^/]+)$/);
  if (modelDeleteMatch && method === 'DELETE') {
    const targetId = modelDeleteMatch[1];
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
      sendJson(res, 200, { success: true, activeModel: targetModel });
    } else {
      sendJson(res, 400, { error: `Model [${targetModel}] not registered` });
    }
    return true;
  }

  // GET /v1/config (마스킹된 설정 조회)
  if (pathname === '/v1/config' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      config: config.getAll(true),
    });
    return true;
  }

  // POST /v1/config/key (API 키 등록)
  if (pathname === '/v1/config/key' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const result = config.setApiKey(body.provider, body.apiKey);
      sendJson(res, 200, { success: true, result });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/env
  if (pathname === '/v1/env' && method === 'GET') {
    const envStatus = config.getEnvStatus(true);
    sendJson(res, 200, {
      success: true,
      ...envStatus,
      activeModel: modelManager.getActiveModelId(),
      models: Array.from(modelManager.models.keys()),
    });
    return true;
  }

  // POST /v1/env
  if (pathname === '/v1/env' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      if (body.init === true && !body.variables && !body.key) {
        config.ensureEnvTemplate();
      } else if (body.variables && typeof body.variables === 'object') {
        config.setEnvVariablesBatch(body.variables);
      } else if (body.key) {
        config.setEnvVariable(String(body.key), String(body.value ?? ''));
      } else {
        sendJson(res, 400, { error: 'Provide "variables" object or "key"/"value" pair' });
        return true;
      }

      if (body.defaultModel && modelManager.models.has(body.defaultModel)) {
        try {
          modelManager.setDefaultModel(body.defaultModel);
          modelManager.setActiveModel(body.defaultModel);
        } catch (_) {}
      }

      const envStatus = config.getEnvStatus(true);
      sendJson(res, 200, {
        success: true,
        ...envStatus,
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // DELETE /v1/env/:key
  const envDeleteMatch = pathname.match(/^\/v1\/env\/([^/]+)$/);
  if (envDeleteMatch && method === 'DELETE') {
    const targetKey = decodeURIComponent(envDeleteMatch[1]);
    try {
      config.unsetEnvVariable(targetKey);
      const envStatus = config.getEnvStatus(true);
      sendJson(res, 200, {
        success: true,
        removed: targetKey.trim().toUpperCase(),
        ...envStatus,
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/profiles
  if (pathname === '/v1/profiles' && method === 'GET') {
    sendJson(res, 200, {
      profiles: runner.listProfiles(),
      activeProfile: config.get('default.profile', 'developer'),
    });
    return true;
  }

  // GET /v1/skills
  if (pathname === '/v1/skills' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      skills: runner.listSkills(),
    });
    return true;
  }

  // GET /v1/harness2/status
  if (pathname === '/v1/harness2/status' && method === 'GET') {
    const domainLib = require('../../core/memory/domain-library').default || require('../../core/memory/domain-library');
    const spec = require('../../core/engine/harness2-spec').default || require('../../core/engine/harness2-spec');
    sendJson(res, 200, {
      success: true,
      components: spec.SUPPORTED_COMPONENTS,
      domainCount: domainLib.cache?.size || 0,
      domains: Array.from(domainLib.cache?.keys() || []),
    });
    return true;
  }

  // GET /v1/harness2/domains
  if (pathname === '/v1/harness2/domains' && method === 'GET') {
    const domainLib = require('../../core/memory/domain-library').default || require('../../core/memory/domain-library');
    const domains = Array.from((domainLib.cache?.entries() || []) as [string, any][]).map(([name, data]) => ({
      name,
      lessonsCount: (data.lessons || []).length,
      description: data.description || '',
    }));
    sendJson(res, 200, { success: true, domains });
    return true;
  }

  // GET /v1/harness2/guidance
  if (pathname === '/v1/harness2/guidance' && method === 'GET') {
    const domainLib = require('../../core/memory/domain-library').default || require('../../core/memory/domain-library');
    const domain = (parsedUrl.query?.domain as string) || 'general';
    const guidance = domainLib.getDomainGuidance(domain, 20);
    sendJson(res, 200, { success: true, domain, guidance });
    return true;
  }

  // POST /v1/harness2/reflect
  if (pathname === '/v1/harness2/reflect' && method === 'POST') {
    const domainLib = require('../../core/memory/domain-library').default || require('../../core/memory/domain-library');
    const body = await parseJsonBody(req);
    const lesson = domainLib.reflect({
      taskPrompt: body.taskPrompt || body.lesson || '',
      resultOutput: body.resultOutput || 'Reflection recorded via API',
      success: body.success !== false,
      domain: body.domain || 'general',
    });
    sendJson(res, 201, { success: true, lesson });
    return true;
  }

  // POST /v1/projects/decompose
  if (pathname === '/v1/projects/decompose' && method === 'POST') {
    const { projectOrchestrator } = require('../../modules/tasks');
    const body = await parseJsonBody(req);
    if (!body.goal) {
      sendJson(res, 400, { error: 'Field "goal" is required' });
      return true;
    }
    const plan = projectOrchestrator.decomposeProject(body.goal, {
      profileId: body.profileId || 'game-developer',
      autoEnqueue: body.autoEnqueue !== false,
    });
    sendJson(res, 201, { success: true, plan });
    return true;
  }

  // GET /v1/gateway/status
  if (pathname === '/v1/gateway/status' && method === 'GET') {
    const GateStoreMod = require('../../gateway/gateStore');
    const GateStore = GateStoreMod.GateStore || GateStoreMod.default || GateStoreMod;
    const PATHS = require('../../infra/paths').default || require('../../infra/paths');
    let gatesSummary = { total: 0, pending: 0 };
    try {
      const store = typeof GateStore.getSharedInstance === 'function'
        ? GateStore.getSharedInstance(PATHS.gateway)
        : new GateStore({ dataDir: PATHS.gateway });
      gatesSummary = typeof store.countByStatus === 'function'
        ? store.countByStatus()
        : { total: store.list().length, pending: store.list('pending').length };
    } catch (_) {}

    sendJson(res, 200, {
      success: true,
      runtime: {
        uptime: process.uptime(),
        nodeVersion: process.version,
        platform: process.platform,
      },
      models: {
        active: modelManager.getActiveModelId(),
        registered: Array.from(modelManager.models.keys()),
      },
      profiles: runner.listProfiles().map((p: any) => p.profileId),
      skillsCount: runner.listSkills().length,
      assistant: assistant.getStatus(),
      gates: gatesSummary,
    });
    return true;
  }

  // GET /v1/gateway/gates
  if (pathname === '/v1/gateway/gates' && method === 'GET') {
    const GateStoreMod = require('../../gateway/gateStore');
    const GateStore = GateStoreMod.GateStore || GateStoreMod.default || GateStoreMod;
    const PATHS = require('../../infra/paths').default || require('../../infra/paths');
    const store = typeof GateStore.getSharedInstance === 'function'
      ? GateStore.getSharedInstance(PATHS.gateway)
      : new GateStore({ dataDir: PATHS.gateway });
    const statusFilter = parsedUrl.query?.status as string | undefined;
    sendJson(res, 200, {
      success: true,
      gates: store.list(statusFilter),
    });
    return true;
  }

  return false;
}

