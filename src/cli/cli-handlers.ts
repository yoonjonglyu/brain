// src/cli-handlers.ts
import fs from 'fs';
import runner from '../core/execution/runner';
import modelManager from '../models';
import contextManager from '../core/context/context';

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
 * CommandHandler manages the CLI commands, session switching, and UI message display.
 * All core slash command logic delegates to runner.handleSlashCommand (Single Source of Truth).
 */
export class CommandHandler {
  public commands: Record<string, CommandDefinition>;

  constructor() {
    this.commands = {
      // 0. Easy Setup & Key
      '/setup': {
        description: 'Interactive setup wizard with choice-based options (/setup [1..5])',
        handler: this._delegateToRunner.bind(this, '/setup'),
      },
      '/key': {
        description: 'Check or set API key with simple option numbers (/key [no|provider] [key])',
        handler: this._delegateToRunner.bind(this, '/key'),
      },
      '/preset': {
        description: 'Choose and activate recommended AI model presets (/preset [1..6])',
        handler: this._delegateToRunner.bind(this, '/preset'),
      },
      '/pipeline': {
        description: 'Manage 3-stage (Plan ➡️ Work ➡️ Verify) pipeline (/pipeline [1..4])',
        handler: (args: string[], ctx: CommandContext) => this._delegateToRunner('/model pipeline ' + (args ? args.join(' ') : ''), args, ctx),
      },
      '/specialize': {
        description: 'Manage task-specialized models for image/coding/math (/specialize [task] [modelId])',
        handler: (args: string[], ctx: CommandContext) => this._delegateToRunner('/model specialize ' + (args ? args.join(' ') : ''), args, ctx),
      },

      // 1. Session & Core
      '/status': {
        description: 'Show current session status, active model, and memory',
        handler: this._delegateToRunner.bind(this, '/status'),
      },
      '/session': {
        description: 'Manage sessions (/session [list|sessionId|delete <id>])',
        handler: this.handleSession.bind(this),
      },
      '/plan': {
        description: 'Toggle strategic multi-step plan mode (/plan [on|off])',
        handler: this._delegateToRunner.bind(this, '/plan'),
      },
      '/clear': {
        description: 'Clear current session history and memory',
        handler: this.handleClear.bind(this),
      },
      '/compact': {
        description: 'Compact previous session turns into high-density summary (/compact [keepTurns])',
        handler: this._delegateToRunner.bind(this, '/compact'),
      },
      '/help': {
        description: 'Show categorized commands menu',
        handler: this._delegateToRunner.bind(this, '/help'),
      },

      // 2. Model & Profile
      '/model': {
        description: 'Manage models (/model [list|use|add|remove|default|info])',
        handler: this._delegateToRunner.bind(this, '/model'),
      },
      '/profile': {
        description: 'Manage or switch agent profile (/profile [list|<profileId>])',
        handler: this._delegateToRunner.bind(this, '/profile'),
      },
      '/switch': {
        description: 'Alias for /profile switch (/switch <profileId>)',
        handler: this._delegateToRunner.bind(this, '/switch'),
      },

      // 3. Configuration & API Keys
      '/config': {
        description: 'Manage system settings and API keys (/config [list|get|set|key])',
        handler: this._delegateToRunner.bind(this, '/config'),
      },
      '/env': {
        description: 'Inspect or configure .env environment variables (/env [list|set|unset|init|path])',
        handler: this._delegateToRunner.bind(this, '/env'),
      },

      // 4. Memory & Skills
      '/memory': {
        description: 'Show persistent project memory (/memory)',
        handler: this._delegateToRunner.bind(this, '/memory'),
      },
      '/memories': {
        description: 'Alias for /memory',
        handler: this._delegateToRunner.bind(this, '/memory'),
      },
      '/remember': {
        description: 'Save user preference or rule to long-term memory (/remember <text>)',
        handler: this._delegateToRunner.bind(this, '/remember'),
      },
      '/forget': {
        description: 'Remove rule or knowledge from long-term memory (/forget <keyword>)',
        handler: this._delegateToRunner.bind(this, '/forget'),
      },
      '/chronicle': {
        description: 'Inspect or reflect on agent autobiographical journal (/chronicle [reflect])',
        handler: this._delegateToRunner.bind(this, '/chronicle'),
      },
      '/skills': {
        description: 'Show 7 integrated skills catalog and tools (/skills)',
        handler: this._delegateToRunner.bind(this, '/skills'),
      },

      // 5. Autonomous Assistant & Advanced
      '/tasks': {
        description: 'List 24/7 assistant background tasks (/tasks [status])',
        handler: this._delegateToRunner.bind(this, '/tasks'),
      },
      '/task': {
        description: 'Enqueue or manage assistant task (/task <title> | <prompt>)',
        handler: this._delegateToRunner.bind(this, '/task'),
      },
      '/briefing': {
        description: 'Show recent 24/7 assistant briefing log (/briefing)',
        handler: this._delegateToRunner.bind(this, '/briefing'),
      },
      '/goal': {
        description: 'Decompose & launch autonomous milestone project (/goal <description>)',
        handler: this._delegateToRunner.bind(this, '/goal'),
      },
      '/project': {
        description: 'Alias for /goal',
        handler: this._delegateToRunner.bind(this, '/goal'),
      },
      '/harness2': {
        description: 'Google Research Harness² status & domain library (/harness2)',
        handler: this._delegateToRunner.bind(this, '/harness2'),
      },
      '/approve': {
        description: 'Approve pending Tier 4 HITL interrupt (/approve [feedback])',
        handler: this.handleApprove.bind(this),
      },
      '/reject': {
        description: 'Reject pending Tier 4 HITL interrupt (/reject [feedback])',
        handler: this.handleReject.bind(this),
      },
      '/gate': {
        description: 'Manage Harness deployment gates (/gate [status|list])',
        handler: this.handleGate.bind(this),
      },

      // Backward-compat aliases
      '/persona': {
        description: 'Legacy alias for /profile and /plan',
        handler: this._delegateToRunner.bind(this, '/persona'),
      },
      '/init': {
        description: 'Re-initialize session state',
        handler: this.handleInit.bind(this),
      },
    };
  }

