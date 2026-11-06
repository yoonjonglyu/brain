// src/commands/index.ts

import { commandRegistry } from './registry';
import { workspaceCommand } from './workspace';
import { compactCommand } from './compact';

// Register built-in commands
commandRegistry.register(workspaceCommand, true);
commandRegistry.register(compactCommand, true);

export * from './types';
export * from './registry';
export { workspaceCommand, compactCommand };
export default commandRegistry;
