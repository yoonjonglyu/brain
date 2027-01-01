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
  /** Localized metadata; fallback to canonical English. */
  descriptionKo?: string;
  /** Pure presentation callback; never execute a command to produce help. */
  renderHelp?: () => string;
  /** Discoverable examples, expressed as arguments after the command name. */
  examples?: readonly string[];
  /** Explicit opt-in to messenger menus; not an authorization grant. */
  menu?: {
    description?: string;
    args?: { description: string; required?: boolean };
    transports?: readonly ('telegram' | 'discord')[];
  };
  /** Optional command-specific parser for structured arguments. */
  parseArguments?: (rawArguments: string) => { args: string[]; flags: Record<string, unknown> };
  /** Reversible serialization of argv through the text entrypoint. */
  serializeArguments?: (args: string[]) => string;
  category: 'system' | 'model' | 'task' | 'memory' | 'session' | 'tools' | 'plugin';
  execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult>;
}
