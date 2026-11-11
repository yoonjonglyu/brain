// src/commands/index.ts

import { commandRegistry } from './registry';
import { workspaceCommand } from './workspace';
import { compactCommand } from './compact';
import { setupHandler, envHandler, configHandler, clearHandler, helpHandler, initHandler } from './system';
import { doctorHandler } from './doctor';
import { keyHandler, modelHandler, pipelineHandler, specializeHandler } from './model';
import { profileHandler, statusHandler, planHandler, sceneHandler, personaHandler, rewindHandler, sessionHandler } from './session';
import { approveHandler, tasksHandler, taskHandler, briefingHandler, cronHandler, goalHandler } from './task';
import { memoryHandler, rememberHandler, forgetHandler, chronicleHandler } from './memory';
import { skillsHandler } from './skill';
import { logsHandler, harness2Handler, gateHandler } from './gateway';
import { sandboxHandler } from './sandbox';

// Register built-in commands into CommandRegistry
const builtInCommands = [
  workspaceCommand,
  compactCommand,
  setupHandler,
  initHandler,
  envHandler,
  doctorHandler,
  configHandler,
  sandboxHandler,
  clearHandler,
  helpHandler,
  keyHandler,
  modelHandler,
  pipelineHandler,
  specializeHandler,
  profileHandler,
  sessionHandler,
  statusHandler,
  planHandler,
  sceneHandler,
  personaHandler,
  rewindHandler,
  approveHandler,
  tasksHandler,
  taskHandler,
  briefingHandler,
  cronHandler,
  goalHandler,
  memoryHandler,
  rememberHandler,
  forgetHandler,
  chronicleHandler,
  skillsHandler,
  logsHandler,
  harness2Handler,
  gateHandler,
];

for (const cmd of builtInCommands) {
  commandRegistry.register(cmd, true);
}

export * from './types';
export * from './registry';
export * from './workspace';
export * from './compact';
export * from './system';
export * from './model';
export * from './session';
export * from './task';
export * from './memory';
export * from './skill';
export * from './gateway';
export * from './sandbox';
export default commandRegistry;
