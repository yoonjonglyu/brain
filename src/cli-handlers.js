const fs = require('fs');
const config = require('../config');
const runner = require('../core/runner');
const modelManager = require('../models');
const cacheManager = require('../cache');
const contextManager = require('../core/context');
/**
 * CommandHandler manages the CLI commands, their mapping, and execution logic.
 */
class CommandHandler {
  constructor() {
    this.commands = {
      '/clear': {
        description: 'Clear current session history',
        handler: this.handleClear.bind(this),
      },
      '/persona': {
        description:
          'Set persona (role/template) or toggle plan mode (/persona [list|role|template|plan] [val])',
        handler: this.handlePersona.bind(this),
      },
      '/model': {
        description: 'Manage active model (/model [list|modelID])',
        handler: this.handleModel.bind(this),
      },
      '/status': {
        description: 'Show current session status',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, '/status');
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/memory': {
        description: 'Show persistent cross-session project memory (/memory)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, '/memory');
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/remember': {
        description: 'Save user preference or lesson to long-term memory (/remember <knowledge>)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/remember ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/session': {
        description: 'Manage sessions (/session [list|sessionId|delete <id>])',
        handler: this.handleSession.bind(this),
      },
      '/init': {
        description:
          'Initialize application system, session (Logger, Models, etc.)',
        handler: this.handleInit.bind(this),
      },
      '/profile': {
        description: 'Manage or switch agent profile (/profile [list|<profileId>])',
        handler: this.handleProfile.bind(this),
      },
      '/approve': {
        description: 'Approve pending Tier 4 HITL interrupt (/approve [feedback])',
        handler: this.handleApprove.bind(this),
      },
      '/reject': {
        description: 'Reject pending Tier 4 HITL interrupt (/reject [feedback])',
        handler: this.handleReject.bind(this),
      },
      '/skills': {
        description: 'Show 7 integrated skills catalog and tools (/skills)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/skills ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/goal': {
        description: 'Decompose & launch autonomous milestone project (/goal <description>)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/goal ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/tasks': {
        description: 'List 24/7 assistant background tasks (/tasks)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/tasks ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/task': {
        description: 'Enqueue background assistant task (/task <title> | <prompt>)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/task ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/briefing': {
        description: 'Show recent 24/7 assistant briefing log (/briefing)',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/briefing`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/harness2': {
        description: 'Google Research Harness² status & domain library (/harness2 [status|domains|guidance|reflect])',
        handler: async (args, { session, ui }) => {
          const res = await runner.handleSlashCommand(session, `/harness2 ${args.join(' ')}`);
          ui.printMessage(res.output, 'info');
          return { message: res.output };
        },
      },
      '/gate': {
        description:
          'Manage Harness deployment gates (/gate [create|approve|reject|status|list|delete] [args])',
        handler: this.handleGate.bind(this),
      },
      '/help': {
        description: 'Show this help menu',
        handler: this.handleHelp.bind(this),
      },
    };
  }

  async handleCommand(input, context) {
    const trimmed = input.trim();
    const [cmdName, ...args] = trimmed.split(/\s+/);
    const command = this.commands[cmdName];

    if (command) {
      return await command.handler(args, context);
    }

    // Runner 슬래시 커맨드 핸들러로 폴백 연동
    if (context.session) {
      const runnerRes = await runner.handleSlashCommand(context.session, trimmed);
      if (runnerRes) {
        context.ui.printMessage(runnerRes.output, 'info');
        return { message: runnerRes.output };
      }
    }

    context.ui.printMessage(
      `Unknown command: ${cmdName}. Type /help for a list of commands.`,
      'error',
    );
    return { message: `Unknown command: ${cmdName}. Type /help for a list of commands.` };
  }

  // --- Command Implementations ---

  async handleHelp(args, { ui }) {
    const helpText = Object.entries(this.commands)
      .map(([cmd, def]) => `${cmd.padEnd(12)} - ${def.description}`)
      .join('\n');

    ui.printMessage(`\nAvailable Commands:\n${helpText}\n`, 'info');
    return `Available Commands:\n${helpText}\n`;
  }

  async handleClear(args, { session, stateManager, ui }) {
    session.history = [];
    // contextManager.reset()이 context.layer + context.cache 모두 초기화합니다.
    contextManager.reset(session);
    stateManager.saveSession(session);
    ui.printMessage('Context, history, and cache cleared.', 'success');
    return `Context, history, and cache cleared.`;
  }

  async handlePersona(args, { session, stateManager, ui }) {
    const [action] = args;
    const roles = fs
      .readdirSync(config.get('paths.root') + '/roles')
      .filter((f) => f != 'index.js');
    const templates = fs
      .readdirSync(config.get('paths.root') + '/prompts/templates')
      .map((f) => f.replace('.txt', ''));

    if (action === 'list') {
      ui.printRolesAndTemplates(roles, templates, session.context.activeTask);
      return `Available roles: ${roles.join(', ')}\nAvailable templates: ${templates.join(', ')}`;
    }

    if (action === 'plan') {
      session.context.activeTask = !session.context.activeTask;
      ui.printMessage(
        `Plan mode (activeTask) is now ${session.context.activeTask ? 'enabled' : 'disabled'}`,
        'success',
      );
      stateManager.saveSession(session);
      return `Plan mode (activeTask) is now ${session.context.activeTask ? 'enabled' : 'disabled'}`;
    }

    if (args.length === 1) {
      const val = args[0];
      if (roles.includes(val)) {
        session.context.role = val;
        session.context.currentRole = val; // 레거시 경로 병행 유지
        ui.printMessage(`Role set to ${val}`, 'success');
        stateManager.saveSession(session);
        return `Role set to ${val}`;
      } else if (templates.includes(val)) {
        session.context.template = val;
        session.context.currentTemplate = val; // 레거시 경로 병행 유지
        ui.printMessage(`Template set to ${val}`, 'success');
        stateManager.saveSession(session);
        return `Template set to ${val}`;
      } else {
        ui.printMessage(`Unknown role or template: ${val}`, 'error');
        return `Unknown role or template: ${val}`;
      }
    } else if (args.length === 2) {
      const val1 = args[0];
      const val2 = args[1];
      if (roles.includes(val1) && templates.includes(val2)) {
        session.context.role = val1;
        session.context.currentRole = val1;
        session.context.template = val2;
        session.context.currentTemplate = val2;
        ui.printMessage(
          `Persona set: Role=${args[0]}, Template=${args[1]}`,
          'success',
        );
        stateManager.saveSession(session);
        return `Persona set: Role=${args[0]}, Template=${args[1]}`;
      } else {
        ui.printMessage(
          `Unknown role or template: ${val1} or ${val2}`,
          'error',
        );
        return `Unknown role or template: ${val1} or ${val2}`;
      }
    } else {
      ui.printMessage(
        'Usage: /persona [list|role|template|plan] [role|template](optional)',
        'error',
      );
      return `Usage: /persona [list|role|template|plan] [role|template](optional)`;
    }
  }

  async handleInit(args, { ui, session, currentSessionId, stateManager }) {
    try {
      session = stateManager.initSession(currentSessionId);
      contextManager.reset(session);
      await runner.initialize();
      stateManager.saveSession(session);
      ui.printMessage(
        'Application system initialized successfully.',
        'success',
      );
      return { session, message: 'Application system initialized successfully.' };
    } catch (error) {
      ui.printMessage(
        `System initialization failed: ${error.message}`,
        'error',
      );
      return `System initialization failed: ${error.message}`;
    }
  }

  async handleModel(args, { session, stateManager, ui }) {
    const [action] = args;

    if (!action) {
      ui.printMessage('Usage: /model [list|modelId]', 'error');
      return `Usage: /model [list|modelId]`;
    }

    if (action === 'list') {
      const models = Array.from(modelManager.models.keys());
      const active = modelManager.activeModelId;
      ui.printMessage(
        `Available Models: ${models.join(', ')}\nActive Model: ${active}`,
        'info',
      );
      return `Available Models: ${models.join(', ')}\nActive Model: ${active}`;
    }

    try {
      modelManager.setActiveModel(action);
      session.context = session.context || {};
      session.context.model = action;         // 새 경로
      session.context.activeModel = action;   // 레거시 경로 병행
      stateManager.saveSession(session);
      ui.printMessage(`Active model changed to ${action}`, 'success');
      return `Active model changed to ${action}`;
    } catch (error) {
      ui.printMessage(`Model change failed: ${error.message}`, 'error');
      return `Model change failed: ${error.message}`;
    }
  }

  async handleStatus(args, { session, ui }) {
    const role =
      session.context?.role || session.context?.currentRole || 'Not set';
    const template =
      session.context?.template || session.context?.currentTemplate || 'Not set';
    const model =
      session.context?.model || session.context?.activeModel || modelManager.activeModelId || 'Not set';
    const activeTask = session.context?.activeTask || false;
    const sessionId = session.sessionId || 'Unknown';
    const historyLen = session.history ? session.history.length : 0;

    const stateText =
      `\n--- Current Session State ---\n` +
      `Session ID: ${sessionId}\n` +
      `Role: ${role}\n` +
      `Template: ${template}\n` +
      `Active Model: ${model}\n` +
      `Plan Mode (activeTask): ${activeTask}\n` +
      `History Length: ${historyLen}\n` +
      `---------------------------`;

    ui.printMessage(stateText, 'info');
    return stateText;
  }

  async handleSession(args, { stateManager, ui }) {
    const [action] = args;
    
    if (!action) {
      ui.printMessage('Usage: /session [list|sessionId|delete <id>]', 'error');
      return `Usage: /session [list|sessionId|delete <id>]`;
    }
    if (action === 'list') {
      const sessions = stateManager.viewSessions();

      if (sessions.length > 0) {
        ui.printSessions(sessions);
      } else {
        ui.printMessage('No sessions found.', 'info');
        return 'No sessions found.';
      }
      return `Available sessions: ${sessions.join(', ')}`;
    }
    if(action === 'delete') {
      const id = args[1];
      if (!id) {
        ui.printMessage('Usage: /session delete <id>', 'error');
        return 'Usage: /session delete <id>';
      }
      if (stateManager.deleteSession(id)) {
        ui.printMessage(`Session deleted: ${id}`, 'success');
        return `Session deleted: ${id}`;
      } else {
        ui.printMessage(`Session not found: ${id}`, 'error');
        return `Session not found: ${id}`;
      }
    }

    const id = action;
    if (!id) {
      ui.printMessage('Usage: /session [id]', 'error');
      return `Usage: /session [id]`;
    }

    const session = stateManager.loadSession(id);
    stateManager.saveSession(session);
    modelManager.setActiveModel(session.context.activeModel);
    ui.printMessage(`Switched to session: ${id}`, 'success');
    return { session, currentSessionId: id, message: `Switched to session: ${id}` };
  }

  // --- Gate Command Handler ---

  async handleGate(args, { session, ui, gateway }) {
    const [action, ...rest] = args;

    if (!action) {
      ui.printMessage(this._gateUsage(), 'error');
      return this._gateUsage();
    }
    try {
      switch (action) {
        case 'create': {
          if (rest.length < 4) {
            ui.printMessage(
              'Usage: /gate create <gateId> <pipelineName> <stageName> <approver> [description]',
              'error',
            );
            return `Usage: /gate create <gateId> <pipelineName> <stageName> <approver> [description]`;
          }
          const [gateId, pipelineName, stageName, approver, ...descParts] =
            rest;
          const description = descParts.join(' ');
          const gate = await gateway.createGate({
            gateId,
            pipelineName,
            stageName,
            approver,
            description,
          });
          ui.printMessage(
            `✅ Gate created: ${gate.gateId}\nStatus: ${gate.status}\nPipeline: ${gate.pipelineName} / Stage: ${gate.stageName}`,
            'success',
          );
          return `✅ Gate created: ${gate.gateId}\nStatus: ${gate.status}\nPipeline: ${gate.pipelineName} / Stage: ${gate.stageName}`;
          break;
        }
        case 'approve': {
          if (rest.length < 1) {
            ui.printMessage('Usage: /gate approve <gateId> [comment]', 'error');
            return `Usage: /gate approve <gateId> [comment]`;
          }
          const [gateId, ...commentParts] = rest;
          const comment = commentParts.join(' ');
          const gate = await gateway.approveGate(gateId, 'CLI User', comment);
          ui.printMessage(`✅ Gate ${gate.gateId} approved.`, 'success');
          return `✅ Gate ${gate.gateId} approved.`;
          break;
        }
        case 'reject': {
          if (rest.length < 1) {
            ui.printMessage('Usage: /gate reject <gateId> [reason]', 'error');
            return `Usage: /gate reject <gateId> [reason]`;
          }
          const [gateId, ...reasonParts] = rest;
          const reason = reasonParts.join(' ');
          const gate = await gateway.rejectGate(gateId, 'CLI User', reason);
          ui.printMessage(`❌ Gate ${gate.gateId} rejected.`, 'success');
          return `❌ Gate ${gate.gateId} rejected.`;
          break;
        }
        case 'status': {
          if (rest.length < 1) {
            ui.printMessage('Usage: /gate status <gateId>', 'error');
            return `Usage: /gate status <gateId>`;
          }
          const gateId = rest[0];
          const gate = gateway.getGateStatus(gateId);
          if (!gate) {
            ui.printMessage(`Gate ${gateId} not found.`, 'error');
            return `Gate ${gateId} not found.`;
          }
          const statusText =
            `\n--- Gate ${gateId} ---\n` +
            `Pipeline: ${gate.pipelineName}\n` +
            `Stage: ${gate.stageName}\n` +
            `Status: ${gate.status}\n` +
            `Approver: ${gate.approver}\n` +
            `Created: ${gate.createdAt}\n` +
            `Updated: ${gate.updatedAt}\n` +
            (gate.description ? `Description: ${gate.description}\n` : '') +
            (gate.approvedBy ? `Approved By: ${gate.approvedBy}\n` : '') +
            (gate.rejectedBy ? `Rejected By: ${gate.rejectedBy}\n` : '') +
            (gate.comment ? `Comment: ${gate.comment}\n` : '') +
            (gate.reason ? `Reason: ${gate.reason}\n` : '') +
            `--------------------`;
          ui.printMessage(statusText, 'info');
          return statusText;
          break;
        }
        case 'list': {
          const filter = rest[0] || null; // optional status filter
          const gates = gateway.listGates(filter);
          if (gates.length === 0) {
            ui.printMessage(
              filter
                ? `No gates found with status: ${filter}`
                : 'No gates found.',
              'info',
            );
            return `No gates found.`;
          }
          const listText = gates
            .map(
              (g) =>
                `• ${g.gateId} [${g.status}] - ${g.pipelineName}/${g.stageName}`,
            )
            .join('\n');
          ui.printMessage(`\nGates:\n${listText}\n`, 'info');
          return `Gates:\n${listText}\n`;
          break;
        }
        case 'delete': {
          if (rest.length < 1) {
            ui.printMessage('Usage: /gate delete <gateId>', 'error');
            return `Usage: /gate delete <gateId>`;
          }
          const gateId = rest[0];
          const deleted = gateway.deleteGate(gateId);
          if (deleted) {
            ui.printMessage(`✅ Gate ${gateId} deleted.`, 'success');
            return `✅ Gate ${gateId} deleted.`;
          } else {
            ui.printMessage(`Gate ${gateId} not found.`, 'error');
            return `Gate ${gateId} not found.`;
          }
          break;
        }
        default:
          ui.printMessage(this._gateUsage(), 'error');
            return this._gateUsage();
      }
    } catch (error) {
      ui.printMessage(`Gate operation failed: ${error.message}`, 'error');
        return `Gate operation failed: ${error.message}`;
    }
  }

  async handleProfile(args, { session, stateManager, ui }) {
    const orchestrator = require('../core/orchestrator');
    const [target] = args;

    if (!target || target === 'list') {
      const profiles = orchestrator.listProfiles();
      const summary = profiles.map(p => `• [${p.profileId}] ${p.name}: Role=${p.role}, Template=${p.defaultTemplate}, Skills=[${p.skills?.join(', ')}]`).join('\n');
      ui.printMessage(`\n=== Registered Agent Profiles ===\n${summary}\n\nCurrent profile: ${session.profile?.profileId || 'developer'}\n`, 'info');
      return summary;
    }

    try {
      runner.switchProfile(session, target);
      ui.printMessage(`✅ Profile switched to [${target}] (Role: ${session.context.role}, Template: ${session.context.template})`, 'success');
      return { session, message: `Profile switched to [${target}]` };
    } catch (err) {
      ui.printMessage(`Failed to switch profile: ${err.message}`, 'error');
      return `Failed to switch profile: ${err.message}`;
    }
  }

  async handleApprove(args, { session, stateManager, ui }) {
    if (!session.interrupted) {
      ui.printMessage('No pending HITL interrupt in this session.', 'error');
      return 'No pending HITL interrupt.';
    }

    const interruptId = session.interrupted.interruptId;
    const feedback = args.join(' ') || 'Approved via CLI command';
    ui.printMessage(`Resuming execution for interrupt [${interruptId}] with approval...`, 'thinking');

    const result = await runner.resume(session, interruptId, true, feedback);
    ui.printExecutionResult({ status: result.interrupted ? 'interrupted' : 'completed', output: result.output });
    return { session, message: result.output };
  }

  async handleReject(args, { session, stateManager, ui }) {
    if (!session.interrupted) {
      ui.printMessage('No pending HITL interrupt in this session.', 'error');
      return 'No pending HITL interrupt.';
    }

    const interruptId = session.interrupted.interruptId;
    const feedback = args.join(' ') || 'Rejected via CLI command';
    ui.printMessage(`Resuming execution for interrupt [${interruptId}] with rejection...`, 'thinking');

    const result = await runner.resume(session, interruptId, false, feedback);
    ui.printExecutionResult({ status: result.interrupted ? 'interrupted' : 'completed', output: result.output });
    return { session, message: result.output };
  }

  _gateUsage() {
    return `Usage: /gate <action> [args]

Actions:
  create   <gateId> <pipelineName> <stageName> <approver> [description]
  approve  <gateId> [comment]
  reject   <gateId> [reason]
  status   <gateId>
  list     [status]
  delete   <gateId>`;
  }
}

module.exports = new CommandHandler();
