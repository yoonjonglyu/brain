// src/server/routes/system-routes.ts
// System, Model, Config, Env, Profile, Skills, Harness2 & Gateway API Routes

import http from 'http';
import url from 'url';
import { configuredLocale } from '../../infra/i18n/session-locale.js';
import config, { ENV_DEFINITIONS } from '../../infra/config/index.js';
import { isLoopbackRequest, resolveAuthRequired, resolveServerToken, verifyAuth } from '../middleware/auth.js';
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
import proprioceptionMonitor from '../../infra/telemetry/index.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';
import { handleSystemModelRoutes } from './system-models-routes.js';
import { handleSystemExtensionRoutes } from './system-extensions-routes.js';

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
    let telemetry: any = undefined;
    try {
      const host = proprioceptionMonitor.sample();
      telemetry = {
        pressureLevel: host.pressureLevel,
        ramUsedPct: Math.round(host.memory.usedRatio * 100),
        walMb: Math.round((host.storage.walTotalBytes / (1024 * 1024)) * 10) / 10,
        recommendedParallelism: host.recommendedParallelism,
      };
    } catch {}
    sendJson(res, 200, {
      status: 'healthy',
      locale: configuredLocale(),
      version: PACKAGE_VERSION,
      installMode: brainUpdater.detectInstallMode(),
      activeModel: modelManager.getActiveModelId(),
      models: Array.from(modelManager.models.keys()).filter((id) => modelManager.isChatModel(id)),
      profiles: runner.listProfiles().map((p: any) => p.profileId),
      agentBackend: 'ready',
      needsOnboarding: envStatus.needsOnboarding,
      hasAnyApiKey: envStatus.hasAnyApiKey,
      telemetry,
    });
    return true;
  }

  if (await handleSystemModelRoutes(req, res, pathname, method, parsedUrl)) return true;
  if (await handleSystemExtensionRoutes(req, res, pathname, method, parsedUrl)) return true;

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
      models: Array.from(modelManager.models.keys()).filter((id) => modelManager.isChatModel(id)),
    });
    return true;
  }

  // Strict guard for HTTP .env mutations: loopback-only + token auth + ENV_DEFINITIONS allowlist (excluding shell-exec keys)
  const HTTP_ENV_EXEC_BLOCKLIST = new Set(['BRAIN_STT_CMD', 'BRAIN_TTS_CMD']);
  const ALLOWED_HTTP_ENV_KEYS = new Set(
    ENV_DEFINITIONS.map((d) => d.key).filter((k) => !HTTP_ENV_EXEC_BLOCKLIST.has(k))
  );
  const enforceEnvWriteSecurity = (): boolean => {
    if (!isLoopbackRequest(req)) {
      sendJson(res, 403, { error: 'Forbidden: /v1/env mutations are restricted to loopback (127.0.0.1 / ::1) requests.' });
      return false;
    }
    const isTestBypass =
      (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') &&
      process.env.BRAIN_FORCE_AUTH !== 'true';
    if (!isTestBypass) {
      const token = resolveServerToken();
      if (!verifyAuth(req, parsedUrl, token, true)) {
        sendJson(res, 401, { error: 'Unauthorized: valid server token is required for /v1/env mutations.' });
        return false;
      }
    } else if (resolveAuthRequired() && !verifyAuth(req, parsedUrl, resolveServerToken(), true)) {
      sendJson(res, 401, { error: 'Unauthorized: valid server token is required for /v1/env mutations.' });
      return false;
    }
    return true;
  };

  // POST /v1/env
  if (pathname === '/v1/env' && method === 'POST') {
    if (!enforceEnvWriteSecurity()) return true;
    const body = await parseJsonBody(req);
    try {
      if (body.init === true && !body.variables && !body.key) {
        config.ensureEnvTemplate();
      } else if (body.variables && typeof body.variables === 'object') {
        const filtered: Record<string, string> = {};
        const rejected: string[] = [];
        for (const [k, v] of Object.entries(body.variables)) {
          const normKey = String(k || '').trim().toUpperCase();
          if (!ALLOWED_HTTP_ENV_KEYS.has(normKey)) {
            rejected.push(normKey);
          } else {
            filtered[normKey] = String(v ?? '');
          }
        }
        if (rejected.length > 0) {
          sendJson(res, 403, {
            error: `Disallowed .env key(s) via HTTP: ${rejected.join(', ')}. Configure shell/custom keys via CLI (/env set or brain init).`,
          });
          return true;
        }
        config.setEnvVariablesBatch(filtered);
      } else if (body.key) {
        const normKey = String(body.key).trim().toUpperCase();
        if (!ALLOWED_HTTP_ENV_KEYS.has(normKey)) {
          sendJson(res, 403, {
            error: `Disallowed .env key via HTTP: ${normKey}. Configure shell/custom keys via CLI (/env set or brain init).`,
          });
          return true;
        }
        config.setEnvVariable(normKey, String(body.value ?? ''));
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
        models: Array.from(modelManager.models.keys()).filter((id) => modelManager.isChatModel(id)),
      });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // DELETE /v1/env/:key
  const envDeleteMatch = pathname.match(/^\/v1\/env\/([^/]+)$/);
  if (envDeleteMatch && method === 'DELETE') {
    if (!enforceEnvWriteSecurity()) return true;
    const targetKey = decodeURIComponent(envDeleteMatch[1]).trim().toUpperCase();
    if (!ALLOWED_HTTP_ENV_KEYS.has(targetKey)) {
      sendJson(res, 403, {
        error: `Disallowed .env key deletion via HTTP: ${targetKey}. Manage shell/custom keys via CLI (/env unset).`,
      });
      return true;
    }
    try {
      config.unsetEnvVariable(targetKey);
      const envStatus = config.getEnvStatus(true);
      sendJson(res, 200, {
        success: true,
        removed: targetKey,
        ...envStatus,
        activeModel: modelManager.getActiveModelId(),
        models: Array.from(modelManager.models.keys()).filter((id) => modelManager.isChatModel(id)),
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
