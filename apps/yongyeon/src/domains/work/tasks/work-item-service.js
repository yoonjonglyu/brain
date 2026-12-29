// apps/yongyeon/src/domains/work/tasks/work-item-service.js
// Unified WorkItem service projecting quests, collab_tasks (DAG), and company_task_queue
// into a single canonical board/list/DAG model with persisted Brain ExecutionReceipt references.
// Architectural invariant: MUST NOT import domains/play, mods, games, or kernel/rules.js.

import { sanitizePublicText } from '../../../kernel/rules/helpers.js';

export const VALID_WORK_SOURCES = Object.freeze(['quest', 'dag', 'company_queue']);

export function normalizeWorkStatus(source, rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (source === 'quest') {
    if (['open', 'in_progress', 'review', 'done', 'failed'].includes(s)) return s;
    return 'open';
  }
  if (source === 'dag') {
    if (['blocked', 'ready', 'in_progress', 'review', 'done', 'failed'].includes(s)) return s;
    return 'ready';
  }
  if (source === 'company_queue') {
    if (s === 'needs_approval') return 'review';
    if (s === 'queued') return 'ready';
    if (s === 'running') return 'in_progress';
    if (s === 'paused') return 'open';
    if (s === 'done') return 'done';
    if (s === 'failed' || s === 'cancelled') return 'failed';
    return 'open';
  }
  return 'open';
}

export function toKanbanColumn(canonicalStatus) {
  if (canonicalStatus === 'in_progress') return 'in_progress';
  if (canonicalStatus === 'review') return 'review';
  if (canonicalStatus === 'done' || canonicalStatus === 'failed') return 'done';
  return 'todo';
}

