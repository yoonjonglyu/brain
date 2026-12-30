// apps/yongyeon/src/server/routes/work/work-items-routes.js
// Work domain routes: unified WorkItem CRUD/board/transitions/ExecutionReceipt links & /api/work/office.
// Architectural invariant: MUST NOT import Play, mods, or games modules.

import { readJsonBody, sendJson } from '../../http-utils.js';

export function createWorkItemsRouter(ctx) {
  const { work, broadcast } = ctx;
  const { items: workItems } = work;

  return async function handleWorkItemsRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/work/office' && method === 'GET') {
      sendJson(res, 200, { ok: true, office: work.getOfficeProjection() });
      return true;
    }

    if (pathname === '/api/work/items/board' && method === 'GET') {
      const source = parsedUrl.searchParams.get('source') || null;
      const assigneeId = parsedUrl.searchParams.get('assigneeId') || null;
      sendJson(res, 200, { ok: true, board: workItems.getBoardSummary({ source, assigneeId }) });
      return true;
    }

    if (pathname === '/api/work/items' && method === 'GET') {
      const source = parsedUrl.searchParams.get('source') || null;
      const status = parsedUrl.searchParams.get('status') || null;
      const assigneeId = parsedUrl.searchParams.get('assigneeId') || null;
      const kanbanColumn = parsedUrl.searchParams.get('kanbanColumn') || null;
      sendJson(res, 200, {
        ok: true,
        items: workItems.listItems({ source, status, assigneeId, kanbanColumn }),
        board: workItems.getBoardSummary({ source, assigneeId }),
      });
      return true;
    }

    if (pathname === '/api/work/items' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = workItems.createItem(body || {});
      if (!result.ok) {
        sendJson(res, result.statusCode || 400, result);
        return true;
      }
      if (result.item.source === 'dag') ctx.notifyReady(result.raw);
      broadcast('work_item', { event: 'created', item: result.item });
      sendJson(res, 201, result);
      return true;
    }

    const receiptMatch = pathname.match(/^\/api\/work\/items\/([^/]+)\/receipt$/);
    if (receiptMatch && method === 'POST') {
      ctx.touchUserActivity();
      const itemId = decodeURIComponent(receiptMatch[1]);
      const body = await readJsonBody(req);
      const result = workItems.linkExecutionReceipt(itemId, body || {});
      if (!result.ok) {
        sendJson(res, result.statusCode || 400, result);
        return true;
      }
      broadcast('work_item', { event: 'receipt_linked', item: result.item });
      sendJson(res, 200, result);
      return true;
    }

    const transMatch = pathname.match(/^\/api\/work\/items\/([^/]+)\/transition$/);
    if (transMatch && method === 'POST') {
      ctx.touchUserActivity();
      const itemId = decodeURIComponent(transMatch[1]);
      const body = await readJsonBody(req);
      const result = workItems.transitionItem(itemId, body || {});
      if (!result.ok) {
        sendJson(res, result.statusCode || 400, result);
        return true;
      }
      if (result.item.source === 'dag') {
        const task = ctx.collabDag.getTask(result.item.id);
        ctx.notifyReady(task);
        for (const next of result.unblockedTasks) ctx.notifyReady(next);
        if (task.assigneeId) ctx.peerGateway.setPeerState(task.assigneeId, task.status === 'in_progress' ? 'working' : 'idle');
        broadcast('dag_task', { task });
      }
      broadcast('work_item', { event: 'transition', item: result.item, unblockedTasks: result.unblockedTasks });
      sendJson(res, 200, result);
      return true;
    }

    const detailMatch = pathname.match(/^\/api\/work\/items\/([^/]+)$/);
    if (detailMatch && method === 'GET') {
      const itemId = decodeURIComponent(detailMatch[1]);
      const source = parsedUrl.searchParams.get('source') || null;
      const item = workItems.getItem(itemId, { source });
      if (!item) {
        sendJson(res, 404, { ok: false, code: 'ITEM_NOT_FOUND', error: `WorkItem '${itemId}' not found` });
        return true;
      }
      sendJson(res, 200, { ok: true, item });
      return true;
    }

    return false;
  };
}
