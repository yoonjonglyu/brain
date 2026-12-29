import { resolveSessionLocale } from '../infra/i18n/session-locale.js';
// src/cli/cli-handlers.ts
// CommandHandler manages CLI command dispatching, session switching, and UI feedback.
// Dynamically synchronized with CommandRegistry (Single Source of Truth).

import runner from '../core/engine/runner.js';
import commandRegistry from '../commands/index.js';

export interface CommandContext {
  session?: any;
  currentSessionId?: string;
  stateManager?: any;
  ui?: any;
  gateway?: any;
  [key: string]: any;
}

export interface CommandDefinition {
  description: string;
  handler: (args: string[], context: CommandContext) => Promise<any>;
}

/**
 * CommandHandler manages CLI command dispatching, session switching, and UI feedback.
 * Dynamically synchronized with CommandRegistry (Single Source of Truth).
 */
export class CommandHandler {
  public commands: Record<string, CommandDefinition> = {};

  constructor() {
    this._initCommands();
  }

  /**
   * Dynamically build the command map from CommandRegistry
   */
  private _initCommands(): void {
    const registryCommands = commandRegistry.list();
    for (const cmd of registryCommands) {
      const def: CommandDefinition = {
        description: cmd.description,
        handler: (args: string[], ctx: CommandContext) => this._delegateToRunner(`/${cmd.name}`, args, ctx),
      };

      this.commands[`/${cmd.name.toLowerCase()}`] = def;
      if (cmd.aliases) {
        for (const alias of cmd.aliases) {
          this.commands[`/${alias.toLowerCase()}`] = {
            description: `Alias for /${cmd.name} - ${cmd.description}`,
            handler: (args: string[], ctx: CommandContext) => this._delegateToRunner(`/${alias}`, args, ctx),
          };
        }
      }
    }
  }

  async handleCommand(input: string, context: CommandContext = {}): Promise<any> {
    const trimmed = input.trim();
    if (!trimmed) return { message: '' };

    const [cmdName, ...args] = trimmed.split(/\s+/);
    const cleanCmd = cmdName.toLowerCase();

    // Delegate to Runner / CommandRegistry as single source of truth
    const slashInput = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const runnerRes = await runner.handleSlashCommand(context.session, slashInput);

    if (runnerRes) {
      // If the command switched session (/session <id>), update context.currentSessionId
      if (cleanCmd === '/session' && args[0] && args[0] !== 'list' && args[0] !== 'delete') {
        context.currentSessionId = args[0];
      }

      context.ui?.printMessage(runnerRes.output, 'info');
      return {
        session: context.session,
        currentSessionId: context.currentSessionId,
        message: runnerRes.output,
      };
    }

    // 3. Fallback for custom commands in this.commands map
    const customDef = this.commands[cleanCmd];
    if (customDef) {
      return await customDef.handler(args, context);
    }

    const notFoundMsg = resolveSessionLocale(context.session) === 'ko'
      ? `알 수 없는 명령: ${cmdName}. 전체 명령은 /help에서 확인하세요.`
      : `Unknown command: ${cmdName}. Type /help for a list of commands.`;
    context.ui?.printMessage(notFoundMsg, 'error');
    return { message: notFoundMsg };
  }

  // --- Runner delegation helper ---
  async _delegateToRunner(baseCmd: string, args: string[], context: CommandContext): Promise<any> {
    const fullCmd = args && args.length > 0 ? `${baseCmd} ${args.join(' ')}` : baseCmd;
    const res = await runner.handleSlashCommand(context.session, fullCmd);
    if (res && res.output) {
      context.ui?.printMessage(res.output, 'info');
      return { message: res.output, session: context.session, currentSessionId: context.currentSessionId };
    }
    return { message: '' };
  }
}

const defaultCommandHandler = new CommandHandler();
export default defaultCommandHandler;
