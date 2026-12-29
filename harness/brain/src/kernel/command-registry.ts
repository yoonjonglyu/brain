// src/kernel/command-registry.ts
// Pure Layer-0 shared Slash Command registry backing store.
// Decouples core/engine/slash-commands.ts and plugins/loader.ts from src/commands/.

import { Registry } from './registry.js';
import type { SlashCommandHandler } from './contracts/command.js';

export const kernelCommandRegistry = new Registry<SlashCommandHandler>('slash-commands');
export default kernelCommandRegistry;
