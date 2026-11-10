// src/core/tasks/incident-manager.ts
// Backward-compatibility bridge (Canonical module: src/modules/tasks/incident-manager)

import incidentManager, { IncidentManager } from '../../modules/tasks/incident-manager';

export * from '../../modules/tasks/incident-manager';
export { default } from '../../modules/tasks/incident-manager';

(incidentManager as any).IncidentManager = IncidentManager;
(incidentManager as any).default = incidentManager;
module.exports = incidentManager;
