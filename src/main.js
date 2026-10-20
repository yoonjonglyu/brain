// src/main.js
// Brain Harness CLI — 메인 루프
// runner.run()은 { output, stats } 를 반환합니다 (result 중첩 제거됨).

'use strict';
const readline = require('readline');
const runner = require('../core/runner');
const stateManager = require('../state');
const ui = require('./ui');
const handlers = require('./cli-handlers');
const HarnessGateway = require('../gateway');
const config = require('../config');
const contextManager = require('../core/context');

const gateway = new HarnessGateway({
  botToken: config.get('gateway.telegram.botToken'),
  chatId: config.get('gateway.telegram.chatId'),
});

const command = async (input, context) => {
  const updates = await handlers.handleCommand(input, {
    session: context.session,
    currentSessionId: context.currentSessionId,
    stateManager,
    ui,
    gateway,
  });

  if (updates.session) context.session = updates.session;
  if (updates.currentSessionId) context.currentSessionId = updates.currentSessionId;
  return updates.message || 'Command executed.';
};

const main = async () => {
  // 상태를 ref 객체로 묶어 command() 핸들러가 변경할 수 있도록 합니다.
  const ctx = {
    currentSessionId: 'default-session',
    session: null,
  };

  ctx.session = await runner.initialize();

  const assistant = require('../core/assistant');
  assistant.startWorker(runner);

  const formatPrompt = (session) => {
    const model = session.context.model || session.context.activeModel || 'unknown';
    const profile = session.profile?.profileId || 'developer';
    return `[${model} | ${profile}]: Brain > `;
  };

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: formatPrompt(ctx.session),
  });

  ui.printWelcome(handlers.commands);
  rl.prompt();

  rl.on('line', async (line) => {
    const input = line.trim();

    if (!input) {
      rl.prompt();
      return;
    }

    if (input.toLowerCase() === 'exit') {
      assistant.stopWorker();
      process.exit(0);
    }

    if (input.startsWith('/')) {
      await command(input, ctx);
      rl.setPrompt(formatPrompt(ctx.session));
    } else {
      ui.printMessage('Thinking...', 'thinking');

      // 슬라이딩 윈도우 히스토리 (최근 3턴)
      // session.history 항목 구조: { input: string, output: string }
      // (result 중첩 제거 후 flat 구조)
      const WINDOW_SIZE = 3;
      const prevHistory = ctx.session.history
        .slice(-WINDOW_SIZE)
        .map((h, relIdx) => ({
          turn: Math.max(0, ctx.session.history.length - WINDOW_SIZE) + relIdx + 1,
          input: h.input || '',
          output: h.output || '',
        }));

      // runner.run()은 { output, stats, interrupted, interruptId } 반환
      const result = await runner.run(ctx.session, input, prevHistory);

      // 히스토리에 flat 구조로 저장 (중첩 없음)
      ctx.session.history.push({ input, output: result.output });
      stateManager.saveSession(ctx.session);

      ui.printExecutionResult({
        status: result.interrupted ? 'interrupted' : 'completed',
        output: result.output,
        stats: result.stats,
      });
      if (result.interrupted) {
        ui.printMessage(`💡 승인하려면 '/approve [사유]' 또는 거절하려면 '/reject [사유]'를 입력하세요.`, 'warn');
      }
    }

    rl.prompt();
  });
};

module.exports = { main, command };
