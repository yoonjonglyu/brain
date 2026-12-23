// src/agent-tools/task/index.ts
// Autonomous Assistant Background Task Manager Tool for Agents

import assistant, { TaskPriority, TaskStatus } from '../../modules/tasks/index.js';

export async function enqueueTaskAsync(
  title: string,
  prompt: string,
  priority: TaskPriority = 'normal',
  scheduledAt?: string,
  deliver?: string,
  profileId: string = 'developer',
  metadata: Record<string, any> = {}
) {
  const normalizedMeta: Record<string, any> = metadata && typeof metadata === 'object' ? { ...metadata } : {};
  if (normalizedMeta.worktree === true && normalizedMeta.isolateWorktree === undefined) {
    normalizedMeta.isolateWorktree = true;
  }

  let parsedSchedule: Date | null = null;
  if (scheduledAt !== undefined && scheduledAt !== null && String(scheduledAt).trim() !== '') {
    parsedSchedule = new Date(scheduledAt);
    if (Number.isNaN(parsedSchedule.getTime())) {
      throw new Error(`Invalid scheduledAt date string: '${scheduledAt}'. Expected ISO-8601 date/time.`);
    }
  }

  const task = assistant.enqueueTask({
    title,
    prompt,
    profileId,
    priority,
    scheduledAt: parsedSchedule,
    deliver: deliver || null,
    metadata: normalizedMeta,
  });

  return {
    success: true,
    taskId: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    scheduledAt: task.scheduledAt,
    deliver: task.deliver || 'local',
    message: `Background task [${task.id}] enqueued successfully.`,
  };
}

export async function listTasksAsync(status?: TaskStatus, profileId?: string) {
  const tasks = assistant.listTasks({ status, profileId });
  return {
    total: tasks.length,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      scheduledAt: t.scheduledAt,
      deliver: t.deliver || 'local',
      cron: t.cron,
      error: t.error,
      updatedAt: t.updatedAt,
    })),
  };
}

export async function getTaskAsync(taskId: string) {
  const task = assistant.getTask(taskId);
  if (!task) {
    return { success: false, error: `Task [${taskId}] not found` };
  }

  return {
    success: true,
    task: {
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      profileId: task.profileId,
      status: task.status,
      priority: task.priority,
      scheduledAt: task.scheduledAt,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      result: task.result,
      error: task.error,
      deliver: task.deliver,
      cron: task.cron,
    },
  };
}

export async function cancelTaskAsync(taskId: string, reason: string = 'Cancelled by agent') {
  const task = assistant.cancelTask(taskId, reason);
  if (!task) {
    return { success: false, error: `Task [${taskId}] not found or cannot be cancelled` };
  }

  return {
    success: true,
    taskId: task.id,
    status: task.status,
    message: `Task [${taskId}] cancelled successfully.`,
  };
}

export async function deleteTaskAsync(taskId: string) {
  const deleted = assistant.deleteTask(taskId);
  if (!deleted) {
    return { success: false, error: `Task [${taskId}] not found` };
  }

  return {
    success: true,
    taskId: deleted.id,
    title: deleted.title,
    message: `Task [${taskId}] permanently deleted from queue.`,
  };
}

export async function clearTasksAsync(statuses: TaskStatus[] = ['completed', 'cancelled', 'failed']) {
  const normalizedStatuses: TaskStatus[] = Array.isArray(statuses)
    ? (statuses.map((s) => String(s || '').trim()).filter(Boolean) as TaskStatus[])
    : typeof statuses === 'string'
      ? ((statuses as string).split(',').map((s) => s.trim()).filter(Boolean) as TaskStatus[])
      : ['completed', 'cancelled', 'failed'];
  const effectiveStatuses = normalizedStatuses.length > 0 ? normalizedStatuses : (['completed', 'cancelled', 'failed'] as TaskStatus[]);
  const clearedCount = assistant.clearTasks(effectiveStatuses);
  return {
    success: true,
    clearedCount,
    message: `Cleared ${clearedCount} tasks matching statuses: ${effectiveStatuses.join(', ')}.`,
  };
}

export default {
  enqueueTaskAsync,
  listTasksAsync,
  getTaskAsync,
  cancelTaskAsync,
  deleteTaskAsync,
  clearTasksAsync,
};
