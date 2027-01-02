// src/modules/tasks/index.ts
// Unified export facade for the 24/7 Autonomous Task Secretary & Scheduling Subsystem

export * from './assistant.js';
export { default as assistant, AssistantEngine } from './assistant.js';
export { CronScheduler } from './cron-scheduler.js';
export { TaskStore } from './task-store.js';
export { TaskWorker } from './worker.js';
export { BriefingManager } from './briefing.js';
export { executeScriptTask } from './script-runner.js';
export { executeAssistantTask, syncAssistantHitlDecision } from './task-executor.js';
export type { TaskExecutorDeps, TaskRunnerLike } from './task-executor.js';
export { formatHitlRequestMessage, dispatchDelivery } from './delivery.js';
export { default as projectOrchestrator, ProjectOrchestrator } from './project-orchestrator.js';
export { default as proactiveSensor, ProactiveSensorHub } from './proactive-sensor.js';
export { default as incidentManager, IncidentManager } from './incident-manager.js';
export { validateLifecycleSafety, LifecycleGuardError } from './lifecycle-guard.js';
export {
  registerDeckTaskTriggerHook,
  getDeckTaskTriggerHook,
  type DeckTaskTriggerInput,
  type DeckTaskTriggerResult,
  type DeckTaskTriggerHook,
} from './types.js';
export { default } from './assistant.js';
