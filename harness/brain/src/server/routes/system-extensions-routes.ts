// src/server/routes/system-extensions-routes.ts
// Sub-router extracted from system-routes.ts: /v1/skills* and /v1/plugins* endpoints

import http from 'http';
import url from 'url';
import runner from '../../core/engine/runner.js';
import skillLoader from '../../core/skills/skill-loader.js';
import skillTool from '../../agent-tools/skill/index.js';
import pluginLoader, {
  listOfficialPluginCatalog,
  installBundledPlugin,
  OFFICIAL_PLUGIN_CATALOG,
} from '../../plugins/index.js';
import mcpClientManager from '../../plugins/mcp/mcp-client.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleSystemExtensionRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/skills') && !pathname.startsWith('/v1/plugins')) return false;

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

  return false;
}
