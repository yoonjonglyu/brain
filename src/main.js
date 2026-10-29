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
  // 터미널 원샷(One-shot) 서브커맨드 처리 (예: brain model list, brain config list, brain help 등)
  const args = process.argv.slice(2);
  if (args.length > 0) {
    const subCmd = args[0].toLowerCase();

    // 1. brain serve
    if (subCmd === 'serve' || subCmd === 'web') {
      const BrainServer = require('./server');
      const port = parseInt(args[1], 10) || process.env.PORT || 3000;
      const srv = new BrainServer(port);
      await srv.start();
      return;
    }

    // 2. brain gateway [start|stop|status|restart]
    if (subCmd === 'gateway') {
      require('../scripts/run_gateway');
      return;
    }

    // 3. 슬래시 명령어에 매핑되는 원샷 CLI (model, config, status, tasks, profile 등)
    const session = await runner.initialize();
    const slashInput = subCmd.startsWith('/') ? args.join(' ') : `/${args.join(' ')}`;
    const result = await runner.handleSlashCommand(session, slashInput);
    if (result && result.output) {
      console.log(result.output);
      process.exit(0);
    }
  }

  // 상태를 ref 객체로 묶어 command() 핸들러가 변경할 수 있도록 합니다.
  const ctx = {
    currentSessionId: 'default-session',
    session: null,
  };

  ctx.session = await runner.initialize();

  const assistant = require('../core/assistant');
  assistant.startWorker(runner);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: ui.formatPrompt(ctx.session),
  });

  const sessionInfo = {
    model: ctx.session.context.model || ctx.session.context.activeModel || 'gemma-4-26b',
    profile: ctx.session.profile?.profileId || 'chat',
  };
  ui.printWelcome(sessionInfo, handlers.commands);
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
      rl.setPrompt(ui.formatPrompt(ctx.session));
    } else {
      ui.startSpinner('Reasoning & processing...');

      // 슬라이딩 윈도우 히스토리 (최근 3턴)
      // session.history 항목 구조: { input: string, output: string }
      const WINDOW_SIZE = 3;

      // [Auto-Compaction] 윈도우 밖으로 밀려난 과거 대화를 chat_summary로 압축 누적
      if (ctx.session.history.length > WINDOW_SIZE) {
        const evictedTurns = ctx.session.history.slice(0, -WINDOW_SIZE);
        const summaryBullets = evictedTurns.map((h, i) => {
          const cleanIn = (h.input || '').substring(0, 80).replace(/\n/g, ' ');
          const cleanOut = (h.output || '').replace(/<[^>]+>/g, '').substring(0, 100).replace(/\n/g, ' ');
          return `• Turn ${i + 1}: "${cleanIn}" → ${cleanOut}`;
        }).slice(-6); // 최대 최근 6개 요약 유지

        if (!ctx.session.context.layer) ctx.session.context.layer = {};
        ctx.session.context.layer.chat_summary = summaryBullets.join('\n');
      }

      const prevHistory = ctx.session.history
        .slice(-WINDOW_SIZE)
        .map((h, relIdx) => ({
          turn: Math.max(0, ctx.session.history.length - WINDOW_SIZE) + relIdx + 1,
          input: h.input || '',
          output: h.output || '',
        }));

      const onProgress = (event) => {
        if (!event) return;
        if (event.type === 'tool_call') {
          ui.printToolCall(event.skill, event.skillName, event.args);
          ui.startSpinner(`Running ${event.skill}.${event.skillName}...`);
        } else if (event.type === 'tool_result') {
          ui.printToolResult(event.skill, event.skillName, event.success, event.summary);
          ui.startSpinner('Synthesizing & reasoning...');
        } else if (event.message) {
          ui.updateSpinner(event.message);
        }
      };

      let result;
      try {
        result = await runner.run(ctx.session, input, prevHistory, onProgress);
      } finally {
        ui.stopSpinner();
      }

      // 히스토리에 flat 구조로 저장 (중첩 없음)
      ctx.session.history.push({ input, output: result.output });
      stateManager.saveSession(ctx.session);

      ui.printExecutionResult({
        status: result.interrupted ? 'interrupted' : 'completed',
        output: result.output,
        stats: result.stats,
      });
    }

    rl.prompt();
  });
};

const defaultMain = { main, command };
defaultMain.main = main;
defaultMain.command = command;
defaultMain.default = defaultMain;
module.exports = defaultMain;
