// src/kernel/contracts/command.ts

import type { Session } from '../../../types';

export interface CommandContext {
  session: Session | null;
  currentSessionId: string;
  name?: string;
  commandName?: string;
  stateManager?: any;
  ui?: any;
  gateway?: any;
  [key: string]: any;
}

export interface CommandResult {
  output?: string;
  message?: string;
  session?: Session | null;
  currentSessionId?: string;
  handled?: boolean;
}

export interface SlashCommand {
  name: string;
  aliases?: string[];
  description: string;
  usage?: string;
  category?: 'system' | 'model' | 'task' | 'memory' | 'session' | 'tools' | 'plugin';
  execute(args: string[], ctx: CommandContext): Promise<CommandResult>;
}

