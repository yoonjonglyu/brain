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
  if (
    !pathname.startsWith('/v1/assistant/') &&
    !pathname.startsWith('/v1/worktrees') &&
    !pathname.startsWith('/v1/council')
  ) {
    return false;
  }

  // ── Multi-Profile Collaboration Roundtable (/v1/council/run) ────────────────
  if (pathname === '/v1/council/run' && method === 'POST') {
    const body = await parseJsonBody(req);
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    if (!topic) {
      sendJson(res, 400, { error: 'topic is required' });
      return true;
    }
    try {
      const { default: councilOrchestrator } = await import('../../modules/council/index.js');
      const result = await councilOrchestrator.run(topic, {
        mode: body.mode,
        profiles: Array.isArray(body.profiles) ? body.profiles : undefined,
        rounds: typeof body.rounds === 'number' ? body.rounds : undefined,
        isolateWorktree: body.isolateWorktree === true || body.worktree === true,
      });
      sendJson(res, 200, { success: true, result });
    } catch (err: any) {
      sendJson(res, 400, { error: err?.message || 'Council execution failed' });
    }
    return true;
  }

  // ── Isolated Git Worktree Orchestration Routes (/v1/worktrees*) ─────────────
  if (pathname.startsWith('/v1/worktrees')) {
    const { default: worktreeManager } = await import('../../core/sandbox/worktree.js');

    if (pathname === '/v1/worktrees' && method === 'GET') {
      const worktrees = await worktreeManager.listSubagentWorktrees(process.cwd());
      sendJson(res, 200, { success: true, worktrees });
      return true;
    }

    if (pathname === '/v1/worktrees/diff' && method === 'GET') {
      const target = typeof parsedUrl.query?.target === 'string' ? parsedUrl.query.target.trim() : '';
      if (!target) {
        sendJson(res, 400, { error: 'query param "target" (branch or path) is required' });
        return true;
      }
      const diff = await worktreeManager.getWorktreeDiff(target, process.cwd());
      sendJson(res, diff.success ? 200 : 404, diff);
      return true;
    }

    if (pathname === '/v1/worktrees/merge' && method === 'POST') {
      const body = await parseJsonBody(req);
      const branch = typeof body.branch === 'string' ? body.branch.trim() : '';
      if (!branch) {
        sendJson(res, 400, { error: 'branch is required' });
        return true;
      }
      const merged = await worktreeManager.mergeSubagentWorktree(process.cwd(), branch, body.message);
      sendJson(res, merged.success ? 200 : 400, merged);
      return true;
    }

    if (pathname === '/v1/worktrees' && method === 'DELETE') {
      const target = typeof parsedUrl.query?.target === 'string' ? parsedUrl.query.target.trim() : '';
      if (!target) {
        sendJson(res, 400, { error: 'query param "target" (branch or path) is required' });
        return true;
      }
      const rem = await worktreeManager.removeWorktree(target, process.cwd());
      sendJson(res, rem.success ? 200 : 404, rem);
      return true;
    }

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

    const metadata = body.metadata && typeof body.metadata === 'object' ? { ...body.metadata } : {};
    if (body.isolateWorktree === true || body.worktree === true) {
      metadata.isolateWorktree = true;
    }

    const task = assistant.enqueueTask({
      title: body.title,
      prompt: body.prompt || body.title,
      profileId: body.profileId || 'developer',
      priority: body.priority || 'normal',
      scheduledAt: body.scheduledAt || null,
      metadata,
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

  // POST /v1/assistant/crons/:id/trigger
  const cronTriggerMatch = pathname.match(/^\/v1\/assistant\/crons\/([^/]+)\/trigger$/);
  if (cronTriggerMatch && method === 'POST') {
    const idOrName = decodeURIComponent(cronTriggerMatch[1]);
    const cronJob = assistant.listCronJobs().find((c) => c.id === idOrName || c.title === idOrName);
    if (!cronJob) {
      sendJson(res, 404, { error: `Cron job [${idOrName}] not found` });
      return true;
    }
    void assistant.triggerCronJob(cronJob.id).catch(() => {});
    sendJson(res, 202, { success: true, triggered: true, id: cronJob.id, title: cronJob.title });
    return true;
  }

  // POST /v1/assistant/crons/:id/pause
  const cronPauseMatch = pathname.match(/^\/v1\/assistant\/crons\/([^/]+)\/pause$/);
  if (cronPauseMatch && method === 'POST') {
    const idOrName = decodeURIComponent(cronPauseMatch[1]);
    const body = await parseJsonBody(req, { requireContentType: false });
    const paused = assistant.pauseCronJob(idOrName, body?.reason || 'Paused from Web Dashboard');
    if (!paused) {
      sendJson(res, 404, { error: `Cron job [${idOrName}] not found` });
      return true;
    }
    sendJson(res, 200, { success: true, task: paused });
    return true;
  }

  // POST /v1/assistant/crons/:id/resume
  const cronResumeMatch = pathname.match(/^\/v1\/assistant\/crons\/([^/]+)\/resume$/);
  if (cronResumeMatch && method === 'POST') {
    const idOrName = decodeURIComponent(cronResumeMatch[1]);
    const resumed = assistant.resumeCronJob(idOrName);
    if (!resumed) {
      sendJson(res, 404, { error: `Cron job [${idOrName}] not found` });
      return true;
    }
    sendJson(res, 200, { success: true, task: resumed });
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
