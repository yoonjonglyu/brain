const readline = require('readline');
const app = require('./app');
const stateManager = require('./state');
const ui = require('./src/ui');
const handlers = require('./src/cli-handlers');

const Main = async () => {
    await app.initialize();

    let currentSessionId = 'default-session';
    let session = stateManager.loadSession(currentSessionId);

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        prompt: 'Agent > ',
    });

    ui.printWelcome(handlers.commands);
    rl.prompt();

    rl.on('line', async (line) => {
        const input = line.trim();

        if (!input) {
            rl.prompt();
            return;
        }

        if (input.toLowerCase() === 'exit') process.exit(0);

        if (input.startsWith('/')) {
            const updates = await handlers.handleCommand(input, {
                session,
                currentSessionId,
                stateManager,
                ui
            });

            if (updates.session) session = updates.session;
            if (updates.currentSessionId) currentSessionId = updates.currentSessionId;
        } else {
            ui.printMessage('Thinking...', 'thinking');

            const { result, history: updatedHistory } = await app.run(
                session.context.currentRole,
                session.context.currentTemplate,
                input,
                session.history,
            );

            session.history = updatedHistory;
            stateManager.saveSession(session);

            ui.printExecutionResult(result);
        }

        rl.prompt();
    });
}
if (require.main === module) {
    Main();
}