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

    // CLI-specific /gate handler overrides (when a live gateway daemon instance is provided)
    this.commands['/gate'] = {
      description: 'Manage Harness deployment gates (/gate [list|status <id>|approve <id>|reject <id>|delete <id>])',
      handler: this.handleGate.bind(this),
    };
  }

  async handleCommand(input: string, context: CommandContext = {}): Promise<any> {
    const trimmed = input.trim();
    if (!trimmed) return { message: '' };

    const [cmdName, ...args] = trimmed.split(/\s+/);
    const cleanCmd = cmdName.toLowerCase();

    // 1. Check for specific gateway daemon operation
    if (cleanCmd === '/gate' && context.gateway) {
      return this.handleGate(args, context);
    }

    // 2. Delegate to Runner / CommandRegistry as single source of truth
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

  // --- CLI-only Live Gateway daemon special handler ---
  async handleGate(args: string[], { session, ui, gateway }: CommandContext): Promise<any> {
    const [action, ...rest] = args;
    if (!gateway) {
      const fullCmd = args && args.length > 0 ? `/gate ${args.join(' ')}` : '/gate';
      const res = await runner.handleSlashCommand(session, fullCmd);
      if (res && res.output) {
        ui?.printMessage(res.output, 'info');
        return { message: res.output };
      }
      return { message: '' };
    }

    if (!action || action === 'list') {
      const gates = gateway.listGates(rest[0]);
      if (gates.length === 0) {
        ui?.printMessage('No gates found.', 'info');
        return { message: 'No gates found.' };
      }
      const listText = gates.map((g: any) => `• ${g.gateId} [${g.status}] - ${g.pipelineName}/${g.stageName}`).join('\n');
      ui?.printMessage(`\nGates:\n${listText}\n`, 'info');
      return { message: listText };
    }

    if (action === 'status' || action === 'info') {
      const gateId = rest[0];
      if (!gateId) {
        ui?.printMessage('Usage: /gate status <gateId>', 'error');
        return { message: 'Usage: /gate status <gateId>' };
      }
      const gate = gateway.getGateStatus(gateId);
      if (!gate) {
        ui?.printMessage(`Gate ${gateId} not found.`, 'error');
        return { message: `Gate ${gateId} not found.` };
      }
      ui?.printMessage(`Gate [${gateId}] Status: ${gate.status}`, 'info');
      return { message: `Gate [${gateId}] Status: ${gate.status}` };
    }

    if (action === 'approve') {
      const gateId = rest[0];
      if (!gateId) return { message: 'Usage: /gate approve <gateId> [comment]' };
      try {
        const gate = await gateway.approveGate(gateId, 'CLI User', rest.slice(1).join(' '));
        const msg = `✅ Gate [${gate.gateId}] approved.`;
        ui?.printMessage(msg, 'success');
        return { message: msg };
      } catch (err: any) {
        ui?.printMessage(`❌ ${err.message}`, 'error');
        return { message: `❌ ${err.message}` };
      }
    }

    if (action === 'reject') {
      const gateId = rest[0];
      if (!gateId) return { message: 'Usage: /gate reject <gateId> [reason]' };
      try {
        const gate = await gateway.rejectGate(gateId, 'CLI User', rest.slice(1).join(' '));
        const msg = `🛑 Gate [${gate.gateId}] rejected.`;
        ui?.printMessage(msg, 'info');
        return { message: msg };
      } catch (err: any) {
        ui?.printMessage(`❌ ${err.message}`, 'error');
        return { message: `❌ ${err.message}` };
      }
    }

    if (action === 'delete' || action === 'del') {
      const gateId = rest[0];
      if (!gateId) return { message: 'Usage: /gate delete <gateId>' };
      const deleted = gateway.deleteGate(gateId);
      const msg = deleted ? `🗑️ Gate [${gateId}] deleted.` : `Gate ${gateId} not found.`;
      ui?.printMessage(msg, deleted ? 'info' : 'error');
      return { message: msg };
    }

    ui?.printMessage('Usage: /gate [list|status <id>|approve <id>|reject <id>|delete <id>]', 'error');
    return { message: 'Usage: /gate [list|status <id>|approve <id>|reject <id>|delete <id>]' };
  }
}

const defaultCommandHandler = new CommandHandler();
export default defaultCommandHandler;
