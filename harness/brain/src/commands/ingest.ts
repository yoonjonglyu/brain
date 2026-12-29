// src/commands/ingest.ts
// Backward-compatible alias delegating /ingest (and /absorb, /inbox) to /memory ingest.

import { memoryHandler } from './memory.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const ingestHandler: SlashCommandHandler = {
  name: 'ingest',
  aliases: ['absorb', 'inbox'],
  description: 'Alias for /memory ingest (absorb files, URLs, or .brain/inbox into MemoryAtoms & DomainLibrary)',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return memoryHandler.execute(['ingest', ...args], ctx);
  },
};

export default ingestHandler;
