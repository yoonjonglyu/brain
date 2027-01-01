// src/commands/ingest.ts
// Backward-compatible alias delegating /ingest (and /absorb, /inbox) to /memory ingest.

import { memoryHandler } from './memory.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const ingestHandler: SlashCommandHandler = {
  name: 'ingest',
  descriptionKo: "자료 수집 및 장기 메모리 보관",
  aliases: ['absorb', 'inbox'],
  description: 'Alias for /memory ingest (absorb files, URLs, or .brain/inbox into MemoryAtoms & DomainLibrary)',
  category: 'memory',
  usage: '<file|url>',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return memoryHandler.execute(['ingest', ...args], ctx);
  },
};

export default ingestHandler;
