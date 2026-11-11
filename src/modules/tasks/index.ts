// src/modules/tasks/index.ts
// Unified export facade for the 24/7 Autonomous Task Secretary & Scheduling Subsystem

export * from './assistant';
export { default as assistant, AssistantEngine } from './assistant';
export { CronScheduler } from './cron-scheduler';
export { TaskStore } from './task-store';
export { TaskWorker } from './worker';
export { BriefingManager } from './briefing';
export { executeScriptTask } from './script-runner';
export { formatHitlRequestMessage, dispatchDelivery } from './delivery';
export { default as projectOrchestrator, ProjectOrchestrator } from './project-orchestrator';
export { default as proactiveSensor, ProactiveSensorHub } from './proactive-sensor';
export { default as incidentManager, IncidentManager } from './incident-manager';
export { validateLifecycleSafety, LifecycleGuardError } from './lifecycle-guard';
export { default } from './assistant';
