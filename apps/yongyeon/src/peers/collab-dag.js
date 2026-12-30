// apps/yongyeon/src/peers/collab-dag.js
// Shared Artifact BlackBoard & Dependency-Based Task DAG Engine for Yongyeon.
// Supports versioned SHA-256 artifacts, DFS cycle detection, exclusive resource locks
// (preventing concurrent conflicting edits), reviewer/HITL approval gates, automatic
// downstream task unblocking on completion, and failure/retry tracking.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';

const VALID_ARTIFACT_KINDS = new Set(['spec', 'patch', 'report', 'checklist', 'note']);

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function makeHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function createCollabDagService({ store } = {}) {
  if (!store?.saveArtifact || !store?.saveDagTask) {
    throw new Error('createCollabDagService requires a store with artifact and DAG task persistence');
  }

  // ── Shared Artifact BlackBoard ──
  function publishArtifact({
    id = null,
    roomId = null,
    questId = null,
    title = 'Artifact',
    kind = 'note',
    content = '',
    authorId = 'user',
    parentId = null,
  } = {}) {
    const cleanContent = String(content || '');
    if (!cleanContent.trim()) {
      throw makeHttpError(400, 'artifact content is required');
    }
    if (cleanContent.length > 64 * 1024) {
      throw makeHttpError(400, 'artifact content exceeds 64 KiB limit');
    }
    let version = 1;
    let cleanParent = null;
    if (parentId) {
      const parent = store.getArtifact(String(parentId));
      if (!parent) throw makeHttpError(404, `parent artifact '${parentId}' not found`);
      cleanParent = parent.id;
      version = (parent.version || 1) + 1;
    }
    const cleanKind = VALID_ARTIFACT_KINDS.has(kind) ? kind : 'note';
    const artifact = {
      id: id ? String(id).trim().slice(0, 64) : `art_${crypto.randomUUID().slice(0, 8)}`,
      roomId: roomId ? sanitizePublicText(String(roomId), 64) : null,
      questId: questId ? sanitizePublicText(String(questId), 64) : null,
      title: sanitizePublicText(title || 'Artifact', 120),
      kind: cleanKind,
      content: cleanContent,
      sha256: sha256(cleanContent),
      version,
      authorId: sanitizePublicText(String(authorId || 'user'), 48),
      parentId: cleanParent,
      createdAt: new Date().toISOString(),
    };
    store.saveArtifact(artifact);
    return artifact;
  }

  function getArtifact(id) {
    return store.getArtifact(String(id || '').trim());
  }

  function listArtifacts({ roomId = null, questId = null, limit = 50 } = {}) {
    const all = store.listArtifacts(limit);
    return all.filter((a) => (!roomId || a.roomId === roomId) && (!questId || a.questId === questId));
  }

  // ── Task DAG Engine ──
  function hasCycle(candidateId, candidateDeps) {
    const tasks = new Map(store.listDagTasks(200).map((t) => [t.id, t]));
    const visited = new Set();
    const stack = [...candidateDeps];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (cur === candidateId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      const t = tasks.get(cur);
      if (t) {
        for (const dep of t.dependsOn || []) stack.push(dep);
      }
    }
    return false;
  }

  function areDepsDone(deps) {
    for (const depId of deps || []) {
      const d = store.getDagTask(depId);
      if (!d || d.status !== 'done') return false;
    }
    return true;
  }

  function createTask({
    id = null,
    roomId = null,
    title = 'Task',
    assigneeId = null,
    reviewerId = null,
    dependsOn = [],
    inputArtifactIds = [],
    lockResource = null,
    requireApproval = false,
  } = {}) {
    const cleanId = id ? String(id).trim().slice(0, 64) : `task_${crypto.randomUUID().slice(0, 8)}`;
    if (store.getDagTask(cleanId)) throw makeHttpError(409, 'Task ID already exists');
    const cleanDeps = Array.from(new Set((Array.isArray(dependsOn) ? dependsOn : []).map((s) => String(s || '').trim()).filter(Boolean)));
    for (const depId of cleanDeps) {
      if (depId === cleanId) throw makeHttpError(400, `Task '${cleanId}' cannot depend on itself`);
      if (!store.getDagTask(depId)) throw makeHttpError(400, `Dependency task '${depId}' does not exist`);
    }
    if (hasCycle(cleanId, cleanDeps)) {
      throw makeHttpError(400, `Cyclic dependency detected for task '${cleanId}'`);
    }
    const cleanInputs = Array.from(new Set((Array.isArray(inputArtifactIds) ? inputArtifactIds : []).map((s) => String(s || '').trim()).filter(Boolean)));
    const nowIso = new Date().toISOString();
    const task = {
      id: cleanId,
      roomId: roomId ? sanitizePublicText(String(roomId), 64) : null,
      title: sanitizePublicText(title || 'Task', 140),
      assigneeId: assigneeId ? sanitizePublicText(String(assigneeId), 48) : null,
      reviewerId: reviewerId ? sanitizePublicText(String(reviewerId), 48) : null,
      dependsOn: cleanDeps,
      inputArtifactIds: cleanInputs,
      outputArtifactId: null,
      lockResource: lockResource ? sanitizePublicText(String(lockResource), 120) : null,
      requireApproval: Boolean(requireApproval),
      status: areDepsDone(cleanDeps) ? 'ready' : 'blocked',
      failureReason: null,
      retryCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.saveDagTask(task);
    return task;
  }

  function listTasks({ roomId = null, status = null, limit = 100 } = {}) {
    return store.listDagTasks(limit).filter((t) => (!roomId || t.roomId === roomId) && (!status || t.status === status));
  }

  function getTask(taskId) {
    return store.getDagTask(String(taskId || '').trim());
  }

  function startTask(taskId, { actorId = null } = {}) {
    const task = getTask(taskId);
    if (!task) throw makeHttpError(404, `Task '${taskId}' not found`);
    if (task.status === 'blocked' || !areDepsDone(task.dependsOn)) {
      throw makeHttpError(409, `Task '${task.id}' is blocked by unfinished dependencies`);
    }
    if (task.status !== 'ready') throw makeHttpError(409, 'Only ready tasks may start');
    if (actorId && actorId !== 'user' && task.assigneeId && actorId !== task.assigneeId) throw makeHttpError(409, 'Task already assigned');
    if (task.lockResource) {
      const conflict = store.listDagTasks(-1).find(
        (other) => other.id !== task.id && other.status === 'in_progress' && other.lockResource === task.lockResource
      );
      if (conflict) {
        throw makeHttpError(409, `Resource '${task.lockResource}' is locked by active task '${conflict.id}'`);
      }
    }
    if (actorId && !task.assigneeId) task.assigneeId = sanitizePublicText(String(actorId), 48);
    task.status = 'in_progress';
    task.failureReason = null;
    task.updatedAt = new Date().toISOString();
    store.saveDagTask(task);
    return task;
  }

  function unblockDownstream(completedTaskId) {
    const unblocked = [];
    for (const t of store.listDagTasks(-1)) {
      if (t.status !== 'blocked') continue;
      if (!t.dependsOn.includes(completedTaskId)) continue;
      if (areDepsDone(t.dependsOn)) {
        t.status = 'ready';
        t.updatedAt = new Date().toISOString();
        store.saveDagTask(t);
        unblocked.push(t);
      }
    }
    return unblocked;
  }

  function completeTask(taskId, { outputArtifactId = null, forceApprove = false } = {}) {
    const task = getTask(taskId);
    if (!task) throw makeHttpError(404, `Task '${taskId}' not found`);
    const expected = forceApprove ? 'review' : 'in_progress';
    if (task.status !== expected) throw makeHttpError(409, 'Expected task status ' + expected);
    if (outputArtifactId) {
      const art = store.getArtifact(String(outputArtifactId));
      if (!art) throw makeHttpError(404, `Output artifact '${outputArtifactId}' not found`);
      task.outputArtifactId = art.id;
    }
    task.updatedAt = new Date().toISOString();
    let unblockedTasks = [];
    if (!forceApprove && (task.requireApproval || task.reviewerId)) {
      task.status = 'review';
      store.saveDagTask(task);
    } else {
      task.status = 'done';
      task.failureReason = null;
      store.saveDagTask(task);
      unblockedTasks = unblockDownstream(task.id);
    }
    return { task, unblockedTasks };
  }

  function approveTask(taskId) {
    return completeTask(taskId, { forceApprove: true });
  }

  function failTask(taskId, { reason = 'task_failed' } = {}) {
    const task = getTask(taskId);
    if (!task) throw makeHttpError(404, `Task '${taskId}' not found`);
    if (!['in_progress', 'review'].includes(task.status)) throw makeHttpError(409, 'Task is not active');
    task.status = 'failed';
    task.failureReason = sanitizePublicText(String(reason || 'task_failed'), 200);
    task.updatedAt = new Date().toISOString();
    store.saveDagTask(task);
    return task;
  }

  function retryTask(taskId) {
    const task = getTask(taskId);
    if (!task) throw makeHttpError(404, `Task '${taskId}' not found`);
    if (task.status !== 'failed') throw makeHttpError(409, 'Only failed tasks may retry');
    task.retryCount = (task.retryCount || 0) + 1;
    task.failureReason = null;
    task.status = areDepsDone(task.dependsOn) ? 'ready' : 'blocked';
    task.updatedAt = new Date().toISOString();
    store.saveDagTask(task);
    return task;
  }

  return {
    publishArtifact,
    getArtifact,
    listArtifacts,
    createTask,
    listTasks,
    getTask,
    startTask,
    completeTask,
    approveTask,
    failTask,
    retryTask,
  };
}
