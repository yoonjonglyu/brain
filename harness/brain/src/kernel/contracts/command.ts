// src/kernel/contracts/command.ts
// Pure Layer-0 contract for Slash Commands (zero upward dependencies)

import type { Session, EngineResult } from 'types';

export interface CommandContext {
  runner: any;
  session: Session;
  rawInput: string;
  name?: string;
  commandName?: string;
  flags?: Record<string, any>;
}

export type CommandExecutionResult = EngineResult | null | void;

export interface SlashCommandHandler {
  name: string;
  aliases?: string[];
  description: string;
  usage?: string;
  category: 'system' | 'model' | 'task' | 'memory' | 'session' | 'tools' | 'plugin';
  execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult>;
}
