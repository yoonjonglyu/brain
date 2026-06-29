const fs = require('fs');
/**
 * CommandHandler manages the CLI commands, their mapping, and execution logic.
 * Refactored to a class-based structure for better maintainability and extensibility.
 */
class CommandHandler {
    constructor() {
        // Command list stored as a map for O(1) lookup and easy iteration for /help
        this.commands = {
            '/clear': {
                description: 'Clear current session history',
                handler: this.handleClear.bind(this)
            },
            '/sessions': {
                description: 'List all available sessions',
                handler: this.handleSessions.bind(this)
            },
            '/init': {
                description: 'Initialize session to defaults',
                handler: this.handleInit.bind(this)
            },
            '/list': {
                description: 'List roles and templates',
                handler: this.handleList.bind(this)
            },
            '/set': {
                description: 'Set session role or template (/set [role|template] [value])',
                handler: this.handleSet.bind(this)
            },
            '/state': {
                description: 'Show current session state',
                handler: this.handleState.bind(this)
            },
            '/session': {
                description: 'Switch to a specific session (/session [id])',
                handler: this.handleSessionSwitch.bind(this)
            },
            '/help': {
                description: 'Show this help menu',
                handler: this.handleHelp.bind(this)
            }
        };
    }

    /**
     * Main entry point for command processing
     * @param {string} input - The raw input string
     * @param {Object} context - Execution context { session, currentSessionId, stateManager, ui }
     */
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

    async handleSessions(args, { ui }) {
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

    async handleInit(args, { currentSessionId, stateManager, ui }) {
        const session = stateManager.initSession(currentSessionId);
        ui.printMessage(`Session ${currentSessionId} has been initialized to defaults.`, 'success');
        return { session };
    }

    async handleList(args, { ui }) {
        const roles = fs.readdirSync('./roles').filter((f) => f != 'index.js');
        const templates = fs.readdirSync('./prompts/templates').map((f) => f.replace('.txt', ''));
        ui.printRolesAndTemplates(roles, templates);
        return {};
    }

    async handleSet(args, { session, stateManager, ui }) {
        const [key, val] = args;
        if (!key || !val) {
            ui.printMessage('Usage: /set [role|template] [value]', 'error');
            return {};
        }

        if (key === 'role') session.context.currentRole = val;
        else if (key === 'template') session.context.currentTemplate = val;
        else {
            ui.printMessage(`Invalid key: ${key}. Use 'role' or 'template'.`, 'error');
            return {};
        }

        stateManager.saveSession(session);
        ui.printMessage(`Set ${key} to ${val}`, 'success');
        return {};
    }

    async handleState(args, { session, ui }) {
        const role = session.context?.currentRole || session.currentRole || 'Not set';
        const template = session.context?.currentTemplate || session.currentTemplate || 'Not set';
        const sessionId = session.sessionId || 'Unknown';
        const historyLen = session.history ? session.history.length : 0;

        const stateText = `\n--- Current Session State ---\n` +
            `Session ID: ${sessionId}\n` +
            `Role: ${role}\n` +
            `Template: ${template}\n` +
            `History Length: ${historyLen}\n` +
            `---------------------------`;

        ui.printMessage(stateText, 'info');
        return {};
    }

    async handleSessionSwitch(args, { stateManager, ui }) {
        const [id] = args;
        if (!id) {
            ui.printMessage('Usage: /session [id]', 'error');
            return {};
        }

        const session = stateManager.loadSession(id);
        ui.printMessage(`Switched to session: ${id}`, 'success');
        return { session, currentSessionId: id };
    }
}

module.exports = new CommandHandler();