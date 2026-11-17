// src/server/routes/assistant-routes.ts
// 24/7 Autonomous Secretary Task & Briefing REST API Routes

import http from 'http';
import url from 'url';
import assistant from '../../modules/tasks/index.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleAssistantRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/assistant/')) {
    return false;
  }

  // GET /v1/assistant/status
  if (pathname === '/v1/assistant/status' && method === 'GET') {
    sendJson(res, 200, { success: true, ...assistant.getStatus() });
    return true;
  }

  // GET /v1/assistant/tasks
  if (pathname === '/v1/assistant/tasks' && method === 'GET') {
    const statusFilter = parsedUrl.query?.status as any;
    sendJson(res, 200, {
      success: true,
      tasks: assistant.listTasks(statusFilter ? { status: statusFilter } : {}),
    });
    return true;
  }

  // POST /v1/assistant/tasks
  if (pathname === '/v1/assistant/tasks' && method === 'POST') {
    const body = await parseJsonBody(req);
    if (!body.title) {
      sendJson(res, 400, { error: 'Task title is required' });
      return true;
    }

    // Security: block arbitrary shell script execution (noAgent, script) via REST API
    delete body.noAgent;
    delete body.script;
    if (body.metadata && typeof body.metadata === 'object') {
      delete body.metadata.no_agent;
      delete body.metadata.script;
    }

    const task = assistant.enqueueTask({
      title: body.title,
      prompt: body.prompt || body.title,
      profileId: body.profileId || 'developer',
      priority: body.priority || 'normal',
      scheduledAt: body.scheduledAt || null,
      metadata: body.metadata || {},
    });
    sendJson(res, 201, { success: true, task });
    return true;
  }

  // POST /v1/assistant/tasks/:id/cancel
  const taskCancelMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)\/cancel$/);
  if (taskCancelMatch && method === 'POST') {
    const taskId = taskCancelMatch[1];
    const body = await parseJsonBody(req);
    const task = assistant.cancelTask(taskId, body.reason || 'User cancelled via API');
    if (task) {
      sendJson(res, 200, { success: true, task });
    } else {
      sendJson(res, 404, { error: `Task [${taskId}] not found` });
    }
    return true;
  }

  // DELETE /v1/assistant/tasks/:id
  const taskDeleteMatch = pathname.match(/^\/v1\/assistant\/tasks\/([^/]+)$/);
  if (taskDeleteMatch && method === 'DELETE') {
    const taskId = taskDeleteMatch[1];
    const deleted = assistant.deleteTask(taskId);
    if (deleted) {
      sendJson(res, 200, { success: true, deleted });
    } else {
      sendJson(res, 404, { error: `Task [${taskId}] not found` });
    }
    return true;
  }

  // POST /v1/assistant/tasks/clear
  if (pathname === '/v1/assistant/tasks/clear' && method === 'POST') {
    const body = await parseJsonBody(req);
    const statuses = body.statuses || ['completed', 'cancelled', 'failed'];
    const clearedCount = assistant.clearTasks(statuses);
    sendJson(res, 200, { success: true, clearedCount });
    return true;
  }

  // GET /v1/assistant/briefings
  if (pathname === '/v1/assistant/briefings' && method === 'GET') {
    const limit = parseInt((parsedUrl.query?.limit as string) || '10', 10);
    sendJson(res, 200, {
      success: true,
      briefings: assistant.getBriefings(limit),
    });
    return true;
  }

  return false;
}
