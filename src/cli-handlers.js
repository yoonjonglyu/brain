const fs = require('fs');
const app = require('../app/index');
const modelManager = require('../models');

/**
 * CommandHandler manages the CLI commands, their mapping, and execution logic.
 */
class CommandHandler {
    constructor() {
        this.commands = {
            '/clear': {
                description: 'Clear current session history',
                handler: this.handleClear.bind(this)
            },
            '/persona': {
                description: 'Set persona (role/template) or toggle plan mode (/persona [list|role|template|plan] [val])',
                handler: this.handlePersona.bind(this)
            },
            '/model': {
                description: 'Manage active model (/model [list|modelID])',
                handler: this.handleModel.bind(this)
            },
            '/status': {
                description: 'Show current session status',
                handler: this.handleStatus.bind(this)
            },
            '/session': {
                description: 'Manage sessions (/session [list|sessionID])',
                handler: this.handleSession.bind(this)
            },
            '/init': {
                description: 'Initialize application system, session (Logger, Models, etc.)',
                handler: this.handleInit.bind(this)
            },
            '/help': {
                description: 'Show this help menu',
                handler: this.handleHelp.bind(this)
            }
        };
    }

    async handleCommand(input, context) {
        const [cmdName, ...args] = input.split(' ');
        const command = this.commands[cmdName];

        if (!command) {
            context.ui.printMessage(`Unknown command: ${cmdName}. Type /help for a list of commands.`, 'error');
            return {};
        }

        return await command.handler(args, context);
    }

    // --- Command Implementations ---

    async handleHelp(args, { ui }) {
        const helpText = Object.entries(this.commands)
            .map(([cmd, def]) => `${cmd.padEnd(12)} - ${def.description}`)
            .join('\n');

        ui.printMessage(`\nAvailable Commands:\n${helpText}\n`, 'info');
        return {};
    }

    async handleClear(args, { session, stateManager, ui }) {
        session.history = [];
        stateManager.saveSession(session);
        ui.printMessage('Context cleared.', 'success');
        return {};
    }

    async handlePersona(args, { session, stateManager, ui }) {
        const [action] = args;
        const roles = fs.readdirSync('./roles').filter((f) => f != 'index.js');
        const templates = fs.readdirSync('./prompts/templates').map((f) => f.replace('.txt', ''));

        if (action === 'list') {
            ui.printRolesAndTemplates(roles, templates, session.context.activeTask);
            return {};
        }

        if (action === 'plan') {
            session.context.activeTask = !session.context.activeTask;
            ui.printMessage(`Plan mode (activeTask) is now ${session.context.activeTask ? 'enabled' : 'disabled'}`, 'success');
            stateManager.saveSession(session);
            return {};
        }

        if (args.length === 1) {
            const val = args[0];
            if (roles.includes(val)) {
                session.context.currentRole = val;
                ui.printMessage(`Role set to ${val}`, 'success');
            } else if (templates.includes(val)) {
                session.context.currentRole = val;
                ui.printMessage(`Role set to ${val}`, 'success');
            } else {
                ui.printMessage(`Unknown role or template: ${val}`, 'error');
                return {};
            }
        } else if (args.length === 2) {
            const val1 = args[0];
            const val2 = args[1];
            if (roles.includes(val1) && templates.includes(val2)) {
                session.context.currentRole = val1;
                session.context.currentTemplate = val2;
                ui.printMessage(`Persona set: Role=${args[0]}, Template=${args[1]}`, 'success');
            } else {
                ui.printMessage(`Unknown role or template: ${val1} or ${val2}`, 'error');
                return {};
            }
        } else {
            ui.printMessage('Usage: /persona [list|role|template|plan] [role|template](optional)', 'error');
            return {};
        }
        stateManager.saveSession(session);
    }

    async handleInit(args, { ui, session, currentSessionId, stateManager }) {
        try {
            await app.initialize();
            ui.printMessage('Application system initialized successfully.', 'success');
            session = stateManager.initSession(currentSessionId);
            return { session };
        } catch (error) {
            ui.printMessage(`System initialization failed: ${error.message}`, 'error');
            return {};
        }
    }

    async handleModel(args, { session, stateManager, ui }) {
        const [action] = args;

        if (!action) {
            ui.printMessage('Usage: /model [list|modelId]', 'error');
            return {};
        }

        if (action === 'list') {
            const models = Array.from(modelManager.models.keys());
            const active = modelManager.activeModelId;
            ui.printMessage(`Available Models: ${models.join(', ')}\nActive Model: ${active}`, 'info');
            return {};
        }

        try {
            modelManager.setActiveModel(action);
            session.context = session.context || {};
            session.context.activeModel = action;
            stateManager.saveSession(session);
            ui.printMessage(`Active model changed to ${action}`, 'success');
        } catch (error) {
            ui.printMessage(`Model change failed: ${error.message}`, 'error');
        }
        return {};
    }

    async handleStatus(args, { session, ui }) {
        const role = session.context?.currentRole || session.currentRole || 'Not set';
        const template = session.context?.currentTemplate || session.currentTemplate || 'Not set';
        const model = session.context?.activeModel || modelManager.activeModelId || 'Not set';
        const activeTask = session.context?.activeTask || false;
        const sessionId = session.sessionId || 'Unknown';
        const historyLen = session.history ? session.history.length : 0;

        const stateText = `\n--- Current Session State ---\n` +
            `Session ID: ${sessionId}\n` +
            `Role: ${role}\n` +
            `Template: ${template}\n` +
            `Active Model: ${model}\n` +
            `Plan Mode (activeTask): ${activeTask}\n` +
            `History Length: ${historyLen}\n` +
            `---------------------------`;

        ui.printMessage(stateText, 'info');
        return {};
    }

    async handleSession(args, { stateManager, ui }) {
        const [action] = args;

        if (!action) {
            ui.printMessage('Usage: /session [list|sessionId]', 'error');
            return {};
        }

        if (action === 'list') {
            const sessionDir = './data/sessions';
            const sessions = fs.existsSync(sessionDir)
                ? fs.readdirSync(sessionDir).map((f) => f.replace('.json', ''))
                : [];

            if (sessions.length > 0) {
                ui.printSessions(sessions);
            } else {
                ui.printMessage('No sessions found.', 'info');
            }
            return {};
        }

        const [id] = args;
        if (!id) {
            ui.printMessage('Usage: /session [id]', 'error');
            return {};
        }

        const session = stateManager.loadSession(id);
        stateManager.saveSession(session);
        modelManager.setActiveModel(session.context.activeModel);
        ui.printMessage(`Switched to session: ${id}`, 'success');
        return { session, currentSessionId: id };
    }
}

module.exports = new CommandHandler();