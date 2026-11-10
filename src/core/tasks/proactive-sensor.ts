// src/core/tasks/proactive-sensor.ts
// Backward-compatibility bridge (Canonical module: src/modules/tasks/proactive-sensor)

import defaultProactiveSensor, { ProactiveSensorHub } from '../../modules/tasks/proactive-sensor';

export * from '../../modules/tasks/proactive-sensor';
export { default } from '../../modules/tasks/proactive-sensor';

(defaultProactiveSensor as any).ProactiveSensorHub = ProactiveSensorHub;
(defaultProactiveSensor as any).default = defaultProactiveSensor;
module.exports = defaultProactiveSensor;