  async handleCommand(input: string, context: CommandContext): Promise<any> {
    const trimmed = input.trim();
    const [cmdName, ...args] = trimmed.split(/\s+/);
    const command = this.commands[cmdName.toLowerCase()];

    if (command) {
      return await command.handler(args, context);
    }

    // Runner 슬래시 커맨드 핸들러로 폴백 연동
    if (context.session) {
      const runnerRes = await runner.handleSlashCommand(context.session, trimmed);
      if (runnerRes) {
        context.ui?.printMessage(runnerRes.output, 'info');
        return { message: runnerRes.output };
      }
    }

    context.ui?.printMessage(
      `Unknown command: ${cmdName}. Type /help for a list of commands.`,
      'error',
    );
    return { message: `Unknown command: ${cmdName}. Type /help for a list of commands.` };
  }

  // --- Runner 위임 헬퍼 ---
  async _delegateToRunner(baseCmd: string, args: string[], context: CommandContext): Promise<any> {
    const fullCmd = args && args.length > 0 ? `${baseCmd} ${args.join(' ')}` : baseCmd;
    const res = await runner.handleSlashCommand(context.session, fullCmd);
    if (res && res.output) {
      context.ui?.printMessage(res.output, 'info');
      return { message: res.output };
    }
    return { message: '' };
  }

  // --- CLI 전용 세션 및 HITL 특수 핸들러 ---

  async handleClear(args: string[], { session, stateManager, ui }: CommandContext): Promise<any> {
    session.history = [];
    contextManager.reset(session);
    stateManager.saveSession(session);
    ui?.printMessage('✨ Context, history, and cache cleared.', 'success');
    return { message: 'Context, history, and cache cleared.' };
  }

  async handleInit(args: string[], { ui, session, currentSessionId, stateManager }: CommandContext): Promise<any> {
    try {
      session = stateManager.initSession(currentSessionId);
      contextManager.reset(session);
      await runner.initialize();
      stateManager.saveSession(session);
      ui?.printMessage('✨ Application system initialized successfully.', 'success');
      return { session, message: 'Application system initialized successfully.' };
    } catch (error: any) {
      ui?.printMessage(`System initialization failed: ${error.message}`, 'error');
      return { message: `System initialization failed: ${error.message}` };
    }
  }

