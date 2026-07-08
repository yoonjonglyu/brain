const readline = require('readline');
const app = require('../app');
const stateManager = require('../state');
const ui = require('./ui');
const handlers = require('./cli-handlers');
const HarnessGateway = require('../gateway/index');
const config = require('../config');

const gateway = new HarnessGateway({
  botToken: config.get('gateway.telegram.botToken'),
  chatId: config.get('gateway.telegram.chatId'),
});

const command = async (
  input,
  { session, currentSessionId },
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

const main = async () => {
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
      await command(input, {
        session,
        currentSessionId
      });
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
};

module.exports = {
  main,
  command
};
