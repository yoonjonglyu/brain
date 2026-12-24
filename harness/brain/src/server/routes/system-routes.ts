// src/server/routes/system-routes.ts
// System, Model, Config, Env, Profile, Skills, Harness2 & Gateway API Routes

import http from 'http';
import url from 'url';
import { configuredLocale } from '../../infra/i18n/session-locale.js';
import config from '../../infra/config/index.js';
import runner from '../../core/engine/runner.js';
import modelManager from '../../models/index.js';
import assistant from '../../modules/tasks/index.js';
import { projectOrchestrator } from '../../modules/tasks/index.js';
import domainLib from '../../core/memory/domain-library.js';
import spec from '../../core/engine/harness2-spec.js';
import GateStore from '../../gateway/gateStore.js';
import approvalGrantManager from '../../guards/approval-grants.js';
import orchestrator from '../../core/skills/orchestrator.js';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import brainUpdater from '../../infra/updater.js';
import stateManager from '../../infra/state/index.js';
import dataManager from '../../infra/data-manager.js';
import {
  createBackupArchive,
  listBackupArchives,
  verifyBackupArchive,
} from '../../infra/backup/index.js';
import {
  applySelfSetting,
  getSelfConfigHistory,
  listSettingSchemas,
  resolveSelfConfigRiskTier,
  revertSelfSetting,
} from '../../infra/config/self-registry.js';
import { inspectSelfAsync } from '../../agent-tools/self/index.js';
import { apiResponseCache } from '../../infra/cache/index.js';
import skillLoader from '../../core/skills/skill-loader.js';
import skillTool from '../../agent-tools/skill/index.js';
import pluginLoader, { listOfficialPluginCatalog, installBundledPlugin, OFFICIAL_PLUGIN_CATALOG } from '../../plugins/index.js';
import mcpClientManager from '../../plugins/mcp/mcp-client.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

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
      locale: configuredLocale(),
      version: PACKAGE_VERSION,
      installMode: brainUpdater.detectInstallMode(),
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
      modelDetails: modelManager.listModels(),
      endpoints: modelManager.listEndpoints(),
      activeModel: modelManager.getActiveModelId(),
      defaultModel: modelManager.defaultModelId,
    });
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

      const report = await modelManager.syncVendorCatalog({
        ...(endpoints && endpoints.length > 0 ? { endpoints } : {}),
        dryRun: Boolean(body.dryRun),
        addNew: body.addNew !== undefined ? Boolean(body.addNew) : true,
        prune: Boolean(body.prune),
        filter: typeof body.filter === 'string' && body.filter.trim() ? body.filter.trim() : undefined,
        limit: body.limit !== undefined && Number.isFinite(Number(body.limit)) ? Number(body.limit) : undefined,
        includeUnconfigured: Boolean(body.includeUnconfigured),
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
        } catch {}
      }
      sendJson(res, 200, { success: true, activeModel: targetModel });
    } else {
      sendJson(res, 400, { error: `Model [${targetModel}] not registered` });
    }
    return true;
  }

  // GET /v1/config (Get masked configuration)
  if (pathname === '/v1/config' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      config: config.getAll(true),
    });
    return true;
  }

  // POST /v1/config/key (Register API key)
  if (pathname === '/v1/config/key' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const result = config.setApiKey(body.provider, body.apiKey);
      modelManager.reloadProviders();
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
        } catch (modelErr: any) {
          logger.debug(`[SystemRoutes] Default model sync skipped: ${modelErr?.message || modelErr}`);
        }
      }

      modelManager.reloadProviders();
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
    const profiles = runner.listProfiles().map((p: any) => ({
      ...p,
      isBuiltIn: orchestrator.isBuiltInProfile(p.profileId),
      isCustom: orchestrator.isCustomProfile(p.profileId),
    }));
    sendJson(res, 200, {
      success: true,
      profiles,
      activeProfile: config.get('default.profile', 'developer'),
    });
    return true;
  }

  // POST /v1/profiles (Create or update custom profile)
  if (pathname === '/v1/profiles' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const resSave = body.cloneFrom
        ? orchestrator.cloneProfile(String(body.cloneFrom), String(body.profileId || ''), body)
        : orchestrator.saveProfile(body);
      sendJson(res, resSave.created ? 201 : 200, {
        success: true,
        created: resSave.created,
        profile: resSave.profile,
        filePath: resSave.filePath,
        profiles: runner.listProfiles().map((p: any) => p.profileId),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/profiles/generate (AI Character Forge from 1-line concept)
  if (pathname === '/v1/profiles/generate' && method === 'POST') {
    const body = await parseJsonBody(req);
    const concept = String(body.concept || body.prompt || '').trim();
    if (!concept) {
      sendJson(res, 400, { error: 'Field "concept" is required' });
      return true;
    }
    try {
      const { generateCharacterDraftAsync } = await import('../../modules/character/character-forge.js');
      const draft = await generateCharacterDraftAsync(concept, {
        language: body.language,
        modelId: body.modelId,
      });
      sendJson(res, 200, { success: true, draft });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/profiles/import (Import Brain native JSON, Character Card v2 JSON, or PNG character card)
  if (pathname === '/v1/profiles/import' && method === 'POST') {
    const body = await parseJsonBody(req, 12 * 1024 * 1024);
    try {
      const {
        normalizeImportedCharacterCard,
        extractCharaJsonFromPng,
        saveProfileAvatar,
      } = await import('../../modules/character/character-forge.js');

      let rawCard: Record<string, any>;
      let avatarPngBuffer: Buffer | null = null;
      if (typeof body.pngBase64 === 'string' && body.pngBase64.trim()) {
        const cleanB64 = body.pngBase64.replace(/^data:image\/png;base64,/i, '').trim();
        avatarPngBuffer = Buffer.from(cleanB64, 'base64');
        rawCard = extractCharaJsonFromPng(avatarPngBuffer);
      } else {
        rawCard = body.card && typeof body.card === 'object' ? body.card : body;
      }

      const input = normalizeImportedCharacterCard(rawCard, body.profileId);
      if (avatarPngBuffer) {
        input.avatar = saveProfileAvatar(input.profileId, avatarPngBuffer);
      }
      const resSave = orchestrator.saveProfile(input);
      sendJson(res, resSave.created ? 201 : 200, {
        success: true,
        created: resSave.created,
        profile: resSave.profile,
        filePath: resSave.filePath,
        profiles: runner.listProfiles().map((p: any) => p.profileId),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/profiles/:id/avatar (Serve saved PNG character avatar)
  const avatarGetMatch = pathname.match(/^\/v1\/profiles\/([^/]+)\/avatar$/);
  if (avatarGetMatch && method === 'GET') {
    const targetId = decodeURIComponent(avatarGetMatch[1]);
    const { getProfileAvatarPath } = await import('../../modules/character/character-forge.js');
    const avatarPath = getProfileAvatarPath(targetId);
    if (!avatarPath) {
      sendJson(res, 404, { error: `Avatar not found for profile '${targetId}'` });
      return true;
    }
    const fsMod = await import('fs');
    const pngData = fsMod.readFileSync(avatarPath);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=300',
    });
    res.end(pngData);
    return true;
  }

  // GET /v1/profiles/:id (Inspect / Export single profile JSON)
  const profileGetMatch = pathname.match(/^\/v1\/profiles\/([^/]+)$/);
  if (profileGetMatch && method === 'GET') {
    const targetId = decodeURIComponent(profileGetMatch[1]);
    const prof = orchestrator.getProfile(targetId);
    if (!prof) {
      sendJson(res, 404, { error: `Profile '${targetId}' not found` });
      return true;
    }
    sendJson(res, 200, {
      success: true,
      profile: {
        ...prof,
        isBuiltIn: orchestrator.isBuiltInProfile(prof.profileId),
        isCustom: orchestrator.isCustomProfile(prof.profileId),
      },
    });
    return true;
  }

  // DELETE /v1/profiles/:id (Delete user custom profile)
  const profileDeleteMatch = pathname.match(/^\/v1\/profiles\/([^/]+)$/);
  if (profileDeleteMatch && method === 'DELETE') {
    const targetId = decodeURIComponent(profileDeleteMatch[1]);
    try {
      const delRes = orchestrator.deleteProfile(targetId);
      sendJson(res, delRes.removed ? 200 : 404, {
        success: delRes.removed,
        removed: delRes.removed ? targetId : null,
        profiles: runner.listProfiles().map((p: any) => p.profileId),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // GET /v1/skills
  if (pathname === '/v1/skills' && method === 'GET') {
    skillLoader.ensureFresh();
    sendJson(res, 200, {
      success: true,
      skills: runner.listSkills(),
      standardSkills: skillLoader.listSkills(),
    });
    return true;
  }

  // GET /v1/skills/standard
  if (pathname === '/v1/skills/standard' && method === 'GET') {
    skillLoader.ensureFresh();
    const list = skillLoader.listSkills();
    sendJson(res, 200, { success: true, total: list.length, skills: list });
    return true;
  }

  // POST /v1/skills/standard
  if (pathname === '/v1/skills/standard' && method === 'POST') {
    const body = await parseJsonBody(req);
    const created = await skillTool.createSkillAsync(
      body?.name,
      body?.description,
      body?.instructions,
      body?.tools,
      body?.tags,
      body?.scope || 'local',
      Boolean(body?.overwrite)
    );
    const status = created.success ? 201 : String(created.error || '').includes('already exists') ? 409 : 400;
    sendJson(res, status, created);
    return true;
  }

  // GET / PUT / PATCH / DELETE /v1/skills/standard/:name
  const standardSkillMatch = pathname.match(/^\/v1\/skills\/standard\/([^/]+)$/);
  if (standardSkillMatch) {
    const skillName = decodeURIComponent(standardSkillMatch[1]);
    if (method === 'GET') {
      const resSkill = await skillTool.getSkillAsync(skillName);
      sendJson(res, resSkill.success ? 200 : 404, resSkill);
      return true;
    }
    if (method === 'PUT') {
      const body = await parseJsonBody(req);
      const updated = await skillTool.updateSkillAsync(
        skillName,
        body?.instructions,
        body?.description,
        body?.tools,
        body?.tags
      );
      sendJson(res, updated.success ? 200 : 400, updated);
      return true;
    }
    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      const patched = await skillTool.patchSkillAsync(
        skillName,
        body?.targetText ?? body?.target ?? '',
        body?.replacementText ?? body?.replacement ?? '',
        body?.mode || 'replace'
      );
      sendJson(res, patched.success ? 200 : 400, patched);
      return true;
    }
    if (method === 'DELETE') {
      const scope = (parsedUrl.query?.scope as any) || 'local';
      const removed = await skillTool.removeSkillAsync(skillName, scope);
      sendJson(res, removed.success ? 200 : 404, removed);
      return true;
    }
  }

  // GET /v1/plugins
  if (pathname === '/v1/plugins' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      plugins: pluginLoader.getPluginDetails(),
      errors: pluginLoader.getLastErrors(),
      mcpServers: mcpClientManager.listServers(),
    });
    return true;
  }

  // GET /v1/plugins/catalog
  if (pathname === '/v1/plugins/catalog' && method === 'GET') {
    const loadedNames = new Set(pluginLoader.getPluginDetails().map((p) => p.name));
    const catalog = listOfficialPluginCatalog().map((item) => ({
      ...item,
      loaded: loadedNames.has(item.name),
    }));
    sendJson(res, 200, { success: true, catalog });
    return true;
  }

  // POST /v1/plugins/install
  if (pathname === '/v1/plugins/install' && method === 'POST') {
    const body = await parseJsonBody(req);
    const rawName = String(body?.name || '').trim().toLowerCase();
    if (!rawName) {
      sendJson(res, 400, { success: false, error: 'Plugin name (or "all") is required.' });
      return true;
    }
    const targets = rawName === 'all' ? OFFICIAL_PLUGIN_CATALOG.map((p) => p.name) : [rawName];
    const results = [];
    for (const name of targets) {
      const resInstall = installBundledPlugin(name, { force: Boolean(body?.force) });
      let loadedPlugin = null;
      if (resInstall.success && resInstall.installDir && body?.autoLoad !== false) {
        loadedPlugin = await pluginLoader.loadFromDirectory(resInstall.installDir);
      }
      results.push({
        ...resInstall,
        loaded: Boolean(loadedPlugin),
        tools: loadedPlugin ? (loadedPlugin.tools || []).map((t) => t.name) : [],
      });
    }
    const allOk = results.every((r) => r.success);
    sendJson(res, allOk ? 200 : 400, { success: allOk, results });
    return true;
  }

  // POST /v1/plugins/scaffold
  if (pathname === '/v1/plugins/scaffold' && method === 'POST') {
    const body = await parseJsonBody(req);
    const resScaffold = pluginLoader.scaffoldPlugin(body?.name, {
      description: body?.description,
      overwrite: Boolean(body?.overwrite),
    });
    if (!resScaffold.success || !resScaffold.pluginDir) {
      sendJson(res, 400, resScaffold);
      return true;
    }
    let loadedPlugin = null;
    if (body?.autoLoad !== false) {
      loadedPlugin = await pluginLoader.loadFromDirectory(resScaffold.pluginDir);
    }
    sendJson(res, 201, {
      ...resScaffold,
      loaded: Boolean(loadedPlugin),
      plugin: loadedPlugin
        ? {
            name: loadedPlugin.name,
            version: loadedPlugin.version,
            tools: (loadedPlugin.tools || []).map((t) => t.name),
          }
        : null,
    });
    return true;
  }

  // POST /v1/plugins/reload
  if (pathname === '/v1/plugins/reload' && method === 'POST') {
    const body = await parseJsonBody(req);
    if (body?.name) {
      const reloaded = await pluginLoader.reloadPlugin(String(body.name));
      sendJson(res, reloaded ? 200 : 404, {
        success: Boolean(reloaded),
        plugin: reloaded ? { name: reloaded.name, version: reloaded.version } : null,
        errors: pluginLoader.getLastErrors(),
      });
      return true;
    }
    const allRes = await pluginLoader.reloadAllFromDirectory();
    sendJson(res, 200, {
      success: true,
      loaded: allRes.loaded.map((p) => p.name),
      failed: allRes.failed,
      errors: pluginLoader.getLastErrors(),
    });
    return true;
  }

  // DELETE /v1/plugins/:name
  const pluginDeleteMatch = pathname.match(/^\/v1\/plugins\/([^/]+)$/);
  if (pluginDeleteMatch && method === 'DELETE') {
    const pluginName = decodeURIComponent(pluginDeleteMatch[1]);
    const unloaded = await pluginLoader.unloadPlugin(pluginName);
    sendJson(res, unloaded ? 200 : 404, {
      success: unloaded,
      pluginName,
    });
    return true;
  }

  // GET /v1/harness2/status
  if (pathname === '/v1/harness2/status' && method === 'GET') {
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
    const domains = (Array.from(domainLib.cache?.entries() || []) as [string, any][]).map(([name, data]) => ({
      name,
      lessonsCount: (data.lessons || []).length,
      description: data.description || '',
    }));
    sendJson(res, 200, { success: true, domains });
    return true;
  }

  // GET /v1/harness2/guidance
  if (pathname === '/v1/harness2/guidance' && method === 'GET') {
    const domain = (parsedUrl.query?.domain as string) || 'general';
    const guidance = domainLib.getDomainGuidance(domain, 20);
    sendJson(res, 200, { success: true, domain, guidance });
    return true;
  }

  // POST /v1/harness2/reflect
  if (pathname === '/v1/harness2/reflect' && method === 'POST') {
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
    const body = await parseJsonBody(req);
    if (!body.goal) {
      sendJson(res, 400, { error: 'Field "goal" is required' });
      return true;
    }
    const plan = projectOrchestrator.decomposeProject(body.goal, {
      profileId: body.profileId || config.get('default.profile', 'developer'),
      autoEnqueue: body.autoEnqueue !== false,
    });
    sendJson(res, 201, { success: true, plan });
    return true;
  }

  // GET /v1/gateway/status
  if (pathname === '/v1/gateway/status' && method === 'GET') {
    let gatesSummary = { total: 0, pending: 0 };
    try {
      const store = typeof GateStore.getSharedInstance === 'function'
        ? GateStore.getSharedInstance(PATHS.gateway)
        : new GateStore({ dataDir: PATHS.gateway });
      gatesSummary = typeof store.countByStatus === 'function'
        ? store.countByStatus()
        : { total: store.list().length, pending: store.list('pending').length };
    } catch (gateErr: any) {
      logger.debug(`[SystemRoutes] GateStore summary skipped: ${gateErr?.message || gateErr}`);
    }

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

  // GET /v1/approvals/grants
  if (pathname === '/v1/approvals/grants' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      mode: approvalGrantManager.getMode(),
      grants: approvalGrantManager.listGrants(),
    });
    return true;
  }

  // POST /v1/approvals/mode
  if (pathname === '/v1/approvals/mode' && method === 'POST') {
    const body = await parseJsonBody(req);
    const normalized = approvalGrantManager.normalizeMode(String(body.mode || ''));
    if (!normalized) {
      sendJson(res, 400, { error: 'Field "mode" must be one of: manual, auto, turbo' });
      return true;
    }
    const mode = approvalGrantManager.setMode(normalized, undefined, true);
    sendJson(res, 200, { success: true, mode });
    return true;
  }

  // POST /v1/approvals/grants/revoke
  if (pathname === '/v1/approvals/grants/revoke' && method === 'POST') {
    const body = await parseJsonBody(req);
    const target = String(body?.target ?? '').trim();
    if (!target) {
      sendJson(res, 400, { error: 'Field "target" is required' });
      return true;
    }
    const { removed } = approvalGrantManager.revokeGrant(target);
    sendJson(res, 200, {
      success: Boolean(removed),
      removed,
      grants: approvalGrantManager.listGrants(),
    });
    return true;
  }

  // DELETE /v1/approvals/grants
  if (pathname === '/v1/approvals/grants' && method === 'DELETE') {
    const removedCount = approvalGrantManager.clearGrants();
    sendJson(res, 200, {
      success: true,
      removedCount,
      grants: [],
    });
    return true;
  }

  // GET /v1/system/update
  if (pathname === '/v1/system/update' && method === 'GET') {
    const force = parsedUrl.query?.force === '1' || parsedUrl.query?.force === 'true';
    const result = await brainUpdater.checkForUpdateAsync({ force });
    sendJson(res, 200, { success: true, ...result });
    return true;
  }

  // POST /v1/system/update/check
  if (pathname === '/v1/system/update/check' && method === 'POST') {
    const result = await brainUpdater.checkForUpdateAsync({ force: true });
    sendJson(res, 200, { success: true, ...result });
    return true;
  }

  // POST /v1/system/update/sync
  if (pathname === '/v1/system/update/sync' && method === 'POST') {
    const body = await parseJsonBody(req);
    const sync = brainUpdater.syncUserHomeAssets({
      overwriteBuiltins: Boolean(body?.overwriteBuiltins),
      createBackup: body?.createBackup !== false,
    });
    try {
      orchestrator.reloadProfiles();
      await modelManager.init();
    } catch (_) {}
    sendJson(res, 200, { success: true, sync });
    return true;
  }

  // POST /v1/system/update/apply
  if (pathname === '/v1/system/update/apply' && method === 'POST') {
    const body = await parseJsonBody(req);
    const result = await brainUpdater.applyUpdateAsync({
      stash: Boolean(body?.stash),
      syncHome: body?.syncHome !== false,
      overwriteBuiltins: Boolean(body?.overwriteBuiltins),
      restartGateway: Boolean(body?.restartGateway),
      dryRun: Boolean(body?.dryRun),
    });
    const statusCode = result.success
      ? 200
      : result.error?.includes('already in progress')
      ? 409
      : 400;
    sendJson(res, statusCode, result);
    return true;
  }

  // GET /v1/system/cache
  if (pathname === '/v1/system/cache' && method === 'GET') {
    sendJson(res, 200, {
      success: true,
      stats: {
        apiResponse: apiResponseCache.getStats(),
        sessionHot: stateManager.getHotCacheStats(),
      },
    });
    return true;
  }

  // DELETE /v1/system/cache
  if (pathname === '/v1/system/cache' && method === 'DELETE') {
    apiResponseCache.clear();
    stateManager.clearHotCache();
    sendJson(res, 200, {
      success: true,
      cleared: true,
      stats: {
        apiResponse: apiResponseCache.getStats(),
        sessionHot: stateManager.getHotCacheStats(),
      },
    });
    return true;
  }

  // GET /v1/system/storage
  if (pathname === '/v1/system/storage' && method === 'GET') {
    sendJson(res, 200, { success: true, storage: dataManager.getStorageStats() });
    return true;
  }

  // GET /v1/system/backups
  if (pathname === '/v1/system/backups' && method === 'GET') {
    sendJson(res, 200, { success: true, backups: listBackupArchives() });
    return true;
  }

  // POST /v1/system/backup (safe single .tar.gz creation; .env secrets always excluded)
  if (pathname === '/v1/system/backup' && method === 'POST') {
    const body = await parseJsonBody(req);
    try {
      const result = await createBackupArchive({
        includeWorkspace: Boolean(body?.includeWorkspace),
        scopes: Array.isArray(body?.scopes) ? body.scopes : undefined,
      });
      sendJson(res, 200, result);
    } catch (err: any) {
      sendJson(res, 400, { success: false, error: err?.message || String(err) });
    }
    return true;
  }

  // POST /v1/system/backup/verify
  if (pathname === '/v1/system/backup/verify' && method === 'POST') {
    const body = await parseJsonBody(req);
    const archivePath = String(body?.archivePath || '').trim();
    if (!archivePath) {
      sendJson(res, 400, { success: false, error: 'archivePath is required.' });
      return true;
    }
    const result = verifyBackupArchive(archivePath);
    sendJson(res, result.valid ? 200 : 400, result);
    return true;
  }

  // GET /v1/system/self/snapshot (read-only live self-awareness snapshot; secrets always masked)
  if (pathname === '/v1/system/self/snapshot' && method === 'GET') {
    const scope = String(parsedUrl.query.scope || 'all') as any;
    const lookback = Number(parsedUrl.query.lookbackHours) || 72;
    const snapshot = await inspectSelfAsync(scope, lookback);
    sendJson(res, 200, { success: true, snapshot });
    return true;
  }

  // GET /v1/system/config/schema
  if (pathname === '/v1/system/config/schema' && method === 'GET') {
    const prefix = parsedUrl.query.prefix ? String(parsedUrl.query.prefix) : undefined;
    const settings = await listSettingSchemas(prefix);
    sendJson(res, 200, { success: true, settings });
    return true;
  }

  // GET /v1/system/config/history
  if (pathname === '/v1/system/config/history' && method === 'GET') {
    const limit = Number(parsedUrl.query.limit) || 20;
    sendJson(res, 200, { success: true, history: getSelfConfigHistory(limit) });
    return true;
  }

  // POST /v1/system/config/apply (Tier 2/3 via SSOT registry; Tier 4 requires explicit confirm:true)
  if (pathname === '/v1/system/config/apply' && method === 'POST') {
    const body = await parseJsonBody(req);
    const key = String(body?.key || '').trim();
    if (!key) {
      sendJson(res, 400, { success: false, error: 'key is required.' });
      return true;
    }
    const tier = resolveSelfConfigRiskTier(key, body?.value);
    if (tier >= 4 && !body?.dryRun && body?.confirm !== true) {
      sendJson(res, 403, {
        success: false,
        code: 'ERR_HITL_CONFIRM_REQUIRED',
        error: `Setting '${key}' is Tier 4 and requires explicit confirm: true.`,
      });
      return true;
    }
    const result = await applySelfSetting({
      key,
      value: body?.value,
      dryRun: Boolean(body?.dryRun),
      persist: body?.persist !== false,
      actor: 'web-api',
      reason: body?.reason ? String(body.reason) : undefined,
      platform: 'web',
    });
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // POST /v1/system/config/revert
  if (pathname === '/v1/system/config/revert' && method === 'POST') {
    const body = await parseJsonBody(req);
    const result = await revertSelfSetting(body?.changeId ? String(body.changeId) : undefined, {
      actor: 'web-api',
      platform: 'web',
    });
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  return false;
}
