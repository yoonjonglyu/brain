#!/usr/bin/env node
const readline = require('readline');
const app = require('./app');
const stateManager = require('./state');
const ui = require('./src/ui');
const handlers = require('./src/cli-handlers');
const HarnessGateway = require('./gateway');
const config = require('./config');

const command = async (
  input,
  { session, currentSessionId, stateManager, ui, gateway },
) => {
  const updates = await handlers.handleCommand(input, {
    session,
    currentSessionId,
    stateManager,
    ui,
    gateway,
  });

  if (updates.session) session = updates.session;
  if (updates.currentSessionId) currentSessionId = updates.currentSessionId;
  return updates.message || updates || 'Command executed.';
};

if (require.main === module) {
  (async () => {
    let currentSessionId = 'default-session';
    let session = await app.initialize();

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: `[${session.context.activeModel}]: Brain > `,
    });
    const gateway = new HarnessGateway({
      botToken: config.get('gateway.telegram.botToken'),
      chatId: config.get('gateway.telegram.chatid'),
    });
    gateway.watchMessage(
      async (input) => await app.run(session, input, []),
      async (input) =>
        await command(input, {
          session,
          currentSessionId,
          stateManager,
          ui,
          gateway,
        }),
    );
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
        await command(input, {
          session,
          currentSessionId,
          stateManager,
          ui,
          gateway,
        });

        if (input.startsWith('/gate create'))
          gateway.watchMessage(
            async (input) => await app.run(session, input, []),
            async (input) =>
              await command(input, {
                session,
                currentSessionId,
                stateManager,
                ui,
                gateway,
              }),
          );
        rl.setPrompt(`[${session.context.activeModel}]: Brain > `);
      } else {
        ui.printMessage('Thinking...', 'thinking');
        const prevHistory = [];
        if (session.history.length > 0) {
          prevHistory.push(
            `User: ${session.history[session.history.length - 1].input}\nAI: ${session.history[session.history.length - 1].result.output}`,
          );
        }

        const { result } = await app.run(session, input, prevHistory);
        session.history.push({
          input: input,
          result: result,
        });
        stateManager.saveSession(session);

        ui.printExecutionResult(result);
      }

      rl.prompt();
    });
  })();
}