export function createWorkItemService({
  db,
  kernel,
  eventBus = null,
  collabDag,
  companyService,
  getCompanyBotIds = () => [],
} = {}) {
  if (!db) throw new Error('createWorkItemService requires a SQLite db instance');

  const loadReceiptMap = () => {
    const map = new Map();
    const rows = db.prepare('SELECT * FROM work_item_receipts').all();
    for (const row of rows) {
      map.set(row.item_id, {
        itemId: row.item_id,
        itemSource: row.item_source,
        brainTaskRef: row.brain_task_ref || null,
        executionReceiptRef: row.execution_receipt_ref,
        receiptSummary: row.receipt_summary || null,
        linkedBy: row.linked_by,
        linkedAt: row.linked_at,
      });
    }
    return map;
  };

  const getReceipt = (itemId) => {
    const id = String(itemId || '').trim();
    if (!id) return null;
    const row = db.prepare('SELECT * FROM work_item_receipts WHERE item_id = ?').get(id);
    if (!row) return null;
    return {
      itemId: row.item_id,
      itemSource: row.item_source,
      brainTaskRef: row.brain_task_ref || null,
      executionReceiptRef: row.execution_receipt_ref,
      receiptSummary: row.receipt_summary || null,
      linkedBy: row.linked_by,
      linkedAt: row.linked_at,
    };
  };

  const attachReceipt = (item, receiptMap) => {
    const r = receiptMap.get(item.id) || null;
    return {
      ...item,
      brainTaskRef: r?.brainTaskRef || null,
      executionReceiptRef: r?.executionReceiptRef || null,
      receiptSummary: r?.receiptSummary || null,
      receiptLinkedAt: r?.linkedAt || null,
    };
  };

  const projectQuest = (q, receiptMap) => {
    const status = normalizeWorkStatus('quest', q.status);
    return attachReceipt({
      id: q.id,
      source: 'quest',
      title: q.title || q.id,
      description: q.description || '',
      rawStatus: q.status || 'open',
      status,
      kanbanColumn: toKanbanColumn(status),
      assigneeId: q.assigneeId || null,
      reviewerId: null,
      zoneId: q.zoneId || 'craft',
      priority: q.priority || 'normal',
      progress: Number(q.progress || 0),
      dependsOn: [],
      lockResource: null,
      requireApproval: false,
      note: q.note || null,
      rewardRelic: q.rewardRelic || null,
      createdAt: q.createdAt || null,
      updatedAt: q.updatedAt || q.createdAt || null,
    }, receiptMap);
  };

  const projectDagTask = (task, receiptMap) => {
    const status = normalizeWorkStatus('dag', task.status);
    return attachReceipt({
      id: task.id,
      source: 'dag',
      title: task.title || task.id,
      description: '',
      rawStatus: task.status || 'ready',
      status,
      kanbanColumn: toKanbanColumn(status),
      assigneeId: task.assigneeId || null,
      reviewerId: task.reviewerId || null,
      zoneId: 'craft',
      priority: 'normal',
      progress: status === 'done' ? 100 : status === 'review' ? 90 : status === 'in_progress' ? 50 : 0,
      dependsOn: Array.isArray(task.dependsOn) ? [...task.dependsOn] : [],
      lockResource: task.lockResource || null,
      requireApproval: Boolean(task.requireApproval),
      outputArtifactId: task.outputArtifactId || null,
      failureReason: task.failureReason || null,
      retryCount: Number(task.retryCount || 0),
      roomId: task.roomId || null,
      createdAt: task.createdAt || null,
      updatedAt: task.updatedAt || task.createdAt || null,
    }, receiptMap);
  };

  const projectQueueTask = (task, receiptMap) => {
    const status = normalizeWorkStatus('company_queue', task.status);
    return attachReceipt({
      id: task.id,
      source: 'company_queue',
      title: task.title || task.id,
      description: '',
      rawStatus: task.status || 'queued',
      status,
      kanbanColumn: toKanbanColumn(status),
      assigneeId: task.botId || null,
      reviewerId: null,
      zoneId: 'craft',
      priority: String(task.priority ?? 0),
      progress: status === 'done' ? 100 : status === 'in_progress' ? 50 : 0,
      dependsOn: [],
      lockResource: null,
      requireApproval: task.status === 'needs_approval',
      kind: task.kind || 'mutate',
      resultSummary: task.resultSummary || null,
      errorSummary: task.errorSummary || null,
      createdAt: task.createdAt || null,
      updatedAt: task.updatedAt || task.createdAt || null,
    }, receiptMap);
  };

  const listItems = ({ source = null, status = null, assigneeId = null, kanbanColumn = null } = {}) => {
    const receiptMap = loadReceiptMap();
    const all = [];

    if (!source || source === 'quest') {
      const quests = kernel.getState().quests || [];
      for (const q of quests) all.push(projectQuest(q, receiptMap));
    }
    if (!source || source === 'dag') {
      const tasks = collabDag.listTasks({ limit: 200 });
      for (const task of tasks) all.push(projectDagTask(task, receiptMap));
    }
    if (!source || source === 'company_queue') {
      const snap = companyService.getSnapshot({ botIds: getCompanyBotIds(), limit: 200 });
      const tasks = Array.isArray(snap?.queue) ? snap.queue : (Array.isArray(snap?.tasks) ? snap.tasks : []);
      for (const task of tasks) all.push(projectQueueTask(task, receiptMap));
    }

    const filtered = all.filter((item) => {
      if (status && item.status !== status) return false;
      if (assigneeId && item.assigneeId !== assigneeId) return false;
      if (kanbanColumn && item.kanbanColumn !== kanbanColumn) return false;
      return true;
    });

    filtered.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return filtered;
  };

  const getItem = (itemId, { source = null } = {}) => {
    const id = String(itemId || '').trim();
    if (!id) return null;
    const receiptMap = loadReceiptMap();

    if (!source || source === 'dag') {
      const dag = collabDag.getTask(id);
      if (dag) return projectDagTask(dag, receiptMap);
    }
    if (!source || source === 'company_queue') {
      const snap = companyService.getSnapshot({ botIds: getCompanyBotIds(), limit: 200 });
      const tasks = Array.isArray(snap?.queue) ? snap.queue : (Array.isArray(snap?.tasks) ? snap.tasks : []);
      const qTask = tasks.find((t) => t.id === id);
      if (qTask) return projectQueueTask(qTask, receiptMap);
    }
    if (!source || source === 'quest') {
      const quest = (kernel.getState().quests || []).find((q) => q.id === id);
      if (quest) return projectQuest(quest, receiptMap);
    }
    return null;
  };

  const getBoardSummary = ({ source = null, assigneeId = null } = {}) => {
    const items = listItems({ source, assigneeId });
    const bySource = { quest: 0, dag: 0, company_queue: 0 };
    const columns = { todo: [], in_progress: [], review: [], done: [] };
    const edges = [];

    for (const item of items) {
      bySource[item.source] = (bySource[item.source] || 0) + 1;
      (columns[item.kanbanColumn] || columns.todo).push(item);
      for (const depId of item.dependsOn || []) {
        edges.push({ from: depId, to: item.id });
      }
    }

    return {
      total: items.length,
      bySource,
      columns,
      edges,
    };
  };

  const linkExecutionReceipt = (itemId, {
    executionReceiptRef,
    brainTaskRef = null,
    receiptSummary = null,
    linkedBy = 'user',
    source = null,
  } = {}) => {
    const found = getItem(itemId, { source });
    if (!found) {
      return { ok: false, statusCode: 404, code: 'ITEM_NOT_FOUND', error: `WorkItem '${itemId}' not found` };
    }
    const safeReceiptRef = sanitizePublicText(String(executionReceiptRef || '').trim(), 120);
    if (!safeReceiptRef) {
      return { ok: false, statusCode: 400, code: 'INVALID_RECEIPT_REF', error: 'executionReceiptRef is required' };
    }
    const safeBrainRef = brainTaskRef ? sanitizePublicText(String(brainTaskRef).trim(), 120) : null;
    const safeSummary = receiptSummary ? sanitizePublicText(String(receiptSummary).trim(), 200) : null;
    const safeLinkedBy = sanitizePublicText(String(linkedBy || 'user').trim(), 48);
    const linkedAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO work_item_receipts (item_id, item_source, brain_task_ref, execution_receipt_ref, receipt_summary, linked_by, linked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET
        item_source = excluded.item_source,
        brain_task_ref = excluded.brain_task_ref,
        execution_receipt_ref = excluded.execution_receipt_ref,
        receipt_summary = excluded.receipt_summary,
        linked_by = excluded.linked_by,
        linked_at = excluded.linked_at
    `).run(found.id, found.source, safeBrainRef, safeReceiptRef, safeSummary, safeLinkedBy, linkedAt);

    const receipt = {
      itemId: found.id,
      itemSource: found.source,
      brainTaskRef: safeBrainRef,
      executionReceiptRef: safeReceiptRef,
      receiptSummary: safeSummary,
      linkedBy: safeLinkedBy,
      linkedAt,
    };

    eventBus?.publish?.('work.item.receipt_linked', {
      itemId: found.id,
      source: found.source,
      executionReceiptRef: safeReceiptRef,
      brainTaskRef: safeBrainRef,
    });

    return {
      ok: true,
      receipt,
      item: getItem(found.id, { source: found.source }),
    };
  };

  const createItem = (input = {}) => {
    const title = sanitizePublicText(String(input.title || '').trim(), 160);
    if (!title) {
      return { ok: false, statusCode: 400, code: 'INVALID_TITLE', error: 'title is required' };
    }
    const source = input.source ? String(input.source).trim() : 'dag';
    if (!VALID_WORK_SOURCES.includes(source)) {
      return { ok: false, statusCode: 400, code: 'INVALID_SOURCE', error: `Unsupported source '${source}'` };
    }

    let createdId = null;
    let raw = null;

    try {
      if (source === 'dag') {
        raw = collabDag.createTask({
          id: input.id || null,
          roomId: input.roomId || null,
          title,
          assigneeId: input.assigneeId || null,
          reviewerId: input.reviewerId || null,
          dependsOn: Array.isArray(input.dependsOn) ? input.dependsOn : [],
          inputArtifactIds: Array.isArray(input.inputArtifactIds) ? input.inputArtifactIds : [],
          lockResource: input.lockResource || null,
          requireApproval: Boolean(input.requireApproval),
        });
        createdId = raw.id;
      } else if (source === 'company_queue') {
        const botId = input.assigneeId || input.botId;
        if (!botId) {
          return { ok: false, statusCode: 400, code: 'ASSIGNEE_REQUIRED', error: 'assigneeId/botId is required for company_queue' };
        }
        const res = companyService.enqueueTask({
          botId,
          title,
          kind: input.kind || 'mutate',
          priority: Number(input.priority) || 0,
          context: input.context || {},
          provenance: input.provenance || 'world-local',
          createdBy: input.createdBy || 'user',
          preApprovedBy: input.preApprovedBy || null,
        });
        if (!res.ok) {
          return {
            ok: false,
            statusCode: res.code === 'PERMISSION_DENIED' ? 403 : 400,
            code: res.code,
            error: res.error,
          };
        }
        raw = res.task;
        createdId = res.task.id;
      } else {
        const resAct = kernel.act({
          type: 'create_quest',
          actorId: input.actorId || 'user',
          questId: input.id || undefined,
          title,
          description: input.description || '',
          zoneId: input.zoneId || 'craft',
          assigneeId: input.assigneeId || undefined,
          priority: input.priority || 'normal',
          rewardRelic: input.rewardRelic || undefined,
          worldLocal: input.worldLocal !== false,
        });
        if (!resAct.ok) {
          return { ok: false, statusCode: 400, code: 'QUEST_INVALID', error: (resAct.violations || []).join('; ') };
        }
        raw = resAct.nextState.quests[0];
        createdId = raw.id;
      }
    } catch (err) {
      return {
        ok: false,
        statusCode: err?.statusCode || 400,
        code: err?.code || 'CREATE_FAILED',
        error: err?.message || 'Failed to create work item',
      };
    }

    if (input.executionReceiptRef) {
      linkExecutionReceipt(createdId, {
        executionReceiptRef: input.executionReceiptRef,
        brainTaskRef: input.brainTaskRef || null,
        receiptSummary: input.receiptSummary || null,
        linkedBy: input.actorId || input.createdBy || 'user',
        source,
      });
    }

    const item = getItem(createdId, { source });
    eventBus?.publish?.('work.item.created', {
      itemId: item.id,
      source: item.source,
      title: item.title,
      assigneeId: item.assigneeId,
    });
    return { ok: true, item, raw };
  };

  const transitionItem = (itemId, {
    action,
    actorId = 'user',
    note = null,
    progress = undefined,
    outputArtifactId = null,
    reason = null,
    source = null,
  } = {}) => {
    const found = getItem(itemId, { source });
    if (!found) {
      return { ok: false, statusCode: 404, code: 'ITEM_NOT_FOUND', error: `WorkItem '${itemId}' not found` };
    }
    const act = String(action || '').trim().toLowerCase();
    let unblockedTasks = [];

    try {
      if (found.source === 'dag') {
        if (act === 'start') {
          const task = collabDag.startTask(found.id, { actorId });
          eventBus?.publish?.('work.task.started', { taskId: task.id, botId: task.assigneeId || null, title: task.title, zoneId: 'craft', source: 'dag' });
        } else if (act === 'complete' || act === 'approve') {
          const resDag = act === 'approve'
            ? collabDag.approveTask(found.id)
            : collabDag.completeTask(found.id, { outputArtifactId });
          unblockedTasks = resDag.unblockedTasks || [];
          eventBus?.publish?.('work.task.completed', {
            taskId: resDag.task.id,
            botId: resDag.task.assigneeId || null,
            reviewerId: resDag.task.reviewerId || null,
            title: resDag.task.title,
            source: 'dag',
          });
          for (const nextTask of unblockedTasks) {
            eventBus?.publish?.('work.dag.handoff', {
              fromTaskId: resDag.task.id,
              nextTaskId: nextTask.id,
              assigneeId: nextTask.assigneeId || null,
              title: nextTask.title,
            });
          }
        } else if (act === 'fail') {
          const task = collabDag.failTask(found.id, { reason: reason || note || 'task_failed' });
          eventBus?.publish?.('work.task.failed', { taskId: task.id, botId: task.assigneeId || null, title: task.title, reason: task.failureReason || '', source: 'dag' });
        } else if (act === 'retry') {
          const task = collabDag.retryTask(found.id);
          eventBus?.publish?.('work.task.started', { taskId: task.id, botId: task.assigneeId || null, title: task.title, zoneId: 'craft', source: 'dag' });
        } else {
          return { ok: false, statusCode: 400, code: 'UNSUPPORTED_ACTION', error: `Unsupported DAG action '${act}'` };
        }
      } else if (found.source === 'company_queue') {
        const mapped = ['approve', 'start', 'pause', 'resume', 'complete', 'fail', 'cancel'].includes(act) ? act : null;
        if (!mapped) {
          return { ok: false, statusCode: 400, code: 'UNSUPPORTED_ACTION', error: `Unsupported queue action '${act}'` };
        }
        const res = companyService.transitionTask(found.id, {
          action: mapped,
          actorId,
          note,
          resultSummary: mapped === 'complete' ? (note || 'completed') : null,
          errorSummary: mapped === 'fail' ? (reason || note || 'failed') : null,
        });
        if (!res.ok) {
          const statusCode = res.code === 'TASK_NOT_FOUND'
            ? 404
            : res.code === 'PERMISSION_DENIED' || res.code === 'APPROVAL_FORBIDDEN'
              ? 403
              : 400;
          return { ok: false, statusCode, code: res.code, error: res.error };
        }
        if (res.task.status === 'running') {
          eventBus?.publish?.('work.task.started', { taskId: res.task.id, botId: res.task.botId, title: res.task.title, zoneId: 'craft', source: 'company_queue' });
        } else if (res.task.status === 'done') {
          eventBus?.publish?.('work.task.completed', { taskId: res.task.id, botId: res.task.botId, title: res.task.title, summary: res.task.resultSummary || '', source: 'company_queue' });
        } else if (res.task.status === 'failed') {
          eventBus?.publish?.('work.task.failed', { taskId: res.task.id, botId: res.task.botId, title: res.task.title, reason: res.task.errorSummary || '', source: 'company_queue' });
        }
      } else {
        let resAct;
        if (act === 'claim' || act === 'start') {
          resAct = kernel.act({ type: 'claim_quest', actorId, questId: found.id, assigneeId: actorId !== 'user' ? actorId : found.assigneeId || 'aria' });
          if (resAct.ok) {
            eventBus?.publish?.('work.task.started', { taskId: found.id, botId: found.assigneeId || null, title: found.title, zoneId: found.zoneId || 'craft', source: 'quest' });
          }
        } else if (act === 'complete' || act === 'approve') {
          resAct = kernel.act({ type: 'complete_quest', actorId, questId: found.id, note: note || undefined });
          if (resAct.ok) {
            eventBus?.publish?.('work.task.completed', { taskId: found.id, botId: found.assigneeId || null, title: found.title, summary: note || '', source: 'quest' });
          }
        } else if (act === 'fail' || act === 'update') {
          resAct = kernel.act({
            type: 'update_quest',
            actorId,
            questId: found.id,
            status: act === 'fail' ? 'open' : undefined,
            progress,
            note: note || reason || undefined,
          });
          if (resAct.ok && act === 'fail') {
            eventBus?.publish?.('work.task.failed', { taskId: found.id, botId: found.assigneeId || null, title: found.title, reason: reason || note || '', source: 'quest' });
          }
        } else {
          return { ok: false, statusCode: 400, code: 'UNSUPPORTED_ACTION', error: `Unsupported quest action '${act}'` };
        }
        if (!resAct.ok) {
          return { ok: false, statusCode: 400, code: 'QUEST_TRANSITION_FAILED', error: (resAct.violations || []).join('; ') };
        }
      }
    } catch (err) {
      return {
        ok: false,
        statusCode: err?.statusCode || 400,
        code: err?.code || 'TRANSITION_FAILED',
        error: err?.message || 'Failed to transition work item',
      };
    }

    const updated = getItem(found.id, { source: found.source });
    return { ok: true, item: updated, unblockedTasks };
  };

  return {
    listItems,
    getItem,
    getBoardSummary,
    createItem,
    transitionItem,
    linkExecutionReceipt,
    getReceipt,
  };
}
