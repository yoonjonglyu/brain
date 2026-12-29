// apps/yongyeon/src/server/routes/company.js
// Office projection, Phase 5 P0-P2 Agent Company Ops, and dry-run simulation routes.

import { buildOfficeProjection } from '../../embodiment/office-projection.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createCompanyRouter(ctx) {
  const { kernel, work, bridge, peerGateway, companyService, getCompanyBotIds, broadcast } = ctx;

  return async function handleCompanyRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/world/office' && method === 'GET') {
      const projection = buildOfficeProjection({
        worldState: kernel.getState(),
        overview: bridge.getLastOverview?.() || null,
        bridgeStatus: bridge.getStatus(),
        peers: peerGateway.listPeers(),
        company: companyService.getSnapshot({ botIds: getCompanyBotIds() }),
      });
      sendJson(res, 200, { ok: true, office: projection });
      return true;
    }

    if (pathname === '/api/world/dry-run' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!Array.isArray(body?.actions)) {
        sendJson(res, 400, { ok: false, error: 'actions must be an array' });
        return true;
      }
      const result = await bridge.runDryRunSimulation(body.actions, body?.baseState || {});
      sendJson(res, 200, result);
      return true;
    }

    if (!pathname.startsWith('/api/world/company')) return false;

    if (pathname === '/api/world/company' && method === 'GET') {
      const botId = parsedUrl.searchParams.get('botId') || null;
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      const company = companyService.getSnapshot({
        botIds: getCompanyBotIds(),
        botId,
        limit,
      });
      sendJson(res, 200, { ok: true, company });
      return true;
    }

    const companyPermMatch = pathname.match(/^\/api\/world\/company\/bots\/([^/]+)\/permission$/);
    if (companyPermMatch && method === 'PUT') {
      const botId = decodeURIComponent(companyPermMatch[1]);
      const body = await readJsonBody(req);
      const result = companyService.setBotPermission(botId, body?.tier, {
        updatedBy: body?.updatedBy || 'user',
        note: body?.note || null,
      });
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      broadcast('company', { kind: 'permission', botId, tier: result.permission.tier });
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    if (pathname === '/api/world/company/queue' && method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const result = companyService.enqueueTask({
          botId: body?.botId,
          title: body?.title,
          kind: body?.kind || 'mutate',
          priority: body?.priority || 0,
          context: body?.context || {},
          provenance: body?.provenance || 'world-local',
          createdBy: body?.createdBy || 'user',
          preApprovedBy: body?.preApprovedBy || null,
        });
        if (!result.ok) {
          const status = result.code === 'PERMISSION_DENIED' ? 403 : 400;
          sendJson(res, status, result);
          return true;
        }
        broadcast('company', { kind: 'queue_enqueued', botId: result.task.botId, taskId: result.task.id });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid queue task' });
      }
      return true;
    }

    const companyTaskTransMatch = pathname.match(/^\/api\/world\/company\/queue\/([^/]+)\/transition$/);
    if (companyTaskTransMatch && method === 'POST') {
      const taskId = decodeURIComponent(companyTaskTransMatch[1]);
      const body = await readJsonBody(req);
      const result = companyService.transitionTask(taskId, {
        action: body?.action,
        actorId: body?.actorId || 'user',
        note: body?.note || null,
        resultSummary: body?.resultSummary ?? null,
        errorSummary: body?.errorSummary ?? null,
        contextPatch: body?.contextPatch || null,
      });
      if (!result.ok) {
        const status = result.code === 'TASK_NOT_FOUND' ? 404 : result.code === 'PERMISSION_DENIED' || result.code === 'APPROVAL_FORBIDDEN' ? 403 : 400;
        sendJson(res, status, result);
        return true;
      }
      broadcast('company', { kind: 'queue_transition', taskId, status: result.task.status });
      if (result.task.status === 'running') {
        work.publishTaskStarted({
          taskId,
          botId: result.task.botId || null,
          title: result.task.title || '',
          zoneId: 'craft',
          source: 'company_queue',
        });
      } else if (result.task.status === 'done') {
        work.publishTaskCompleted({
          taskId,
          botId: result.task.botId || null,
          title: result.task.title || '',
          summary: result.task.resultSummary || '',
          source: 'company_queue',
        });
      } else if (result.task.status === 'failed') {
        work.publishTaskFailed({
          taskId,
          botId: result.task.botId || null,
          title: result.task.title || '',
          reason: result.task.errorSummary || '',
          source: 'company_queue',
        });
      }
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    const companyDequeueMatch = pathname.match(/^\/api\/world\/company\/bots\/([^/]+)\/dequeue$/);
    if (companyDequeueMatch && method === 'POST') {
      const botId = decodeURIComponent(companyDequeueMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      const result = companyService.dequeueNext(botId, { actorId: body?.actorId || 'user' });
      if (!result.ok) {
        const status = result.code === 'BOT_BUSY' ? 409 : result.code === 'PERMISSION_DENIED' ? 403 : 400;
        sendJson(res, status, result);
        return true;
      }
      broadcast('company', { kind: 'queue_dequeued', botId, taskId: result.task?.id || null });
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    if (pathname === '/api/world/company/audit' && method === 'GET') {
      const botId = parsedUrl.searchParams.get('botId') || null;
      const limit = Number(parsedUrl.searchParams.get('limit') || 50);
      sendJson(res, 200, { ok: true, auditLog: companyService.listAudit({ botId, limit }) });
      return true;
    }

    if (pathname === '/api/world/company/model-switch' && method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const result = companyService.recordModelSwitch({
          botId: body?.botId,
          sessionId: body?.sessionId || null,
          fromModel: body?.fromModel,
          toModel: body?.toModel,
          reason: body?.reason || 'fallback',
          note: body?.note || null,
          provenance: body?.provenance || 'world-local',
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return true;
        }
        broadcast('company', { kind: 'model_switch', botId: result.modelSwitch.botId });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid model switch' });
      }
      return true;
    }

    if (pathname === '/api/world/company/skills' && method === 'GET') {
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      sendJson(res, 200, { ok: true, skills: companyService.listSkills({ limit }) });
      return true;
    }

    if (pathname === '/api/world/company/skills' && method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const result = body?.fromTaskId
          ? companyService.saveSkillFromTask(body.fromTaskId, {
              name: body?.name || null,
              allowedTools: body?.allowedTools || [],
              blockedTools: body?.blockedTools || [],
              outputFormat: body?.outputFormat || null,
              createdBy: body?.createdBy || 'user',
            })
          : companyService.saveSkill({
              id: body?.id || null,
              name: body?.name,
              goal: body?.goal,
              allowedTools: body?.allowedTools || [],
              blockedTools: body?.blockedTools || [],
              outputFormat: body?.outputFormat || 'markdown',
              defaultBotId: body?.defaultBotId || null,
              taskKind: body?.taskKind || 'mutate',
              sourceTaskId: body?.sourceTaskId || null,
              createdBy: body?.createdBy || 'user',
              provenance: body?.provenance || 'world-local',
            });
        if (!result.ok) {
          const status = result.code === 'TASK_NOT_FOUND' ? 404 : 400;
          sendJson(res, status, result);
          return true;
        }
        broadcast('company', { kind: 'skill_saved', skillId: result.skill.id });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid skill payload' });
      }
      return true;
    }

    const companySkillRunMatch = pathname.match(/^\/api\/world\/company\/skills\/([^/]+)\/run$/);
    if (companySkillRunMatch && method === 'POST') {
      const skillId = decodeURIComponent(companySkillRunMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      try {
        const result = companyService.runSkill(skillId, {
          botId: body?.botId || null,
          context: body?.context || {},
          priority: body?.priority || 0,
          actorId: body?.actorId || 'user',
          preApprovedBy: body?.preApprovedBy || null,
        });
        if (!result.ok) {
          const status = result.code === 'SKILL_NOT_FOUND' ? 404 : result.code === 'PERMISSION_DENIED' ? 403 : 400;
          sendJson(res, status, result);
          return true;
        }
        broadcast('company', { kind: 'skill_run', skillId, taskId: result.task.id });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Failed to run skill' });
      }
      return true;
    }

    const companySkillDelMatch = pathname.match(/^\/api\/world\/company\/skills\/([^/]+)$/);
    if (companySkillDelMatch && method === 'DELETE') {
      const skillId = decodeURIComponent(companySkillDelMatch[1]);
      const result = companyService.deleteSkill(skillId, { actorId: 'user' });
      if (!result.ok) {
        sendJson(res, 404, result);
        return true;
      }
      broadcast('company', { kind: 'skill_deleted', skillId });
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    if (pathname === '/api/world/company/routines' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        bridgeMode: bridge.getStatus().mode,
        routineCards: bridge.getRoutineCards(),
      });
      return true;
    }

    if (pathname === '/api/world/company/handovers' && method === 'GET') {
      const botId = parsedUrl.searchParams.get('botId') || null;
      const activeOnly = parsedUrl.searchParams.get('activeOnly') === '1' || parsedUrl.searchParams.get('activeOnly') === 'true';
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      sendJson(res, 200, { ok: true, handovers: companyService.listHandovers({ botId, activeOnly, limit }) });
      return true;
    }

    if (pathname === '/api/world/company/handovers' && method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const result = companyService.requestHandover({
          botId: body?.botId,
          taskId: body?.taskId || null,
          reason: body?.reason || 'login',
          targetUrl: body?.targetUrl || null,
          summary: body?.summary || '',
          provenance: body?.provenance || 'world-local',
        });
        broadcast('company', { kind: 'handover_requested', botId: result.handover.botId, handoverId: result.handover.id });
        work.publishHandoverRequested({
          handoverId: result.handover.id,
          botId: result.handover.botId || null,
          taskId: result.handover.taskId || null,
          reason: result.handover.reason || 'login',
          summary: result.handover.summary || '',
        });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid handover request' });
      }
      return true;
    }

    const handoverRelMatch = pathname.match(/^\/api\/world\/company\/handovers\/([^/]+)\/release$/);
    if (handoverRelMatch && method === 'POST') {
      const handoverId = decodeURIComponent(handoverRelMatch[1]);
      const body = await readJsonBody(req).catch(() => ({}));
      const result = companyService.releaseHandover(handoverId, {
        actorId: body?.actorId || 'user',
        note: body?.note || null,
      });
      if (!result.ok) {
        const status = result.code === 'HANDOVER_NOT_FOUND' ? 404 : result.code === 'RELEASE_FORBIDDEN' ? 403 : 400;
        sendJson(res, status, result);
        return true;
      }
      broadcast('company', { kind: 'handover_released', handoverId });
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    if (pathname === '/api/world/company/browser-bridges' && method === 'GET') {
      sendJson(res, 200, { ok: true, browserBridges: companyService.listBrowserBridges() });
      return true;
    }

    if (pathname === '/api/world/company/browser-bridges' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = companyService.saveBrowserBridge({
        id: body?.id || null,
        name: body?.name,
        adapter: body?.adapter || 'aside_mcp',
        endpoint: body?.endpoint,
        allowedOrigins: body?.allowedOrigins || [],
        enabled: body?.enabled !== false,
      });
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      broadcast('company', { kind: 'browser_bridge_saved', bridgeId: result.bridge.id });
      sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    const browserBridgeDelMatch = pathname.match(/^\/api\/world\/company\/browser-bridges\/([^/]+)$/);
    if (browserBridgeDelMatch && method === 'DELETE') {
      const bridgeId = decodeURIComponent(browserBridgeDelMatch[1]);
      const result = companyService.deleteBrowserBridge(bridgeId);
      if (!result.ok) {
        sendJson(res, 404, result);
        return true;
      }
      broadcast('company', { kind: 'browser_bridge_deleted', bridgeId });
      sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
      return true;
    }

    return false;
  };
}
