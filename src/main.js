const readline = require('readline');
const app = require('../app');
const stateManager = require('../state');
const ui = require('./ui');
const handlers = require('./cli-handlers');
const HarnessGateway = require('../gateway');
const config = require('../config');

const gateway = new HarnessGateway({
  botToken: config.get('gateway.telegram.botToken'),
  chatId: config.get('gateway.telegram.chatId'),
});

const command = async (input, { session, currentSessionId }) => {
  // 💡 [교정] 핸들러 내부에 직접 gateway 객체를 주입하던 것을 데몬 연동용 인터페이스 객체로 대체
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
      await command(input, { session, currentSessionId });
      rl.setPrompt(`[${session.context.activeModel}]: Brain > `);
    } else {
      ui.printMessage('Thinking...', 'thinking');

      // 💡 [발전] 최신 3턴의 대화 내용을 동적으로 결합하는 슬라이딩 윈도우 인젝션
      const prevHistory = [];
      const windowSize = 3;
      const startIdx = Math.max(0, session.history.length - windowSize);

      for (let i = startIdx; i < session.history.length; i++) {
        const hist = session.history[i];
        if (hist && hist.result) {
          prevHistory.push(
            `User: ${hist.input}\nAI: ${hist.result.output || hist.result.error}`,
          );
        }
      }

      const { result } = await app.run(session, input, prevHistory);
      session.history.push({ input, result });
      stateManager.saveSession(session);

      ui.printExecutionResult(result);
    }

    rl.prompt();
  });
};

module.exports = { main, command };
