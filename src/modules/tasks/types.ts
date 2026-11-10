// src/modules/tasks/types.ts
// Contracts and types for 24/7 Autonomous Task Secretary, Cron & Scheduling Subsystem

export type TaskPriority = 'low' | 'normal' | 'high' | 'critical';
export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'paused';

export interface AssistantTask {
  id: string;
  title: string;
  prompt: string;
  profileId: string;
  priority: TaskPriority;
  status: TaskStatus;
  scheduledAt: string;
  cron: string | null;
  deliver?: string | null;
  noAgent?: boolean;
  script?: string | null;
  failureStreak?: number;
  pausedAt?: string | null;
  pausedReason?: string | null;
  catchUpPolicy?: 'skip' | 'run_once';
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: any;
  error: string | null;
  logs: string[];
  metadata: Record<string, any>;
}

export interface BriefingItem {
  id: string;
  taskId: string;
  title: string;
  status: TaskStatus;
  summary: string;
  tokens: number;
  timestamp: string;
}

export interface AssistantStatus {
  workerRunning: boolean;
  activeTaskId: string | null;
  pendingCount: number;
  completedCount: number;
  failedCount: number;
  pausedCount: number;
  recurringCount: number;
  lastPollAt: string | null;
  health: {
    status: 'healthy' | 'degraded' | 'error';
    incidentCount: number;
    consecutiveFailures: number;
  };
}

export interface EnqueueTaskOptions {
  title: string;
  prompt: string;
  profileId?: string;
  priority?: TaskPriority;
  scheduledAt?: string;
  cron?: string;
  deliver?: string;
  noAgent?: boolean;
  script?: string;
  catchUpPolicy?: 'skip' | 'run_once';
  metadata?: Record<string, any>;
}

export interface ScheduleCronOptions {
  cron: string;
  title: string;
  prompt: string;
  profileId?: string;
  priority?: TaskPriority;
  deliver?: string;
  noAgent?: boolean;
  script?: string;
  catchUpPolicy?: 'skip' | 'run_once';
  metadata?: Record<string, any>;
}

