// src/core/tasks/project-orchestrator.ts
// Backward-compatibility bridge (Canonical module: src/modules/tasks/project-orchestrator)

import projectOrchestrator from '../../modules/tasks/project-orchestrator';

export * from '../../modules/tasks/project-orchestrator';
export { default } from '../../modules/tasks/project-orchestrator';

module.exports = projectOrchestrator;
