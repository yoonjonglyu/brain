#!/usr/bin/env node
const readline = require('readline');
const app = require('./app');
const stateManager = require('./state');
const ui = require('./src/ui');
const handlers = require('./src/cli-handlers');


if (require.main === module) {
    (async () => {
        let currentSessionId = 'default-session';
        let session = await app.initialize();

        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            prompt: `[${session.context.activeModel}]: Brain > `,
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
                rl.setPrompt(`[${session.context.activeModel}]: Brain > `);
            } else {
                ui.printMessage('Thinking...', 'thinking');
                const prevHistory = [];
                if (session.history.length > 0) {
                    prevHistory.push(`User: ${session.history[session.history.length - 1].input}\nAI: ${session.history[session.history.length - 1].result.output}`);
                };

                const { result } = await app.run(session, input, prevHistory);
                session.history.push({
                    input: input,
                    result: result
                });
                stateManager.saveSession(session);

                ui.printExecutionResult(result);
            }

            rl.prompt();
        });
    })();
}