  async handleSession(args: string[], { stateManager, ui }: CommandContext): Promise<any> {
    const [action] = args;

    if (!action) {
      ui?.printMessage('Usage: /session [list|sessionId|delete <id>]', 'error');
      return { message: 'Usage: /session [list|sessionId|delete <id>]' };
    }

    if (action === 'list') {
      const sessions = stateManager.viewSessions();
      if (sessions.length > 0) {
        ui?.printSessions(sessions);
      } else {
        ui?.printMessage('No sessions found.', 'info');
      }
      return { message: `Available sessions: ${sessions.join(', ')}` };
    }

    if (action === 'delete') {
      const id = args[1];
      if (!id) {
        ui?.printMessage('Usage: /session delete <id>', 'error');
        return { message: 'Usage: /session delete <id>' };
      }
      if (stateManager.deleteSession(id)) {
        ui?.printMessage(`Session deleted: ${id}`, 'success');
        return { message: `Session deleted: ${id}` };
      } else {
        ui?.printMessage(`Session not found: ${id}`, 'error');
        return { message: `Session not found: ${id}` };
      }
    }

    const id = action;
    const session = stateManager.loadSession(id);
    stateManager.saveSession(session);
    if (session.context?.activeModel) {
      modelManager.setActiveModel(session.context.activeModel);
    }
    ui?.printMessage(`Switched to session: ${id}`, 'success');
    return { session, currentSessionId: id, message: `Switched to session: ${id}` };
  }

  async handleApprove(args: string[], { session, stateManager, ui }: CommandContext): Promise<any> {
    if (!session.interrupted || !session.interrupted.interruptId) {
      ui?.printMessage('대기 중인 Tier 4 승인 요청이 없습니다.', 'error');
      return { message: '대기 중인 Tier 4 승인 요청이 없습니다.' };
    }

    const interruptId = session.interrupted.interruptId;
    const feedback = args.join(' ') || 'Approved via CLI';
    ui?.printMessage(`Resuming execution for interrupt [${interruptId}] with approval...`, 'thinking');

    const result = await runner.resume(session, interruptId, true, feedback);
    ui?.printExecutionResult({
      status: result.interrupted ? 'interrupted' : 'completed',
      output: result.output,
      stats: result.stats,
    });
    return { session, message: result.output };
  }

  async handleReject(args: string[], { session, stateManager, ui }: CommandContext): Promise<any> {
    if (!session.interrupted || !session.interrupted.interruptId) {
      ui?.printMessage('대기 중인 Tier 4 승인 요청이 없습니다.', 'error');
      return { message: '대기 중인 Tier 4 승인 요청이 없습니다.' };
    }

    const interruptId = session.interrupted.interruptId;
    const feedback = args.join(' ') || 'Rejected via CLI';
    ui?.printMessage(`Resuming execution for interrupt [${interruptId}] with rejection...`, 'thinking');

    const result = await runner.resume(session, interruptId, false, feedback);
    ui?.printExecutionResult({
      status: result.interrupted ? 'interrupted' : 'completed',
      output: result.output,
      stats: result.stats,
    });
    return { session, message: result.output };
  }

  async handleGate(args: string[], { session, ui, gateway }: CommandContext): Promise<any> {
    const [action, ...rest] = args;
    if (!gateway && session) {
      const fullCmd = args && args.length > 0 ? `/gate ${args.join(' ')}` : '/gate';
      const res = await runner.handleSlashCommand(session, fullCmd);
      if (res && res.output) {
        ui?.printMessage(res.output, 'info');
        return { message: res.output };
      }
    }

    if (!action || action === 'list') {
      const gates = gateway ? gateway.listGates(rest[0]) : [];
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
      const gate = gateway ? gateway.getGateStatus(gateId) : null;
      if (!gate) {
        ui?.printMessage(`Gate ${gateId} not found.`, 'error');
        return { message: `Gate ${gateId} not found.` };
      }
      ui?.printMessage(`Gate [${gateId}] Status: ${gate.status}`, 'info');
      return { message: `Gate [${gateId}] Status: ${gate.status}` };
    }

    if (action === 'approve' && gateway) {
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

    if (action === 'reject' && gateway) {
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

    if ((action === 'delete' || action === 'del') && gateway) {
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
module.exports = defaultCommandHandler;

