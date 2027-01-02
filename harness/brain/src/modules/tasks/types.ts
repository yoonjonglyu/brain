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
  totalTasks: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  paused: number;
  recentBriefings: BriefingItem[];
}

export interface EnqueueTaskOptions {
  title?: string;
  prompt: string;
  profileId?: string;
  priority?: TaskPriority;
  scheduledAt?: string | Date | null;
  cron?: string | null;
  deliver?: string | null;
  noAgent?: boolean;
  script?: string | null;
  catchUpPolicy?: 'skip' | 'run_once';
  metadata?: Record<string, any>;
}

export interface ScheduleCronOptions {
  name: string;
  schedule: string;
  prompt?: string;
  script?: string | null;
  noAgent?: boolean;
  deliver?: string | null;
  profileId?: string;
  priority?: TaskPriority;
  catchUpPolicy?: 'skip' | 'run_once';
  timezone?: string;
  metadata?: Record<string, any>;
}

export interface UpdateCronOptions {
  schedule?: string;
  prompt?: string;
  script?: string | null;
  noAgent?: boolean;
  deliver?: string | null;
  profileId?: string;
  priority?: TaskPriority;
  catchUpPolicy?: 'skip' | 'run_once';
  timezone?: string;
  name?: string;
}

export interface ProactiveAssistantBridge {
  store?: {
    isCoolingDown?: (key: string) => boolean;
    markCooldown?: (key: string, durationMs: number) => void;
  };
  listTasks?: (filter?: { status?: TaskStatus; profileId?: string }) => AssistantTask[];
  dispatchDelivery?: (target: string, task: any, message: string) => Promise<boolean>;
}

let _proactiveBridge: ProactiveAssistantBridge | null = null;

export function registerProactiveAssistantBridge(bridge: ProactiveAssistantBridge | null): void {
  _proactiveBridge = bridge;
}

export function getProactiveAssistantBridge(): ProactiveAssistantBridge | null {
  return _proactiveBridge;
}

export interface DeckTaskTriggerInput {
  taskId: string;
  generation: number;
  actionId?: string;
  sequenceId?: string;
  expectedRevision?: number;
  signal?: AbortSignal;
}

export interface DeckTaskTriggerResult {
  ok: boolean;
  output: string;
  status: string;
  invocationId?: string;
  error?: string;
  llmCalls?: number;
  tokens?: number;
}

export type DeckTaskTriggerHook = (input: DeckTaskTriggerInput) => Promise<DeckTaskTriggerResult>;

let _deckTaskTriggerHook: DeckTaskTriggerHook | null = null;

export function registerDeckTaskTriggerHook(hook: DeckTaskTriggerHook | null): void {
  _deckTaskTriggerHook = hook;
}

export function getDeckTaskTriggerHook(): DeckTaskTriggerHook | null {
  return _deckTaskTriggerHook;
}
