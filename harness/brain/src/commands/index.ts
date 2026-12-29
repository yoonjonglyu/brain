// src/commands/index.ts

import { commandRegistry } from './registry.js';
import { workspaceCommand } from './workspace.js';
import { compactCommand } from './compact.js';
import { setupHandler, envHandler, configHandler, clearHandler, helpHandler, initHandler } from './system.js';
import { doctorHandler } from './doctor.js';
import { updateHandler } from './update.js';
import { desktopHandler } from './desktop.js';
import { keyHandler, modelHandler, pipelineHandler, specializeHandler } from './model.js';
import { profileHandler, statusHandler, planHandler, sceneHandler, rewindHandler, sessionHandler } from './session.js';
import { approveHandler, yoloHandler } from './approval.js';
import { tasksHandler, taskHandler, worktreeHandler, briefingHandler, cronHandler, goalHandler } from './task.js';
import { councilHandler } from './council.js';
import { memoryHandler, rememberHandler, forgetHandler, chronicleHandler } from './memory.js';
import { ingestHandler } from './ingest.js';
import { skillsHandler } from './skill.js';
import { logsHandler, harness2Handler, gateHandler } from './gateway.js';
import { sandboxHandler } from './sandbox.js';
import { budgetHandler } from './budget.js';
import { mcpHandler } from './mcp.js';
import { pluginHandler } from './plugin.js';
import { recipeHandler } from './recipe.js';
import { rsiHandler } from './rsi.js';
import { dollHandler } from './doll.js';
import { localeHandler } from './locale.js';
import { backupHandler } from './backup.js';
import { receiptHandler } from './receipt.js';
import { identityHandler } from './identity.js';

// Register built-in commands into CommandRegistry
const builtInCommands = [
  workspaceCommand,
  localeHandler,
  compactCommand,
  setupHandler,
  initHandler,
  envHandler,
  doctorHandler,
  updateHandler,
  desktopHandler,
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
  rewindHandler,
  approveHandler,
  yoloHandler,
  tasksHandler,
  taskHandler,
  worktreeHandler,
  councilHandler,
  briefingHandler,
  cronHandler,
  goalHandler,
  memoryHandler,
  rememberHandler,
  forgetHandler,
  chronicleHandler,
  ingestHandler,
  skillsHandler,
  logsHandler,
  harness2Handler,
  gateHandler,
  budgetHandler,
  mcpHandler,
  pluginHandler,
  recipeHandler,
  rsiHandler,
  dollHandler,
  backupHandler,
  receiptHandler,
  identityHandler,
];

for (const cmd of builtInCommands) {
  commandRegistry.register(cmd, true);
}

export * from './types.js';
export * from './registry.js';
export * from './workspace.js';
export * from './compact.js';
export * from './system.js';
export * from './update.js';
export * from './desktop.js';
export * from './model.js';
export * from './session.js';
export * from './task.js';
export * from './council.js';
export * from './memory.js';
export * from './ingest.js';
export * from './skill.js';
export * from './gateway.js';
export * from './sandbox.js';
export * from './budget.js';
export * from './mcp.js';
export * from './plugin.js';
export * from './recipe.js';
export * from './rsi.js';
export * from './doll.js';
export * from './backup.js';
export * from './receipt.js';
export * from './identity.js';
import { registerSelfIntrospectionHooks } from '../agent-tools/self/introspection-hooks.js';
registerSelfIntrospectionHooks({ getCommandRegistry: () => commandRegistry });
export default commandRegistry;
